/** Local CSV parsing and keyed comparison. No DOM, network or platform-specific APIs. */
export const LIMITS = Object.freeze({
  bytes: 32 * 1024 * 1024,
  rows: 150_000,
  columns: 1_024,
  cells: 2_000_000,
  reportCells: 5_000_000,
  reportChars: 64 * 1024 * 1024,
});

const DELIMITERS = [',', ';', '\t', '|'];
const ENCODINGS = ['utf-8', 'utf-16le', 'utf-16be', 'windows-1251'];

export class CSVError extends Error {
  constructor(code, message, { line, column, ...details } = {}) {
    const location = line ? ' (line ' + line + (column ? ', column ' + column : '') + ')' : '';
    super(message + location);
    this.name = 'CSVError';
    this.code = code;
    this.line = line;
    this.column = column;
    this.details = details;
  }
}

function checkLimit(kind, size, line) {
  const limit = LIMITS[kind];
  if (size > limit) {
    throw new CSVError('LIMIT_EXCEEDED', 'Exceeded ' + kind + ' limit of ' + limit, { kind, limit, line });
  }
}

function checkDelimiter(delimiter) {
  if (!DELIMITERS.includes(delimiter)) {
    throw new CSVError('INVALID_DELIMITER', 'Choose a comma, semicolon, tab or pipe');
  }
}

function detectBOM(bytes) {
  const [a, b, c, d] = bytes;
  if ((a === 255 && b === 254 && c === 0 && d === 0) || (a === 0 && b === 0 && c === 254 && d === 255)) {
    throw new CSVError('INVALID_ENCODING', 'UTF-32 is unsupported. Save as UTF-8 CSV');
  }
  if (a === 255 && b === 254) return 'utf-16le';
  if (a === 254 && b === 255) return 'utf-16be';
  if (a === 239 && b === 187 && c === 191) return 'utf-8';
  return null;
}

// Without a BOM, look for aligned separators or line breaks with a zero high
// byte, including in predominantly Cyrillic text. A plain ASCII column name
// is another common case for a file exported from an empty worksheet.
function detectUTF16(bytes) {
  if (bytes.length % 2 !== 0) return null;
  const markers = [9, 10, 13, 44, 59, 124];
  const size = Math.min(bytes.length, 16_384);
  let le = 0;
  let be = 0;
  let asciiLE = 0;
  let asciiBE = 0;
  for (let i = 0; i < size; i += 2) {
    const a = bytes[i];
    const b = bytes[i + 1];
    if (b === 0 && markers.includes(a)) le++;
    if (a === 0 && markers.includes(b)) be++;
    if (b === 0 && a >= 32 && a < 127) asciiLE++;
    if (a === 0 && b >= 32 && b < 127) asciiBE++;
  }
  if ((le > 0 && !be) || (size >= 4 && asciiLE * 2 === size)) return 'utf-16le';
  if ((be > 0 && !le) || (size >= 4 && asciiBE * 2 === size)) return 'utf-16be';
  return null;
}

