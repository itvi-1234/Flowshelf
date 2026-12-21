// The time of the schedule trigger. GitHub reads it as POSIX cron, in UTC.
// https://docs.github.com/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const FIELDS: ReadonlyArray<{ name: string; min: number; max: number; words?: readonly string[] }> = [
  { name: 'minute', min: 0, max: 59 }, { name: 'hour', min: 0, max: 23 }, { name: 'day of the month', min: 1, max: 31 },
  { name: 'month', min: 1, max: 12, words: MONTHS }, { name: 'day of the week', min: 0, max: 6, words: DAYS },
];

// The numbers one field stands for, or null when it cannot be read.
function numbers(text: string, f: (typeof FIELDS)[number]): number[] | null {
  const out = new Set<number>(), read = (x: string): number => {
    const word = f.words?.indexOf(x.toUpperCase()) ?? -1;
    return word >= 0 ? word + f.min : /^\d{1,2}$/.test(x) ? Number(x) : -1;
  };
  for (const part of text.split(',')) {
    const m = /^(\*|\w+(?:-\w+)?)(?:\/(\d{1,2}))?$/.exec(part);
    if (!m) return null;
    const [a, b] = m[1] === '*' ? [f.min, f.max] : m[1]!.split('-').map(read), by = m[2] === undefined ? 1 : Number(m[2]);
    const from = a!, to = b ?? (m[2] === undefined ? from : f.max);
    if (from < f.min || to > f.max || to < from || by < 1) return null;
    for (let n = from; n <= to; n += by) out.add(n);
  }
  return [...out].sort((x, y) => x - y);
}

// What is wrong with the text, or ''. soft: GitHub takes the file, but does not run it like this.
export function cronIssue(cron: string): { text: string; soft: boolean } {
  const parts = cron.trim().split(/\s+/), bad = (text: string): { text: string; soft: boolean } => ({ text, soft: false });
  if (parts.length !== 5) return bad('Time: write 5 parts: minute, hour, day of the month, month, day of the week. For example 17 3 * * 1.');
  const read = parts.map((x, i) => numbers(x, FIELDS[i]!)), at = read.indexOf(null);
  if (at >= 0) return bad('Time: GitHub cannot read the ' + FIELDS[at]!.name + ', "' + parts[at]!.slice(0, 30) + '". It goes from ' + FIELDS[at]!.min + ' to ' + FIELDS[at]!.max + '.');
  const min = read[0]!, next = read[1]!.length > 1 ? [min[0]! + 60] : [];
  if (min.concat(next).some((n, i, all) => i > 0 && n - all[i - 1]! < 5)) return { text: 'Time: GitHub runs a schedule at most once every 5 minutes.', soft: true };
  return { text: '', soft: false };
}
