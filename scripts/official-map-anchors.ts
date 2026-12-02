#!/usr/bin/env bun
// Builds libs/services/pilgrimage/official-map-anchors.json: where each spot's
// printed pin or label sits on an official map PDF, so the in-app viewer can
// ring it. Which pin is which spot is reviewed by hand in
// scripts/official-map-anchors/<work>.json; the positions come from the PDF's
// own text layer (poppler's pdftotext), never typed in. Maps whose text is
// outlined set `"ocr": true` and are read with macOS Vision instead
// (official-map-anchors/ocr.swift); there `text` only has to appear in the
// recognised line, unless the anchor sets `"exact": true`. Each `text` must
// match exactly one place inside its region, or the script stops.
//
// Maps whose pins are small coloured squares with a number (too small and too
// close together for whole-page OCR) set `markers`: the map area is rendered at
// high resolution, every square of the given colours is found by colour, and
// each one is cropped and read on its own. `text` is then the pin's number.
// Caption circles look the same as pins, so give such anchors a `region`.
//
//   brew install poppler imagemagick   (and Xcode command line tools for OCR maps)
//   bun scripts/official-map-anchors.ts
//   ANCHORS_ONLY=mono.json bun scripts/official-map-anchors.ts   # redo one map

import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { $ } from 'bun';

type Box = [number, number, number, number];

interface Spec {
  url: string;
  ocr?: boolean;
  /** Labels read "⑮ 韮崎平和観音": ring the numbered dot in front, not the name. */
  pinBeforeLabel?: boolean;
  markers?: {
    page: number;
    /** Map area as page fractions [x0, y0, x1, y1]. */
    area: Box;
    dpi: number;
    /** Fill colours of the pin squares, e.g. "rgb(77,196,216)". */
    colors: string[];
    /** Pin side in pixels at `dpi`: [min, max]. */
    side: [number, number];
  };
  anchors: {
    spotIds: string[];
    page: number;
    text: string;
    region?: Box;
    minHeight?: number;
    exact?: boolean;
    /** Shown on the ring when OCR reads the pin wrong (a printed 7 read as "1"). */
    label?: string;
  }[];
}

interface Word {
  page: number;
  box: Box;
  text: string;
  /** OCR only: the line as read, before the leading pin number is stripped. */
  raw?: string;
}

const ROOT = resolve(import.meta.dir, '..');
const SPEC_DIR = join(import.meta.dir, 'official-map-anchors');
const OUT = join(ROOT, 'libs/services/pilgrimage/official-map-anchors.json');

const norm = (text: string) => text.normalize('NFKC').trim();

function decode(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function parseBbox(html: string) {
  const pages: { width: number; height: number }[] = [];
  const words: Word[] = [];
  for (const chunk of html.split('<page ').slice(1)) {
    const size = chunk.match(/width="([\d.]+)" height="([\d.]+)"/);
    if (!size) throw new Error('pdftotext: page without a size');
    pages.push({ width: Number(size[1]), height: Number(size[2]) });
    const re =
      /<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">(.*?)<\/word>/g;
    for (const m of chunk.matchAll(re)) {
      words.push({
        page: pages.length,
        box: [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])],
        text: norm(decode(m[5])),
      });
    }
  }
  return { pages, words };
}

/** OCR lines start with the pin number or a bullet: "⑮ 韮崎平和観音" → "韮崎平和観音". */
const cleanOcr = (text: string) =>
  text
    .replace(
      /^[\s\d\u2460-\u24ff\u2776-\u2793\u3251-\u32bf()（）【】「」•・◎®ー\-.,、。'"’”]+/u,
      ''
    )
    .replace(/[\s\-・]+$/u, '');

let ocrBinary: string | null = null;

/** Lines Vision reads off a rendered page, in PDF points like pdftotext's words. */
async function ocrWords(pdf: string, page: number, size: { width: number; height: number }) {
  const png = join(work, `page-${page}`);
  await $`pdftoppm -q -r 200 -f ${page} -l ${page} -singlefile -png ${pdf} ${png}`;
  return (await ocrLines(`${png}.png`)).map(({ text, box }): Word => {
    return {
      page,
      box: [box[0] * size.width, box[1] * size.height, box[2] * size.width, box[3] * size.height],
      text: cleanOcr(norm(text)),
      raw: norm(text),
    };
  });
}

async function ocrBinaryPath() {
  if (!ocrBinary) {
    ocrBinary = join(work, 'ocr');
    await $`swiftc -O -o ${ocrBinary} ${join(SPEC_DIR, 'ocr.swift')}`.quiet();
  }
  return ocrBinary;
}

/**
 * Text lines Vision reads off an image. Vision now and then fails to load its
 * model in a process (e5rt error 13) and a new process gets past it, so a
 * failed run is started again.
 */
async function ocrLines(image: string): Promise<{ text: string; box: Box }[]> {
  const bin = await ocrBinaryPath();
  for (let attempt = 1; ; attempt++) {
    const run = await $`${bin} ${image}`.nothrow().quiet();
    if (run.exitCode === 0) {
      return run.stdout
        .toString()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { text: string; box: Box });
    }
    if (attempt >= 8) throw new Error(`OCR failed on ${image}: ${run.stderr.toString().trim()}`);
    await Bun.sleep(1000);
  }
}