function decode(input, encoding) {
  if (encoding !== 'auto' && !ENCODINGS.includes(encoding)) {
    throw new CSVError('INVALID_ENCODING', 'Unsupported text encoding');
  }
  if (typeof input === 'string') {
    checkLimit('bytes', input.length);
    if (input.length > LIMITS.bytes / 3) checkLimit('bytes', new TextEncoder().encode(input).length);
    return { text: input.replace(/^\uFEFF/, ''), encoding: encoding === 'auto' ? 'utf-8' : encoding };
  }
  if (!(input instanceof ArrayBuffer || ArrayBuffer.isView(input))) {
    throw new CSVError('INVALID_ENCODING', 'Expected CSV text, an ArrayBuffer or a byte view');
  }
  const bytes =
    input instanceof ArrayBuffer
      ? new Uint8Array(input)
      : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  checkLimit('bytes', bytes.length);
  // Catch typical binary spreadsheet exports before applying encoding heuristics.
  const [a, b, c, d] = bytes;
  if (
    (a === 80 && b === 75 && c === 3 && d === 4) ||
    (a === 208 && b === 207 && c === 17 && d === 224) ||
    (a === 31 && b === 139)
  ) {
    throw new CSVError('BINARY_FILE', 'Export the worksheet as a plain CSV file first');
  }
  const bom = detectBOM(bytes);
  if (bom && encoding !== 'auto' && encoding !== bom) {
    throw new CSVError('INVALID_ENCODING', 'The selected encoding conflicts with the file BOM');
  }
  const chosen = encoding === 'auto' ? (bom ?? detectUTF16(bytes)) : encoding;
  const candidates = chosen ? [chosen] : ['utf-8', 'windows-1251'];
  for (const label of candidates) {
    try {
      const text = new TextDecoder(label, { fatal: true }).decode(bytes);
      return { text, encoding: label };
    } catch (error) {
      if (!(error instanceof TypeError || error instanceof RangeError)) throw error;
    }
  }
  throw new CSVError('INVALID_ENCODING', 'Cannot decode CSV with the selected encoding');
}

// Score delimiters by consistency with the header, ignoring quoted text. In
// particular, decimal commas in prices should not outvote a semicolon header.
function detectDelimiter(text, offset) {
  let counts = [0, 0, 0, 0];
  const sample = [];
  let quoted = false;
  let start = offset;
  for (let pos = offset; pos <= text.length && sample.length < 32; pos++) {
    const char = text[pos];
    if (char === '"') {
      if (quoted && text[pos + 1] === '"') pos++;
      else quoted = !quoted;
    } else if (!quoted && (char === '\r' || char === '\n' || char === undefined)) {
      if (pos > start) sample.push(counts);
      counts = [0, 0, 0, 0];
      start = pos + 1;
    } else if (!quoted) {
      if (char === ',') counts[0]++;
      else if (char === ';') counts[1]++;
      else if (char === '\t') counts[2]++;
      else if (char === '|') counts[3]++;
    }
  }
  const header = sample[0] ?? counts;
  let best = 0;
  let score = -1;
  for (let i = 0; i < header.length; i++) {
    if (!header[i]) continue;
    const matches = sample.filter((row) => row[i] === header[i]).length;
    const rank = matches + header[i] / (header[i] + 1);
    if (rank > score) {
      best = i;
      score = rank;
    }
  }
  return DELIMITERS[best];
}

function validateHeaders(headers, line) {
  const names = new Set();
  headers.forEach((name, index) => {
    if (!name) {
      throw new CSVError('EMPTY_HEADER', 'A column has no name', { line, column: index + 1 });
    }
    if (names.has(name)) {
      throw new CSVError('DUPLICATE_HEADER', 'Duplicate column name: ' + name, {
        line,
        column: index + 1,
        name,
      });
    }
    names.add(name);
  });
}

/**
 * Parse CSV into string arrays. Physical line numbers start at 1. Only truly
 * empty physical lines are skipped. A quoted empty cell is always retained.
 */
