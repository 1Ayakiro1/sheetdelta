import test from 'node:test';
import assert from 'node:assert/strict';
import { CSVError, LIMITS, parseCSV, compareTables, reportCSV } from '../src/engine.mjs';

const keys = { leftKey: 'id', rightKey: 'id' };
const prices = { ...keys, pairs: [{ left: 'price', right: 'price', numeric: true }] };

function errorCode(code, extra = {}) {
  return (error) => {
    assert.ok(error instanceof CSVError);
    assert.equal(error.code, code);
    for (const [key, expected] of Object.entries(extra)) assert.deepEqual(error[key], expected);
    return true;
  };
}

test('detects UTF-8, a BOM, byte views with an offset, and both UTF-16 byte orders', () => {
  const contents = 'код;цена\r\nА1;90,50';
  const utf8 = Buffer.from(contents);
  const container = Buffer.from('##\uFEFF' + contents + '##');
  const utf16 = Buffer.from(contents, 'utf16le');
  const bom16 = Buffer.from('\uFEFF' + contents, 'utf16le');
  for (const [bytes, label] of [
    [utf8, 'utf-8'],
    [container.subarray(2, -2), 'utf-8'],
    [utf16, 'utf-16le'],
    [Buffer.from(utf16).swap16(), 'utf-16be'],
    [bom16, 'utf-16le'],
    [Buffer.from(bom16).swap16(), 'utf-16be'],
    [Uint8Array.from(utf8).buffer, 'utf-8'],
  ]) {
    assert.deepEqual(parseCSV(bytes), {
      encoding: label,
      delimiter: ';',
      headers: ['код', 'цена'],
      rows: [['А1', '90,50']],
      lines: [2],
    });
  }
});

test('falls back to Windows-1251 and supports an explicit encoding for ambiguous text', () => {
  const bytes = Uint8Array.of(0xea, 0xee, 0xe4, 59, 0xf6, 0xe5, 0xed, 0xe0, 10, 0xc0, 59, 57);
  assert.deepEqual(parseCSV(bytes), {
    headers: ['код', 'цена'],
    rows: [['А', '9']],
    lines: [2],
    delimiter: ';',
    encoding: 'windows-1251',
  });
  assert.throws(() => parseCSV(bytes, { encoding: 'utf-8' }), errorCode('INVALID_ENCODING'));
  assert.equal(parseCSV(Uint8Array.of(0xd0, 0x90), { encoding: 'windows-1251' }).headers[0], 'Рђ');
});

test('recognizes empty UTF-16 worksheets and flags an explicit encoding that disagrees with the BOM', () => {
  const le = Buffer.from('SKU', 'utf16le');
  assert.deepEqual(parseCSV(le).headers, ['SKU']);
  assert.deepEqual(parseCSV(Buffer.from(le).swap16()).headers, ['SKU']);
  const bom = Buffer.from('\uFEFFid;price', 'utf16le');
  assert.throws(() => parseCSV(bom, { encoding: 'utf-16be' }), errorCode('INVALID_ENCODING'));
  assert.equal(parseCSV(bom, { encoding: 'utf-16le' }).delimiter, ';');
});

test('rejects binary workbooks, NULs, bad encoding options and malformed BOM-tagged input', () => {
  for (const bytes of [Uint8Array.of(80, 75, 3, 4), Uint8Array.of(208, 207, 17, 224), 'id\nA\0']) {
    assert.throws(() => parseCSV(bytes), errorCode('BINARY_FILE'));
  }
  assert.throws(() => parseCSV('a', { encoding: 'unknown' }), errorCode('INVALID_ENCODING'));
  assert.throws(() => parseCSV(Uint8Array.of(255, 254, 0, 0)), errorCode('INVALID_ENCODING'));
  assert.throws(() => parseCSV(Uint8Array.of(255, 254, 65)), errorCode('INVALID_ENCODING'));
  assert.throws(() => parseCSV(Uint8Array.of(239, 187, 191, 255)), errorCode('INVALID_ENCODING'));
});

