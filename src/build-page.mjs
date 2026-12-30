import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const root = fileURLToPath(new URL('../', import.meta.url));
const fontRoot = join(root, 'node_modules/@fontsource-variable/manrope');
const read = (p) => readFile(p, 'utf8');
const escaped = (s) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const glyph =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><rect width="40" height="40" rx="12" fill="#123f36"/><path d="M10 12h14M10 19h7M10 26h7" fill="none" stroke="#e0fa89" stroke-width="3.3" stroke-linecap="round"/><circle cx="25" cy="21.5" r="5.5" stroke="white" fill="none" stroke-width="2.7"/><path d="m29 26 4 4" stroke="white" stroke-width="3" stroke-linecap="round"/></svg>';
export async function buildPage({
  entry,
  destination,
  title,
  description,
  extraCSS = '',
  notices = '',
  head = '',
  fallback = '',
}) {
  const compiled = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    minify: true,
    charset: 'utf8',
    format: 'iife',
    platform: 'browser',
    target: ['chrome102', 'firefox115', 'safari17'],
    legalComments: 'inline',
  });
  const js = compiled.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
  let fonts = '';
  for (const [key, range] of [
    ['latin', 'U+0000-00FF,U+2000-206F,U+20AC,U+2212'],
    ['cyrillic', 'U+0400-045F,U+0490-0491,U+2116'],
    ['latin-ext', 'U+0100-024F,U+20BD'],
  ]) {
    const data = await readFile(join(fontRoot, 'files', 'manrope-' + key + '-wght-normal.woff2'));
    fonts +=
      '@font-face{font-family:Manrope;font-weight:200 800;font-display:swap;src:url(data:font/woff2;base64,' +
      data.toString('base64') +
      ') format("woff2");unicode-range:' +
      range +
      '}';
  }
  const licenses =
    'xlsx-format, Sebastian Software GmbH. Based on SheetJS, Copyright (C) 2012-present SheetJS LLC. Bundled and minified.\n' +
    (await read(join(root, 'node_modules/xlsx-format/LICENSE'))) +
    '\n\nManrope\n' +
    (await read(join(fontRoot, 'LICENSE'))) +
    '\n\n' +
    notices;
  const css = fonts + (await read(join(root, 'src/styles.css'))) + extraCSS;
  const html = [
    '<!doctype html><html lang="ru"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#f5f7f4">',
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'\">",
    '<meta name="referrer" content="no-referrer"><title>' + escaped(title) + '</title>',
    '<meta name="description" content="' +
      escaped(description) +
      '"><link rel="icon" href="data:image/svg+xml,' +
      encodeURIComponent(glyph) +
      '">',
    head,
    '<style>' +
      css +
      '</style></head><body><div id="app">' +
      fallback +
      '<noscript>Для расчётов в браузере включите JavaScript.</noscript></div>',
    '<dialog id="licenses"><div class="dialog-title"><h2>Компоненты и лицензии</h2><form method="dialog"><button class="icon-button" aria-label="Закрыть">×</button></form></div><pre>' +
      escaped(licenses) +
      '</pre></dialog>',
    '<script>' + js + '</script></body></html>',
  ].join('\n');
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, html);
  console.log('Built ' + destination + ' (' + Math.round(Buffer.byteLength(html) / 1024) + ' KiB)');
}
