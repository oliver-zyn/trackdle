import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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