test('uses header consistency and ignores punctuation inside quoted fields', () => {
  for (const delimiter of [',', ';', '\t', '|']) {
    const text =
      ['id', '"name,with;all|marks\t"', 'price'].join(delimiter) +
      '\n' +
      ['001', '"Café 🍑"', '"2,10"'].join(delimiter);
    const table = parseCSV(text);
    assert.equal(table.delimiter, delimiter);
    assert.deepEqual(table.rows, [['001', 'Café 🍑', '2,10']]);
  }
  assert.equal(parseCSV('id;price, USD;qty\nA;120;1\nB;1,5;3').delimiter, ';');
  assert.equal(parseCSV('id;price\n1;1,2\n2;1,4').delimiter, ';');
  assert.throws(() => parseCSV('id', { delimiter: ':' }), errorCode('INVALID_DELIMITER'));
});

test('supports Excel sep hints, multiline fields, embedded quotes and physical line numbers', () => {
  const text =
    '\uFEFFsep=;\r\n\r\n Code ;"Full\r\nname";price\r\n' +
    '"A" ;"first\r\nsecond\nlast ""quoted""";\r\n\r\nB;"";2';
  const table = parseCSV(text);
  assert.deepEqual(table.headers, ['Code', 'Full\r\nname', 'price']);
  assert.deepEqual(table.rows, [
    ['A', 'first\r\nsecond\nlast "quoted"', ''],
    ['B', '', '2'],
  ]);
  assert.deepEqual(table.lines, [5, 9]);
});

test('distinguishes empty physical lines, empty records, headers and one-column tables', () => {
  assert.deepEqual(parseCSV('id\r\n\r\n""\r\n \r\nq\r').rows, [[''], [' '], ['q']]);
  assert.deepEqual(parseCSV('a;b;c\n;;\n1;2;').rows, [
    ['', '', ''],
    ['1', '2', ''],
  ]);
  assert.deepEqual(parseCSV('id;name').rows, []);
  for (const text of ['', '\uFEFF', '\r\n', 'sep=;\n']) {
    assert.throws(() => parseCSV(text), errorCode('EMPTY_FILE'));
  }
});

test('validates headers and record widths at the actual source line', () => {
  assert.throws(
    () => parseCSV('\n  a; b ;a '),
    errorCode('DUPLICATE_HEADER', {
      line: 2,
      column: 3,
      details: { name: 'a' },
    }),
  );
  assert.throws(() => parseCSV('a," "'), errorCode('EMPTY_HEADER', { line: 1, column: 2 }));
  assert.throws(
    () => parseCSV('id,name\n1,"a\nb"\n2'),
    errorCode('ROW_WIDTH', {
      line: 4,
      details: { expected: 2, actual: 1 },
    }),
  );
  assert.throws(
    () => parseCSV('id,name\na,b,c'),
    errorCode('ROW_WIDTH', {
      line: 2,
      details: { expected: 2, actual: 3 },
    }),
  );
});

test('rejects malformed quoting without deleting or repairing source data', () => {
  for (const [code, suffix] of [
    ['UNCLOSED_QUOTE', '"line\ntwo'],
    ['AFTER_QUOTE', '"ok"extra'],
    ['UNEXPECTED_QUOTE', 'no"quote'],
  ]) {
    assert.throws(() => parseCSV('id;value\n1;' + suffix), errorCode(code, { line: 2, column: 2 }));
  }
});

test('enforces input limits before building large result sets', () => {
  assert.throws(
    () => parseCSV(','.repeat(LIMITS.columns)),
    errorCode('LIMIT_EXCEEDED', {
      line: 1,
      details: { kind: 'columns', limit: LIMITS.columns },
    }),
  );
  assert.throws(
    () => parseCSV('id\n' + 'x\n'.repeat(LIMITS.rows + 1)),
    errorCode('LIMIT_EXCEEDED', {
      line: LIMITS.rows + 2,
      details: { kind: 'rows', limit: LIMITS.rows },
    }),
  );
  assert.throws(
    () => parseCSV(new Uint8Array(LIMITS.bytes + 1)),
    errorCode('LIMIT_EXCEEDED', {
      details: { kind: 'bytes', limit: LIMITS.bytes },
    }),
  );
});

