import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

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

test('o normalize e as regras carregam fora do navegador', async () => {
  const { normalize } = await import('../public/js/normalize.js');
  const { applyResult } = await import('../public/js/rules.js');
  assert.equal(typeof applyResult, 'function');
  assert.equal(typeof normalize, 'function');
});