export function parseCSV(input, { delimiter = 'auto', encoding = 'auto' } = {}) {
  const decoded = decode(input, encoding);
  const { text } = decoded;
  if (text.includes('\0')) {
    throw new CSVError('BINARY_FILE', 'Unexpected NUL byte. Check the encoding or save as CSV');
  }
  const hint = /^sep=([,;\t|])(?:\r\n|\r|\n)/i.exec(text);
  const offset = hint ? hint[0].length : 0;
  if (delimiter === 'auto') delimiter = hint?.[1] ?? detectDelimiter(text, offset);
  checkDelimiter(delimiter);

  let headers;
  const rows = [];
  const lines = [];
  let line = hint ? 2 : 1;
  let pos = offset;
  function advanceLine() {
    if (text[pos] === '\r' && text[pos + 1] === '\n') pos++;
    pos++;
    line++;
  }
  function readCell(column) {
    if (text[pos] !== '"') {
      const start = pos;
      while (pos < text.length) {
        const char = text[pos];
        if (char === delimiter || char === '\n' || char === '\r') break;
        if (char === '"') {
          throw new CSVError('UNEXPECTED_QUOTE', 'Unexpected quote in unquoted field', { line, column });
        }
        pos++;
      }
      return text.slice(start, pos);
    }
    const openingLine = line;
    const start = ++pos;
    let escaped = false;
    while (pos < text.length) {
      const char = text[pos];
      if (char === '\r' || char === '\n') {
        advanceLine();
      } else if (char === '"' && text[pos + 1] === '"') {
        escaped = true;
        pos += 2;
      } else if (char === '"') {
        const value = text.slice(start, pos++);
        while (text[pos] === ' ' || (delimiter !== '\t' && text[pos] === '\t')) pos++;
        if (pos < text.length && ![delimiter, '\r', '\n'].includes(text[pos])) {
          throw new CSVError('AFTER_QUOTE', 'Unexpected character after closing quote', { line, column });
        }
        return escaped ? value.replaceAll('""', '"') : value;
      } else {
        pos++;
      }
    }
    throw new CSVError('UNCLOSED_QUOTE', 'Unclosed quoted field', { line: openingLine, column });
  }

  while (pos < text.length) {
    if (text[pos] === '\r' || text[pos] === '\n') {
      advanceLine();
      continue;
    }
    const startLine = line;
    const row = [];
    while (true) {
      checkLimit('columns', row.length + 1, startLine);
      row.push(readCell(row.length + 1));
      if (text[pos] !== delimiter) break;
      pos++;
    }
    if (pos < text.length) advanceLine();
    if (!headers) {
      headers = row.map((name) => name.trim());
      validateHeaders(headers, startLine);
    } else {
      if (row.length !== headers.length) {
        throw new CSVError('ROW_WIDTH', 'Expected ' + headers.length + ' fields, found ' + row.length, {
          line: startLine,
          expected: headers.length,
          actual: row.length,
        });
      }
      checkLimit('rows', rows.length + 1, startLine);
      checkLimit('cells', (rows.length + 1) * headers.length, startLine);
      rows.push(row);
      lines.push(startLine);
    }
  }
  if (!headers) throw new CSVError('EMPTY_FILE', 'No CSV header found');
  return { headers, rows, lines, delimiter, encoding: decoded.encoding };
}

// Canonicalize decimal strings without rounding through a floating-point number.
// A single dot or comma always marks decimals. With both present, the last
// separates decimals. Repeated equal separators must form groups of thousands.
function decimal(value) {
  if (!value || value.length > 256) return null;
  const sign = value[0] === '-' || value[0] === '−' ? '-' : '';
  let number = sign || value[0] === '+' ? value.slice(1) : value;
  number = number.replace(/[\u00A0\u2007\u2009\u202F]/g, ' ');
  if (!/^[\d., ]+$/.test(number)) return null;
  const dot = number.lastIndexOf('.');
  const comma = number.lastIndexOf(',');
  const last = Math.max(dot, comma);
  let fraction = '';
  if (last >= 0 && (Math.min(dot, comma) >= 0 || number.indexOf(number[last]) === last)) {
    fraction = number.slice(last + 1);
    if (!/^\d+$/.test(fraction) || number.indexOf(number[last]) !== last) return null;
    number = number.slice(0, last) || '0';
  }
  if (!/^\d+$/.test(number)) {
    if (!/^\d{1,3}([., ])\d{3}(?:\1\d{3})*$/.test(number)) return null;
    number = number.replace(/[., ]/g, '');
  }
  const integer = number.replace(/^0+/, '') || '0';
  fraction = fraction.replace(/0+$/, '');
  if (integer === '0' && !fraction) return '0';
  return sign + integer + (fraction ? '.' + fraction : '');
}

