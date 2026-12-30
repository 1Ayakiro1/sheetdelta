import {
  read,
  write,
  createWorkbook,
  appendSheet,
  arrayToSheet,
  encodeCol,
  encodeCell,
  decodeRange,
  setColumnWidth,
  setRowHeight,
  freezePanes,
  styleRange,
} from 'xlsx-format';
import { LIMITS, parseCSV } from './engine.mjs';

export const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MB = 1024 ** 2;
const options = {
  type: 'array',
  cellText: true,
  cellNF: true,
  cellFormula: true,
  cellHTML: false,
  nodim: true,
  rejectVba: true,
  maxWorksheetRows: 150100,
  maxWorksheetCells: 2000000,
  maxWorkbookCells: 2500000,
  maxWorkbookTextChars: 32 * MB,
  maxZipEntries: 1500,
  maxTotalUncompressedBytes: 96 * MB,
  maxEntryUncompressedBytes: 64 * MB,
  maxXmlPartBytes: 64 * MB,
};

export function messageFor(e) {
  const map = {
    EMPTY_FILE: 'Таблица пуста. Добавьте строку с названиями столбцов.',
    INVALID_ENCODING: 'Не удалось прочитать текст. Сохраните CSV в UTF-8.',
    INVALID_DELIMITER: 'Проверьте разделитель столбцов.',
    BINARY_FILE: 'Нужен XLSX, CSV или TSV. Пересохраните старый XLS как XLSX.',
    UNCLOSED_QUOTE: 'Не закрыты кавычки в ячейке.',
    UNEXPECTED_QUOTE: 'Лишняя кавычка в ячейке.',
    AFTER_QUOTE: 'После закрывающей кавычки ожидается разделитель.',
    EMPTY_HEADER: 'Укажите название каждого столбца в первой строке.',
    DUPLICATE_HEADER: 'Названия столбцов повторяются. Задайте уникальные названия.',
    ROW_WIDTH:
      'Ожидалось столбцов ' +
      e.details?.expected +
      ', получено ' +
      e.details?.actual +
      '. Проверьте разделитель и кавычки.',
    INVALID_PAIRS: 'Пары столбцов должны быть разными.',
    LIMIT_EXCEEDED: 'Превышен лимит. Разделите файл на части или сократите число столбцов.',
  };
  return (
    (map[e.code] || e.message || 'Проверьте формат исходных данных.') +
    (e.line ? ' Строка ' + e.line + (e.column ? ', столбец ' + e.column : '') + '.' : '')
  );
}

export async function loadFile(file) {
  if (file.size > LIMITS.bytes) throw new Error('Размер одного файла ограничен 32 МБ.');
  if (!/\.(csv|txt|tsv|xlsx)$/i.test(file.name))
    throw new Error('Поддерживаются XLSX, CSV, TSV и TXT. Пересохраните старый XLS в XLSX.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.xlsx$/i.test(file.name)) {
    if (bytes[0] !== 80 || bytes[1] !== 75)
      throw new Error('Это не обычная книга XLSX. Проверьте расширение и защиту паролем.');
    let book;
    try {
      book = await read(bytes, options);
    } catch {
      throw new Error(
        'Не удалось открыть XLSX. Проверьте лимиты книги, уберите макросы или пароль, либо сохраните лист как CSV.',
      );
    }
    const sheets = book.SheetNames.filter((n) => Object.hasOwn(book.Sheets, n) && book.Sheets[n]?.['!ref']);
    if (!sheets.length) throw new Error('В книге нет листов с данными.');
    const visible = sheets.find((n) => !book.Workbook?.Sheets?.find((s) => s.name === n)?.Hidden);
    return { name: file.name, book, sheets, sheet: visible || sheets[0], header: 0, kind: 'XLSX' };
  }
  return {
    name: file.name,
    bytes,
    kind: /\.tsv$/i.test(file.name) ? 'TSV' : 'CSV',
    delimiter: /\.tsv$/i.test(file.name) ? '\t' : 'auto',
    encoding: 'auto',
  };
}

