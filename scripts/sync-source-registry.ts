// Copy the canonical localization source registry from the sibling
// aniseekr-atlas-api checkout into the app, or check that the copy is current.
//
//   bun run scripts/sync-source-registry.ts          # copy
//   bun run scripts/sync-source-registry.ts --check  # exit 1 when out of date
//
// The registry is declarative (sources, provenance, chains). See
// docs/plans/2026-12-06-i18n-data-localization.md §5.

import { existsSync, readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';

const ROOT = resolve(import.meta.dir, '..');
const CANONICAL = resolve(ROOT, '../aniseekr-atlas-api/data/localization/source-registry.json');
const COPY = resolve(ROOT, 'libs/i18n/data/source-registry.json');

if (!existsSync(CANONICAL)) {
  console.error(
    `canonical registry not found at ${CANONICAL} (clone aniseekr-atlas-api next to this repo)`
  );
  process.exit(process.argv.includes('--check') ? 0 : 1);
}
const canonical = readFileSync(CANONICAL, 'utf8');
const current = existsSync(COPY) ? readFileSync(COPY, 'utf8') : '';
if (process.argv.includes('--check')) {
  if (canonical !== current) {
    console.error(
      'libs/i18n/data/source-registry.json is out of date: run scripts/sync-source-registry.ts'
    );
    process.exit(1);
  }
  console.log('source registry in sync');
} else {
  writeFileSync(COPY, canonical);
  console.log(`copied registry v${JSON.parse(canonical).version}`);
}
