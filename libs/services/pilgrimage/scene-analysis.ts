// Heuristic scene analysis for the Photo Tips screen — pure JS.
// The Skia-based loader lives in ./scene-analysis-skia.ts; this file holds
// the data shape, the pixel reduction (operates on a raw Uint8Array so it
// stays test-friendly), and all the inference helpers used by the UI.

const HIST_BINS = 16;
// Quantize to 4-bit per channel (16 levels) → 4096 buckets total. Easy to
// post-process into a top-5 palette without burning memory.
const PALETTE_BITS = 4;
const PALETTE_LEVELS = 1 << PALETTE_BITS; // 16
const PALETTE_BUCKETS = PALETTE_LEVELS ** 3; // 4096

export interface SceneAnalysis {
  // Whole-frame averages.
  avgR: number; // 0–255
  avgG: number;
  avgB: number;
  brightness: number; // 0–1
  warmth: number; // (R − B) / 255, positive = warm
  saturation: number; // 0–1, (maxV − minV) / maxV across pixel luminance

  // Whole-frame dynamic range / variance.
  minLum: number; // 0–255
  maxLum: number;
  contrast: number; // 0–1, (max − min) / 255
  colorVariance: number; // 0–1, normalized RGB std-dev — monochrome vs colorful

  // Top quarter — sky proxy.
  topSkyR: number;
  topSkyG: number;
  topSkyB: number;

  // Bottom quarter — ground proxy.
  bottomGroundR: number;
  bottomGroundG: number;
  bottomGroundB: number;

  // Composition signals.
  horizonY: number; // 0–1, row where vertical brightness gradient peaks
  leftLum: number; // 0–1
  rightLum: number; // 0–1
  centerLum: number; // 0–1, brightness of center cell
  cornerLum: number; // 0–1, average brightness of 4 corner cells
  edgeCells: number[]; // 9 cells (row-major), normalized 0–1 Sobel magnitude

  // Edge totals.
  edgeMagnitude: number; // 0–1, normalized total Sobel — scene complexity
  verticalEdgeRatio: number; // 0–1, |gx| / (|gx|+|gy|) → vertical-line dominance

  // Exposure risks.
  highlightRatio: number; // 0–1, fraction of pixels with v > 235
  shadowRatio: number; // 0–1, fraction of pixels with v < 12

  // Distributions.
  luminanceHistogram: number[]; // 16 bins, each 0–1
  palette: string[]; // up to 5 dominant hex colors, ranked by frequency

  // Spatial layout — where light and detail sit in the frame, for comparing
  // two images structurally (frame match). Row-major LAYOUT_GRID² cells.
  layoutGrid: number[]; // mean luminance per cell, 0–1
  edgeGrid: number[]; // mean Sobel magnitude per cell, 0–1
}

/** Side of the square layout/edge grids (64×64 sample → 4×4-pixel cells). */
export const LAYOUT_GRID = 16;

/**
 * The centred region of a `width`×`height` image with the given aspect ratio
 * (width / height). Frame match samples both images into the same square
 * grid, so the user's shot is first cropped to the reference's shape — a 4:3
 * or portrait photo of the right spot would otherwise be squashed differently
 * from a 16:9 anime frame and read as "not matching".
 */
export function centerCropRect(
  width: number,
  height: number,
  aspect: number
): { x: number; y: number; width: number; height: number } {
  if (!(width > 0 && height > 0 && aspect > 0 && Number.isFinite(aspect))) {
    return { x: 0, y: 0, width: Math.max(0, width), height: Math.max(0, height) };
  }
  if (width / height > aspect) {
    const w = height * aspect;
    return { x: (width - w) / 2, y: 0, width: w, height };
  }
  const h = width / aspect;
  return { x: 0, y: (height - h) / 2, width, height: h };
}

