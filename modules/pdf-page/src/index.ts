import { requireOptionalNativeModule } from 'expo-modules-core';

interface NativePdfPageModule {
  renderPage(
    pdfUri: string,
    pageIndex: number,
    maxSide: number,
    outUri: string
  ): Promise<{ width: number; height: number }>;
  pageInfo?(pdfUri: string): Promise<{ width: number; height: number }[]>;
  detectRegions?(pdfUri: string, pageIndex: number): Promise<number[][]>;
  renderRegion?(
    pdfUri: string,
    pageIndex: number,
    /** [x, y, w, h] — one array: Expo's Kotlin functions take at most 8 arguments. */
    region: number[],
    outWidth: number,
    outHeight: number,
    outUri: string
  ): Promise<boolean>;
}

const native = requireOptionalNativeModule<NativePdfPageModule>('AniseekrPdfPage');

/** Whether this build can render PDF pages (old dev clients cannot). */
export function isPdfPageRendererAvailable(): boolean {
  return native !== null;
}

/**
 * Render page `pageIndex` (0-based) of a local PDF to a JPEG at `outUri`, its
 * longer side `maxSide` pixels. Rejects when the renderer is missing.
 */
export async function renderPdfPage(
  pdfUri: string,
  pageIndex: number,
  maxSide: number,
  outUri: string
): Promise<{ width: number; height: number }> {
  if (!native) throw new Error('PDF page renderer unavailable');
  return native.renderPage(pdfUri, pageIndex, maxSide, outUri);
}

/** Whether this build can redraw a sharp crop of a page (needs pageInfo too). */
export function isPdfRegionRendererAvailable(): boolean {
  return typeof native?.renderRegion === 'function' && typeof native?.pageInfo === 'function';
}

/** Each page's size in PDF points, rotation applied. */
export async function pdfPageInfo(pdfUri: string): Promise<{ width: number; height: number }[]> {
  if (!native?.pageInfo) throw new Error('PDF page info unavailable');
  return native.pageInfo(pdfUri);
}

/** The page region `rect` (0–1, top-left origin) drawn sharp at `outWidth × outHeight` px. */
export async function renderPdfRegion(
  pdfUri: string,
  pageIndex: number,
  rect: { x: number; y: number; w: number; h: number },
  outWidth: number,
  outHeight: number,
  outUri: string
): Promise<void> {
  if (!native?.renderRegion) throw new Error('PDF region renderer unavailable');
  await native.renderRegion(
    pdfUri,
    pageIndex,
    [rect.x, rect.y, rect.w, rect.h],
    outWidth,
    outHeight,
    outUri
  );
}

/** Whether this build can find a page's panels. */
export function isPdfRegionDetectorAvailable(): boolean {
  return typeof native?.detectRegions === 'function';
}

/** The page's panels as 0–1 rects (top-left origin), in reading order. */
export async function detectPdfRegions(
  pdfUri: string,
  pageIndex: number
): Promise<{ x: number; y: number; w: number; h: number }[]> {
  if (!native?.detectRegions) throw new Error('PDF region detector unavailable');
  const rows = await native.detectRegions(pdfUri, pageIndex);
  return rows.map(([x, y, w, h]) => ({ x, y, w, h }));
}