// Vision drops a lone digit, so each pin is read as the word "No" + its number.
const PREFIX_FONT = '/System/Library/Fonts/Supplemental/Arial Bold.ttf';

/** Pins found by colour and read one by one, in PDF points like pdftotext's words. */
async function markerWords(
  pdf: string,
  m: NonNullable<Spec['markers']>,
  size: { width: number; height: number }
) {
  const pw = (size.width * m.dpi) / 72;
  const ph = (size.height * m.dpi) / 72;
  const [ax, ay] = [Math.round(m.area[0] * pw), Math.round(m.area[1] * ph)];
  const [aw, ah] = [
    Math.round((m.area[2] - m.area[0]) * pw),
    Math.round((m.area[3] - m.area[1]) * ph),
  ];
  const crop = join(work, `markers-${m.page}`);
  await $`pdftoppm -q -r ${m.dpi} -f ${m.page} -l ${m.page} -singlefile -x ${ax} -y ${ay} -W ${aw} -H ${ah} -png ${pdf} ${crop}`;
  const words: Word[] = [];
  for (const [ci, color] of m.colors.entries()) {
    const mask = join(work, `mask-${ci}.png`);
    await $`magick ${crop}.png -alpha off -fuzz 6% +transparent ${color} -alpha extract -threshold 50% ${mask}`;
    // A pin joined to its photo frame by a leader line in the same colour is
    // one big blob. A second pass closes the digits in and opens with a disk a
    // quarter of the pin wide, which drops the lines; it also merges pins that
    // touch, so the boxes of both passes are kept.
    const cleaned = join(work, `mask-${ci}-open.png`);
    const [close, open] = [Math.round(m.side[0] / 6), Math.round(m.side[0] / 4)];
    await $`magick ${mask} -morphology Close Disk:${close} -morphology Open Disk:${open} ${cleaned}`;
    const boxes: number[][] = [];
    for (const source of [mask, cleaned]) {
      const listing =
        await $`magick ${source} -define connected-components:verbose=true -define connected-components:area-threshold=${m.side[0] ** 2 / 2} -connected-components 8 null:`.text();
      for (const r of listing.matchAll(/(\d+)x(\d+)\+(\d+)\+(\d+) \S+ \d+ gray\(255\)/g)) {
        const [w, h, x, y] = r.slice(1, 5).map(Number);
        if (w < m.side[0] || w > m.side[1] || h < m.side[0] || h > m.side[1]) continue;
        const twin = boxes.some(
          ([bw, bh, bx, by]) =>
            Math.abs(bx + bw / 2 - x - w / 2) < w / 2 && Math.abs(by + bh / 2 - y - h / 2) < h / 2
        );
        if (!twin) boxes.push([w, h, x, y]);
      }
    }
    for (const [bi, [w, h, x, y]] of boxes.entries()) {
      // Inset past the white border; digits become black on white.
      const pin = join(work, `pin-${ci}-${bi}.png`);
      await $`magick ${'('} -background white -fill black -font ${PREFIX_FONT} -pointsize 250 label:No ${')'} ${'('} ${crop}.png -crop ${w - 16}x${h - 16}+${x + 8}+${y + 8} +repage -fuzz 20% -fill black -opaque white -fill white +opaque black -scale 400% ${')'} -gravity center +append -bordercolor white -border 60 ${pin}`.quiet();
      const read = (await ocrLines(pin)).map((line) => line.text).join('');
      const label = norm(read).replace(/^n[o0。]\s*/i, '');
      if (!/^[0-9A-Z]{1,3}$/.test(label)) continue;
      words.push({
        page: m.page,
        box: [
          ((ax + x) / pw) * size.width,
          ((ay + y) / ph) * size.height,
          ((ax + x + w) / pw) * size.width,
          ((ay + y + h) / ph) * size.height,
        ],
        text: label,
      });
    }
  }
  return words;
}

