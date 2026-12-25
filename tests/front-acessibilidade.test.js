// Contraste, area de toque e papeis de leitor de tela, lidos do CSS e do HTML. O tamanho na
// tela e o foco dependem do navegador e ficam fora daqui.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { suggestionsNote } from '../public/js/rules.js';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const html = readFileSync(`${publicDir}index.html`, 'utf8');
const css = readFileSync(`${publicDir}style.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const scripts = readdirSync(`${publicDir}js`).map(f => readFileSync(`${publicDir}js/${f}`, 'utf8')).join('\n');

const tokens = Object.fromEntries([...css.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(m => [m[1], m[2]]));
// Regras simples do arquivo: [seletores, corpo].
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(([, selectors, body]) => [selectors.split(',').map(s => s.trim()), body]);

/** "#rrggbb" ou "rgba(r, g, b, a)" em [r, g, b, a]. */
function parse(color) {
  if (color.startsWith('#')) return [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)).concat(1);
  const [r, g, b, a = 1] = color.match(/[\d.]+/g).map(Number);
  return [r, g, b, a];
}
/** Cor que aparece quando "top" e pintada sobre um fundo opaco. */
function over(top, base) {
  const [t, b] = [parse(top), parse(base)];
  const hex = [0, 1, 2].map(i => Math.round(t[i] * t[3] + b[i] * (1 - t[3])).toString(16).padStart(2, '0'));
  return `#${hex.join('')}`;
}
function luminance(color) {
  const [r, g, b] = parse(color).slice(0, 3).map(v => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(text, base) {
  const [a, b] = [luminance(over(text, base)), luminance(base)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
}

test('contraste: a conta bate com os extremos conhecidos', () => {
  assert.equal(contrast('#ffffff', '#000000'), 21);
  assert.equal(contrast('#777777', '#777777'), 1);
});

test('contraste: todo texto usa uma cor com pelo menos 4,5:1', () => {
  // Da pagina, das janelas, do player, da lista de sugestoes, das pilulas dos modos e do
  // dia anterior destacado na lista.
  const dark = [tokens['--bg'], tokens['--surface'], tokens['--surface2'], '#1c1a16', over('rgba(255, 255, 255, 0.05)', tokens['--bg']),
    over('rgba(255, 255, 255, 0.05)', tokens['--surface'])];
  const highlighted = over('rgba(232, 160, 32, 0.14)', '#1c1a16');
  const bases = {
    '--text': [...dark, over('rgba(217, 95, 95, 0.08)', tokens['--surface2']), over('rgba(255, 255, 255, 0.1)', tokens['--surface'])],
    '--soft': dark, '--muted': [...dark, highlighted], '--amber': [...dark, highlighted], '--green': dark, '--red': dark,
    '--ink': [tokens['--amber']],
  };
  for (const [token, list] of Object.entries(bases)) {
    for (const base of list) {
      const ratio = contrast(tokens[token], base);
      assert.ok(ratio >= 4.5, `${token} sobre ${base}: ${ratio.toFixed(2)}`);
    }
  }
  // Cor solta num seletor escaparia da conta acima.
  for (const [selectors, body] of rules) {
    for (const [, value] of body.matchAll(/(?:^|[;\s])color:\s*([^;]+);/g)) {
      const token = value.match(/^var\((--[\w-]+)\)$/)?.[1] ?? value;
      assert.ok(token in bases, `${selectors.join(', ')}: ${value}`);
      // A cor escura so se le sobre o ambar, no proprio seletor ou no botao que o contem.
      if (token === '--ink' && !selectors.includes('.mode-btn.active .st')) {
        assert.match(body, /background:\s*var\(--amber\)/, selectors.join(', '));
      }
    }
  }
  assert.equal(/style="color|\.style\.color/.test(scripts + html), false);
});

test('contraste: nenhum texto é apagado com opacidade', () => {
  const faded = rules
    .filter(([, body]) => Number(body.match(/(?:^|[;\s])opacity:\s*([\d.]+)/)?.[1] ?? 1) < 1)
    .flatMap(([selectors]) => selectors)
    // Quadros de animacao terminam em 1 ou somem com o elemento.
    .filter(s => !/^(from|to|\d+%)$/.test(s));
  // Texto escuro sobre ambar, que tem folga; o play so tem icone.
  assert.deepEqual(faded, ['.btn-retry:hover', '.btn-play:disabled', '.btn-share:hover']);
});

test('toque: todo botão, link e campo tem pelo menos 44 px de altura', () => {
  assert.equal(tokens['--tap'], '44px');
  const tall = new Set(rules
    .filter(([, body]) => /(?:^|[;\s])(?:min-)?height:\s*var\(--tap\)/.test(body))
    .flatMap(([selectors]) => selectors));
  // Maiores que o minimo, com medida propria.
  for (const [selector, height] of [['.btn-play', 'height: 46px'], ['.sug-item', 'min-height: 48px']]) {
    assert.ok(rules.some(([s, body]) => s.includes(selector) && body.includes(height)), selector);
    tall.add(selector);
  }
  const classes = [
    ...[...html.matchAll(/<(?:button|a|input)\s[^>]*?class="([^"]+)"/g)].map(m => m[1]),
    ...[...scripts.matchAll(/<button[^>]*class="([^"]+)"/g)].map(m => m[1]),
    'mode-btn', 'sug-item', 'past-day',
  ];
  assert.ok(classes.length >= 15);
  for (const names of classes) {
    assert.ok(names.split(/\s+/).some(c => tall.has(`.${c}`)), names);
  }
  assert.ok(tall.has('.next-grid button'));
  // Os botoes so com icone nao tem texto que garanta a largura.
  for (const [selector, width] of [['.btn-header', 'var(--tap)'], ['.btn-mute', 'var(--tap)'], ['.btn-play', '46px']]) {
    const body = rules.find(([s]) => s.includes(selector))[1];
    assert.equal(body.match(/(?:^|[;\s])width:\s*([^;]+);/)?.[1], width, selector);
  }
});

test('janelas: cada uma é um diálogo com título e recebe o foco', () => {
  const overlays = html.split('<div class="overlay hidden"').slice(1);
  assert.equal(overlays.length, 4);
  for (const overlay of overlays) {
    const panel = overlay.match(/<div\s+class="modal"([^>]*)>/)[1];
    assert.match(panel, /role="dialog"/);
    assert.match(panel, /aria-modal="true"/);
    assert.match(panel, /tabindex="-1"/);
    for (const title of panel.match(/aria-labelledby="([^"]+)"/)[1].split(' ')) {
      assert.ok(overlay.includes(`id="${title}"`), title);
    }
  }
});

test('leitor de tela: a busca é uma lista de opções e o volume tem nome', () => {
  const field = html.match(/<input\s[^>]*id="ginput"[^>]*>/)[0];
  assert.match(field, /role="combobox"/);
  assert.match(field, /aria-label="/);
  assert.match(html, /id="search-status" role="status"/);
  assert.match(html.match(/<input\s[^>]*id="volume-slider"[^>]*>/)[0], /aria-label="volume"/);
  assert.match(html.match(/<button\s[^>]*id="btn-mute"[^>]*>/)[0], /aria-label="/);
  assert.equal(suggestionsNote(5), '5 sugestões. setas para navegar, enter escolhe a primeira.');
  assert.match(suggestionsNote(1), /^1 sugestão\./);
});

test('movimento reduzido: sem animação nem transição, menos a barra do trecho', () => {
  const start = css.indexOf('@media (prefers-reduced-motion: reduce)');
  assert.ok(start > 0, 'falta o prefers-reduced-motion');
  const block = css.slice(start).replace(/\s+/g, ' ');
  assert.match(block, /\*:not\(\.progress-fill\), \*::before, \*::after \{ animation: none !important; transition: none !important; \}/);
  assert.match(block, /\.confetti-container \{ display: none; \}/);
});

test('busca: letra de 16 px (menos que isso dá zoom no iPhone) e o tamanho que o servidor aceita', () => {
  const field = rules.find(([selectors]) => selectors.includes('.ginput'))[1];
  assert.match(field, /font-size:\s*16px/);
  const max = html.match(/<input\s[^>]*id="ginput"[^>]*>/)[0].match(/maxlength="(\d+)"/)?.[1];
  const server = readFileSync(new URL('../src/app.ts', import.meta.url), 'utf8');
  assert.equal(max, server.match(/SEARCH_MAX_CHARS = (\d+)/)?.[1]);
  assert.ok(max);
});
