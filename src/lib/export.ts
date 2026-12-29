import 'server-only';

export type Cell = string | number | null | undefined;

/** "2026-11-13 14:05" in Lagos time, for spreadsheets and payment lists. */
export function lagosStamp(d?: Date | string | null) {
  if (!d) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** Spreadsheet apps run cells starting with = + - @ as formulas: prefix them so they stay text. */
const defuse = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);

export function toCsv(rows: Cell[][]) {
  const cell = (v: Cell) => {
    if (v == null) return '';
    const s = typeof v === 'number' ? String(v) : defuse(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  // BOM so Excel reads it as UTF-8 (names with accents).
  return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

/** "2026-10-01" as the start (or end) of that day in Lagos; undefined when it is not a date. */
export function lagosDay(d?: string, end = false) {
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return undefined;
  const t = new Date(`${d}T00:00:00+01:00`);
  if (Number.isNaN(t.getTime())) return undefined;
  return end ? new Date(t.getTime() + 24 * 3600_000 - 1) : t;
}
