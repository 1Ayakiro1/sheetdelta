import { writeFile } from 'node:fs/promises';
import { parseCSV, compareTables } from '../src/engine.mjs';
import { dataBefore, dataAfter, autoPairs, diffWorkbook } from '../src/diff.mjs';
import { excel } from '../src/io.mjs';
const [a, b] = [dataBefore, dataAfter].map((x) => parseCSV(x));
const save = (file, data) => writeFile(new URL(file, import.meta.url), data);
for (const [name, table, text] of [
  ['before', a, dataBefore],
  ['after', b, dataAfter],
]) {
  await save(name + '.csv', '\uFEFF' + text.replaceAll('\n', '\r\n') + '\r\n');
  await save(name + '.xlsx', await excel([{ name: 'Прайс', rows: [table.headers, ...table.rows] }]));
}
const result = compareTables(a, b, {
  leftKey: 'Артикул',
  rightKey: 'Код',
  pairs: autoPairs(a, b, ['Артикул', 'Код']),
});
await save('comparison.xlsx', await diffWorkbook(a, b, result));
