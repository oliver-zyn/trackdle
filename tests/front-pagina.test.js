import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { STEP_SECS } from '../public/js/rules.js';
import { startApp } from './helpers.js';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const html = readFileSync(`${publicDir}index.html`, 'utf8');
const modules = readdirSync(`${publicDir}js`).filter(f => f.endsWith('.js'));

test('index.html: nenhum atributo on* e um único script, em módulo', () => {
  assert.deepEqual(html.match(/<[^>]*\son[a-z]+\s*=/gi), null);
  assert.deepEqual(html.match(/<script[^>]*>/g), ['<script type="module" src="js/main.js">']);
});

test('módulos: o HTML gerado em JavaScript também não tem atributo on*', () => {
  for (const file of modules) {
    assert.equal(/\son[a-z]+=["']/.test(readFileSync(`${publicDir}js/${file}`, 'utf8')), false, file);
  }
});

test('todo id usado nos módulos existe no index.html', () => {
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
  for (const file of modules) {
    const src = readFileSync(`${publicDir}js/${file}`, 'utf8');
    for (const [, id] of src.matchAll(/(?:byId|inputById|imgById|getElementById)\('([a-z-]+)'\)/g)) {
      assert.ok(ids.has(id), `${file}: falta #${id}`);
    }
  }
});

test('ajuda: diz as durações do trecho', () => {
  const help = html.slice(html.indexOf('id="help-modal"')).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  assert.ok(help.includes(`(${STEP_SECS.slice(0, -1).join(', ')} e ${STEP_SECS.at(-1)} segundos)`));
});

test('player: o toque durante o trecho para, e o ícone é de parar', () => {
  const button = html.match(/<button[^>]*id="btn-play"[\s\S]*?<\/button>/)[0];
  assert.match(button, /class="icon-play"/);
  assert.match(button, /class="icon-stop"/);
  // Nada de simbolo de pausa: o trecho sempre recomeca do inicio.
  assert.equal(/\\u23F8|\u23F8/i.test(readFileSync(`${publicDir}js/player.js`, 'utf8')), false);
});

test('"ouvir no deezer": fica no resultado, escondido e sem endereço até a rodada acabar', () => {
  const result = html.slice(html.indexOf('id="modal"'), html.indexOf('id="stats-modal"'));
  const link = result.match(/<a\s[^>]*id="btn-deezer"[^>]*>/)[0];
  assert.match(link, /class="btn-deezer hidden"/);
  assert.match(link, /rel="noopener noreferrer"/);
  assert.equal(link.includes('href'), false);
  // O endereco so e posto pela janela de resultado, que nao abre com a rodada em andamento.
  const using = modules.filter(f => readFileSync(`${publicDir}js/${f}`, 'utf8').includes('.deezerUrl'));
  assert.deepEqual(using, ['modals.js']);
});

test('README: o link do jogo vem antes da imagem', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const link = readme.indexOf('https://trackdle.com.br');
  assert.ok(link > 0 && link < readme.indexOf('docs/demo.png'));
  assert.equal(readme.includes('não foi publicada'), false);
});

// Largura e altura ficam no cabecalho do PNG (bloco IHDR).
async function pngSize(res) {
  assert.equal(res.status, 200, res.url);
  assert.equal(res.headers.get('content-type'), 'image/png', res.url);
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.toString('latin1', 1, 4), 'PNG');
  return [buf.readUInt32BE(16), buf.readUInt32BE(20)];
}

test('prévia do link: imagem de 1200 x 630 com endereço completo', async t => {
  const { get } = await startApp(t);
  const meta = Object.fromEntries([...html.matchAll(/<meta\s+property="(og:[^"]+)"\s+content="([^"]*)"/g)].map(m => [m[1], m[2]]));
  assert.equal(meta['og:url'], 'https://trackdle.com.br/');
  const image = new URL(meta['og:image']);
  assert.equal(image.origin, 'https://trackdle.com.br');
  assert.deepEqual(await pngSize(await get(image.pathname)), [1200, 630]);
  assert.deepEqual([meta['og:image:width'], meta['og:image:height']], ['1200', '630']);
  assert.ok(meta['og:image:alt']);
});

test('ícone da tela do celular: iPhone e manifesto do Android', async t => {
  const { get } = await startApp(t);
  const apple = html.match(/<link rel="apple-touch-icon" href="([^"]+)"/)?.[1];
  assert.deepEqual(await pngSize(await get(`/${apple}`)), [180, 180]);
  const res = await get(`/${html.match(/<link rel="manifest" href="([^"]+)"/)?.[1]}`);
  assert.equal(res.status, 200);
  const { icons } = await res.json();
  assert.deepEqual(icons.map(i => i.sizes), ['192x192', '512x512']);
  for (const icon of icons) {
    const side = Number(icon.sizes.split('x')[0]);
    assert.deepEqual(await pngSize(await get(`/${icon.src}`)), [side, side]);
  }
});

// O navegador so abre a pagina se cada import existir e vier como JavaScript.
test('o app serve o main.js e tudo o que ele importa', async t => {
  const { get } = await startApp(t);
  const pending = ['/js/main.js'];
  const seen = new Set();
  while (pending.length) {
    const path = pending.pop();
    if (seen.has(path)) continue;
    seen.add(path);
    const res = await get(path);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get('content-type'), /javascript/, path);
    const code = await res.text();
    for (const [, spec] of code.matchAll(/^(?:import|export)\s[^;]*?from\s+'([^']+)'/gms)) {
      pending.push(new URL(spec, `http://x${path}`).pathname);
    }
  }
  assert.ok(seen.has('/js/normalize.js'), 'normalize.js fora da página');
  assert.ok(seen.has('/js/rules.js'), 'rules.js fora da página');
});
