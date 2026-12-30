import { compareTables, reportCSV } from './engine.mjs';
import { MIME, messageFor } from './io.mjs';
import { dataBefore, dataAfter, autoPairs, comparisonRows, diffWorkbook, titles } from './diff.mjs';
import {
  $,
  esc,
  icon,
  fmt,
  shell,
  sample,
  fileMarkup,
  wireFile,
  save,
  withButton,
  selectOptions,
  guess,
  pager,
  rowCount,
  notify,
} from './shared.mjs';

const repo = 'https://github.com/1Ayakiro1/sheetdelta';
const help =
  '<ol><li>Выберите два файла или вставьте скопированные диапазоны вместе с заголовками. Первый собственный файл убирает обе демонстрационные таблицы.</li><li>Укажите столбец с уникальным ключом в каждом файле. Например, «Артикул» в старом и «Код» в новом. Проверьте, какие пары полей сравниваются.</li><li>Откройте строку результата, чтобы увидеть все изменения. Выберите фильтр или введите артикул в поиске. Выгрузка содержит все найденные строки со всех страниц текущего фильтра.</li></ol>' +
  '<h3>Что считается изменением</h3><p>Ключи всегда текстовые. Код 001 не равен 1. Пробелы по краям по умолчанию убираются. У числовой пары записанные как 12,00 и 12.0 цены равны. Одиночная запятая или точка отделяет дробную часть. Для точной разницы и процентов нужны обычные числа с точностью до двух знаков и ненулевой исходной ценой для процентов.</p>' +
  '<p>Если ключ повторяется хотя бы в одной таблице, все связанные строки помечаются для ручной проверки. Счётчик показывает число строк, а не число разных повторяющихся ключей. Пустые ключи в сравнение не входят.</p>' +
  '<h3>Какие файлы подходят</h3><p>Нужна прямоугольная таблица с уникальными заголовками. В XLSX можно выбрать лист и строку шапки. Скрытые строки тоже учитываются. Формулы не вычисляются, используются их сохранённые значения. Для идентификаторов длиннее 15 цифр выберите в Excel текстовый формат до ввода данных. Старый XLS и книги с макросами предварительно сохраните как XLSX без пароля.</p>' +
  '<p>До 32 МБ на файл, 150 000 строк и 2 млн ячеек на таблицу. Дополнительные ограничения по объёму распакованной книги и отчёта описаны в документации. Для больших сравнений удобнее CSV. В CSV-отчёте перед потенциальными формулами добавляется апостроф. Для сохранения ведущих нулей в Excel скачивайте XLSX.</p>' +
  '<h3>Конфиденциальность</h3><p>Расчёт выполняется в памяти браузера. Данные не отправляются на сервер и не записываются в хранилище приложения. Скачанные вами отчёты останутся на диске. Скачайте HTML из раздела Releases для работы без интернета.</p>';
shell(
  'Сверка прайсов',
  '<div class="heading"><div><h1>Сравнить два прайса</h1><p>Найдите изменения цен и остатков по артикулу, коду или ID.</p></div><div class="actions" id="topActions"></div></div>' +
    '<div id="files" class="files"></div><div id="settings"></div><div id="out" aria-live="polite"></div>' +
    '<dialog id="inspect"><div class="dialog-title"><h2 id="inspectTitle"></h2><button class="icon-button" data-close aria-label="Закрыть">' +
    icon('close') +
    '</button></div><div id="inspectBody"></div></dialog>',
  help,
  '<a href="' +
    repo +
    '" target="_blank" rel="noopener noreferrer">Проект на GitHub ' +
    icon('external', 14) +
    '</a><a href="' +
    repo +
    '/releases/latest" target="_blank" rel="noopener noreferrer">Скачать для работы офлайн</a><a href="https://t.me/ayakiro" target="_blank" rel="noopener noreferrer">Связаться с автором</a>',
);
$('help').setAttribute('aria-label', 'Как пользоваться');
let demo = false,
  files,
  keys,
  pairs,
  trim,
  ignoreCase,
  filter,
  term,
  page,
  report,
  view,
  filtered,
  opened = false;
const tickets = [0, 0],
  size = 40;