export function reducePixels(p: Uint8Array, W: number, H: number): SceneAnalysis {
  const N = W * H;

  const L = new Float32Array(N);
  let r = 0;
  let g = 0;
  let b = 0;
  let rSq = 0;
  let gSq = 0;
  let bSq = 0;
  let tR = 0;
  let tG = 0;
  let tB = 0;
  let tN = 0;
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  let bgN = 0;
  let leftSum = 0;
  let leftN = 0;
  let rightSum = 0;
  let rightN = 0;
  let maxV = 0;
  let minV = 255;
  let highlightCount = 0;
  let shadowCount = 0;

  const histogram = new Uint32Array(HIST_BINS);
  const paletteBuckets = new Uint32Array(PALETTE_BUCKETS);
  const cellLumSum = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const cellLumN = [0, 0, 0, 0, 0, 0, 0, 0, 0];

  const topCutoff = H / 4;
  const bottomCutoff = (3 * H) / 4;
  const midX = W / 2;
  const rowLum = new Float32Array(H);

  for (let y = 0; y < H; y++) {
    let rowSum = 0;
    const cellY = y < H / 3 ? 0 : y < (2 * H) / 3 ? 1 : 2;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const R = p[i];
      const G = p[i + 1];
      const B = p[i + 2];
      r += R;
      g += G;
      b += B;
      rSq += R * R;
      gSq += G * G;
      bSq += B * B;
      const v = (R + G + B) / 3;
      L[y * W + x] = v;
      rowSum += v;
      if (v > maxV) maxV = v;
      if (v < minV) minV = v;
      if (v > 235) highlightCount++;
      if (v < 12) shadowCount++;

      // Luminance histogram (16 bins of width 16).
      const bin = Math.min(HIST_BINS - 1, (v / (256 / HIST_BINS)) | 0);
      histogram[bin]++;

      // 4-bit-per-channel color histogram for palette extraction.
      const qR = R >> (8 - PALETTE_BITS);
      const qG = G >> (8 - PALETTE_BITS);
      const qB = B >> (8 - PALETTE_BITS);
      paletteBuckets[(qR << (PALETTE_BITS * 2)) | (qG << PALETTE_BITS) | qB]++;

      // Cell brightness (3×3 grid).
      const cellX = x < W / 3 ? 0 : x < (2 * W) / 3 ? 1 : 2;
      const cell = cellY * 3 + cellX;
      cellLumSum[cell] += v;
      cellLumN[cell]++;

      if (y < topCutoff) {
        tR += R;
        tG += G;
        tB += B;
        tN++;
      } else if (y >= bottomCutoff) {
        bgR += R;
        bgG += G;
        bgB += B;
        bgN++;
      }
      if (x < midX) {
        leftSum += v;
        leftN++;
      } else {
        rightSum += v;
        rightN++;
      }
    }
    rowLum[y] = rowSum / W;
  }

  // Horizon = row with largest absolute brightness delta to the row above.
  // Smoothed by averaging with the prior row delta to reduce single-row noise.
  let maxDelta = -1;
  let horizonRow = H / 2;
  for (let y = 2; y < H; y++) {
    const d = Math.abs(rowLum[y] - rowLum[y - 1] + (rowLum[y - 1] - rowLum[y - 2]) * 0.5);
    if (d > maxDelta) {
      maxDelta = d;
      horizonRow = y;
    }
  }

  // Luminance per layout cell.
  const cellOf = (x: number, y: number): number =>
    Math.min(LAYOUT_GRID - 1, ((y * LAYOUT_GRID) / H) | 0) * LAYOUT_GRID +
    Math.min(LAYOUT_GRID - 1, ((x * LAYOUT_GRID) / W) | 0);
  const layoutSum = new Float64Array(LAYOUT_GRID * LAYOUT_GRID);
  const layoutN = new Uint32Array(LAYOUT_GRID * LAYOUT_GRID);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const c = cellOf(x, y);
      layoutSum[c] += L[y * W + x];
      layoutN[c]++;
    }
  }
  const edgeGridSum = new Float64Array(LAYOUT_GRID * LAYOUT_GRID);
  const edgeGridN = new Uint32Array(LAYOUT_GRID * LAYOUT_GRID);

  // Sobel magnitude accumulated into a 3×3 cell grid + totals.
  const edgeCellSum = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  const edgeCellCount = [0, 0, 0, 0, 0, 0, 0, 0, 0];
  let totalGx = 0;
  let totalGy = 0;
  let totalMag = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const tl = L[i - W - 1];
      const tm = L[i - W];
      const tr = L[i - W + 1];
      const ml = L[i - 1];
      const mr = L[i + 1];
      const bl = L[i + W - 1];
      const bm = L[i + W];
      const br2 = L[i + W + 1];
      const gx = -tl - 2 * ml - bl + tr + 2 * mr + br2;
      const gy = -tl - 2 * tm - tr + bl + 2 * bm + br2;
      const aGx = Math.abs(gx);
      const aGy = Math.abs(gy);
      const mag = aGx + aGy;
      totalGx += aGx;
      totalGy += aGy;
      totalMag += mag;
      const cellX = x < W / 3 ? 0 : x < (2 * W) / 3 ? 1 : 2;
      const cellY = y < H / 3 ? 0 : y < (2 * H) / 3 ? 1 : 2;
      const cell = cellY * 3 + cellX;
      edgeCellSum[cell] += mag;
      edgeCellCount[cell]++;
      const gridCell = cellOf(x, y);
      edgeGridSum[gridCell] += mag;
      edgeGridN[gridCell]++;
    }
  }
  const layoutGrid = Array.from(layoutSum, (sum, i) => sum / Math.max(1, layoutN[i]) / 255);
  // Sobel |gx|+|gy| on 0–255 luminance peaks at 2040.
  const edgeGrid = Array.from(edgeGridSum, (sum, i) =>
    Math.min(1, sum / Math.max(1, edgeGridN[i]) / 2040)
  );
  let maxCell = 1;
  const cellAvg = edgeCellSum.map((s, i) => {
    const v = s / Math.max(1, edgeCellCount[i]);
    if (v > maxCell) maxCell = v;
    return v;
  });
  const edgeCells = cellAvg.map((v) => v / maxCell);

  const avgR = r / N;
  const avgG = g / N;
  const avgB = b / N;
  const brightness = (avgR + avgG + avgB) / (3 * 255);
  const warmth = (avgR - avgB) / 255;
  const saturation = maxV > 0 ? (maxV - minV) / maxV : 0;

  const varR = Math.max(0, rSq / N - avgR * avgR);
  const varG = Math.max(0, gSq / N - avgG * avgG);
  const varB = Math.max(0, bSq / N - avgB * avgB);
  const colorVariance = Math.min(1, Math.sqrt((varR + varG + varB) / 3) / 96);

  const cellLum = cellLumSum.map((s, i) => s / Math.max(1, cellLumN[i]) / 255);
  const centerLum = cellLum[4];
  const cornerLum = (cellLum[0] + cellLum[2] + cellLum[6] + cellLum[8]) / 4;

  // Normalize edge totals by pixel count of the interior region.
  const edgeArea = (H - 2) * (W - 2);
  // Sobel magnitude in [0, ~1020] per pixel; 200 is a reasonable "busy" floor.
  const edgeMagnitude = Math.min(1, totalMag / edgeArea / 200);
  const verticalEdgeRatio = totalGx / Math.max(1, totalGx + totalGy);

  const highlightRatio = highlightCount / N;
  const shadowRatio = shadowCount / N;

  const luminanceHistogram = Array.from(histogram).map((c) => c / N);

  const palette = extractPalette(paletteBuckets);

  return {
    avgR,
    avgG,
    avgB,
    brightness,
    warmth,
    saturation,
    minLum: minV,
    maxLum: maxV,
    contrast: (maxV - minV) / 255,
    colorVariance,
    topSkyR: tN > 0 ? tR / tN : avgR,
    topSkyG: tN > 0 ? tG / tN : avgG,
    topSkyB: tN > 0 ? tB / tN : avgB,
    bottomGroundR: bgN > 0 ? bgR / bgN : avgR,
    bottomGroundG: bgN > 0 ? bgG / bgN : avgG,
    bottomGroundB: bgN > 0 ? bgB / bgN : avgB,
    horizonY: horizonRow / H,
    leftLum: leftN > 0 ? leftSum / leftN / 255 : brightness,
    rightLum: rightN > 0 ? rightSum / rightN / 255 : brightness,
    centerLum,
    cornerLum,
    edgeCells,
    edgeMagnitude,
    verticalEdgeRatio,
    highlightRatio,
    shadowRatio,
    luminanceHistogram,
    palette,
    layoutGrid,
    edgeGrid,
  };
}

