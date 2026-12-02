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
//   brew install poppler   (and Xcode command line tools for OCR maps)
//   bun scripts/official-map-anchors.ts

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
  anchors: {
    spotIds: string[];
    page: number;
    text: string;
    region?: Box;
    minHeight?: number;
    exact?: boolean;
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
  if (!ocrBinary) {
    ocrBinary = join(work, 'ocr');
    await $`swiftc -O -o ${ocrBinary} ${join(SPEC_DIR, 'ocr.swift')}`.quiet();
  }
  const png = join(work, `page-${page}`);
  await $`pdftoppm -q -r 200 -f ${page} -l ${page} -singlefile -png ${pdf} ${png}`;
  const lines = (await $`${ocrBinary} ${png}.png`.text()).split('\n').filter(Boolean);
  return lines.map((line): Word => {
    const { text, box } = JSON.parse(line) as { text: string; box: Box };
    return {
      page,
      box: [box[0] * size.width, box[1] * size.height, box[2] * size.width, box[3] * size.height],
      text: cleanOcr(norm(text)),
      raw: norm(text),
    };
  });
}

const inside = ([x0, y0, x1, y1]: Box, x: number, y: number) =>
  x >= x0 && x <= x1 && y >= y0 && y <= y1;
const round = (n: number) => Math.round(n * 10000) / 10000;

const out: Record<string, unknown> = {};
const work = mkdtempSync(join(tmpdir(), 'official-map-anchors-'));

for (const name of readdirSync(SPEC_DIR)
  .filter((f) => f.endsWith('.json'))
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
        `${name}: "${anchor.text}" on page ${anchor.page} matched ${hits.length} words`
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
      label: anchor.text,
    }));
  });

  out[spec.url] = { pages, anchors };
  console.log(`${name}: ${anchors.length} spots on ${pages.length} pages`);
}

writeFileSync(OUT, `${JSON.stringify(out, null, 2)}\n`);
console.log(`wrote ${OUT}`);
