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
const core = await import(coreUrl);
const imp = await import(load('import.ts', (s) => s.replace("from './core'", `from '${coreUrl}'`)));
const { xlsxToCsv } = await import(load('xlsx.ts'));

test('dates are read day first (UK and Pakistan) or ISO, and impossible dates are refused', () => {
  assert.equal(imp.importDate('30/09/2017'), '2017-09-30');
  assert.equal(imp.importDate('1/2/2024'), '2024-02-01');
  assert.equal(imp.importDate('01-02-2024'), '2024-02-01');
  assert.equal(imp.importDate('01.02.2024'), '2024-02-01');
  assert.equal(imp.importDate('2024-2-1'), '2024-02-01');
  assert.equal(imp.importDate(''), '');
  for (const bad of ['31/02/2024', '2024/31/12', '13-13-2020', 'next Monday', '09/30/2017'])
    assert.throws(() => imp.importDate(bad), /DD\/MM\/YYYY/);
});

test('times, working days, employment types, roles and numbers accept common spreadsheet spellings', () => {
  assert.equal(imp.importTime('9:00', 'x'), '09:00');
  assert.equal(imp.importTime('17:30:00', 'x'), '17:30');
  assert.equal(imp.importTime('5:30 pm', 'x'), '17:30');
  assert.equal(imp.importTime('12:15 AM', 'x'), '00:15');
  assert.equal(imp.importTime('9.15', 'x'), '09:15');
  assert.throws(() => imp.importTime('25:00', 'x'));
  assert.throws(() => imp.importTime('nine', 'x'));
  assert.deepEqual(imp.importWorkDays('Mon-Fri'), [1, 2, 3, 4, 5]);
  assert.deepEqual(imp.importWorkDays('Monday to Thursday'), [1, 2, 3, 4]);
  assert.deepEqual(imp.importWorkDays('Mon, Wed & Fri'), [1, 3, 5]);
  assert.deepEqual(imp.importWorkDays('Sat-Mon'), [0, 1, 6]);
  assert.throws(() => imp.importWorkDays('Funday'));
  assert.equal(imp.importEmploymentType('Full-time'), 'full-time');
  assert.equal(imp.importEmploymentType('Part time'), 'part-time');
  assert.equal(imp.importEmploymentType('Contract'), 'contractor');
  assert.throws(() => imp.importEmploymentType('Zero hours'));
  assert.equal(imp.importRole(''), 'employee');
  assert.equal(imp.importRole('Manager'), 'manager');
  assert.equal(imp.importRole('HR'), 'hr_admin');
  assert.throws(() => imp.importRole('System administrator'), /employee, manager or HR/);
  assert.equal(imp.importNumber('37.5', 'x', 168), 37.5);
  assert.equal(imp.importNumber('37,5 hours', 'x', 168), 37.5);
  assert.equal(imp.importNumber('', 'x', 168), null);
  assert.throws(() => imp.importNumber('-1', 'x', 168));
});

test('schedule columns build a valid week, including overnight shifts', () => {
  assert.equal(imp.importSchedule({ workDays: '', startTime: '' }), null);
  const week = imp.importSchedule({ workDays: 'Mon-Fri', startTime: '9:00', finishTime: '17:30', breakMinutes: '30' });
  assert.deepEqual(core.validateDays(week), week);
  assert.equal(core.weeklyMinutes(week), 2400);
  assert.equal(imp.scheduleLabel(week), 'Mon–Fri 09:00–17:30');
  const night = imp.importSchedule({ workDays: 'Mon,Tue', startTime: '22:00', finishTime: '06:00', breakMinutes: '0', workArrangement: 'Client site' });
  assert.equal(night[1].overnight, true);
  assert.equal(night[1].arrangement, 'client-site');
  assert.deepEqual(core.validateDays(night), night);
  assert.throws(() => imp.importSchedule({ workDays: 'Mon-Fri', startTime: '09:00' }), /workDays, startTime and finishTime/);
  assert.throws(() => imp.importSchedule({ workDays: 'Mon', startTime: '09:00', finishTime: '10:00', breakMinutes: '90' }), /shorter/);
});

test('import headers accept template names in any case, common HR headings and blank Excel columns', () => {
  const rows = core.parseCsv('﻿Employee ID,Full Name,Work Email,Office,Dept,Line Manager Email,Annual leave (days),Working days,Start time,Finish time,,\r\nA1,Ann Lee,ann@hmf.example,UK,Management,,25,Mon-Fri,09:00,17:30,,\r\n');
  assert.deepEqual(rows[0], { id: 'A1', name: 'Ann Lee', email: 'ann@hmf.example', office: 'UK', department: 'Management', managerEmail: '', holidayAllowance: '25', workDays: 'Mon-Fri', startTime: '09:00', finishTime: '17:30' });
  assert.throws(() => core.parseCsv('id,name,email,office,department,salary\r\nA,B,c@d.e,UK,Management,1'), /Unsupported columns: "salary"/);
  assert.throws(() => core.parseCsv('id,name,email,office,department,roles\r\nA,B,c@d.e,UK,Management,admin'), /Unsupported/);
  assert.throws(() => core.parseCsv('id,name,email,office\r\nA,B,c@d.e,UK'), /department/);
  const many = 'id,name,email,office,department\r\n' + Array.from({ length: 501 }, (_, i) => `E${i},N,e${i}@x.yz,UK,Management`).join('\r\n');
  assert.throws(() => core.parseCsv(many), /500/);
  assert.equal(core.parseCsv(many.split('\r\n').slice(0, 501).join('\r\n')).length, 500);
});