// Pick top-5 dominant colors from the 4-bit-per-channel histogram, with a
// simple suppression step so we don't return five near-identical greys.
function extractPalette(buckets: Uint32Array): string[] {
  const entries: { idx: number; count: number }[] = [];
  for (let i = 0; i < buckets.length; i++) {
    const c = buckets[i];
    if (c > 0) entries.push({ idx: i, count: c });
  }
  entries.sort((a, b) => b.count - a.count);

  const picked: number[] = [];
  for (const e of entries) {
    if (picked.length >= 5) break;
    const qR = (e.idx >> (PALETTE_BITS * 2)) & (PALETTE_LEVELS - 1);
    const qG = (e.idx >> PALETTE_BITS) & (PALETTE_LEVELS - 1);
    const qB = e.idx & (PALETTE_LEVELS - 1);
    let tooClose = false;
    for (const p of picked) {
      const pR = (p >> (PALETTE_BITS * 2)) & (PALETTE_LEVELS - 1);
      const pG = (p >> PALETTE_BITS) & (PALETTE_LEVELS - 1);
      const pB = p & (PALETTE_LEVELS - 1);
      const d = Math.abs(qR - pR) + Math.abs(qG - pG) + Math.abs(qB - pB);
      if (d < 4) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) picked.push(e.idx);
  }
  return picked.map(quantizedToHex);
}