function cellText(c, address, meta) {
  if (!c) return '';
  if (c.t === 'e') throw new Error('Ошибка Excel в ячейке ' + address + '. Исправьте её и сохраните книгу.');
  if (c.f != null) {
    if (c.v == null || c.t === 'z')
      throw new Error(
        'В ' +
          address +
          ' нет результата формулы. Пересчитайте и сохраните книгу или вставьте готовые значения.',
      );
    meta.formulas++;
  }
  if (c.v == null) return '';
  if (c.t === 'n') {
    // Preserve zero-padded IDs. Ordinary numbers use raw values, not rounded display strings.
    if (/^0{2,}$/.test(c.z || '') && Number.isInteger(c.v) && c.v >= 0)
      return String(c.v).padStart(Math.min(128, c.z.length), '0');
    if (/(?:[dmy]|[hs]:)/i.test((c.z || '').replace(/"[^"]*"/g, '')) && c.w) return c.w;
  }
  return String(c.v);
}

export function readTable(source) {
  if (!source.book)
    return parseCSV(source.bytes, {
      delimiter: source.delimiter || 'auto',
      encoding: source.encoding || 'auto',
    });
  const ws = source.book.Sheets[source.sheet];
  if (!ws?.['!ref']) throw new Error('Выберите лист с данными.');
  const { s, e } = decodeRange(ws['!ref']);
  const start = source.header ? source.header - 1 : s.r;
  if (!Number.isInteger(start) || start < 0 || start > e.r)
    throw new Error('Укажите номер строки заголовков внутри таблицы.');
  if (e.c + 1 > LIMITS.columns || e.r - start > LIMITS.rows || (e.c + 1) * (e.r - start + 1) > LIMITS.cells)
    throw new Error(
      'Диапазон XLSX слишком большой. Уберите пустые форматированные ячейки или выгрузите CSV.',
    );
  const meta = { formulas: 0 },
    lines = [],
    rows = [];
  let headers, cols, headerLine;
  for (let r = start; r <= e.r; r++) {
    const row = [];
    for (let c = s.c; c <= e.c; c++) {
      const addr = encodeCell({ r, c });
      row.push(cellText(ws[addr], addr, meta));
    }
    if (!row.some((x) => x.trim())) {
      if (r === start && source.header) throw new Error('В выбранной строке нет названий столбцов.');
      continue;
    }
    if (!headers) {
      cols = row.map((v, i) => (v.trim() ? i : -1)).filter((i) => i !== -1);
      headers = cols.map((i) => row[i].trim());
      headerLine = r + 1;
      if (new Set(headers).size !== headers.length)
        throw new Error(
          'В строке ' +
            headerLine +
            ' повторяются названия. Проверьте номер строки шапки или переименуйте столбцы.',
        );
      continue;
    }
    if (cols.length !== row.length) {
      const used = new Set(cols);
      const missing = row.findIndex((v, i) => v.trim() && !used.has(i));
      if (missing >= 0)
        throw new Error('У столбца ' + encodeCol(s.c + missing) + ' нет названия. Проверьте строку шапки.');
    }
    rows.push(cols.map((i) => row[i]));
    lines.push(r + 1);
  }
  if (!headers) throw new Error('В выбранном диапазоне нет заголовков.');
  return { headers, lines, rows, encoding: 'XLSX', delimiter: null, headerLine, formulas: meta.formulas };
}

const headerStyle = {
  font: { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 },
  fill: { patternType: 'solid', fgColor: { argb: 'FF153F38' } },
  alignment: { vertical: 'middle', wrapText: true },
};
const moneyStyle = { numFmt: '#,##0.00' };
const statuses = {
  Добавлено: ['D6F5E5', '11553C'],
  Изменено: ['DFEAFF', '2048A5'],
  Удалено: ['FCE3DC', 'A53520'],
  'Дубль ключа': ['FFF1C7', '734D00'],
  'Пустой ключ': ['FFF1C7', '734D00'],
  'Без изменений': ['F1F3F4', '48504C'],
  'В наличии': ['D6F5E5', '11553C'],
  Частично: ['FFF1C7', '734D00'],
  'Нет в наличии': ['FCE3DC', 'A53520'],
  Проверить: ['FFF1C7', '734D00'],
  'Не подобрано': ['FCE3DC', 'A53520'],
};
export async function excel(sheets) {
  const book = createWorkbook();
  let cells = 0;
  for (const { name, rows, widths = [], money = [], statusColumn, filter = true } of sheets) {
    if (!rows?.[0]?.length) throw new Error('У листа нет заголовков.');
    cells += rows.length * rows[0].length;
    if (cells > 1100000)
      throw new Error('Отчёт превышает 1,1 млн ячеек. Выберите часть строк или сохраните CSV.');
    for (const row of rows)
      for (const val of row) {
        if (typeof val === 'string' && val.length > 32767)
          throw new Error('Одна из ячеек длиннее лимита Excel. Сократите текст или выгрузите CSV.');
        if (val != null && typeof val !== 'string' && (typeof val !== 'number' || !Number.isFinite(val)))
          throw new Error('Недопустимое значение в отчёте.');
      }
    const sheet = arrayToSheet(rows);
    styleRange(sheet, 'A1:' + encodeCol(rows[0].length - 1) + '1', headerStyle);
    setRowHeight(sheet, 0, 30);
    for (let c = 0; c < rows[0].length; c++) {
      const width =
        widths[c] ||
        Math.min(45, Math.max(14, ...rows.slice(0, 80).map((row) => String(row[c] ?? '').length + 3)));
      setColumnWidth(sheet, c, width);
    }
    for (let r = 1; r < rows.length; r++) {
      for (const c of money) {
        const cell = sheet[encodeCell({ r, c })];
        if (cell?.t === 'n') cell.s = moneyStyle;
      }
      if (statusColumn != null && Object.hasOwn(statuses, rows[r][statusColumn])) {
        const [bg, fg] = statuses[rows[r][statusColumn]];
        const cell = sheet[encodeCell({ r, c: statusColumn })];
        if (cell)
          cell.s = {
            font: { bold: true, color: { argb: 'FF' + fg } },
            fill: { patternType: 'solid', fgColor: { argb: 'FF' + bg } },
          };
      }
    }
    if (filter && rows.length > 1) sheet['!autofilter'] = { ref: sheet['!ref'] };
    freezePanes(sheet, { ySplit: 1 });
    appendSheet(book, sheet, name);
  }
  return write(book, {
    type: 'array',
    cellStyles: true,
    compression: true,
    maxWorksheetCells: 2500000,
    maxWorkbookCells: 3500000,
  });
}
