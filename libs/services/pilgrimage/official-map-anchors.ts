// Where each spot's printed pin sits on an official map PDF, keyed by the PDF's
// URL. Built by scripts/official-map-anchors.ts from a hand-reviewed pin ↔ spot
// list and the PDF's own text layer; maps without an entry have no anchors.
import data from './official-map-anchors.json';

export interface OfficialMapAnchor {
  spotId: string;
  /** 1-based page number. */
  page: number;
  /** Pin centre as a fraction of the page width / height (top-left origin). */
  x: number;
  y: number;
  /** The printed text the pin was found by (a pin number, letter or label). */
  label: string;
}

export interface OfficialMapLayout {
  /** Page sizes in PDF points, in page order. */
  pages: { width: number; height: number }[];
  anchors: OfficialMapAnchor[];
}

const layouts = data as Record<string, OfficialMapLayout>;

export function officialMapLayout(url: string): OfficialMapLayout | null {
  return layouts[url] ?? null;
}
