import test from 'node:test';
import assert from 'node:assert/strict';
import { read, write, createWorkbook, setCellStyle, arrayToSheet } from 'xlsx-format';
import { excel, readTable, loadFile } from '../src/io.mjs';
import { parseCSV, compareTables } from '../src/engine.mjs';
import { autoPairs, comparisonRows, diffWorkbook, delta, dataBefore, dataAfter } from '../src/diff.mjs';
import { guess } from '../src/shared.mjs';
const file = (bytes) => new File([bytes], 'demo.xlsx');
const a = parseCSV(dataBefore),
  b = parseCSV(dataAfter);
const pairs = autoPairs(a, b, ['Артикул', 'Код']);
const report = compareTables(a, b, { leftKey: 'Артикул', rightKey: 'Код', pairs });

test('the example maps three fields across different headers and review buckets', () => {
  assert.equal(guess(b.headers, 'stock'), 'На складе');
  assert.deepEqual(pairs, [
    { left: 'Наименование', right: 'Товар', numeric: false },
    { left: 'Цена', right: 'Цена, ₽', numeric: true },
    { left: 'Остаток', right: 'На складе', numeric: true },
  ]);
  assert.deepEqual(report.counts, { added: 2, removed: 1, changed: 5, unchanged: 9, duplicate: 2, empty: 1 });
  const view = comparisonRows(a, b, report);
  assert.deepEqual(view.line(report.items[0]).change, { value: 200, percent: 15.5 });
  assert.equal(view.line(report.items[2]).column, 'Остаток');
  assert.equal(view.line(report.items[2]).change.percent, -100);
  assert.equal(view.line(report.items.find((i) => i.status === 'added')).before, '');
});
test('no percentages against a zero base, no speculative large or fractional rounding', () => {
  assert.deepEqual(delta('0', '20'), { value: 20, percent: null });
  assert.deepEqual(delta('110,20', '100.10'), { value: -10.1, percent: -9.17 });
  assert.equal(delta('5.468', '6.46'), null);
  assert.equal(delta('нет', '100'), null);
});
test('comparison XLSX opens again with all changed fields, text IDs and filters', async () => {
  const bytes = await diffWorkbook(a, b, report);
  const src = await loadFile(file(bytes));
  assert.deepEqual(src.sheets, ['Итог', 'Сверка', 'Изменения']);
  assert.equal(readTable({ ...src, sheet: 'Сверка' }).rows[0][1], '00137');
  assert.equal(readTable({ ...src, sheet: 'Изменения' }).rows.length, 7);
  assert.equal(src.book.Sheets['Сверка']['!autofilter'].ref, 'A1:M21');
  const narrowed = await loadFile(
    file(await diffWorkbook(a, b, { ...report, items: report.items.slice(0, 1) })),
  );
  assert.equal(readTable(narrowed).rows[0][1], '1');
});
test('literal cells, leading zeros and a padded numeric identifier survive round trip', async () => {
  const ws = arrayToSheet([
    ['Артикул', 'Значение'],
    [123, '=2+4'],
    ['0032', '@товар'],
  ]);
  setCellStyle(ws.A2, { numFmt: '000000' });
  const src = await loadFile(
    file(await write(createWorkbook(ws, 'Февраль'), { type: 'array', cellStyles: true })),
  );
  const table = readTable(src);
  assert.deepEqual(table.rows, [
    ['000123', '=2+4'],
    ['0032', '@товар'],
  ]);
  const saved = await excel([{ name: 'Лист', rows: [table.headers, ...table.rows] }]);
  const parsed = await read(saved);
  assert.equal(parsed.Sheets['Лист'].B2.t, 's');
  assert.equal(parsed.Sheets['Лист'].B2.f, undefined);
});
test('allows explicit sheet names and header rows, ignores blank rows, maintains line numbers', async () => {
  const fileData = await excel([
    { name: 'Вводная', rows: [['Описание'], ['Только пример']] },
    {
      name: 'Прайс',
      rows: [
        ['Компания', ''],
        ['SKU', 'Цена'],
        ['001', 2],
        ['', ''],
        ['002', 32],
      ],
    },
  ]);
  const src = await loadFile(file(fileData));
  src.sheet = 'Прайс';
  assert.throws(() => readTable(src), /нет названия/);
  src.header = 2;
  const t = readTable(src);
  assert.deepEqual(t.lines, [3, 5]);
  assert.deepEqual(t.rows, [
    ['001', '2'],
    ['002', '32'],
  ]);
  assert.throws(() => readTable({ ...src, header: 20 }), /номер строки/);
});
test('CSV mapping, header-only data and duplicate headers', async () => {
  const src = await loadFile(new File(['SKU\tPrice\n002\t4'], 'prices.tsv'));
  assert.deepEqual(readTable(src).rows, [['002', '4']]);
  const headers = await loadFile(file(await excel([{ name: 'Пусто', rows: [['ID', 'Цена']] }])));
  assert.deepEqual(readTable(headers).rows, []);
  const duplicated = await loadFile(file(await excel([{ name: 'Дубли', rows: [['ID', 'ID']] }])));
  assert.throws(() => readTable(duplicated), /повторяются/);
});
test('a sheet error or a formula missing its cached value must stop import', () => {
  const src = {
    book: { Sheets: { L: { '!ref': 'A1:A2', A1: { t: 's', v: 'ID' }, A2: { t: 'e', v: 'N/A' } } } },
    sheet: 'L',
  };
  assert.throws(() => readTable(src), /A2/);
  src.book.Sheets.L.A2 = { t: 'n', f: '1+1' };
  assert.throws(() => readTable(src), /результата формулы/);
  src.book.Sheets.L.A2.v = 2;
  assert.equal(readTable(src).formulas, 1);
});
test('non-XLSX input and overlong workbook output are rejected with a readable error', async () => {
  await assert.rejects(loadFile(file('CSV')), /обычная книга/);
  await assert.rejects(loadFile(new File(['CSV'], 'raw.xls')), /XLSX/);
  await assert.rejects(excel([{ name: 'X', rows: [['Name'], ['Я'.repeat(32768)]] }]), /лимита Excel/);
});
