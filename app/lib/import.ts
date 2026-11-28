// Pure helpers that turn one row of an HR spreadsheet into the values the employee API expects.
// They accept what Excel typically writes in a UK or Pakistan locale (day-first dates, "Full-time",
// "9:00", office names) and refuse anything ambiguous with a message HR can act on.
import { blankDays, InputError, requireValue, validDate, type Day } from './core';

export const importRowLimit = 500;

const weekdays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** YYYY-MM-DD, or day-first D/M/YYYY with "/", "-" or "." separators (UK and Pakistan convention). */
export function importDate(value: string, label = 'date'): string {
  const v = value.trim();
  if (!v) return '';
  let iso = '';
  const ymd = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmy = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (ymd) iso = `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
  else if (dmy) iso = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  requireValue(
    !!iso && validDate(iso),
    `Enter the ${label} as DD/MM/YYYY or YYYY-MM-DD (got "${v}").`,
  );
  return iso;
}

/** 9:00, 09:00, 09:00:00, 9.00 or 9:00 AM / 5:30 pm -> HH:MM. */
export function importTime(value: string, label: string): string {
  const v = value.trim().toLowerCase();
  const m = v.match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?\s*(am|pm)?$/);
  requireValue(!!m, `Enter the ${label} as HH:MM, for example 09:00 (got "${value.trim()}").`);
  let h = Number(m![1]);
  const min = Number(m![2]);
  if (m![3]) {
    requireValue(h >= 1 && h <= 12, `Enter a valid ${label} (got "${value.trim()}").`);
    h = (h % 12) + (m![3] === 'pm' ? 12 : 0);
  }
  requireValue(h <= 23 && min <= 59, `Enter a valid ${label} (got "${value.trim()}").`);
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** "Mon-Fri", "Mon,Wed,Fri", "Monday to Thursday", "Sat-Sun" -> sorted day numbers (0 = Sunday). */
export function importWorkDays(value: string): number[] {
  const v = value.trim().toLowerCase();
  requireValue(!!v, 'Enter the working days, for example Mon-Fri.');
  const day = (s: string) => {
    const i = weekdays.indexOf(s.trim().slice(0, 3));
    requireValue(i >= 0, `Unrecognised day "${s.trim()}". Use Mon, Tue, Wed, Thu, Fri, Sat, Sun.`);
    return i;
  };
  const out = new Set<number>();
  for (const part of v.split(/[,;/&]|\band\b/).filter((p) => p.trim())) {
    const range = part.split(/\s*(?:-|–|\bto\b)\s*/).filter(Boolean);
    requireValue(range.length <= 2, `Unrecognised working days "${value.trim()}".`);
    if (range.length === 1) out.add(day(range[0]));
    else {
      const a = day(range[0]),
        b = day(range[1]);
      for (let i = a; ; i = (i + 1) % 7) {
        out.add(i);
        if (i === b) break;
      }
    }
  }
  return [...out].sort((a, b) => a - b);
}

export function importEmploymentType(value: string): string {
  const v = value
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-');
  if (!v) return '';
  const known: Record<string, string> = {
    'full-time': 'full-time',
    fulltime: 'full-time',
    ft: 'full-time',
    'part-time': 'part-time',
    parttime: 'part-time',
    pt: 'part-time',
    temporary: 'temporary',
    temp: 'temporary',
    contractor: 'contractor',
    contract: 'contractor',
  };
  requireValue(
    !!known[v],
    `Employment type must be full-time, part-time, temporary or contractor (got "${value.trim()}").`,
  );
  return known[v];
}

/** Roles an import may grant. System administrator access is never imported. */
export function importRole(value: string): 'employee' | 'manager' | 'hr_admin' {
  const v = value.trim().toLowerCase();
  if (!v || v === 'employee' || v === 'staff') return 'employee';
  if (v === 'manager' || v === 'line manager') return 'manager';
  if (v === 'hr' || v === 'hr admin' || v === 'hr_admin' || v === 'office hr') return 'hr_admin';
  throw new InputError(`Role must be employee, manager or HR (got "${value.trim()}").`);
}

export function importNumber(value: string, label: string, max: number): number | null {
  const v = value
    .trim()
    .replace(/,/g, '.')
    .replace(/\s*(h|hrs|hours|days|mins|minutes)$/i, '');
  if (!v) return null;
  const n = Number(v);
  requireValue(
    Number.isFinite(n) && n >= 0 && n <= max,
    `Enter ${label} as a number from 0 to ${max} (got "${value.trim()}").`,
  );
  return n;
}

const arrangements: Record<string, string> = {
  office: 'office',
  'in office': 'office',
  remote: 'remote',
  home: 'remote',
  'work from home': 'remote',
  hybrid: 'hybrid',
  'client site': 'client-site',
  'client-site': 'client-site',
  site: 'client-site',
};

/** Builds a seven-day week from the schedule columns, or null when the row has no schedule. */
export function importSchedule(row: Record<string, string>): Day[] | null {
  const cols = ['workDays', 'startTime', 'finishTime', 'breakMinutes', 'workArrangement'];
  if (!cols.some((c) => (row[c] || '').trim())) return null;
  requireValue(
    !!(row.workDays || '').trim() &&
      !!(row.startTime || '').trim() &&
      !!(row.finishTime || '').trim(),
    'To import a schedule, fill in workDays, startTime and finishTime.',
  );
  const days = importWorkDays(row.workDays),
    start = importTime(row.startTime, 'start time'),
    finish = importTime(row.finishTime, 'finish time'),
    breakMinutes = importNumber(row.breakMinutes || '', 'the unpaid break in minutes', 720) ?? 0,
    arrangement = arrangements[(row.workArrangement || 'office').trim().toLowerCase()];
  requireValue(
    !!arrangement,
    `Work arrangement must be office, remote, hybrid or client site (got "${row.workArrangement}").`,
  );
  requireValue(Number.isInteger(breakMinutes), 'Enter the unpaid break in whole minutes.');
  requireValue(start !== finish, 'The start and finish times must differ.');
  const overnight = finish < start,
    [sh, sm] = start.split(':').map(Number),
    [fh, fm] = finish.split(':').map(Number),
    length = (fh * 60 + fm - (sh * 60 + sm) + (overnight ? 1440 : 0)) % 1440;
  requireValue(breakMinutes < length, 'The unpaid break must be shorter than the working day.');
  return blankDays.map((d) =>
    days.includes(d.day)
      ? {
          day: d.day,
          working: true,
          start,
          finish,
          overnight,
          breakMinutes,
          paidBreak: breakMinutes ? false : null,
          arrangement,
        }
      : { ...d },
  );
}

/** Short label such as "Mon–Fri 09:00–17:30" for previews and the schedule name. */
export function scheduleLabel(days: Day[]): string {
  const on = days.filter((d) => d.working);
  if (!on.length) return 'No working days';
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const ids = on.map((d) => d.day),
    consecutive = ids.every((d, i) => i === 0 || d === ids[i - 1] + 1);
  const dayText =
    consecutive && ids.length > 2
      ? `${names[ids[0]]}–${names[ids[ids.length - 1]]}`
      : ids.map((d) => names[d]).join(', ');
  return `${dayText} ${on[0].start}–${on[0].finish}`;
}
