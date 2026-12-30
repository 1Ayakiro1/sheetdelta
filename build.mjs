import { buildPage } from './src/build-page.mjs';
import { fileURLToPath } from 'node:url';
const path = (file) => fileURLToPath(new URL(file, import.meta.url));
await buildPage({
  entry: path('src/app.mjs'),
  destination: path('docs/index.html'),
  title: 'Сравнить два прайса Excel и CSV по артикулу бесплатно — ПрайсЛинза',
  description:
    'Сверка прайсов XLSX, CSV и таблиц из буфера по артикулу или ID. Изменения цен и остатков, дубли и новые позиции. Скачайте отчёт Excel без отправки данных на сервер.',
  head: '<link rel="canonical" href="https://1ayakiro1.github.io/sheetdelta/"><meta property="og:type" content="website"><meta property="og:title" content="ПрайсЛинза · Сверка прайсов по артикулу"><meta property="og:description" content="Сравните два прайса Excel прямо в браузере. Без регистрации и загрузки таблиц на сервер."><meta property="og:image" content="https://1ayakiro1.github.io/sheetdelta/preview.png">',
  fallback:
    '<main><h1>Сверка прайсов по артикулу</h1><p>ПрайсЛинза сравнивает два прайса Excel или CSV прямо в браузере. Показывает изменения цен и остатков, новые и пропавшие позиции, дубликаты и пустые артикулы.</p></main>',
});
