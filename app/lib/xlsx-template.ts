// Builds the whole-company staff import template as a real Excel workbook (.xlsx), with no
// third-party code. The first sheet, "Employees", is the one the import reads: it holds only the
// column headings, with drop-down lists, input hints and cell formats on rows 2 to 501. The worked
// example lives on its own sheet so it can never be imported by accident.
import { importColumns } from './core';
import { importRowLimit } from './import';

type Named = { code: string; name: string; active?: boolean };
export type TemplateLists = { offices: (Named & { timezone?: string })[]; departments: Named[] };

type Hint = {
  required?: boolean;
  width: number;
  style?: 'text' | 'date' | 'time';
  help: string;
  example: [string | number, string | number];
  /** Drop-down column on the hidden Lists sheet, or a numeric / date range check. */
  check?:
    | { list: string; strict: boolean }
    | { type: 'decimal' | 'whole'; max: number }
    | { type: 'date' }
    | { type: 'time' };
};

// One entry per import column, in the order of importColumns.
const hints: Record<(typeof importColumns)[number], Hint> = {
  id: {
    required: true,
    width: 12,
    style: 'text',
    help: 'Employee number or staff ID. Must be unique.',
    example: ['E-1001', 'E-1002'],
  },
  name: { required: true, width: 24, help: 'Full name.', example: ['Sara Khan', 'Tom Reed'] },
  email: {
    required: true,
    width: 30,
    help: 'Work email address. Must be unique. This is the address they sign in with.',
    example: ['sara.khan@hmf.example', 'tom.reed@hmf.example'],
  },
  office: {
    required: true,
    width: 18,
    help: 'Choose the office from the list.',
    example: ['', ''],
    check: { list: 'office', strict: true },
  },
  department: {
    required: true,
    width: 18,
    help: 'Choose the department from the list.',
    example: ['', ''],
    check: { list: 'department', strict: true },
  },
  jobTitle: { width: 22, help: 'Job title.', example: ['Project Manager', 'Site Engineer'] },
  managerId: {
    width: 12,
    style: 'text',
    help: 'Optional. The manager’s employee ID. You can use managerEmail instead.',
    example: ['', ''],
  },
  employmentType: {
    width: 15,
    help: 'Choose full-time, part-time, temporary or contractor.',
    example: ['full-time', 'full-time'],
    check: { list: 'employmentType', strict: true },
  },
  startDate: {
    width: 13,
    style: 'date',
    help: 'Employment start date, day first: DD/MM/YYYY.',
    example: ['01/09/2021', '15/01/2024'],
    check: { type: 'date' },
  },
  weeklyHours: {
    width: 12,
    help: 'Contracted hours per week, for example 37.5. Leave empty to work it out from the schedule.',
    example: [37.5, 37.5],
    check: { type: 'decimal', max: 168 },
  },
  timezone: {
    width: 16,
    help: 'Optional. Leave empty to use the office time zone.',
    example: ['', ''],
    check: { list: 'timezone', strict: false },
  },
  role: {
    width: 11,
    help: 'employee, manager or HR. Leave empty for employee. Only a system administrator can import manager or HR access.',
    example: ['manager', 'employee'],
    check: { list: 'role', strict: true },
  },
  managerEmail: {
    width: 30,
    help: 'Optional. The manager’s work email. The manager can be a new row in this same file, with role manager.',
    example: ['', 'sara.khan@hmf.example'],
  },
  telephone: {
    width: 16,
    style: 'text',
    help: 'Optional work telephone number.',
    example: ['', ''],
  },
  holidayAllowance: {
    width: 16,
    help: 'Holiday allowance for this leave year, in days. Enter 0 if none.',
    example: [28, 28],
    check: { type: 'decimal', max: 1000 },
  },
  carriedForward: {
    width: 15,
    help: 'Days carried forward from last year. Enter 0 if none.',
    example: [0, 2],
    check: { type: 'decimal', max: 1000 },
  },
  workDays: {
    width: 14,
    help: 'Optional schedule. Working days, for example Mon-Fri or Mon,Wed,Fri.',
    example: ['Mon-Fri', 'Mon-Fri'],
    check: { list: 'workDays', strict: false },
  },
  startTime: {
    width: 10,
    style: 'time',
    help: 'Schedule start time, 24-hour HH:MM, for example 09:00.',
    example: ['09:00', '08:30'],
    check: { type: 'time' },
  },
  finishTime: {
    width: 10,
    style: 'time',
    help: 'Schedule finish time, 24-hour HH:MM, for example 17:30.',
    example: ['17:30', '17:00'],
    check: { type: 'time' },
  },
  breakMinutes: {
    width: 12,
    help: 'Unpaid break in whole minutes, for example 30. Enter 0 if none.',
    example: [30, 30],
    check: { type: 'whole', max: 720 },
  },
  workArrangement: {
    width: 16,
    help: 'office, remote, hybrid or client site. Leave empty for office.',
    example: ['office', 'hybrid'],
    check: { list: 'workArrangement', strict: true },
  },
};

