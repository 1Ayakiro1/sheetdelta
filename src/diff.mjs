import { excel } from './io.mjs';
import { guess } from './shared.mjs';
export const titles = {
  changed: 'Изменено',
  added: 'Добавлено',
  removed: 'Удалено',
  unchanged: 'Без изменений',
  duplicate: 'Дубль ключа',
  empty: 'Пустой ключ',
};
export const dataBefore =
  'Артикул;Наименование;Цена;Остаток\n' +
  [
    '00137;Датчик расстояния;1290;12',
    '00412;Сервопривод 9 г;320;20',
    '10046;Мотор-редуктор;870;15',
    '00028;Колесо 65 мм;140;40',
    'KM-08;Набор крепежа;180;8',
    '03076;Плата управления;2450;10',
    'RD-055;Контроллер двигателя;590;8',
    'RP-20;Разъём питания;67;44',
    'A-014;Клеммник;50;64',
    'AK-22;Держатель батареи;110;7',
    'FT-02;Фотодатчик;96;32',
    'KL-78;Кронштейн;112;80',
    'MO-001;Макетная плата;260;24',
    'NT-11;Набор проводов;197;33',
    'C-02;Лента 1 м;120;8',
    ';Шлейф 10 см;25;17',
  ].join('\n');
export const dataAfter =
  'Код;Товар;Цена, ₽;На складе\n' +
  [
    '00412;Сервопривод 9 г;289;34',
    '03076;Плата управления;2450,00;10',
    '00137;Датчик расстояния;1490;12',
    '10046;Мотор-редуктор;870;0',
    '00028;Колесо 65 мм;125;40',
    'KM-08;Набор крепежа;210;6',
    'KT-43;Кабель USB-C;160;23',
    'A-014;Клеммник;50;64',
    'RD-055;Контроллер двигателя;590;8',
    'RP-20;Разъём питания;67;44',
    'AK-22;Держатель батареи;110;7',
    'FT-02;Фотодатчик;96;32',
    'NT-11;Набор проводов;197;33',
    'KL-78;Кронштейн;112;80',
    'MO-001;Макетная плата;260;24',
    'NB-10;Линейка датчиков;330;12',
    'BT-72;Батарейный отсек;173;16',
    'BT-72;Батарейный отсек;194;18',
  ].join('\n');
export function autoPairs(a, b, keys) {
  const l = a.headers.filter((x) => x !== keys[0]),
    r = b.headers.filter((x) => x !== keys[1]);
  const pairs = [],
    used = new Set();
  const normalize = (s) => s.toLowerCase().trim();
  for (const left of l) {
    const tag = ['price', 'stock', 'qty', 'name'].find((t) => guess([left], t));
    const right = r.find((x) => normalize(x) === normalize(left)) || (tag ? guess(r, tag) : '');
    if (right && !used.has(right)) {
      pairs.push({ left, right, numeric: !!tag && tag !== 'name' });
      used.add(right);
    }
  }
  return pairs;
}
function amount(x) {
  let s = x
    .trim()
    .replace(/[\u00a0\u202f ]/g, '')
    .replace(/(?:₽|руб\.?|rub)$/i, '')
    .replace(/^−/, '-');
  if (!/^[-+]?\d{1,12}(?:[.,]\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s.replace(',', '.')) * 100);
}
export function delta(x, y) {
  const a = amount(x),
    b = amount(y);
  if (a == null || b == null) return null;
  return {
    value: (b - a) / 100,
    percent: a === 0 ? null : Math.round((10000 * (b - a)) / Math.abs(a)) / 100,
  };
}
export function comparisonRows(a, b, result) {
  const pairs = result.pairs.map((p) => ({
    ...p,
    l: a.headers.indexOf(p.left),
    r: b.headers.indexOf(p.right),
  }));
  const columnNames = pairs.map((p) => (p.left === p.right ? p.left : p.left + ' → ' + p.right));
  const numeric = pairs.findIndex((p) => p.numeric && guess([p.left, p.right], 'price'));
  const primary =
    numeric >= 0
      ? numeric
      : Math.max(
          pairs.findIndex((p) => p.numeric),
          0,
        );
  const nameA = a.headers.indexOf(guess(a.headers, 'name')),
    nameB = b.headers.indexOf(guess(b.headers, 'name'));
  function values(item, p) {
    return [
      item.leftIndex == null ? '' : a.rows[item.leftIndex][p.l],
      item.rightIndex == null ? '' : b.rows[item.rightIndex][p.r],
    ];
  }
  function line(item) {
    const idx = item.changes.includes(primary) ? primary : (item.changes[0] ?? primary);
    const p = pairs[idx];
    const [before, after] = p ? values(item, p) : ['', ''];
    const change = item.status === 'changed' && p?.numeric ? delta(before, after) : null;
    const name =
      (item.rightIndex != null && b.rows[item.rightIndex][nameB]) ||
      (item.leftIndex != null && a.rows[item.leftIndex][nameA]) ||
      '';
    return { before, after, change, name, column: p?.left || '', idx };
  }
  function strings(item) {
    return [
      item.key,
      ...(item.leftIndex == null ? [] : a.rows[item.leftIndex]),
      ...(item.rightIndex == null ? [] : b.rows[item.rightIndex]),
    ];
  }
  return { pairs, values, line, strings, columnNames };
}
export async function diffWorkbook(a, b, result) {
  const { pairs, values, columnNames } = comparisonRows(a, b, result);
  const headers = [
    'Статус',
    'Ключ',
    'Строка до',
    'Строка после',
    'Изменённые поля',
    ...a.headers.map((x) => 'До · ' + x),
    ...b.headers.map((x) => 'После · ' + x),
  ];
  if ((1 + result.items.length) * headers.length > 1050000)
    throw new Error('Для такого объёма используйте CSV или выберите часть строк фильтром.');
  const list = [headers],
    edits = [['Ключ', 'Поле', 'Было', 'Стало', 'Разница', 'Изменение, %']];
  const counts = Object.fromEntries(Object.keys(titles).map((k) => [k, 0]));
  const emptyA = a.headers.map(() => ''),
    emptyB = b.headers.map(() => '');
  for (const item of result.items) {
    const { key, status, leftIndex: i, rightIndex: j, changes } = item;
    counts[status]++;
    list.push([
      titles[status],
      key,
      i == null ? '' : a.lines[i],
      j == null ? '' : b.lines[j],
      changes.map((k) => columnNames[k]).join(', '),
      ...(i == null ? emptyA : a.rows[i]),
      ...(j == null ? emptyB : b.rows[j]),
    ]);
    for (const k of changes) {
      const p = pairs[k],
        [x, y] = values(item, p),
        d = p.numeric ? delta(x, y) : null;
      edits.push([key, columnNames[k], x, y, d?.value ?? '', d?.percent ?? '']);
    }
  }
  return excel([
    {
      name: 'Итог',
      rows: [
        ['Показатель', 'Выбранные строки'],
        ['Всего', result.items.length],
        ...Object.entries(counts).map(([k, v]) => [titles[k], v]),
        ['Ключ до', result.leftKey],
        ['Ключ после', result.rightKey],
        ['Пары столбцов', columnNames.join(', ') || 'Только сравнение ключей'],
      ],
      widths: [28, 63],
      filter: false,
    },
    { name: 'Сверка', rows: list, statusColumn: 0, widths: [20, 21, 14, 16, 43] },
    { name: 'Изменения', rows: edits, widths: [21, 38, 26, 26, 19, 20] },
  ]);
}