test('compares mapped columns in their requested order and retains original row indices', () => {
  const a = parseCSV('SKU;price;label;internal\n01;3;Apple;red\n1;2;Pear;green\n2;3;Fig;blue');
  const b = parseCSV('name,ID,cost\nPEAR,1,5\nApple,01,3\nOrange,3,7');
  const result = compareTables(a, b, {
    leftKey: 'SKU',
    rightKey: 'ID',
    pairs: [
      { left: 'label', right: 'name' },
      { left: 'price', right: 'cost', numeric: true },
    ],
  });
  assert.deepEqual(result.counts, { changed: 1, unchanged: 1, added: 1, removed: 1, duplicate: 0, empty: 0 });
  assert.deepEqual(result.items, [
    { status: 'unchanged', key: '01', leftIndex: 0, rightIndex: 1, changes: [] },
    { status: 'changed', key: '1', leftIndex: 1, rightIndex: 0, changes: [0, 1] },
    { status: 'removed', key: '2', leftIndex: 2, rightIndex: null, changes: [] },
    { status: 'added', key: '3', leftIndex: null, rightIndex: 2, changes: [] },
  ]);
});

test('keeps a separate item for every ambiguous or missing key on both sides', () => {
  const a = parseCSV('id;v\n1;x\n1;y\n2;z\n3;a\n3;b\n ;empty\n;also empty\n4;unique');
  const b = parseCSV('id;v\n1;x\n2;z\n2;z\n;empty\n4;unique\n5;f\n5;g');
  const result = compareTables(a, b, keys);
  assert.deepEqual(result.counts, {
    changed: 0,
    unchanged: 1,
    added: 0,
    removed: 0,
    duplicate: 10,
    empty: 3,
  });
  for (const [name, table] of [
    ['leftIndex', a],
    ['rightIndex', b],
  ]) {
    const indices = result.items
      .map((item) => item[name])
      .filter((i) => i !== null)
      .sort((x, y) => x - y);
    assert.deepEqual(
      indices,
      table.rows.map((_, i) => i),
    );
  }
  assert.ok(
    result.items
      .filter((item) => item.status !== 'unchanged')
      .every((item) => (item.leftIndex === null) !== (item.rightIndex === null)),
  );
});

test('applies trim and case options to keys and compared text while preserving source rows', () => {
  const a = parseCSV('id;v\n ПрИвЕт ; Сыр \n0001;45\n z ;2');
  const b = parseCSV('id;v\nпривет;сыр\n1;45\nz;2');
  const snapshot = JSON.stringify([a, b]);
  assert.equal(compareTables(a, b, keys).counts.unchanged, 1);
  const folded = compareTables(a, b, { ...keys, ignoreCase: true });
  assert.equal(folded.counts.unchanged, 2);
  assert.equal(folded.items[0].key, 'ПрИвЕт');
  assert.equal(compareTables(a, b, { ...keys, trim: false, ignoreCase: true }).counts.unchanged, 0);
  assert.equal(JSON.stringify([a, b]), snapshot);
});

test('does not match blank keys, and finds collisions introduced by case folding', () => {
  const a = parseCSV('id\nA\na\n" "');
  const b = parseCSV('id\na\n" "');
  const { counts } = compareTables(a, b, { ...keys, ignoreCase: true, trim: false });
  assert.equal(counts.duplicate, 3);
  assert.equal(counts.empty, 2);
});

test('supports key-only comparisons, inferred common columns, and prototype-like names', () => {
  const a = parseCSV('id;__proto__;extra\n__proto__;a;x\nconstructor;b;y');
  const b = parseCSV('__proto__;id\nc;constructor\na;__proto__');
  const result = compareTables(a, b, keys);
  assert.deepEqual(result.pairs, [{ left: '__proto__', right: '__proto__', numeric: false }]);
  assert.equal(result.counts.changed, 1);
  assert.equal(compareTables(a, b, { ...keys, pairs: [] }).counts.unchanged, 2);
  assert.equal(compareTables(a, parseCSV('id'), keys).counts.removed, 2);
});