const types = ['changed', 'added', 'removed', 'duplicate', 'empty', 'unchanged'];
function init(useDemo) {
  demo = useDemo;
  tickets[0]++;
  tickets[1]++;
  files = useDemo
    ? [sample('Было · комплектующие.csv', dataBefore), sample('Стало · комплектующие.csv', dataAfter)]
    : [{}, {}];
  trim = true;
  ignoreCase = false;
  opened = false;
  configure();
}
function configure() {
  keys = files.map((x) => (x.table ? guess(x.table.headers, 'sku', x.table.headers[0]) : ''));
  pairs = files.every((x) => x.table) ? autoPairs(files[0].table, files[1].table, keys) : [];
  filter = 'all';
  term = '';
  page = 0;
  report = null;
  filtered = [];
  drawFiles();
  drawSettings();
  compute();
}
function drawFiles() {
  $('topActions').innerHTML = demo
    ? '<button id="clear" class="primary">' + icon('upload') + 'Загрузить свои файлы</button>'
    : '<button id="example">' +
      icon('spark') +
      'Пример</button><button id="clear" class="quiet">' +
      icon('reset') +
      'Очистить</button>';
  $('clear').onclick = () => {
    init(false);
    $('file-0').querySelector('.file-pick').focus();
  };
  if (!demo) $('example').onclick = () => init(true);
  $('files').innerHTML = files
    .map((item, i) => fileMarkup('file-' + i, i ? 'Новый прайс' : 'Исходный прайс', item))
    .join('');
  files.forEach((item, i) =>
    wireFile(
      'file-' + i,
      item,
      () => {
        if (demo) {
          demo = false;
          files = [{}, {}];
          tickets[0]++;
          tickets[1]++;
        }
        const ticket = ++tickets[i];
        files[i] = { busy: true };
        opened = true;
        configure();
        return ticket;
      },
      (next, ticket) => {
        if (ticket === tickets[i]) {
          files[i] = next;
          configure();
        }
      },
    ),
  );
}
function drawSettings() {
  const root = $('settings');
  if (!files.every((x) => x.table)) {
    root.innerHTML = '';
    return;
  }
  const [a, b] = files.map((f) => f.table);
  const left = a.headers.filter((h) => h !== keys[0]),
    right = b.headers.filter((h) => h !== keys[1]);
  const summary =
    'Ключ — ' +
    keys[0] +
    (keys[1] !== keys[0] ? ' / ' + keys[1] : '') +
    ' · ' +
    (pairs.length ? 'Полей для сравнения — ' + pairs.length : 'Только список ключей');
  const row = (p, i) =>
    '<div class="mapping"><select aria-label="Поле до ' +
    (i + 1) +
    '" data-before="' +
    i +
    '">' +
    selectOptions(left, p.left) +
    '</select>' +
    icon('right', 17) +
    '<select aria-label="Поле после ' +
    (i + 1) +
    '" data-after="' +
    i +
    '">' +
    selectOptions(right, p.right) +
    '</select><label class="check"><input type="checkbox" data-num="' +
    i +
    '" ' +
    (p.numeric ? 'checked' : '') +
    '>Как числа</label><button class="icon-button" data-del="' +
    i +
    '" aria-label="Убрать пару ' +
    (i + 1) +
    '">' +
    icon('close') +
    '</button></div>';
  root.innerHTML =
    '<details class="settings panel" id="options" ' +
    (opened ? 'open' : '') +
    '><summary>' +
    icon('tune') +
    'Настроить столбцы<small>' +
    esc(summary) +
    '</small><span class="arrow">' +
    icon('down') +
    '</span></summary><div class="settings-body">' +
    '<div class="mapping key"><label>Ключ в исходном прайсе<select id="leftKey">' +
    selectOptions(a.headers, keys[0]) +
    '</select></label>' +
    icon('swap', 17) +
    '<label>Ключ в новом прайсе<select id="rightKey">' +
    selectOptions(b.headers, keys[1]) +
    '</select></label><span class="mapping-hint">Например, артикул или ID</span></div>' +
    pairs.map(row).join('') +
    '<div class="small-actions"><button id="addPair" class="link" ' +
    (!left.length || !right.length || pairs.length >= 40 ? 'disabled' : '') +
    '>' +
    icon('add', 17) +
    'Добавить пару</button><button id="resetPairs" class="quiet">Подобрать заново</button></div>' +
    '<div class="row"><label class="check"><input type="checkbox" id="trim" ' +
    (trim ? 'checked' : '') +
    '>Убрать пробелы по краям</label><label class="check"><input type="checkbox" id="case" ' +
    (ignoreCase ? 'checked' : '') +
    '>Игнорировать регистр</label><span class="spacer"></span><button class="quiet" id="swap">' +
    icon('swap') +
    'Поменять файлы местами</button></div></div></details>';
  $('options').ontoggle = (e) => {
    if (e.target.isConnected) opened = e.target.open;
  };
  function update(redraw = true) {
    opened = true;
    page = 0;
    filter = 'all';
    term = '';
    if (redraw) drawSettings();
    compute();
  }
  ['leftKey', 'rightKey'].forEach(
    (id, k) =>
      ($(id).onchange = (e) => {
        keys[k] = e.target.value;
        pairs = autoPairs(a, b, keys);
        update();
      }),
  );
  root.querySelectorAll('[data-del]').forEach(
    (el) =>
      (el.onclick = () => {
        pairs.splice(+el.dataset.del, 1);
        update();
      }),
  );
  for (const [sel, name] of [
    ['before', 'left'],
    ['after', 'right'],
    ['num', 'numeric'],
  ])
    root.querySelectorAll('[data-' + sel + ']').forEach(
      (el) =>
        (el.onchange = () => {
          pairs[+el.dataset[sel]][name] = sel === 'num' ? el.checked : el.value;
          update(false);
        }),
    );
  $('addPair').onclick = () => {
    const l = left.find((x) => !pairs.some((p) => p.left === x)) || left[0];
    const r =
      right.find((x) => !pairs.some((p) => p.right === x)) ||
      right.find((x) => !pairs.some((p) => p.left === l && p.right === x));
    if (!l || !r) {
      notify('Все доступные поля уже сопоставлены.');
      return;
    }
    pairs.push({ left: l, right: r, numeric: false });
    update();
  };
  $('resetPairs').onclick = () => {
    pairs = autoPairs(a, b, keys);
    update();
  };
  $('trim').onchange = (e) => {
    trim = e.target.checked;
    update(false);
  };
  $('case').onchange = (e) => {
    ignoreCase = e.target.checked;
    update(false);
  };
  $('swap').onclick = () => {
    files.reverse();
    keys.reverse();
    pairs = pairs.map((p) => ({ left: p.right, right: p.left, numeric: p.numeric }));
    drawFiles();
    update();
  };
}
function compute() {
  const out = $('out');
  if (!files.every((x) => x.table)) {
    const n = files.findIndex((x) => !x.table);
    out.innerHTML =
      '<div class="panel empty-state" style="margin-top:16px"><h3>' +
      (files.some((f) => f.busy)
        ? 'Читаем данные…'
        : files.every((f) => !f.table)
          ? 'Добавьте две таблицы'
          : n === 0
            ? 'Добавьте исходный прайс'
            : 'Добавьте новый прайс') +
      '</h3><p>Подойдёт таблица с заголовками и уникальным артикулом для каждой позиции.</p><button class="link" id="demoInEmpty">Попробовать на примере ' +
      icon('right') +
      '</button></div>';
    $('demoInEmpty').onclick = () => init(true);
    return;
  }
  const [a, b] = files.map((x) => x.table);
  try {
    report = compareTables(a, b, { leftKey: keys[0], rightKey: keys[1], pairs, trim, ignoreCase });
    view = comparisonRows(a, b, report);
  } catch (e) {
    out.innerHTML = '<div class="note" role="alert" style="margin-top:12px">' + esc(messageFor(e)) + '</div>';
    return;
  }
  const c = report.counts;
  const metrics = [
    ['Изменено', c.changed, '#a4bef9'],
    ['Добавлено', c.added, '#8ce1aa'],
    ['Удалено', c.removed, '#ff9986'],
    ['Проверить', c.duplicate + c.empty, '#ffd485'],
    ['Без изменений', c.unchanged, '#b6c9c0'],
  ];
  const summary = metrics
    .map(
      ([title, value, color]) =>
        '<div class="metric"><b>' +
        fmt(value) +
        '</b><span><i class="dot" style="color:' +
        color +
        '"></i>' +
        title +
        '</span></div>',
    )
    .join('');
  const note = !pairs.length
    ? 'Сверяются только ключи. Чтобы сравнивать цены и остатки, добавьте пары столбцов в настройках.'
    : !demo && !c.changed && !c.unchanged && c.added + c.removed > 0
      ? 'Совпадающих уникальных ключей нет. Убедитесь, что выбраны правильные столбцы и сохранены ведущие нули.'
      : '';
  out.innerHTML =
    '<section class="results"><div class="results-head"><div class="caption"><h2>Результат сверки</h2>' +
    (demo ? '<span class="tag-demo">Пример данных</span>' : '') +
    '<div class="actions"><button id="csv">' +
    icon('save', 17) +
    'CSV</button><button class="primary" id="xlsx">' +
    icon('save', 17) +
    'Скачать Excel</button></div></div>' +
    '<div class="metrics">' +
    summary +
    '</div>' +
    (note ? '<div class="note" style="margin-bottom:16px">' + esc(note) + '</div>' : '') +
    '<div class="tools"><div class="chips" id="filters"></div><label class="search">' +
    icon('search', 17) +
    '<input type="search" id="find" placeholder="Поиск по таблицам" aria-label="Поиск по таблицам"></label></div></div><div id="table"></div></section>';
  $('find').value = term;
  let wait;
  $('find').oninput = (e) => {
    term = e.target.value;
    page = 0;
    clearTimeout(wait);
    wait = setTimeout(filterData, 60);
  };
  function download(type) {
    filterData();
    const result = { ...report, items: filtered };
    if (!result.items.length) return;
    const name = (demo ? 'Пример — ' : '') + 'Сверка прайсов';
    const currentButton = $(type);
    withButton(currentButton, async () => {
      if (type === 'csv') save(name + '.csv', reportCSV(a, b, result), 'text/csv;charset=utf-8');
      else save(name + '.xlsx', await diffWorkbook(a, b, result), MIME);
    });
  }
  $('csv').onclick = () => download('csv');
  $('xlsx').onclick = () => download('xlsx');
  filterData();
}
function filterData() {
  if (!$('filters') || !report) return;
  const tabs = {
    all: 'Все',
    changed: 'Изменения',
    added: 'Новые',
    removed: 'Удалённые',
    check: 'Проверить',
    unchanged: 'Без изменений',
  };
  const q = term.trim().toLowerCase();
  const matches = { all: [], changed: [], added: [], removed: [], check: [], unchanged: [] };
  for (const item of report.items) {
    if (q && !view.strings(item).some((x) => x.toLowerCase().includes(q))) continue;
    matches[item.status === 'duplicate' || item.status === 'empty' ? 'check' : item.status].push(item);
  }
  matches.all = [
    ...matches.changed,
    ...matches.added,
    ...matches.removed,
    ...matches.check,
    ...matches.unchanged,
  ];
  filtered = matches[filter];
  $('filters').innerHTML = Object.entries(tabs)
    .map(
      ([k, title]) =>
        '<button class="chip" aria-pressed="' +
        (k === filter) +
        '" data-filter="' +
        k +
        '">' +
        title +
        ' <i>' +
        fmt(matches[k].length) +
        '</i></button>',
    )
    .join('');
  $('filters')
    .querySelectorAll('button')
    .forEach(
      (b) =>
        (b.onclick = () => {
          filter = b.dataset.filter;
          page = 0;
          filterData();
        }),
    );
  for (const type of ['csv', 'xlsx']) {
    $(type).disabled = !filtered.length;
    $(type).title = 'Выгрузить ' + rowCount(filtered.length) + ' по текущему фильтру';
  }
  drawTable();
}
const display = (x) => (x === '' ? '<span class="muted">—</span>' : esc(x));
const signed = (n) => (n > 0 ? '+' : '') + fmt(n);
function drawTable() {
  const rows = filtered.slice(page * size, page * size + size);
  const tr = (item, index) => {
    const { before, after, change, name, column } = view.line(item);
    const diff = change
      ? '<b class="' +
        (change.value > 0 ? 'inc' : 'dec') +
        '">' +
        signed(change.value) +
        '</b>' +
        (change.percent != null ? '<small>' + signed(change.percent) + ' %</small>' : '')
      : '<span class="muted">—</span>';
    const andMore = item.changes.length > 1 ? ' <small>Ещё ' + (item.changes.length - 1) + '</small>' : '';
    const check = item.status === 'empty' || item.status === 'duplicate';
    const field = check
      ? item.leftIndex == null
        ? 'После, стр. ' + files[1].table.lines[item.rightIndex]
        : 'До, стр. ' + files[0].table.lines[item.leftIndex]
      : column;
    return (
      '<tr data-row="' +
      index +
      '"><td><button class="inspect-key" data-index="' +
      index +
      '" aria-label="Подробнее о строке ' +
      (index + 1) +
      '"><span class="sku">' +
      esc(item.key || 'Без ключа') +
      '</span>' +
      (name && name !== item.key ? '<small>' + esc(name) + '</small>' : '') +
      '</button></td><td><span class="status ' +
      item.status +
      '">' +
      titles[item.status] +
      '</span></td><td>' +
      display(field) +
      andMore +
      '</td><td class="val">' +
      display(before) +
      '</td><td class="val"><b>' +
      display(after) +
      '</b></td><td class="num">' +
      diff +
      '</td><td class="muted">' +
      icon('next', 15) +
      '</td></tr>'
    );
  };
  const needs = filter === 'check';
  $('table').innerHTML =
    (needs
      ? '<div class="table-note"><p class="hint">Дубли и пустые ключи показаны построчно. Мы не объединяли их автоматически. Проверьте исходные строки.</p></div>'
      : '') +
    (rows.length
      ? '<div class="scroll"><table class="comparison"><thead><tr><th>' +
        esc(keys[0]) +
        '</th><th>Статус</th><th>Поле</th><th>Было</th><th>Стало</th><th class="num">Разница</th><th></th></tr></thead><tbody>' +
        rows.map(tr).join('') +
        '</tbody></table></div>'
      : '<div class="empty-state">Нет строк по этому фильтру.</div>') +
    pager(filtered.length, page, size) +
    '<div class="table-note"><p class="hint">Нажмите на строку, чтобы увидеть все поля. В файл попадут ' +
    rowCount(filtered.length) +
    ' по текущему фильтру.</p></div>';
  $('table')
    .querySelectorAll('[data-row]')
    .forEach((row) => (row.onclick = () => inspect(rows[+row.dataset.row])));
  $('prev').onclick = () => {
    page--;
    drawTable();
    $('filters').scrollIntoView({ block: 'start' });
  };
  $('next').onclick = () => {
    page++;
    drawTable();
    $('filters').scrollIntoView({ block: 'start' });
  };
}
function inspect(item) {
  const [a, b] = files.map((f) => f.table);
  const i = item.leftIndex,
    j = item.rightIndex;
  $('inspectTitle').textContent = item.key || 'Без ключа';
  const pairs = view.pairs.map((p, k) => {
    const [x, y] = view.values(item, p);
    return (
      '<tr><td>' +
      esc(view.columnNames[k]) +
      '</td><td>' +
      display(x) +
      '</td><td>' +
      (item.changes.includes(k) ? '<b>' + display(y) + '</b>' : display(y)) +
      '</td></tr>'
    );
  });
  const extra = (t, index, key, k) =>
    t.headers
      .map((h, c) => {
        if (h === key || view.pairs.some((p) => p[k] === h)) return '';
        const value = display(index == null ? '' : t.rows[index][c]);
        return (
          '<tr><td>' +
          esc(h) +
          ' <small>Вне сверки</small></td><td>' +
          (k === 'left' ? value : '') +
          '</td><td>' +
          (k === 'right' ? value : '') +
          '</td></tr>'
        );
      })
      .join('');
  $('inspectBody').innerHTML =
    '<div class="caption"><span class="status ' +
    item.status +
    '">' +
    titles[item.status] +
    '</span></div><div class="scroll"><table><thead><tr><th>Поле</th><th>До' +
    (i == null ? '' : ', стр. ' + a.lines[i]) +
    '</th><th>После' +
    (j == null ? '' : ', стр. ' + b.lines[j]) +
    '</th></tr></thead><tbody><tr><td>Ключ</td><td>' +
    display(i == null ? '' : a.rows[i][a.headers.indexOf(keys[0])]) +
    '</td><td>' +
    display(j == null ? '' : b.rows[j][b.headers.indexOf(keys[1])]) +
    '</td></tr>' +
    pairs.join('') +
    extra(a, i, keys[0], 'left') +
    extra(b, j, keys[1], 'right') +
    '</tbody></table></div>';
  $('inspect').showModal();
}
init(true);
