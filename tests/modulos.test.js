import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { uniqueTracks } from '../src/search.ts';
import { getCategory, listModes } from '../src/modes.ts';
import { createDeezer } from '../src/deezer.ts';

test('uniqueTracks: ignora o que não é lista ou não tem título e respeita o máximo', () => {
  assert.deepEqual(uniqueTracks(null, 5), []);
  assert.deepEqual(uniqueTracks({ data: [] }, 5), []);
  assert.deepEqual(uniqueTracks([null, 1, { title: 5 }, { artist: { name: 'Só Artista' } }], 5), []);
  assert.deepEqual(uniqueTracks([{ title: 'Sem Artista' }, { title: 'Sem Artista', artist: { name: 42 } }], 5), [
    { title: 'Sem Artista', artist: '' },
  ]);
  const many = Array.from({ length: 10 }, (_, i) => ({ title: `Música ${i}`, artist: { name: 'A' } }));
  assert.equal(uniqueTracks(many, 3).length, 3);
});

test('getCategory: só modos próprios do arquivo, com músicas', () => {
  const data = JSON.parse('{"__proto__": {"tracks": [1]}, "ok": {"tracks": [1]}, "vazio": {"tracks": []}, "torto": {"tracks": "x"}}');
  assert.equal(getCategory(data, 'ok'), data.ok);
  assert.equal(getCategory(data, '__proto__'), data.__proto__);
  for (const mode of ['vazio', 'torto', 'constructor', 'toString', 'nao-existe', ['ok'], { ok: 1 }, undefined, null]) {
    assert.equal(getCategory(data, mode), null, `getCategory(${JSON.stringify(mode)})`);
  }
  assert.equal(getCategory({}, '__proto__'), null);
  assert.deepEqual(listModes({ a: { name: 'A', description: 'a', tracks: [1, 2] }, b: { name: 'B', description: 'b', tracks: [] } }), [
    { id: 'a', name: 'A', description: 'a', count: 2 },
  ]);
});

test('cliente do Deezer: erro com HTTP 200, HTTP de erro e tempo limite no pedido', async () => {
  const seen = [];
  const reply = body => async (url, init) => {
    seen.push({ url, init });
    return body;
  };
  const ok = createDeezer(reply(new Response('{"id": 1}')));
  assert.deepEqual(await ok('/track/1'), { id: 1 });
  assert.equal(seen[0].url, 'https://api.deezer.com/track/1');
  assert.ok(seen[0].init.signal instanceof AbortSignal);

  const quota = createDeezer(reply(new Response('{"error": {"message": "Quota limit exceeded"}}')));
  await assert.rejects(quota('/track/1'), /Quota limit exceeded/);
  const blank = createDeezer(reply(new Response('{"error": {}}')));
  await assert.rejects(blank('/track/1'), /erro do Deezer/);
  const down = createDeezer(reply(new Response('', { status: 503 })));
  await assert.rejects(down('/track/1'), /HTTP 503/);
});

test('package-lock.json: pede a mesma versão do Node que o package.json', () => {
  const read = file => JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf-8'));
  assert.deepEqual(read('package-lock.json').packages[''].engines, read('package.json').engines);
});
