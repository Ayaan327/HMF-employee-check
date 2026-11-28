// Minimal, dependency-free reader for the first worksheet of an Excel .xlsx file.
// It turns the sheet into CSV text so the existing import validation applies unchanged.
// Dates and times stored by Excel as serial numbers are written as YYYY-MM-DD and HH:MM.

const u16 = (b: Uint8Array, o: number) => b[o] | (b[o + 1] << 8);
const u32 = (b: Uint8Array, o: number) => (u16(b, o) | (u16(b, o + 2) << 16)) >>> 0;

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Reads the named entries of a ZIP archive (stored or deflated). */
export async function unzip(buffer: ArrayBuffer, wanted: (name: string) => boolean) {
  const b = new Uint8Array(buffer),
    files = new Map<string, string>();
  let end = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--)
    if (u32(b, i) === 0x06054b50) {
      end = i;
      break;
    }
  if (end < 0) throw new Error('This file is not a valid .xlsx workbook.');
  let p = u32(b, end + 16);
  const count = u16(b, end + 10),
    decoder = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (u32(b, p) !== 0x02014b50) throw new Error('This .xlsx file is damaged.');
    const method = u16(b, p + 10),
      size = u32(b, p + 20),
      nameLen = u16(b, p + 28),
      local = u32(b, p + 42),
      name = decoder.decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + u16(b, p + 30) + u16(b, p + 32);
    if (!wanted(name)) continue;
    const start = local + 30 + u16(b, local + 26) + u16(b, local + 28),
      raw = b.subarray(start, start + size);
    if (method !== 0 && method !== 8)
      throw new Error('This .xlsx file uses unsupported compression.');
    files.set(name, decoder.decode(method === 8 ? await inflate(raw) : raw));
  }
  return files;
}

const entity = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k[0] === '#')
      return String.fromCodePoint(
        k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10),
      );
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[k]!;
  });
const attr = (tag: string, name: string) =>
  tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];
const texts = (xml: string) =>
  [...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)]
    .map((m) => entity(m[1]))
    .join('');

const builtInDate = new Set([14, 15, 16, 17, 22, 27, 30, 36, 50, 57]);
const builtInTime = new Set([18, 19, 20, 21, 45, 46, 47]);

function formatKinds(styles: string | undefined) {
  if (!styles) return [] as ('date' | 'time' | 'datetime' | null)[];
  const custom = new Map<number, string>();
  for (const m of styles.matchAll(/<(?:\w+:)?numFmt\b([^>]*)\/?>/g))
    custom.set(Number(attr(m[1], 'numFmtId')), entity(attr(m[1], 'formatCode') || ''));
  const xfs = styles.match(/<(?:\w+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:\w+:)?cellXfs>/)?.[1] || '';
  return [...xfs.matchAll(/<(?:\w+:)?xf\b([^>]*?)\/?>/g)].map((m) => {
    const id = Number(attr(m[1], 'numFmtId') || 0);
    const code = (custom.get(id) || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '').toLowerCase();
    const date = builtInDate.has(id) || /[dy]/.test(code);
    const time = builtInTime.has(id) || /h|s/.test(code);
    return date && time ? 'datetime' : date ? 'date' : time ? 'time' : null;
  });
}

function serialToText(serial: number, kind: 'date' | 'time' | 'datetime', date1904: boolean) {
  const ms = Math.round((serial + (date1904 ? 1462 : 0)) * 86400000) + Date.UTC(1899, 11, 30);
  const iso = new Date(ms).toISOString();
  if (kind === 'time') return iso.slice(11, 16);
  if (kind === 'datetime' && serial % 1) return iso.slice(0, 10) + ' ' + iso.slice(11, 16);
  return iso.slice(0, 10);
}

const columnIndex = (ref: string) =>
  [...(ref.match(/^[A-Z]+/)?.[0] || 'A')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

const csvCell = (v: string) => (/[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v);

/** Converts the first worksheet of an .xlsx workbook to CSV text. */
export async function xlsxToCsv(buffer: ArrayBuffer): Promise<string> {
  const files = await unzip(buffer, (n) =>
    /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/.test(
      n,
    ),
  );
  const workbook = files.get('xl/workbook.xml') || '';
  const firstSheet = workbook.match(/<(?:\w+:)?sheet\b([^>]*)\/?>/)?.[1] || '';
  const rid = attr(firstSheet, 'r:id');
  const rel = [
    ...(files.get('xl/_rels/workbook.xml.rels') || '').matchAll(/<Relationship\b([^>]*)\/?>/g),
  ]
    .map((m) => m[1])
    .find((r) => attr(r, 'Id') === rid);
  const target = rel
    ? attr(rel, 'Target')!.replace(/^\/?(xl\/)?/, 'xl/')
    : 'xl/worksheets/sheet1.xml';
  const sheet = files.get(target) || files.get('xl/worksheets/sheet1.xml');
  if (!sheet) throw new Error('No worksheet was found in this workbook.');
  const shared = [
    ...(files.get('xl/sharedStrings.xml') || '').matchAll(
      /<(?:\w+:)?si\b[^>]*>([\s\S]*?)<\/(?:\w+:)?si>/g,
    ),
  ].map((m) => texts(m[1]));
  const kinds = formatKinds(files.get('xl/styles.xml')),
    date1904 = /date1904="(1|true)"/.test(workbook);
  const rows: string[][] = [];
  for (const r of sheet.matchAll(/<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g)) {
    const row: string[] = [];
    let next = 0;
    for (const c of r[1].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = attr(c[1], 'r'),
        type = attr(c[1], 't') || 'n',
        style = Number(attr(c[1], 's') || 0),
        body = c[2] || '',
        v = entity(body.match(/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/)?.[1] || '');
      const col = ref ? columnIndex(ref) : next;
      next = col + 1;
      let value = '';
      if (type === 's') value = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') value = texts(body);
      else if (type === 'b') value = v === '1' ? 'TRUE' : 'FALSE';
      else if (type === 'str' || type === 'e') value = v;
      else if (v !== '') {
        const n = Number(v),
          kind = kinds[style];
        value =
          kind && Number.isFinite(n)
            ? serialToText(n, kind, date1904)
            : String(Number(n.toPrecision(12)));
      }
      while (row.length < col) row.push('');
      row[col] = value;
    }
    rows.push(row);
  }
  while (rows.length && rows[rows.length - 1].every((v) => !v.trim())) rows.pop();
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}