function checkTable(table) {
  if (
    !Array.isArray(table?.headers) ||
    !table.headers.length ||
    !table.headers.every((cell) => typeof cell === 'string') ||
    !Array.isArray(table.rows) ||
    !Array.isArray(table.lines) ||
    table.rows.length !== table.lines.length ||
    !table.rows.every(
      (row) =>
        Array.isArray(row) &&
        row.length === table.headers.length &&
        row.every((cell) => typeof cell === 'string'),
    )
  ) {
    throw new CSVError('INVALID_TABLE', 'Expected a table returned by parseCSV');
  }
  validateHeaders(table.headers, 1);
}

function columnIndex(table, name) {
  const index = table.headers.indexOf(name);
  if (index === -1) throw new CSVError('UNKNOWN_COLUMN', 'Unknown column: ' + name, { name });
  return index;
}

function indexRows(table, column, normalize) {
  const index = new Map();
  for (const [i, row] of table.rows.entries()) {
    const key = normalize(row[column]);
    if (key.trim()) index.set(key, index.has(key) ? -1 : i);
  }
  return index;
}

/**
 * Compare two parsed tables by a text key on each side. If a key occurs more
 * than once in either table, preserve every associated row as a separate item
 * for manual review. The same rule applies to empty keys.
 */
export function compareTables(
  left,
  right,
  { leftKey, rightKey, pairs, trim = true, ignoreCase = false } = {},
) {
  checkTable(left);
  checkTable(right);
  const leftColumn = columnIndex(left, leftKey);
  const rightColumn = columnIndex(right, rightKey);
  if (pairs === undefined) {
    pairs = left.headers
      .filter((name) => name !== leftKey && name !== rightKey && right.headers.includes(name))
      .map((name) => ({ left: name, right: name }));
  }
  if (!Array.isArray(pairs) || pairs.length > LIMITS.columns) {
    throw new CSVError('INVALID_PAIRS', 'Expected a list of column pairs');
  }
  const seen = new Set();
  const fields = pairs.map((pair) => {
    if (
      typeof pair?.left !== 'string' ||
      typeof pair.right !== 'string' ||
      (pair.numeric !== undefined && typeof pair.numeric !== 'boolean')
    ) {
      throw new CSVError('INVALID_PAIRS', 'Each pair needs two column names and an optional numeric flag');
    }
    const a = columnIndex(left, pair.left);
    const b = columnIndex(right, pair.right);
    const id = a + '/' + b;
    if (seen.has(id)) throw new CSVError('INVALID_PAIRS', 'Duplicate column pair');
    seen.add(id);
    return { a, b, numeric: pair.numeric === true };
  });
  checkLimit('cells', Math.min(left.rows.length, right.rows.length) * fields.length);
  function normalize(value) {
    if (trim) value = value.trim();
    return ignoreCase ? value.toLowerCase() : value;
  }
  const before = indexRows(left, leftColumn, normalize);
  const after = indexRows(right, rightColumn, normalize);
  const items = [];
  const counts = { added: 0, removed: 0, changed: 0, unchanged: 0, duplicate: 0, empty: 0 };
  function add(status, key, leftIndex, rightIndex, changes = []) {
    counts[status]++;
    items.push({ status, key: trim ? key.trim() : key, leftIndex, rightIndex, changes });
  }
  for (const [i, row] of left.rows.entries()) {
    const raw = row[leftColumn];
    const key = normalize(raw);
    const j = after.get(key);
    if (!key.trim()) add('empty', raw, i, null);
    else if (before.get(key) === -1 || j === -1) add('duplicate', raw, i, null);
    else if (j === undefined) add('removed', raw, i, null);
    else {
      const changes = [];
      for (let k = 0; k < fields.length; k++) {
        const { a, b, numeric } = fields[k];
        const x = normalize(row[a]);
        const y = normalize(right.rows[j][b]);
        if (x === y) continue;
        if (numeric) {
          const n = decimal(x);
          if (n !== null && n === decimal(y)) continue;
        }
        changes.push(k);
      }
      add(changes.length ? 'changed' : 'unchanged', raw, i, j, changes);
    }
  }
  for (const [j, row] of right.rows.entries()) {
    const raw = row[rightColumn];
    const key = normalize(raw);
    if (!key.trim()) add('empty', raw, null, j);
    else if (after.get(key) === -1 || before.get(key) === -1) add('duplicate', raw, null, j);
    else if (!before.has(key)) add('added', raw, null, j);
  }
  return {
    counts,
    items,
    leftKey,
    rightKey,
    pairs: fields.map(({ a, b, numeric }) => ({ left: left.headers[a], right: right.headers[b], numeric })),
  };
}

