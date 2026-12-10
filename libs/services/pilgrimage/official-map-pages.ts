// Official map PDF pages rendered to JPEGs (native PDFKit / PdfRenderer), so
// the viewer can draw spot markers that move with pinch and pan. A page is
// rendered the first time it is shown, into the cache directory; the PDF
// itself stays the source. While zoomed in, the visible part is redrawn sharp
// at screen resolution on top of the page image.
import { useEffect, useState } from 'react';
import { Directory, File, Paths } from 'expo-file-system';
import {
  detectPdfRegions,
  isPdfPageRendererAvailable,
  isPdfRegionDetectorAvailable,
  isPdfRegionRendererAvailable,
  pdfPageInfo,
  renderPdfPage,
  renderPdfRegion,
} from '../../../modules/pdf-page/src';
import { officialMapLayout, type OfficialMapLayout } from './official-map-anchors';

/** Longer side in pixels: sharp up to ~2.5× zoom on a phone, ~40 MB decoded. */
const MAX_SIDE = 3200;

function dir(): Directory {
  return new Directory(Paths.cache, 'official-map-pages');
}

function regionDir(): Directory {
  return new Directory(Paths.cache, 'official-map-regions');
}

function baseName(pdfUri: string): string {
  return new File(pdfUri).name.replace(/\.pdf$/i, '');
}

function pageFile(pdfUri: string, index: number): File {
  return new File(dir(), `${baseName(pdfUri)}-p${index + 1}-${MAX_SIDE}.jpg`);
}

export const canRenderOfficialMapPages = isPdfPageRendererAvailable;

export type LayoutState =
  { kind: 'loading' } | { kind: 'ready'; layout: OfficialMapLayout } | { kind: 'error' };

const pageInfoCache = new Map<string, OfficialMapLayout>();

/**
 * Page sizes and pin anchors for a map. Reviewed maps carry both; any other
 * PDF gets its page sizes from the file and no anchors, so every map opens in
 * the same canvas. `null` when this build cannot render pages at all.
 */
export function useOfficialMapLayout(url: string, pdfUri: string | null): LayoutState | null {
  const anchored = canRenderOfficialMapPages() ? officialMapLayout(url) : null;
  const plain = !anchored && isPdfRegionRendererAvailable();
  const [state, setState] = useState<LayoutState>(() => {
    if (anchored) return { kind: 'ready', layout: anchored };
    const cached = pdfUri ? pageInfoCache.get(pdfUri) : undefined;
    return cached ? { kind: 'ready', layout: cached } : { kind: 'loading' };
  });

  useEffect(() => {
    if (!plain || !pdfUri || state.kind !== 'loading') return;
    let alive = true;
    pdfPageInfo(pdfUri)
      .then((pages) => {
        if (!pages.length) throw new Error('No pages');
        const layout = { pages, anchors: [] };
        pageInfoCache.set(pdfUri, layout);
        if (alive) setState({ kind: 'ready', layout });
      })
      .catch(() => alive && setState({ kind: 'error' }));
    return () => {
      alive = false;
    };
  }, [plain, pdfUri, state.kind]);

  if (!anchored && !plain) return null;
  return state;
}

export type PageImage = { kind: 'loading' } | { kind: 'ready'; uri: string } | { kind: 'error' };

/** One page as an image, rendered the first time it is asked for. */
export function useOfficialMapPage(pdfUri: string, index: number): PageImage {
  const key = `${pdfUri}#${index}`;
  const [shown, setShown] = useState(key);
  const [image, setImage] = useState<PageImage>(() => initialPage(pdfUri, index));
  // Another page or file: start from what is already on disk (render-phase reset).
  if (shown !== key) {
    setShown(key);
    setImage(initialPage(pdfUri, index));
  }

  useEffect(() => {
    if (image.kind !== 'loading') return;
    let alive = true;
    const file = pageFile(pdfUri, index);
    renderPdfPage(pdfUri, index, MAX_SIDE, file.uri)
      .then(() => alive && setImage({ kind: 'ready', uri: file.uri }))
      .catch(() => alive && setImage({ kind: 'error' }));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by file + page
  }, [key, image.kind]);

  return image;
}

function initialPage(pdfUri: string, index: number): PageImage {
  const file = pageFile(pdfUri, index);
  return file.exists ? { kind: 'ready', uri: file.uri } : { kind: 'loading' };
}

export const canRenderSharpRegions = isPdfRegionRendererAvailable;

export interface PageRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

const regionCache = new Map<string, PageRegion[]>();

/**
 * The page's printed panels (boxes, columns, the map itself), found in the
 * file, in reading order: what the viewer steps through. Empty while unknown
 * or when the page has fewer than two.
 */
export function useOfficialMapRegions(pdfUri: string, index: number): PageRegion[] {
  const key = `${pdfUri}#${index}`;
  const [found, setFound] = useState<{ key: string; regions: PageRegion[] }>(() => ({
    key,
    regions: regionCache.get(key) ?? [],
  }));
  useEffect(() => {
    if (regionCache.has(key)) {
      setFound({ key, regions: regionCache.get(key) ?? [] });
      return;
    }
    if (!isPdfRegionDetectorAvailable()) return;
    let alive = true;
    detectPdfRegions(pdfUri, index)
      .then((regions) => {
        const usable = regions.length >= 2 ? regions : [];
        regionCache.set(key, usable);
        if (alive) setFound({ key, regions: usable });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [key, pdfUri, index]);
  return found.key === key ? found.regions : (regionCache.get(key) ?? []);
}

let regionSeq = 0;

/**
 * Draw `rect` (0–1 of page `index`) at `width × height` pixels into a fresh
 * cache file and return its URI. The caller deletes it with `dropSharpRegion`.
 */
export async function renderSharpRegion(
  pdfUri: string,
  index: number,
  rect: { x: number; y: number; w: number; h: number },
  width: number,
  height: number
): Promise<string> {
  const folder = regionDir();
  // Crops left over from an earlier launch.
  if (regionSeq === 0 && folder.exists) folder.delete();
  if (!folder.exists) folder.create({ intermediates: true });
  const file = new File(folder, `${baseName(pdfUri)}-r${++regionSeq}.jpg`);
  await renderPdfRegion(pdfUri, index, rect, Math.round(width), Math.round(height), file.uri);
  return file.uri;
}

export function dropSharpRegion(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Cache file; the OS clears it eventually.
  }
}

/** Drop the rendered pages of a PDF that is being deleted. */
export function deleteOfficialMapPages(pdfUri: string) {
  const folder = dir();
  if (!folder.exists) return;
  const prefix = `${baseName(pdfUri)}-p`;
  for (const entry of folder.list()) {
    if (entry instanceof File && entry.name.startsWith(prefix)) entry.delete();
  }
}