const inside = ([x0, y0, x1, y1]: Box, x: number, y: number) =>
  x >= x0 && x <= x1 && y >= y0 && y <= y1;
const round = (n: number) => Math.round(n * 10000) / 10000;

// One map only: keep the other maps' anchors from the last full run.
const only = process.env.ANCHORS_ONLY;
const out: Record<string, unknown> = only ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
const work = mkdtempSync(join(tmpdir(), 'official-map-anchors-'));

for (const name of readdirSync(SPEC_DIR)
  .filter((f) => f.endsWith('.json') && (!only || f === only))
  .sort()) {
  const spec = JSON.parse(readFileSync(join(SPEC_DIR, name), 'utf8')) as Spec;
  const res = await fetch(spec.url);
  if (!res.ok) throw new Error(`${name}: ${res.status} for ${spec.url}`);
  const pdf = join(work, `${name}.pdf`);
  writeFileSync(pdf, new Uint8Array(await res.arrayBuffer()));
  const html = await $`pdftotext -q -cropbox -bbox ${pdf} -`.text();
  const parsed = parseBbox(html);
  const pages = parsed.pages;
  let words = parsed.words;
  if (spec.ocr) {
    const wanted = [...new Set(spec.anchors.map((a) => a.page))];
    words = (await Promise.all(wanted.map((p) => ocrWords(pdf, p, pages[p - 1])))).flat();
  }
  if (spec.markers) words = await markerWords(pdf, spec.markers, pages[spec.markers.page - 1]);
  // ANCHORS_DEBUG=<file>: every word or pin read, to pick regions when a text repeats.
  if (process.env.ANCHORS_DEBUG) writeFileSync(process.env.ANCHORS_DEBUG, JSON.stringify(words));

  const anchors = spec.anchors.flatMap((anchor) => {
    const want = norm(anchor.text);
    const matches = (text: string) =>
      spec.ocr && !anchor.exact ? text.includes(want) : text === want;
    const found = words.filter((w) => {
      if (w.page !== anchor.page || !matches(w.text)) return false;
      if (anchor.minHeight && w.box[3] - w.box[1] < anchor.minHeight) return false;
      const cx = (w.box[0] + w.box[2]) / 2;
      const cy = (w.box[1] + w.box[3]) / 2;
      return !anchor.region || inside(anchor.region, cx, cy);
    });
    // Overlapping OCR tiles can read one label twice with slightly different text.
    const page = pages[anchor.page - 1];
    const hits = found.filter((w, i) =>
      found.slice(0, i).every((o) => {
        const dx = Math.abs(o.box[0] + o.box[2] - w.box[0] - w.box[2]) / 2 / page.width;
        const dy = Math.abs(o.box[1] + o.box[3] - w.box[1] - w.box[3]) / 2 / page.height;
        return dx > 0.01 || dy > 0.01;
      })
    );
    if (hits.length !== 1) {
      throw new Error(
        `${name}: "${anchor.text}" on page ${anchor.page} matched ${hits.length} words` +
          hits
            .map((w) => ` @${round(w.box[0] / page.width)},${round(w.box[1] / page.height)}`)
            .join('')
      );
    }
    const [x0, y0, x1, y1] = hits[0].box;
    let cx = (x0 + x1) / 2;
    if (spec.pinBeforeLabel) {
      // The dot is the line's first glyph when OCR read it (as a digit or a
      // stray bracket), otherwise it sits one glyph to the left of the name.
      const h = y1 - y0;
      const readDot = hits[0].raw !== hits[0].text;
      cx = readDot ? x0 + h / 2 : x0 - h * 0.8;
    }
    return anchor.spotIds.map((spotId) => ({
      spotId,
      page: anchor.page,
      x: round(cx / page.width),
      y: round((y0 + y1) / 2 / page.height),
      label: anchor.label ?? anchor.text,
    }));
  });

  out[spec.url] = { pages, anchors };
  console.log(`${name}: ${anchors.length} spots on ${pages.length} pages`);
}

writeFileSync(OUT, `${JSON.stringify(out, null, 2)}\n`);
console.log(`wrote ${OUT}`);
