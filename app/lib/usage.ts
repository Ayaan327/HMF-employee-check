// Trial usage summary for leadership: how many people used the app and how.
// Pure (no database) so it can be unit-tested. Counts only: no names, statuses or notes,
// so the report cannot be read as monitoring of any one employee.
import { dayInZone } from './core';

export type UsagePerson = { id: string; timezone: string; active: boolean };
type Request = { employeeId: string; createdAt: string; status: string; decidedAt: string | null };
export type UsageInput = {
  days: string[];
  people: UsagePerson[];
  // Timestamps are UTC ISO strings; they are counted on the employee's local date.
  signIns: { employeeId: string; occurredAt: string }[];
  // Attendance and check-in dates are already office-local dates.
  attendance: { employeeId: string; date: string; source: string }[];
  checkIns: { employeeId: string; date: string; checkedOut: boolean }[];
  // A manager decision is approved/declined. Cancelled requests are not counted as decided.
  leave: Request[];
  corrections: Request[];
};
export type UsageDay = {
  date: string;
  weekday: boolean;
  activePeople: number;
  signIns: number;
  attendance: number;
  checkIns: number;
  leaveRequests: number;
  corrections: number;
};
export type UsageSummary = {
  start: string;
  end: string;
  staff: number;
  usedApp: number;
  adoptionPercent: number;
  signIns: number;
  peopleSignedIn: number;
  attendanceSubmissions: number;
  attendanceBySelf: number;
  peopleSubmittingAttendance: number;
  checkIns: number;
  completedCheckIns: number;
  peopleCheckingIn: number;
  leaveRequests: number;
  leaveDecided: number;
  medianLeaveDecisionHours: number | null;
  corrections: number;
  correctionsDecided: number;
  averageActivePerWeekday: number;
  busiestDay: { date: string; activePeople: number } | null;
  daily: UsageDay[];
};

const round1 = (n: number) => Math.round(n * 10) / 10;
function median(values: number[]) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b),
    mid = Math.floor(s.length / 2);
  return round1(s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2);
}

