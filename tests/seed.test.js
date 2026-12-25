// Roda o src/seed.ts num processo proprio, com o Deezer falso do tests/deezer-seed.js e uma
// pasta temporaria.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { CATEGORIES } from '../src/categories.ts';
import { tempDir } from './helpers.js';

const SEED = path.join(import.meta.dirname, '..', 'src', 'seed.ts');
const FAKE = pathToFileURL(path.join(import.meta.dirname, 'deezer-seed.js')).href;
const [, broken] = CATEGORIES; // o segundo modo, na segunda pagina da primeira playlist

function seed(file, fail = '', args = []) {
  const run = spawnSync(process.execPath, ['--import', FAKE, SEED, ...args], {
    env: { ...process.env, TRACKS_FILE: file, SEED_FALHA: fail }, encoding: 'utf-8', timeout: 30000,
  });
  const tracks = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : null;
  return { code: run.status, output: `${run.stdout}\n${run.stderr}`, tracks };
}
const counts = tracks => Object.fromEntries(Object.entries(tracks).map(([id, c]) => [id, c.tracks.length]));
const full = Object.fromEntries(CATEGORIES.map(c => [c.id, c.playlists.length * 300]));
const oldList = () => Object.fromEntries(CATEGORIES.map(c => [c.id, {
  name: c.name, description: c.description, tracks: [{ title: `Antiga ${c.id}`, artist: 'A', album: '', preview: 'p', cover: '', deezerId: 1 }],
}]));

test('seed: a página que falha é pedida de novo, e a lista sai completa', t => {
  const file = path.join(tempDir(t), 'tracks.json');
  const { code, output, tracks } = seed(file, `${broken.playlists[0]}:1:2`);
  assert.equal(code, 0, output);
  assert.deepEqual(counts(tracks), full);
  assert.deepEqual(output.match(/espera de \d+ ms/g), ['espera de 2000 ms', 'espera de 6000 ms']);
});

test('seed: playlist pela metade mantém a lista anterior só daquele modo e sai com erro', t => {
  const file = path.join(tempDir(t), 'tracks.json');
  const before = oldList();
  fs.writeFileSync(file, JSON.stringify(before));
  const { code, output, tracks } = seed(file, `${broken.playlists.at(-1)}:1:99`);
  assert.equal(code, 1, output);
  assert.deepEqual(tracks[broken.id], before[broken.id]);
  assert.deepEqual(counts(tracks), { ...full, [broken.id]: 1 });
  // A ordem dos modos no arquivo e a ordem dos botoes no jogo.
  assert.deepEqual(Object.keys(tracks), CATEGORIES.map(c => c.id));
});

test('seed: sem lista anterior, uma playlist pela metade não grava nada', t => {
  const file = path.join(tempDir(t), 'tracks.json');
  const { code, output, tracks } = seed(file, `${broken.playlists[0]}:1:99`, ['--if-missing']);
  assert.equal(code, 1, output);
  assert.equal(tracks, null);
  // Na proxima subida, com o Deezer de volta, a lista sai inteira.
  const again = seed(file, '', ['--if-missing']);
  assert.equal(again.code, 0, again.output);
  assert.deepEqual(counts(again.tracks), full);
});