function quantizedToHex(idx: number): string {
  const qR = (idx >> (PALETTE_BITS * 2)) & (PALETTE_LEVELS - 1);
  const qG = (idx >> PALETTE_BITS) & (PALETTE_LEVELS - 1);
  const qB = idx & (PALETTE_LEVELS - 1);
  // De-quantize: q * 17 maps {0..15} → {0..255} evenly.
  const R = qR * 17;
  const G = qG * 17;
  const B = qB * 17;
  return (
    '#' +
    R.toString(16).padStart(2, '0') +
    G.toString(16).padStart(2, '0') +
    B.toString(16).padStart(2, '0')
  ).toUpperCase();
}

// ===================== INFERENCE FUNCTIONS =====================
//
// Each inference returns an `id`; screens render it through
// `t('sceneAnalysis.<kind>.<id>')` so the label follows the app language.

export type BestTimeId = 'night' | 'goldenHour' | 'dusk' | 'earlyMorning' | 'midday' | 'afternoon';

export interface BestTimeInference {
  id: BestTimeId;
  range: string;
}

export function inferBestTime(a: SceneAnalysis): BestTimeInference {
  const skyBrightness = (a.topSkyR + a.topSkyG + a.topSkyB) / (3 * 255);
  if (a.brightness < 0.18) return { id: 'night', range: '19:30 – 22:00' };
  if (a.warmth > 0.18 && a.brightness < 0.55) return { id: 'goldenHour', range: '17:30 – 18:15' };
  if (a.warmth > 0.08 && a.brightness < 0.45) return { id: 'dusk', range: '18:30 – 19:15' };
  if (a.warmth < -0.05 && skyBrightness > 0.55 && a.brightness < 0.55) {
    return { id: 'earlyMorning', range: '05:30 – 06:30' };
  }
  if (a.brightness > 0.7) return { id: 'midday', range: '11:30 – 13:30' };
  return { id: 'afternoon', range: '14:00 – 16:30' };
}

export type WeatherId =
  | 'cloudyRain'
  | 'overcast'
  | 'clearSky'
  | 'thinClouds'
  | 'hazyGolden'
  | 'partlyCloudy';

export function inferWeather(a: SceneAnalysis): { id: WeatherId } {
  const top = (a.topSkyR + a.topSkyG + a.topSkyB) / 3;
  const skyBlueScore = a.topSkyB - (a.topSkyR + a.topSkyG) / 2;
  const greyDelta = Math.max(
    Math.abs(a.topSkyR - a.topSkyG),
    Math.abs(a.topSkyG - a.topSkyB),
    Math.abs(a.topSkyR - a.topSkyB)
  );
  const skyGrey = greyDelta < 18;

  if (skyGrey && top < 110) return { id: 'cloudyRain' };
  if (skyGrey) return { id: 'overcast' };
  if (skyBlueScore > 28 && a.saturation > 0.3) return { id: 'clearSky' };
  if (skyBlueScore > 10) return { id: 'thinClouds' };
  if (a.warmth > 0.12 && top > 120) return { id: 'hazyGolden' };
  return { id: 'partlyCloudy' };
}