export function summariseUsage(input: UsageInput): UsageSummary {
  const days = input.days,
    start = days[0],
    end = days[days.length - 1];
  const people = new Map(input.people.map((p) => [p.id, p]));
  const localDay = (id: string, iso: string) =>
    dayInZone(people.get(id)?.timezone || 'UTC', new Date(iso));
  const inRange = (date: string) => date >= start && date <= end;
  const known = <T extends { employeeId: string }>(rows: T[]) =>
    rows.filter((r) => people.has(r.employeeId));

  const signIns = known(input.signIns)
    .map((r) => ({ ...r, date: localDay(r.employeeId, r.occurredAt) }))
    .filter((r) => inRange(r.date));
  const attendance = known(input.attendance).filter((r) => inRange(r.date));
  const checkIns = known(input.checkIns).filter((r) => inRange(r.date));
  const leave = known(input.leave)
    .map((r) => ({ ...r, date: localDay(r.employeeId, r.createdAt) }))
    .filter((r) => inRange(r.date));
  const corrections = known(input.corrections)
    .map((r) => ({ ...r, date: localDay(r.employeeId, r.createdAt) }))
    .filter((r) => inRange(r.date));

  const daily = new Map<string, UsageDay & { who: Set<string> }>(
    days.map((date) => [
      date,
      {
        date,
        weekday: ![0, 6].includes(new Date(date + 'T12:00:00Z').getUTCDay()),
        activePeople: 0,
        signIns: 0,
        attendance: 0,
        checkIns: 0,
        leaveRequests: 0,
        corrections: 0,
        who: new Set<string>(),
      },
    ]),
  );
  const touch = (
    date: string,
    id: string,
    field: 'signIns' | 'attendance' | 'checkIns' | 'leaveRequests' | 'corrections',
  ) => {
    const day = daily.get(date);
    if (!day) return;
    day[field]++;
    day.who.add(id);
  };
  for (const r of signIns) touch(r.date, r.employeeId, 'signIns');
  for (const r of attendance) touch(r.date, r.employeeId, 'attendance');
  for (const r of checkIns) touch(r.date, r.employeeId, 'checkIns');
  for (const r of leave) touch(r.date, r.employeeId, 'leaveRequests');
  for (const r of corrections) touch(r.date, r.employeeId, 'corrections');

  const used = new Set<string>();
  const series: UsageDay[] = [];
  for (const day of daily.values()) {
    day.who.forEach((id) => used.add(id));
    const { who, ...rest } = day;
    series.push({ ...rest, activePeople: who.size });
  }
  const weekdays = series.filter((d) => d.weekday);
  const busiest = series.reduce<UsageDay | null>(
    (best, d) => (d.activePeople > (best?.activePeople ?? 0) ? d : best),
    null,
  );
  const staff = input.people.filter((p) => p.active).length;
  const decided = (r: Request) =>
    (r.status === 'approved' || r.status === 'declined') && !!r.decidedAt;
  const decidedHours = leave
    .filter(decided)
    .map((r) => (Date.parse(r.decidedAt as string) - Date.parse(r.createdAt)) / 3600000)
    .filter((h) => Number.isFinite(h) && h >= 0);
  const distinct = (rows: { employeeId: string }[]) => new Set(rows.map((r) => r.employeeId)).size;

  return {
    start,
    end,
    staff,
    usedApp: used.size,
    adoptionPercent: staff ? Math.round((used.size / staff) * 100) : 0,
    signIns: signIns.length,
    peopleSignedIn: distinct(signIns),
    attendanceSubmissions: attendance.length,
    attendanceBySelf: attendance.filter((r) => r.source === 'employee').length,
    peopleSubmittingAttendance: distinct(attendance),
    checkIns: checkIns.length,
    completedCheckIns: checkIns.filter((r) => r.checkedOut).length,
    peopleCheckingIn: distinct(checkIns),
    leaveRequests: leave.length,
    leaveDecided: leave.filter(decided).length,
    medianLeaveDecisionHours: median(decidedHours),
    corrections: corrections.length,
    correctionsDecided: corrections.filter(decided).length,
    averageActivePerWeekday: weekdays.length
      ? round1(weekdays.reduce((n, d) => n + d.activePeople, 0) / weekdays.length)
      : 0,
    busiestDay: busiest ? { date: busiest.date, activePeople: busiest.activePeople } : null,
    daily: series,
  };
}

export function usageCsvRows(s: UsageSummary): unknown[][] {
  return [
    ['HMF Attendance trial usage', `${s.start} to ${s.end}`],
    ['Active staff in scope', s.staff],
    ['People who used the app', s.usedApp],
    ['Adoption (%)', s.adoptionPercent],
    ['Sign-ins', s.signIns],
    ['People who signed in', s.peopleSignedIn],
    ['Attendance submissions', s.attendanceSubmissions],
    ['Attendance submitted by the employee', s.attendanceBySelf],
    ['People who submitted attendance', s.peopleSubmittingAttendance],
    ['Check-ins', s.checkIns],
    ['Check-ins with a check-out', s.completedCheckIns],
    ['People who checked in', s.peopleCheckingIn],
    ['Leave requests', s.leaveRequests],
    ['Leave requests decided', s.leaveDecided],
    ['Median hours to decide leave', s.medianLeaveDecisionHours ?? ''],
    ['Time corrections requested', s.corrections],
    ['Time corrections decided', s.correctionsDecided],
    ['Average active people per weekday', s.averageActivePerWeekday],
    ['Busiest day', s.busiestDay ? `${s.busiestDay.date} (${s.busiestDay.activePeople})` : ''],
    [],
    [
      'Date',
      'Weekday',
      'Active people',
      'Sign-ins',
      'Attendance submissions',
      'Check-ins',
      'Leave requests',
      'Time corrections',
    ],
    ...s.daily.map((d) => [
      d.date,
      d.weekday ? 'Yes' : 'No',
      d.activePeople,
      d.signIns,
      d.attendance,
      d.checkIns,
      d.leaveRequests,
      d.corrections,
    ]),
  ];
}
