import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
const load = (file, replace = (s) => s) => {
  const source = readFileSync(new URL('../app/lib/' + file, import.meta.url), 'utf8');
  const out = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  return 'data:text/javascript;base64,' + Buffer.from(replace(out)).toString('base64');
};
const coreUrl = load('core.ts');
const { summariseUsage, usageCsvRows } = await import(load('usage.ts', (s) => s.replace("from './core'", `from '${coreUrl}'`)));

// Mon 2026-11-30 .. Sun 2026-12-06
const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'];
const people = [
  { id: 'UK1', timezone: 'Europe/London', active: true },
  { id: 'PK1', timezone: 'Asia/Karachi', active: true },
  { id: 'UK2', timezone: 'Europe/London', active: true },
  { id: 'OLD', timezone: 'Europe/London', active: false },
];
const base = { days, people, signIns: [], attendance: [], checkIns: [], leave: [], corrections: [] };

test('counts people, activity and adoption against active staff only', () => {
  const s = summariseUsage({
    ...base,
    signIns: [
      { employeeId: 'UK1', occurredAt: '2026-11-30T08:00:00Z' },
      { employeeId: 'UK1', occurredAt: '2026-12-01T08:00:00Z' },
      { employeeId: 'PK1', occurredAt: '2026-12-01T04:00:00Z' },
      { employeeId: 'STRANGER', occurredAt: '2026-12-01T04:00:00Z' },
    ],
    attendance: [
      { employeeId: 'UK1', date: '2026-11-30', source: 'employee' },
      { employeeId: 'PK1', date: '2026-12-01', source: 'admin' },
      { employeeId: 'UK1', date: '2026-12-10', source: 'employee' },
    ],
    checkIns: [
      { employeeId: 'PK1', date: '2026-12-01', checkedOut: true },
      { employeeId: 'PK1', date: '2026-12-02', checkedOut: false },
    ],
  });
  assert.equal(s.staff, 3);
  assert.equal(s.usedApp, 2);
  assert.equal(s.adoptionPercent, 67);
  assert.equal(s.signIns, 3);
  assert.equal(s.peopleSignedIn, 2);
  assert.equal(s.attendanceSubmissions, 2);
  assert.equal(s.attendanceBySelf, 1);
  assert.equal(s.checkIns, 2);
  assert.equal(s.completedCheckIns, 1);
  assert.equal(s.peopleCheckingIn, 1);
  assert.deepEqual(s.busiestDay, { date: '2026-12-01', activePeople: 2 });
  // Weekdays: Mon 1, Tue 2, Wed 1, Thu 0, Fri 0 -> 0.8
  assert.equal(s.averageActivePerWeekday, 0.8);
  assert.equal(s.daily.length, 7);
  assert.equal(s.daily[5].weekday, false);
});

test('UTC timestamps count on the employee local date, and out-of-range ones are dropped', () => {
  const s = summariseUsage({
    ...base,
    signIns: [
      // 23:30 UTC on Sunday 29 Nov is 04:30 Monday 30 Nov in Karachi: inside the range.
      { employeeId: 'PK1', occurredAt: '2026-11-29T23:30:00Z' },
      // Same instant is still Sunday 29 Nov in London: outside the range.
      { employeeId: 'UK1', occurredAt: '2026-11-29T23:30:00Z' },
    ],
  });
  assert.equal(s.signIns, 1);
  assert.equal(s.daily[0].signIns, 1);
});

test('leave and correction decisions exclude cancellations; median decision time in hours', () => {
  const s = summariseUsage({
    ...base,
    leave: [
      { employeeId: 'UK1', createdAt: '2026-11-30T09:00:00Z', status: 'approved', decidedAt: '2026-11-30T11:00:00Z' },
      { employeeId: 'UK2', createdAt: '2026-12-01T09:00:00Z', status: 'declined', decidedAt: '2026-12-02T09:00:00Z' },
      { employeeId: 'UK2', createdAt: '2026-12-02T09:00:00Z', status: 'approved', decidedAt: '2026-12-02T13:00:00Z' },
      { employeeId: 'UK1', createdAt: '2026-12-03T09:00:00Z', status: 'cancelled', decidedAt: '2026-12-03T09:05:00Z' },
      { employeeId: 'UK1', createdAt: '2026-12-04T09:00:00Z', status: 'pending', decidedAt: null },
    ],
    corrections: [
      { employeeId: 'PK1', createdAt: '2026-12-01T06:00:00Z', status: 'approved', decidedAt: '2026-12-01T07:00:00Z' },
      { employeeId: 'PK1', createdAt: '2026-12-02T06:00:00Z', status: 'pending', decidedAt: null },
    ],
  });
  assert.equal(s.leaveRequests, 5);
  assert.equal(s.leaveDecided, 3);
  assert.equal(s.medianLeaveDecisionHours, 4);
  assert.equal(s.corrections, 2);
  assert.equal(s.correctionsDecided, 1);
});

test('empty period gives zeros and a CSV with no names', () => {
  const s = summariseUsage(base);
  assert.equal(s.usedApp, 0);
  assert.equal(s.busiestDay, null);
  assert.equal(s.medianLeaveDecisionHours, null);
  const rows = usageCsvRows(s);
  assert.deepEqual(rows[0], ['HMF Attendance trial usage', '2026-11-30 to 2026-12-06']);
  assert.equal(rows.length, 19 + 2 + 7);
  assert.ok(!JSON.stringify(rows).includes('UK1'));
});