export interface CameraAngleInference {
  id: 'highAngle' | 'lowAngle' | 'eyeLevel';
  light: 'even' | 'fromLeft' | 'fromRight';
}

export function inferCameraAngle(a: SceneAnalysis): CameraAngleInference {
  const id = a.horizonY < 0.35 ? 'highAngle' : a.horizonY > 0.65 ? 'lowAngle' : 'eyeLevel';
  const diff = a.leftLum - a.rightLum;
  const light = Math.abs(diff) < 0.04 ? 'even' : diff > 0 ? 'fromLeft' : 'fromRight';
  return { id, light };
}

export interface DistanceInference {
  /** Metres to step back from the subject, one decimal (e.g. "2.5"). */
  metres: string;
}

export function inferDistance(a: SceneAnalysis): DistanceInference {
  const skyLum = (a.topSkyR + a.topSkyG + a.topSkyB) / (3 * 255);
  const groundLum = (a.bottomGroundR + a.bottomGroundG + a.bottomGroundB) / (3 * 255);
  const outdoorScore = Math.max(0, skyLum - groundLum * 0.7);
  const centerEdges = a.edgeCells[4];
  const edgesSum = a.edgeCells.reduce((s, v) => s + v, 0);
  const centerRatio = centerEdges / Math.max(0.01, edgesSum);
  let metres = 2.5;
  if (outdoorScore > 0.2) metres += 1.0;
  if (outdoorScore > 0.35) metres += 0.6;
  if (centerRatio > 0.22) metres -= 0.6;
  if (centerRatio > 0.3) metres -= 0.5;
  if (centerRatio < 0.13) metres += 0.5;
  metres = Math.max(1.2, Math.min(metres, 5.5));
  return { metres: (Math.round(metres * 10) / 10).toFixed(1) };
}

// ----- New inferences (built on the expanded SceneAnalysis fields) -----

export interface ContrastInference {
  id: 'high' | 'balanced' | 'soft';
  level: 'low' | 'mid' | 'high';
}

export function inferContrast(a: SceneAnalysis): ContrastInference {
  if (a.contrast > 0.85) return { id: 'high', level: 'high' };
  if (a.contrast > 0.55) return { id: 'balanced', level: 'mid' };
  return { id: 'soft', level: 'low' };
}

export type MoodId = 'moody' | 'warmCinematic' | 'coolCrisp' | 'vividPop' | 'pastelSoft' | 'natural';

export function inferMood(a: SceneAnalysis): { id: MoodId } {
  if (a.brightness < 0.25 && a.colorVariance < 0.35) return { id: 'moody' };
  if (a.warmth > 0.18 && a.saturation > 0.35) return { id: 'warmCinematic' };
  if (a.warmth < -0.1 && a.brightness > 0.5) return { id: 'coolCrisp' };
  if (a.colorVariance > 0.45 && a.saturation > 0.4) return { id: 'vividPop' };
  if (a.brightness > 0.65 && a.colorVariance < 0.3) return { id: 'pastelSoft' };
  return { id: 'natural' };
}

export interface AspectRatioInference {
  ratio: '16:9' | '4:5' | '1:1';
  id: 'tall' | 'wide' | 'square';
}

export function inferAspectRatio(a: SceneAnalysis): AspectRatioInference {
  // verticalEdgeRatio = |gx|/total. Gx detects horizontal change → vertical
  // edges (building walls, pillars). So high value → portrait / 4:5.
  if (a.verticalEdgeRatio > 0.58) return { ratio: '4:5', id: 'tall' };
  if (a.verticalEdgeRatio < 0.42) return { ratio: '16:9', id: 'wide' };
  return { ratio: '1:1', id: 'square' };
}

export interface ExposureInference {
  ev: string; // signed string, e.g. '+0.7' or '-0.3' or '0'
  id: 'brighten' | 'slightBrighten' | 'darken' | 'slightDarken' | 'balanced';
}

