import { requireOptionalNativeModule } from 'expo-modules-core';

interface NativePdfPageModule {
  renderPage(
    pdfUri: string,
    pageIndex: number,
    maxSide: number,
    outUri: string
  ): Promise<{ width: number; height: number }>;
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
