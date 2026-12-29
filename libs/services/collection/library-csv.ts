// The whole anime list as one CSV file, for a spreadsheet or another tracker.
// Scores are on the ten-point scale the app shows; dates are local days.
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { LocalDB } from '../../db';

interface Row {
  anime_id: string;
  title: string | null;
  status: string;
  score: number | null;
  progress: number | null;
  total_episodes: number | null;
  started_at: number | null;
  completed_at: number | null;
  notes: string | null;
  rewatch_count: number | null;
  updated_at: number | null;
}

const COLUMNS = [
  'anilist_id',
  'app_id',
  'title',
  'status',
  'progress',
  'episodes',
  'score',
  'started',
  'completed',
  'rewatches',
  'updated',
  'notes',
] as const;

const day = (ms: number | null): string => {
  if (!ms) return '';
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
};

/** RFC 4180 quoting. Text that a spreadsheet would run as a formula gets a leading apostrophe. */
function cell(value: string | number | null): string {
  if (value === null || value === '') return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function libraryCsv(rows: readonly Row[]): string {
  const lines = rows.map((r) => {
    const anilist = /^[1-9]\d*$/.test(r.anime_id) ? r.anime_id : '';
    return [
      anilist,
      anilist ? '' : r.anime_id,
      r.title,
      r.status,
      r.progress ?? 0,
      r.total_episodes || null,
      r.score && r.score > 0 ? r.score / 10 : null,
      day(r.started_at),
      day(r.completed_at),
      r.rewatch_count || null,
      day(r.updated_at),
      r.notes,
    ]
      .map(cell)
      .join(',');
  });
  // The BOM makes Excel read the file as UTF-8.
  return `\uFEFF${[COLUMNS.join(','), ...lines].join('\r\n')}\r\n`;
}

/** Writes the list to a file and opens the share sheet. Resolves to the number of rows. */
export async function exportLibraryCsv(): Promise<number> {
  const db = await LocalDB.getDatabase();
  const rows = await db.getAllAsync<Row>(
    `SELECT anime_id, title, status, score, progress, total_episodes, started_at, completed_at,
            notes, rewatch_count, updated_at
       FROM user_anime ORDER BY updated_at DESC`
  );
  const file = new File(Paths.cache, `aniseekr-list-${day(Date.now())}.csv`);
  if (!file.exists) file.create({ intermediates: true });
  await file.write(libraryCsv(rows));
  await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', UTI: 'public.comma-separated-values-text' });
  return rows.length;
}