export function inferExposureCompensation(a: SceneAnalysis): ExposureInference {
  // Histogram-weighted mean bin (0–15). Ideal middle gray ≈ bin 7.5.
  let weightedSum = 0;
  for (let i = 0; i < a.luminanceHistogram.length; i++) {
    weightedSum += i * a.luminanceHistogram[i];
  }
  const offset = weightedSum - 7.5;
  if (offset < -2.5) return { ev: '+0.7', id: 'brighten' };
  if (offset < -1) return { ev: '+0.3', id: 'slightBrighten' };
  if (offset > 2.5) return { ev: '-0.7', id: 'darken' };
  if (offset > 1) return { ev: '-0.3', id: 'slightDarken' };
  return { ev: '0', id: 'balanced' };
}

export type FocalId =
  | 'topLeft'
  | 'topCenter'
  | 'topRight'
  | 'leftCenter'
  | 'center'
  | 'rightCenter'
  | 'bottomLeft'
  | 'bottomCenter'
  | 'bottomRight';

export interface FocalCellInference {
  cell: number; // 0–8 (row-major)
  leftPct: number; // 0–100, where to render the dot on a rule-of-thirds grid
  topPct: number;
  id: FocalId;
}

const FOCAL_POSITIONS: Record<number, { id: FocalId; left: number; top: number }> = {
  0: { id: 'topLeft', left: 33.33, top: 33.33 },
  1: { id: 'topCenter', left: 50, top: 33.33 },
  2: { id: 'topRight', left: 66.66, top: 33.33 },
  3: { id: 'leftCenter', left: 33.33, top: 50 },
  4: { id: 'center', left: 50, top: 50 },
  5: { id: 'rightCenter', left: 66.66, top: 50 },
  6: { id: 'bottomLeft', left: 33.33, top: 66.66 },
  7: { id: 'bottomCenter', left: 50, top: 66.66 },
  8: { id: 'bottomRight', left: 66.66, top: 66.66 },
};

export function inferFocalCell(a: SceneAnalysis): FocalCellInference {
  // Argmax of edge density across the 9 cells. If the center wins we snap to
  // the strongest corner instead — rule of thirds, not center punch.
  let maxIdx = 0;
  let maxVal = a.edgeCells[0];
  for (let i = 1; i < a.edgeCells.length; i++) {
    if (a.edgeCells[i] > maxVal) {
      maxVal = a.edgeCells[i];
      maxIdx = i;
    }
  }
  if (maxIdx === 4) {
    const corners = [0, 2, 6, 8];
    let bestCorner = corners[0];
    let bestVal = a.edgeCells[corners[0]];
    for (const c of corners) {
      if (a.edgeCells[c] > bestVal) {
        bestVal = a.edgeCells[c];
        bestCorner = c;
      }
    }
    maxIdx = bestCorner;
  }
  const pos = FOCAL_POSITIONS[maxIdx];
  return {
    cell: maxIdx,
    leftPct: pos.left,
    topPct: pos.top,
    id: pos.id,
  };
}

export type WarningIcon =
  'sunny' | 'moon' | 'eye-off' | 'flash-off' | 'walk' | 'people' | 'alert-circle' | 'contrast';

export type WarningId =
  | 'highlights'
  | 'shadows'
  | 'highContrast'
  | 'lowLight'
  | 'busyScene'
  | 'crowds'
  | 'flash';

/** Rendered as `sceneAnalysis.warning.<id>.title` / `.body`. */
export interface WarningItem {
  icon: WarningIcon;
  id: WarningId;
}

export function inferWarnings(a: SceneAnalysis): WarningItem[] {
  const list: WarningItem[] = [];

  if (a.highlightRatio > 0.08) list.push({ icon: 'sunny', id: 'highlights' });
  if (a.shadowRatio > 0.12) list.push({ icon: 'moon', id: 'shadows' });
  if (a.contrast > 0.95 && (a.highlightRatio > 0.04 || a.shadowRatio > 0.06)) {
    list.push({ icon: 'contrast', id: 'highContrast' });
  }
  if (a.brightness < 0.22) list.push({ icon: 'walk', id: 'lowLight' });
  if (a.edgeMagnitude > 0.65) list.push({ icon: 'alert-circle', id: 'busyScene' });

  // Always backstop with the two evergreen tips so the section never goes
  // empty for clean / well-exposed scenes.
  if (list.length < 2) list.push({ icon: 'people', id: 'crowds' });
  if (!list.some((w) => w.icon === 'flash-off')) list.push({ icon: 'flash-off', id: 'flash' });

  return list.slice(0, 3);
}