test('numeric comparison accepts grouping, sign and decimal styles with exact precision', () => {
  const equivalents = [
    ['1.234,56', '1,234.560'],
    ['1 234,56', '1234.56'],
    ['1\u00A0234', '1234.00'],
    ['1\u202F234\u202F567,890', '1,234,567.89'],
    ['1,234', '1.2340'],
    ['.20', '0,2'],
    ['-1 500,25', '−1500.2500'],
    ['-0.0', '+0'],
    ['+045,6', '45.60'],
    ['1,000,000', '1000000'],
    ['01000000000000000000000000000000.12', '1000000000000000000000000000000,120'],
  ];
  const different = [
    ['4,2', '42'],
    ['1,234', '1234'],
    ['9 99', '999'],
    ['1.2,34', '12.34'],
    ['1,2,3', '123'],
    ['9,999,99', '9999.99'],
    ['1.000,000.00', '1000000'],
    ['n/a', 'N/A'],
    ['', '0'],
    ['€2', '2'],
    ['9007199254740993', '9007199254740992'],
    ['1e3', '1000'],
    ['.', '0'],
    ['NaN', 'Infinity'],
    ['0.000000000000000000000000000001', '0.000000000000000000000000000002'],
  ];
  const all = [...equivalents, ...different];
  const table = (n) => parseCSV('id;price\n' + all.map((pair, i) => i + ';' + pair[n]).join('\n'));
  const a = table(0);
  const b = table(1);
  const result = compareTables(a, b, prices);
  for (const [i, item] of result.items.entries()) {
    assert.equal(item.status, i < equivalents.length ? 'unchanged' : 'changed', JSON.stringify(all[i]));
  }
  assert.equal(compareTables(a, b, keys).counts.changed, all.length);
});

test('reports invalid mappings and invalid tables as structured errors', () => {
  const a = parseCSV('id;price\n1;2');
  assert.throws(() => compareTables(a, {}, keys), errorCode('INVALID_TABLE'));
  assert.throws(
    () => compareTables(a, a, { ...keys, rightKey: 'missing' }),
    errorCode('UNKNOWN_COLUMN', { details: { name: 'missing' } }),
  );
  for (const pairs of [
    false,
    [null],
    [prices.pairs[0], prices.pairs[0]],
    [{ left: 'id', right: 'id', numeric: 1 }],
  ]) {
    assert.throws(() => compareTables(a, a, { ...keys, pairs }), errorCode('INVALID_PAIRS'));
  }
});

test('report preserves before/after columns, multiline text, source lines and optional filtering', () => {
  const a = parseCSV('id;name;extra\n001;"a\n""b"";c";keep\n002;b;note\n003;c;old');
  const b = parseCSV('id;title\n001;new\n002;b\n004;d');
  const result = compareTables(a, b, { ...keys, pairs: [{ left: 'name', right: 'title' }] });
  const report = reportCSV(a, b, result, { lang: 'en', delimiter: ',', includeUnchanged: false });
  assert.ok(report.startsWith('\uFEFF"Status","Key"'));
  assert.ok(report.endsWith('\r\n'));
  const parsed = parseCSV(report);
  assert.equal(parsed.rows.length, 3);
  assert.deepEqual(parsed.rows[0], [
    'Changed',
    '001',
    '2',
    '2',
    'name → title',
    '001',
    'a\n"b";c',
    'keep',
    '001',
    'new',
  ]);
  assert.deepEqual(parsed.rows[1], ['Removed', '003', '5', '', '', '003', 'c', 'old', '', '']);
  assert.deepEqual(parsed.rows[2], ['Added', '004', '', '4', '', '', '', '', '004', 'd']);
  const ru = parseCSV(reportCSV(a, b, result));
  assert.equal(ru.rows[1][0], 'Без изменений');
  assert.equal(ru.delimiter, ';');
  assert.equal(parseCSV(reportCSV(a, b, { ...result, items: [result.items[0]] })).rows.length, 1);
});

