import { loadFile, readTable, messageFor } from './io.mjs';
export const $ = (id) => document.getElementById(id);
export const esc = (x) =>
  String(x ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
const nf = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
export const fmt = (x) => nf.format(x);
export const plur = (n, one, few, many) => {
  const a = n % 100,
    b = n % 10;
  return a >= 11 && a <= 14 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many;
};
export const rowCount = (n) => fmt(n) + ' ' + plur(n, 'строка', 'строки', 'строк');
const paths = {
  lock: '<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  sheet:
    '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 0v6h6M8 13h8m-8 4h8M11 13v4"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  save: '<path d="M12 3v13m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  swap: '<path d="M3 8h17l-4-4M21 16H4l4 4"/>',
  clip: '<rect x="5" y="5" width="14" height="16" rx="2"/><rect x="9" y="3" width="6" height="4" rx="1" fill="white"/><path d="M9 12h6m-6 4h4"/>',
  tune: '<path d="M3 7h5m4 0h9M3 17h10m4 0h4"/><circle cx="10" cy="7" r="2"/><circle cx="15" cy="17" r="2"/>',
  search: '<circle cx="10.8" cy="10.8" r="7"/><path d="m16 16 5 5"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  add: '<path d="M4 12h16M12 4v16"/>',
  minus: '<path d="M4 12h16"/>',
  check: '<path d="m5 12 5 5L20 6"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.7 9a2.5 2.5 0 1 1 4 2c-1 .7-1.7.9-1.7 2.2M12 16.6v.1"/>',
  right: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  prev: '<path d="m15 6-6 6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  alert: '<path d="M10.4 4 2 18.5Q1.2 21 4 21h16q2.6 0 2-2.5L13.6 4q-1.6-2.6-3.2 0ZM12 9v5m0 3v.1"/>',
  box: '<path d="M3 7 12 2l9 5v10l-9 5-9-5V7ZM3 7l9 5 9-5M12 12v10M7 4.8l9 5"/>',
  reset: '<path d="M4 4v6h6M4.2 10a8 8 0 1 1 1.4 7"/>',
  spark: '<path d="M4 4h16v16H4zM4 9h16m-10 0v11"/>',
  external: '<path d="M7 17 18 6M8 6h10v10"/>',
};
export const icon = (name, size = 18) =>
  '<svg aria-hidden="true" width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  (paths[name] || '') +
  '</svg>';
const logo =
  '<svg width="39" height="39" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="12" fill="#123f36"/><path d="M10 12h14M10 19h7M10 26h7" fill="none" stroke="#e0fa89" stroke-width="3.3" stroke-linecap="round"/><circle cx="25" cy="21.5" r="5.5" stroke="white" fill="none" stroke-width="2.7"/><path d="m29 26 4 4" stroke="white" stroke-width="3" stroke-linecap="round"/></svg>';
export function shell(section, content, about, footer = '') {
  $('app').innerHTML =
    '<header class="bar"><div class="wrap top"><div class="brand">' +
    logo +
    'ПрайсЛинза</div><span class="section">' +
    esc(section) +
    '</span><span class="spacer"></span><span class="safe">' +
    icon('lock', 16) +
    'Данные остаются на устройстве</span><button id="help" class="quiet">' +
    icon('help') +
    '<span>Как пользоваться</span></button></div></header>' +
    '<main class="wrap">' +
    content +
    '</main><footer class="wrap"><span>ПрайсЛинза · 1.0.0</span>' +
    footer +
    '<button class="link" id="terms">Лицензии компонентов</button></footer>' +
    '<dialog id="helpDialog"><div class="dialog-title"><h2>Как пользоваться</h2><button class="icon-button" data-close aria-label="Закрыть">' +
    icon('close') +
    '</button></div><div class="prose">' +
    about +
    '</div></dialog>' +
    '<dialog id="pasteDialog"><div class="dialog-title"><h2>Вставить таблицу</h2><button class="icon-button" data-close aria-label="Закрыть">' +
    icon('close') +
    '</button></div><p>Скопируйте ячейки вместе с названиями столбцов. Подойдут также строки CSV и TSV.</p><textarea id="pasteValue" rows="9" aria-label="Таблица с заголовками" placeholder="Артикул&#9;Цена&#9;Остаток&#10;00125&#9;430&#9;16" spellcheck="false"></textarea><div class="end"><button id="usePaste" class="primary">Применить ' +
    icon('right') +
    '</button></div></dialog>' +
    '<div class="toast" role="status" id="toast" hidden></div>';
  $('help').onclick = () => $('helpDialog').showModal();
  $('terms').onclick = () => $('licenses').showModal();
  document.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));
}
let timer;
export function notify(message) {
  const el = $('toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => (el.hidden = true), 5500);
}
export function save(name, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
export async function withButton(button, fn) {
  const prev = button.innerHTML;
  button.disabled = true;
  button.textContent = 'Готовим файл…';
  try {
    await new Promise((r) => setTimeout(r, 20));
    await fn();
  } catch (e) {
    notify(messageFor(e));
  } finally {
    button.disabled = false;
    button.innerHTML = prev;
  }
}
export function selectOptions(list, selected, blank) {
  const options = blank != null ? [['', blank], ...list] : list;
  return options
    .map((o) => {
      const [value, label] = Array.isArray(o) ? o : [o, o];
      return (
        '<option value="' +
        esc(value) +
        '"' +
        (value === selected ? ' selected' : '') +
        '>' +
        esc(label) +
        '</option>'
      );
    })
    .join('');
}
export function guess(headers, tag, otherwise = '') {
  const patterns = {
    sku: /^(артикул(товара|поставщика)?|sku|кодтовара|код|номенклатуракод|идентификатор|id|productid|штрихкод|barcode|article|артикулпродавца|артикулwb|арт)$/,
    price:
      /^(цена(руб|заед|опт|р|сндс|закупки)?|закупочнаяцена|стоимость|прайс|price|cost|priceperunit|опт|оптоваяцена|розничнаяцена)$/,
    stock:
      /^(количествоналичия|stock|остаток(шт|наскладе)?|остатки|вналичии|вналичиишт|доступно|доступныйостаток|наличие|склад|наскладе|наличиешт|stockqty|instock|balance|ост)$/,
    qty: /^(нужно|товаров|заказать|кзаказу|потребность|колво(шт)?|количество(шт)?|qty|quantity|штук|заказ|шт)$/,
    name: /^(наименование(товара)?|товар|название(товара)?|назв|названиетовара|title|name|product|productname|номенклатура|описание)$/,
  };
  return headers.find((h) => patterns[tag].test(h.toLowerCase().replace(/[^a-zа-яё0-9]/g, ''))) || otherwise;
}
export const sample = (name, text) => {
  const source = { name, bytes: text, kind: 'CSV', demo: true };
  return { source, table: readTable(source) };
};

export function fileMarkup(id, label, item, extra = '') {
  const { source, table, error, busy } = item || {};
  const info = table
    ? rowCount(table.rows.length) +
      ' · ' +
      (source.kind === 'XLSX' ? esc(source.sheet) : esc((table.encoding || '').toUpperCase()))
    : 'XLSX, CSV или TSV · до 32 МБ';
  const title = source ? esc(source.name) : 'Выберите файл или перетащите сюда';
  let adjust = '';
  if (source && !source.demo) {
    const config = source.book
      ? '<label>Лист<select data-opt="sheet">' +
        selectOptions(source.sheets, source.sheet) +
        '</select></label><label>Строка заголовков<input type="number" min="1" max="150100" data-opt="header" value="' +
        (source.header || table?.headerLine || 1) +
        '"></label>'
      : '<label>Разделитель<select data-opt="delimiter">' +
        selectOptions(
          [
            ['auto', 'Авто'],
            [';', 'Точка с запятой'],
            [',', 'Запятая'],
            ['\t', 'Табуляция'],
            ['|', 'Вертикальная черта'],
          ],
          source.delimiter || 'auto',
        ) +
        '</select></label>' +
        (typeof source.bytes === 'string'
          ? ''
          : '<label>Кодировка<select data-opt="encoding">' +
            selectOptions(
              [['auto', 'Авто'], 'utf-8', 'windows-1251', 'utf-16le', 'utf-16be'],
              source.encoding || 'auto',
            ) +
            '</select></label>');
    adjust =
      '<details class="source-settings" ' +
      (error || item.configOpen ? 'open' : '') +
      '><summary>' +
      icon('tune', 15) +
      (source.book ? 'Лист и строка заголовков' : 'Настроить чтение файла') +
      '</summary><div class="row">' +
      config +
      '</div></details>';
  }
  return (
    '<article class="file-tile' +
    (source ? ' has-file' : '') +
    (error ? ' has-error' : '') +
    '" id="' +
    id +
    '"><div class="file-head"><strong>' +
    label +
    '</strong><button class="link paste" title="Вставить из буфера">' +
    icon('clip', 15) +
    'Вставить</button></div>' +
    '<input type="file" accept=".csv,.tsv,.xlsx,.txt" hidden><button class="file-pick" ' +
    (busy ? 'disabled' : '') +
    '><span class="doc">' +
    icon(source ? 'sheet' : 'upload', 24) +
    '</span><span class="file-info"><b title="' +
    title +
    '">' +
    (busy ? 'Читаем таблицу…' : title) +
    '</b><small>' +
    info +
    '</small></span><span class="select-file">' +
    (source ? 'Заменить' : 'Открыть') +
    '</span></button>' +
    (error ? '<p class="warning" role="alert">' + esc(error) + '</p>' : '') +
    adjust +
    (table?.formulas
      ? '<p class="hint">Формул с сохранённым значением — ' +
        table.formulas +
        '. Перед сверкой пересчитайте книгу в Excel.</p>'
      : '') +
    extra +
    '</article>'
  );
}

// The owner can invalidate any pending read on reset or when changing datasets.
export function wireFile(id, item, onStart, onFinish) {
  const root = $(id),
    input = root.querySelector('input[type=file]');
  async function add(file) {
    if (!file) return;
    const current = onStart();
    let source;
    try {
      source = await loadFile(file);
      const table = readTable(source);
      onFinish({ source, table }, current);
    } catch (e) {
      onFinish({ source, error: messageFor(e) }, current);
    }
  }
  root.querySelector('.file-pick').onclick = () => input.click();
  input.onchange = () => add(input.files[0]);
  root.ondragover = (e) => {
    e.preventDefault();
    root.classList.add('dragged');
  };
  root.ondragleave = () => root.classList.remove('dragged');
  root.ondrop = (e) => {
    e.preventDefault();
    root.classList.remove('dragged');
    if (e.dataTransfer.files.length !== 1) {
      notify('Для каждого поля выберите один файл.');
      return;
    }
    add(e.dataTransfer.files[0]);
  };
  root.querySelector('.paste').onclick = () => {
    $('pasteValue').value = '';
    $('pasteDialog').showModal();
    $('pasteValue').focus();
    $('usePaste').onclick = () => {
      const value = $('pasteValue').value;
      if (!value.trim()) {
        $('pasteValue').focus();
        return;
      }
      $('pasteDialog').close();
      $('pasteValue').value = '';
      const current = onStart(),
        source = { name: 'Из буфера обмена', bytes: value, kind: 'Текст' };
      try {
        onFinish({ source, table: readTable(source) }, current);
      } catch (e) {
        onFinish({ source, error: messageFor(e) }, current);
      }
    };
  };
  root.querySelectorAll('[data-opt]').forEach(
    (control) =>
      (control.onchange = () => {
        const key = control.dataset.opt;
        const source = { ...item.source, [key]: key === 'header' ? Number(control.value) : control.value };
        if (key === 'sheet') source.header = 0;
        const current = onStart();
        try {
          onFinish({ source, table: readTable(source), configOpen: true }, current);
        } catch (e) {
          onFinish({ source, error: messageFor(e), configOpen: true }, current);
        }
      }),
  );
}
export function pager(total, page, size) {
  return (
    '<div class="pager"><small>' +
    (total
      ? fmt(page * size + 1) + '–' + fmt(Math.min((page + 1) * size, total)) + ' из ' + fmt(total)
      : 'Нет строк') +
    '</small><span class="spacer"></span><button class="icon-button" id="prev" aria-label="Назад" ' +
    (!page ? 'disabled' : '') +
    '>' +
    icon('prev') +
    '</button><button class="icon-button" id="next" aria-label="Вперёд" ' +
    ((page + 1) * size >= total ? 'disabled' : '') +
    '>' +
    icon('next') +
    '</button></div>'
  );
}