const xml = (s: string) =>
  s
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const column = (i: number): string =>
  (i >= 26 ? column(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const rns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// Style indexes in styles.xml (cellXfs).
const S = { header: 1, text: 2, date: 3, time: 4, wrap: 5, title: 6 } as const;

type Cell = string | number | { v: string | number; s?: number };
function cellXml(ref: string, cell: Cell) {
  const { v, s } = typeof cell === 'object' ? cell : { v: cell, s: undefined };
  const style = s ? ` s="${s}"` : '';
  if (v === '') return s ? `<c r="${ref}"${style}/>` : '';
  if (typeof v === 'number') return `<c r="${ref}"${style}><v>${v}</v></c>`;
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
}
function rowsXml(rows: Cell[][], height?: (r: number) => number | undefined) {
  return rows
    .map((row, r) => {
      const ht = height?.(r);
      return `<row r="${r + 1}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${row
        .map((c, i) => cellXml(column(i) + (r + 1), c))
        .join('')}</row>`;
    })
    .join('');
}
const colsXml = (widths: { width: number; style?: number }[]) =>
  `<cols>${widths
    .map(
      (c, i) =>
        `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"${c.style ? ` style="${c.style}"` : ''}/>`,
    )
    .join('')}</cols>`;
const frozenHeader = (selected: boolean) =>
  `<sheetViews><sheetView workbookViewId="0"${selected ? ' tabSelected="1"' : ''}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>`;

/** Serial number for DD/MM/YYYY, as Excel stores dates. */
const dateSerial = (dmy: string) => {
  const [d, m, y] = dmy.split('/').map(Number);
  return (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000;
};
const timeSerial = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return (h * 60 + m) / 1440;
};

/** The parts of the template workbook, keyed by their path inside the .xlsx archive. */
export function templateParts(lists: TemplateLists): Record<string, string> {
  const offices = lists.offices.filter((o) => o.active !== false);
  const departments = lists.departments.filter((d) => d.active !== false);
  const timezones = [...new Set(offices.map((o) => o.timezone || '').filter(Boolean))];
  const listValues: Record<string, string[]> = {
    office: offices.map((o) => o.name),
    department: departments.map((d) => d.name),
    employmentType: ['full-time', 'part-time', 'temporary', 'contractor'],
    role: ['employee', 'manager', 'HR'],
    workArrangement: ['office', 'remote', 'hybrid', 'client site'],
    workDays: ['Mon-Fri', 'Mon-Thu', 'Sun-Thu', 'Mon-Sat', 'Sat-Sun'],
    timezone: timezones,
  };
  const listNames = Object.keys(listValues);
  const lastRow = importRowLimit + 1;

  // Employees: the sheet that is imported. Headings only; formats and checks on rows 2-501.
  const validations = importColumns
    .map((name, i) => {
      const h = hints[name],
        sqref = `${column(i)}2:${column(i)}${lastRow}`,
        prompt = `promptTitle="${xml(name.slice(0, 32))}" prompt="${xml(
          ((h.required ? 'Required. ' : '') + h.help).slice(0, 255),
        )}" showInputMessage="1"`;
      const c = h.check;
      if (!c) return `<dataValidation allowBlank="1" ${prompt} sqref="${sqref}"/>`;
      if ('list' in c) {
        const at = listNames.indexOf(c.list),
          n = Math.max(1, listValues[c.list].length);
        const error = c.strict
          ? ` showErrorMessage="1" errorTitle="${xml(name)}" error="${xml(h.help.slice(0, 225))}"`
          : '';
        return `<dataValidation type="list" allowBlank="1" ${prompt}${error} sqref="${sqref}"><formula1>Lists!$${column(at)}$2:$${column(at)}$${n + 1}</formula1></dataValidation>`;
      }
      const [type, min, max] =
        c.type === 'date'
          ? ['date', '1', '2958465']
          : c.type === 'time'
            ? ['time', '0', '0.999305555555556']
            : [c.type, '0', String(c.max)];
      return `<dataValidation type="${type}" operator="between" allowBlank="1" ${prompt} showErrorMessage="1" errorTitle="${xml(name)}" error="${xml(h.help.slice(0, 225))}" sqref="${sqref}"><formula1>${min}</formula1><formula2>${max}</formula2></dataValidation>`;
    })
    .join('');
  const styleOf = (h: Hint) =>
    h.style === 'text' ? S.text : h.style === 'date' ? S.date : h.style === 'time' ? S.time : 0;
  const employees =
    head +
    `<worksheet xmlns="${ns}" xmlns:r="${rns}">${frozenHeader(true)}<sheetFormatPr defaultRowHeight="15"/>${colsXml(
      importColumns.map((n) => ({ width: hints[n].width, style: styleOf(hints[n]) })),
    )}<sheetData>${rowsXml([importColumns.map((n) => ({ v: n, s: S.header }))])}</sheetData>` +
    `<dataValidations count="${importColumns.length}">${validations}</dataValidations>` +
    `<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;

  // Example: two worked rows laid out exactly like Employees (a manager and their report).
  const exampleValue = (name: (typeof importColumns)[number], r: 0 | 1): Cell => {
    const h = hints[name];
    let v: string | number = h.example[r];
    if (name === 'office') v = offices[0]?.name || '';
    if (name === 'department') v = departments[0]?.name || '';
    if (v === '' || typeof v === 'number') return h.style ? { v, s: styleOf(h) } : v;
    if (h.style === 'date') return { v: dateSerial(v), s: S.date };
    if (h.style === 'time') return { v: timeSerial(v), s: S.time };
    return h.style ? { v, s: styleOf(h) } : v;
  };
  const example =
    head +
    `<worksheet xmlns="${ns}" xmlns:r="${rns}">${frozenHeader(false)}<sheetFormatPr defaultRowHeight="15"/>${colsXml(
      importColumns.map((n) => ({ width: hints[n].width })),
    )}<sheetData>${rowsXml([
      importColumns.map((n) => ({ v: n, s: S.header })),
      importColumns.map((n) => exampleValue(n, 0)),
      importColumns.map((n) => exampleValue(n, 1)),
    ])}</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;

  // Guide: one row per column.
  const guideRows: Cell[][] = [
    [{ v: 'How to fill in the HMF employee import', s: S.title }],
    [
      {
        v: `Enter one employee per row on the Employees sheet, up to ${importRowLimit} at a time, and upload the workbook as .xlsx. Imports add new people only; existing employees are never changed. Do not rename or reorder the column headings. The Example sheet shows two filled-in rows and is not imported.`,
        s: S.wrap,
      },
    ],
    [],
    ['Column', 'Required', 'What to enter'].map((v) => ({ v, s: S.header })),
    ...importColumns.map((n) => [
      n,
      hints[n].required ? 'Yes' : '',
      { v: hints[n].help, s: S.wrap },
    ]),
  ];
  const guide =
    head +
    `<worksheet xmlns="${ns}" xmlns:r="${rns}"><sheetViews><sheetView workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/>${colsXml(
      [{ width: 18 }, { width: 10 }, { width: 62 }],
    )}<sheetData>${rowsXml(guideRows, (r) => (r === 1 ? 48 : undefined))}</sheetData><mergeCells count="1"><mergeCell ref="A2:C2"/></mergeCells><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;

  // Lists: the hidden source of every drop-down.
  const depth = Math.max(...listNames.map((k) => listValues[k].length));
  const listRows: Cell[][] = [listNames];
  for (let r = 0; r < depth; r++) listRows.push(listNames.map((k) => listValues[k][r] ?? ''));
  const listSheet =
    head +
    `<worksheet xmlns="${ns}" xmlns:r="${rns}"><sheetData>${rowsXml(listRows)}</sheetData></worksheet>`;

  const sheets = [
    { name: 'Employees', body: employees },
    { name: 'Example', body: example },
    { name: 'Guide', body: guide },
    { name: 'Lists', body: listSheet, hidden: true },
  ];
  const parts: Record<string, string> = {
    '[Content_Types].xml':
      head +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets
        .map(
          (_, i) =>
            `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
        )
        .join('')}</Types>`,
    '_rels/.rels':
      head +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rns}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml':
      head +
      `<workbook xmlns="${ns}" xmlns:r="${rns}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheets
        .map(
          (s, i) =>
            `<sheet name="${s.name}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`,
        )
        .join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':
      head +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
        .map(
          (_, i) =>
            `<Relationship Id="rId${i + 1}" Type="${rns}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
        )
        .join(
          '',
        )}<Relationship Id="rId${sheets.length + 1}" Type="${rns}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml':
      head +
      `<styleSheet xmlns="${ns}"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="hh:mm"/></numFmts>` +
      `<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="14"/><name val="Calibri"/><family val="2"/></font></fonts>` +
      `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDDE7F0"/><bgColor indexed="64"/></patternFill></fill></fills>` +
      `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="7"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
      `<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
      `<xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
      `<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
      `<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>` +
      `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>` +
      `<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
  };
  sheets.forEach((s, i) => (parts[`xl/worksheets/sheet${i + 1}.xml`] = s.body));
  return parts;
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (data: Uint8Array) => {
  let c = 0xffffffff;
  for (const byte of data) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** Packs files into an uncompressed ZIP archive. */
export function zipStored(files: Record<string, string>): Uint8Array {
  const encoder = new TextEncoder(),
    chunks: Uint8Array[] = [],
    central: Uint8Array[] = [];
  let offset = 0;
  const header = (size: number) => {
    const b = new Uint8Array(size);
    return { b, v: new DataView(b.buffer) };
  };
  for (const [path, text] of Object.entries(files)) {
    const name = encoder.encode(path),
      data = encoder.encode(text),
      crc = crc32(data);
    const local = header(30);
    local.v.setUint32(0, 0x04034b50, true);
    local.v.setUint16(4, 20, true);
    local.v.setUint16(6, 0x0800, true); // UTF-8 names
    local.v.setUint16(12, 0x21, true); // 1980-01-01, a fixed date keeps the file reproducible
    local.v.setUint32(14, crc, true);
    local.v.setUint32(18, data.length, true);
    local.v.setUint32(22, data.length, true);
    local.v.setUint16(26, name.length, true);
    const entry = header(46);
    entry.v.setUint32(0, 0x02014b50, true);
    entry.v.setUint16(4, 20, true);
    entry.v.setUint16(6, 20, true);
    entry.v.setUint16(8, 0x0800, true);
    entry.v.setUint16(14, 0x21, true);
    entry.v.setUint32(16, crc, true);
    entry.v.setUint32(20, data.length, true);
    entry.v.setUint32(24, data.length, true);
    entry.v.setUint16(28, name.length, true);
    entry.v.setUint32(42, offset, true);
    chunks.push(local.b, name, data);
    central.push(entry.b, name);
    offset += 30 + name.length + data.length;
  }
  const size = central.reduce((n, c) => n + c.length, 0),
    end = header(22),
    count = Object.keys(files).length;
  end.v.setUint32(0, 0x06054b50, true);
  end.v.setUint16(8, count, true);
  end.v.setUint16(10, count, true);
  end.v.setUint32(12, size, true);
  end.v.setUint32(16, offset, true);
  const all = [...chunks, ...central, end.b],
    out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

/** The import template as .xlsx bytes, with drop-downs for this company's offices and departments. */
export const importTemplateXlsx = (lists: TemplateLists) => zipStored(templateParts(lists));
