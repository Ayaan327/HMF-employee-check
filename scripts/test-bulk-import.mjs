// Integration: a whole-company spreadsheet (160 fictional people, managers in the same file,
// schedules, allowances) imports in one preview + confirm, and every value lands on the right person.
import assert from 'node:assert/strict';
import { wf, admin, portal, client, nonce } from './test-client.mjs';

const tag = 'B' + nonce, email = (i) => `${tag}.${i}@hmf.example`.toLowerCase();
const header = 'Employee ID,Full name,Work email,Office,Department,Job title,Role,Line manager email,Employment type,Start date,Weekly hours,Phone,Annual leave (days),Carried forward,Working days,Start time,Finish time,Unpaid break (minutes)';
const rows = [], expected = [];
for (let i = 0; i < 160; i++) {
  const office = i < 80 ? 'UK' : 'PK', base = office === 'UK' ? 0 : 80, local = i - base;
  const role = local < 8 ? 'Manager' : local === 8 ? 'HR' : '';
  const manager = local === 0 ? '' : local < 8 ? email(base) : email(base + 1 + (local % 7));
  const pk = office === 'PK', sat = pk && i % 3 === 0;
  const s = sat ? ['Mon-Sat', '9:00', '15:00', 30] : pk ? ['Mon-Fri', '09:00', '18:00', 60] : ['Mon-Fri', '09:00', '17:30', 30];
  const day = String((i % 28) + 1).padStart(2, '0');
  rows.push([`${tag}-${i}`, `Bulk Person ${i}`, email(i), office === 'UK' && i % 2 ? 'United Kingdom' : office, i % 2 ? 'Civil Engineering' : 'project management', 'Engineer', role, manager, i % 5 ? 'Full-time' : 'Part time', `${day}/03/2021`, '', '+44 1', office === 'UK' ? 25 : 20, i % 4, ...s].join(','));
  expected.push({ id: `${tag}-${i}`, office, department: i % 2 ? 'Civil Engineering' : 'Project Management', role, manager, type: i % 5 ? 'full-time' : 'part-time', start: `2021-03-${day}`, allowance: office === 'UK' ? 25 : 20, carried: i % 4, days: sat ? 6 : 5, from: s[1].padStart(5, '0'), to: s[2].padStart(5, '0'), brk: s[3] });
}
const csv = '﻿' + [header, ...rows].join('\r\n');
const preview = await wf(admin, 'importPreview', { csv });
assert.deepEqual(preview.errors, []);
assert.equal(preview.rows.length, 160);
const done = await wf(admin, 'importConfirm', { previewId: preview.previewId, reason: 'Automated bulk import' });
assert.deepEqual([done.count, done.schedules], [160, 160]);
const ids = Object.fromEntries(expected.map((e, i) => [email(i), e.id]));
for (const e of expected) {
  const p = (await wf(admin, 'profile', undefined, '&id=' + e.id)).person;
  const week = (await wf(admin, 'schedules', undefined, '&id=' + e.id + '&date=2026-11-25')).effective;
  const on = week.days.filter((d) => d.working);
  assert.deepEqual(
    [p.office, p.department, p.profile.managerId, p.profile.employmentType, p.profile.startDate, p.profile.holidayAllowance, p.profile.carriedForward, on.length, on[0].start, on[0].finish, on[0].breakMinutes, week.start_date],
    [e.office, e.department, e.manager ? ids[e.manager] : '', e.type, e.start, e.allowance, e.carried, e.days, e.from, e.to, e.brk, e.start],
    e.id,
  );
  assert.deepEqual(p.roles, ['employee', ...(e.role === 'Manager' ? ['manager'] : e.role === 'HR' ? ['hr_admin'] : [])], e.id);
  assert.equal(p.profile.weeklyMinutes, on.length * (Number(e.to.slice(0, 2)) * 60 + Number(e.to.slice(3)) - Number(e.from.slice(0, 2)) * 60 - Number(e.from.slice(3)) - e.brk), e.id);
}
// Re-importing the same people is refused; nothing is overwritten.
assert.equal((await wf(admin, 'importPreview', { csv })).errors.length, 160);
// Office HR without system access cannot grant roles or import into another office.
const hrRow = expected.find((e) => e.role === 'HR' && e.office === 'UK');
const hrPerson = (await wf(admin, 'profile', undefined, '&id=' + hrRow.id)).person;
await wf(admin, 'employee', { employee: { ...hrPerson, password: 'Bulk-Import-Password!' }, reason: 'Automated test login' });
const hr = client();
await portal(hr, 'login', { email: hrPerson.email, password: 'Bulk-Import-Password!' });
const small = 'id,name,email,office,department,role\r\n';
assert.match((await wf(hr, 'importPreview', { csv: small + `${tag}-x1,X,${tag}x1@hmf.example,UK,Management,Manager` })).errors[0].message, /system administrator/);
assert.match((await wf(hr, 'importPreview', { csv: small + `${tag}-x2,X,${tag}x2@hmf.example,PK,Management,` })).errors[0].message, /outside your access/);
// Mistakes are reported per row and block the whole file.
const bad = await wf(admin, 'importPreview', {
  csv: 'id,name,email,office,department,role,managerEmail,startDate\r\n' + [
    `${tag}-y1,A,${tag}y1@hmf.example,UK,Management,Manager,${tag}y2@hmf.example,`,
    `${tag}-y2,B,${tag}y2@hmf.example,UK,Management,Manager,${tag}y1@hmf.example,`,
    `${tag}-y3,C,${tag}y3@hmf.example,UK,Management,,${email(100)},`,
    `${tag}-y4,D,${tag}y4@hmf.example,UK,Management,,,31/02/2026`,
  ].join('\r\n'),
});
assert.equal(bad.previewId, null);
assert.deepEqual(bad.errors.map((e) => e.row), [2, 3, 4, 5]);
assert.match(bad.errors[0].message, /loop/);
assert.match(bad.errors[2].message, /not an active manager/);
assert.match(bad.errors[3].message, /DD\/MM\/YYYY/);
// The Excel template lists the offices the downloader may import into, and the departments.
const book = await wf(admin, 'templateXlsx'), hrBook = await wf(hr, 'templateXlsx');
assert.ok(book.startsWith('PK') && book.includes('<sheet name="Employees"') && book.includes('Civil Engineering'));
assert.ok(book.includes('>Pakistan<') && !hrBook.includes('>Pakistan<') && hrBook.includes('>United Kingdom<'));
console.log('PASS: 160-person spreadsheet with in-file managers, roles, schedules and allowances; per-field verification; no overwrites; HR limits; per-row errors; Excel template');