test('report neutralizes formula prefixes in keys, field names and all source cells', () => {
  const suspect = [
    '=1+1',
    '+12',
    '-3',
    '@x',
    '  \t=4',
    '\rtext',
    '\ntext',
    '\tx',
    '\u200B=5',
    '＝X',
    '＋Y',
    '＠Z',
    '－W',
  ];
  const a = parseCSV('id;=field\n' + suspect.map((s) => '"' + s + '";"' + s + '"').join('\n'));
  const b = parseCSV('id;=field\n' + suspect.map((s) => '"' + s + '";"@again"').join('\n'));
  const result = compareTables(a, b, { ...keys, trim: false });
  const report = parseCSV(reportCSV(a, b, result));
  assert.equal(report.rows.length, suspect.length);
  for (const [i, row] of report.rows.entries()) {
    for (const index of [1, 5, 6, 7]) assert.equal(row[index], "'" + suspect[i]);
    assert.equal(row[4], "'=field");
    assert.equal(row[8], "'@again");
  }
});

test('rejects oversized reports before expansion and counts only selected records', () => {
  const headers = Array.from({ length: 500 }, (_, i) => 'col' + i);
  const table = parseCSV(headers.join(',') + '\n' + ','.repeat(499));
  const result = compareTables(table, table, { leftKey: 'col0', rightKey: 'col0' });
  const record = { status: 'unchanged', leftIndex: 0, rightIndex: 0, changes: [], key: 'A' };
  result.items = Array(5_000).fill(record);
  assert.throws(
    () => reportCSV(table, table, result),
    errorCode('LIMIT_EXCEEDED', {
      details: { kind: 'reportCells', limit: LIMITS.reportCells },
    }),
  );
  const report = reportCSV(table, table, result, { includeUnchanged: false });
  assert.equal(parseCSV(report).rows.length, 0);
});

test('seeded comparisons retain every source row once with the expected status', () => {
  let state = 42;
  const next = (n) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return (state >>> 10) % n;
  };
  const makeTable = () => {
    const rows = Array.from({ length: next(55) }, () => {
      const key = next(30);
      return '\n' + (key || '') + ';' + next(3);
    });
    return parseCSV('id;value' + rows.join(''));
  };
  for (let run = 0; run < 50; run++) {
    const a = makeTable();
    const b = makeTable();
    const { items, counts } = compareTables(a, b, keys);
    assert.equal(
      items.length,
      Object.values(counts).reduce((sum, count) => sum + count, 0),
    );
    for (const [name, table] of [
      ['leftIndex', a],
      ['rightIndex', b],
    ]) {
      const indices = items
        .map((item) => item[name])
        .filter((i) => i !== null)
        .sort((x, y) => x - y);
      assert.deepEqual(
        indices,
        table.rows.map((_, i) => i),
      );
    }
    for (const item of items) {
      const before = a.rows.filter((row) => row[0] === item.key);
      const after = b.rows.filter((row) => row[0] === item.key);
      let expected;
      if (!item.key) expected = 'empty';
      else if (before.length > 1 || after.length > 1) expected = 'duplicate';
      else if (!before.length) expected = 'added';
      else if (!after.length) expected = 'removed';
      else expected = before[0][1] === after[0][1] ? 'unchanged' : 'changed';
      assert.equal(item.status, expected);
    }
  }
});

test('seeded round trips cover quotes, separators, Unicode and embedded line breaks', () => {
  let state = 0x147388;
  const next = (n) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state % n;
  };
  const symbols = ['a', 'б', '🍉', ' ', '"', ',', ';', '\t', '|', '\r', '\n', '\r\n'];
  const cell = () => Array.from({ length: next(14) }, () => symbols[next(symbols.length)]).join('');
  const rows = Array.from({ length: 300 }, () => [cell(), cell(), cell(), cell()]);
  for (const delimiter of [',', ';', '|', '\t']) {
    const body = rows.map((row) => row.map((s) => '"' + s.replaceAll('"', '""') + '"').join(delimiter));
    const parsed = parseCSV([['a', 'b', 'c', 'd'].join(delimiter), ...body].join('\r\n'));
    assert.deepEqual(parsed.rows, rows);
  }
});