const LABELS = {
  en: {
    columns: ['Status', 'Key', 'Before line', 'After line', 'Changed fields'],
    before: 'Before',
    after: 'After',
    added: 'Added',
    removed: 'Removed',
    changed: 'Changed',
    unchanged: 'Unchanged',
    duplicate: 'Duplicate key',
    empty: 'Empty key',
  },
  ru: {
    columns: ['Статус', 'Ключ', 'Строка до', 'Строка после', 'Изменённые поля'],
    before: 'До',
    after: 'После',
    added: 'Добавлено',
    removed: 'Удалено',
    changed: 'Изменено',
    unchanged: 'Без изменений',
    duplicate: 'Дубль ключа',
    empty: 'Пустой ключ',
  },
};

// Quote all cells structurally. Neutralize spreadsheet formula starters even
// after whitespace, control characters or direction marks, and their fullwidth forms.
const FORMULA = /^(?:[\t\r\n]|[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－])/u;
function csvCell(value) {
  const text = String(value);
  return '"' + (FORMULA.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
}

/** Create one BOM-prefixed CSV, retaining even columns excluded from comparison. */
export function reportCSV(
  left,
  right,
  result,
  { delimiter = ';', lang = 'ru', includeUnchanged = true } = {},
) {
  checkDelimiter(delimiter);
  checkTable(left);
  checkTable(right);
  const labels = lang === 'en' ? LABELS.en : LABELS.ru;
  const width = labels.columns.length + left.headers.length + right.headers.length;
  const rowCount = includeUnchanged
    ? result.items.length
    : result.items.reduce((count, item) => count + Number(item.status !== 'unchanged'), 0);
  checkLimit('reportCells', (rowCount + 1) * width);
  const namePairs = result.pairs.map((pair) =>
    pair.left === pair.right ? pair.left : pair.left + ' → ' + pair.right,
  );
  const lines = [];
  let length = 1;
  function write(cells) {
    const line = cells.map(csvCell).join(delimiter) + '\r\n';
    length += line.length;
    checkLimit('reportChars', length);
    lines.push(line);
  }
  write([
    ...labels.columns,
    ...left.headers.map((name) => labels.before + ' · ' + name),
    ...right.headers.map((name) => labels.after + ' · ' + name),
  ]);
  const emptyLeft = left.headers.map(() => '');
  const emptyRight = right.headers.map(() => '');
  for (const { status, key, leftIndex: i, rightIndex: j, changes } of result.items) {
    if (!includeUnchanged && status === 'unchanged') continue;
    // A single mapped source header can occur in many changed column pairs.
    // Reject excessive expansion before joining the repeated labels.
    let changedLength = 0;
    for (const index of changes) changedLength += namePairs[index].length;
    checkLimit('reportChars', length + changedLength);
    write([
      labels[status],
      key,
      i === null ? '' : left.lines[i],
      j === null ? '' : right.lines[j],
      changes.map((index) => namePairs[index]).join(', '),
      ...(i === null ? emptyLeft : left.rows[i]),
      ...(j === null ? emptyRight : right.rows[j]),
    ]);
  }
  return '\uFEFF' + lines.join('');
}
