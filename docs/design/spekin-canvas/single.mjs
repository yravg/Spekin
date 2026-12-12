// Writes one board as a single self-contained HTML file (stylesheet, fonts and the canvas runtime inlined), so it
// opens from disk or as an e-mail attachment: node single.mjs S58  ->  offline/S58-<name>.html
// Inline, the runtime's "<script" and "<!--" strings (all inside JS string literals) are written as \x3C so the HTML
// parser does not read them as markup.
// Fonts are Inter and JetBrains Mono (SIL OFL 1.1, notices in project/fonts/); embedding them is allowed.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
const HERE = fileURLToPath(new URL('.', import.meta.url));
const id = process.argv[2];
const file = fs.readdirSync(HERE + 'project').find((f) => id && f.startsWith(id + '-') && f.endsWith('.dc.html'));
if (!file) { console.log('usage: node single.mjs <board id>, e.g. S58'); process.exit(2); }
let css = fs.readFileSync(HERE + 'project/spekin.css', 'utf8');
css = css.replace(/url\((fonts\/[^)]+\.woff2)\)/g, (_, f) => `url(data:font/woff2;base64,${fs.readFileSync(HERE + 'project/' + f).toString('base64')})`);
const js = fs.readFileSync(HERE + 'project/support.js', 'utf8').replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '\\x3C!--').replace(/<script/gi, '\\x3Cscript');
let html = fs.readFileSync(HERE + 'project/' + file, 'utf8');
html = html.replace('<link rel="stylesheet" href="spekin.css">', () => `<style>${css}</style>`);
html = html.replace('<script src="./support.js"></script>', () => `<script>${js}</script>`);
if (/href="spekin\.css"|src="\.\/support\.js"/.test(html)) { console.log('could not inline the stylesheet or the runtime'); process.exit(1); }
const out = HERE + 'offline/' + file.replace('.dc.html', '.html');
fs.writeFileSync(out, html);
console.log('wrote ' + out.slice(HERE.length) + ' (' + Math.round(html.length / 1024) + ' KB)');
