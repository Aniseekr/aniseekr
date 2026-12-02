// Official map PDF pages rendered to JPEGs (native PDFKit / PdfRenderer), so
// the viewer can draw spot markers that move with pinch and pan. Rendered once
// per saved PDF into the cache directory; the PDF itself stays the source.
import { useEffect, useState } from 'react';
import { Directory, File, Paths } from 'expo-file-system';
import { isPdfPageRendererAvailable, renderPdfPage } from '../../../modules/pdf-page/src';

/** Longer side in pixels: sharp up to ~3× zoom on a phone, ~40 MB decoded. */
const MAX_SIDE = 3200;

export type PagesState =
  { kind: 'loading' } | { kind: 'ready'; uris: string[] } | { kind: 'error' };

function dir(): Directory {
  return new Directory(Paths.cache, 'official-map-pages');
}

function baseName(pdfUri: string): string {
  return new File(pdfUri).name.replace(/\.pdf$/i, '');
}

function pageFile(pdfUri: string, index: number): File {
  return new File(dir(), `${baseName(pdfUri)}-p${index + 1}-${MAX_SIDE}.jpg`);
}

function renderedUris(pdfUri: string, pageCount: number): string[] | null {
  const files = Array.from({ length: pageCount }, (_, i) => pageFile(pdfUri, i));
  return files.every((file) => file.exists) ? files.map((file) => file.uri) : null;
}

export const canRenderOfficialMapPages = isPdfPageRendererAvailable;

/** Rendered page images for a saved PDF; frame 1 is ready when already rendered. */
export function useOfficialMapPages(pdfUri: string | null, pageCount: number): PagesState {
  const [state, setState] = useState<PagesState>(() => {
    const uris = pdfUri ? renderedUris(pdfUri, pageCount) : null;
    return uris ? { kind: 'ready', uris } : { kind: 'loading' };
  });

  useEffect(() => {
    if (!pdfUri || state.kind !== 'loading') return;
    let alive = true;
    (async () => {
      const uris: string[] = [];
      for (let i = 0; i < pageCount; i++) {
        const file = pageFile(pdfUri, i);
        if (!file.exists) await renderPdfPage(pdfUri, i, MAX_SIDE, file.uri);
        uris.push(file.uri);
      }
      return uris;
    })()
      .then((uris) => alive && setState({ kind: 'ready', uris }))
      .catch(() => alive && setState({ kind: 'error' }));
    return () => {
      alive = false;
    };
  }, [pdfUri, pageCount, state.kind]);

  return state;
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