// Builds a small .xlsx (ZIP of XML parts) the way Excel stores one: shared strings, a date style
// and a time style, so the reader is tested without any third-party files.
async function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const n = Buffer.from(name), raw = Buffer.byteLength(text);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw, 22); local.writeUInt16LE(n.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(raw, 24); cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(offset, 42);
    parts.push(local, n, data); central.push(cd, n); offset += 30 + n.length + data.length;
  }
  const cdBuf = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10); end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(offset, 16);
  const all = Buffer.concat([...parts, cdBuf, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length);
}

test('Excel workbooks convert to CSV with dates, times, numbers and quoting intact', async () => {
  const book = await zip({
    'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Staff" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>id</t></si><si><t>name</t></si><si><t>startDate</t></si><si><t>startTime</t></si><si><t>weeklyHours</t></si><si><r><t>Smith, </t></r><r><t>Ann &amp; "Jo"</t></r></si></sst>',
    'xl/styles.xml': '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="DD/MM/YYYY"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="20"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c><c r="E1" t="s"><v>4</v></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>E-01</t></is></c><c r="B2" t="s"><v>5</v></c><c r="C2" s="1"><v>43008</v></c><c r="D2" s="2"><v>0.375</v></c><c r="E2"><v>37.499999999999993</v></c></row><row r="3"><c r="A3" t="inlineStr"><is><t>E-02</t></is></c><c r="E3"><v>40</v></c></row></sheetData></worksheet>',
  });
  assert.equal(await xlsxToCsv(book), 'id,name,startDate,startTime,weeklyHours\r\nE-01,"Smith, Ann & ""Jo""",2017-09-30,09:00,37.5\r\nE-02,,,,40');
  await assert.rejects(xlsxToCsv(new TextEncoder().encode('not a zip').buffer), /not a valid .xlsx/);
});

test('the Excel template imports as headings only, and its worked example passes the import checks', async () => {
  const tpl = await import(load('xlsx-template.ts', (s) => s.replace("from './core'", `from '${coreUrl}'`).replace("from './import'", `from '${load('import.ts', (x) => x.replace("from './core'", `from '${coreUrl}'`))}'`)));
  const lists = {
    offices: [{ code: 'UK', name: 'United Kingdom', timezone: 'Europe/London', active: true }, { code: 'PK', name: 'Pakistan', timezone: 'Asia/Karachi', active: true }, { code: 'X', name: 'Closed', active: false }],
    departments: [{ code: 'Engineering', name: 'Engineering', active: true }],
  };
  const bytes = tpl.importTemplateXlsx(lists);
  const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length);
  assert.equal(await xlsxToCsv(buffer), core.importColumns.join(','));
  const parts = tpl.templateParts(lists);
  assert.match(parts['xl/worksheets/sheet1.xml'], /<formula1>Lists!\$A\$2:\$A\$3<\/formula1>/);
  assert.doesNotMatch(parts['xl/worksheets/sheet4.xml'], /Closed/);
  assert.match(parts['xl/workbook.xml'], /name="Lists" sheetId="4" state="hidden"/);
  // Read the Example sheet as if it were the one imported.
  parts['xl/_rels/workbook.xml.rels'] = parts['xl/_rels/workbook.xml.rels'].replace('Id="rId1"', 'Id="rIdX"').replace('Id="rId2"', 'Id="rId1"');
  const example = tpl.zipStored(parts);
  const rows = core.parseCsv(await xlsxToCsv(example.buffer.slice(example.byteOffset, example.byteOffset + example.length)));
  assert.equal(rows.length, 2);
  assert.equal(rows[0].office, 'United Kingdom');
  assert.equal(imp.importDate(rows[0].startDate), '2021-09-01');
  assert.equal(imp.importRole(rows[0].role), 'manager');
  assert.equal(rows[1].managerEmail, rows[0].email);
  for (const r of rows) {
    assert.equal(imp.importSchedule(r).filter((d) => d.working).length, 5);
    imp.importEmploymentType(r.employmentType);
    assert.equal(imp.importNumber(r.holidayAllowance, 'x', 1000), 28);
  }
  assert.equal(rows[0].startTime, '09:00');
});
