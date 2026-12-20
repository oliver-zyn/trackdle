import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as cal from '../src/calendar.ts';
import { inventedTracks, tempDir, quietLog } from './helpers.js';

const { Calendar, legacyEntry, artistsOf, artistKeys, addDays, parseCalendar } = cal;
const START = '2030-03-12';
const at = iso => Date.parse(iso);

// O script da T-005 simula deploy, virada, seeds novos, reloads e restarts por
// 2 anos e confere todas as regras do calendario. Aqui roda com a lista inventada.
test('regras do calendário em 2 anos simulados (scripts/conferir-calendario.js)', t => {
  const file = path.join(tempDir(t), 'tracks.json');
  fs.writeFileSync(file, JSON.stringify(inventedTracks()));
  const script = path.join(import.meta.dirname, '..', 'scripts', 'conferir-calendario.js');
  const run = spawnSync(process.execPath, [script, '--tracks', file, '--virada', START, '--deploy', '2030-02-20', '--dias', '730'], {
    encoding: 'utf-8',
    timeout: 120000,
  });
  const output = `${run.stdout}\n${run.stderr}`;
  assert.equal(run.status, 0, output);
  assert.match(run.stdout, /tudo certo\./);
  assert.doesNotMatch(run.stdout, /✗/, output);
});

test('regra antiga: tracks[dias desde 2024-01-01 % total], "#número" = posição + 1', () => {
  const tracks = inventedTracks().beta.tracks;
  const days = Math.round((at('2026-12-20') - at('2024-01-01')) / 86400000);
  const idx = days % tracks.length;
  const entry = legacyEntry('2026-12-20', tracks);
  assert.equal(entry.title, tracks[idx].title);
  assert.equal(entry.number, idx + 1);
  assert.equal(legacyEntry('2026-12-21', tracks).number, ((idx + 1) % tracks.length) + 1);
});

test('artistas: duplas e convidado do título contam; AC/DC não é separado', () => {
  assert.deepEqual(artistKeys('Artista A & Artista B'), ['artista a', 'artista b']);
  assert.deepEqual(artistKeys('Zé Neto e Cristiano'), ['ze neto', 'cristiano']);
  assert.deepEqual(artistKeys('Artista A x Artista B'), ['artista a', 'artista b']);
  assert.deepEqual(artistKeys('AC/DC'), ['ac/dc']);
  assert.deepEqual(artistKeys('Beyoncé'), ['beyonce']);
  assert.deepEqual(artistsOf({ title: 'Encontro (feat. Convidada)', artist: 'Cantor' }), ['cantor', 'convidada']);
  assert.deepEqual(artistsOf({ title: 'Encontro ft. Convidada', artist: 'Cantor' }), ['cantor', 'convidada']);
  assert.deepEqual(artistsOf({ title: 'Encontro', artist: 'Cantor' }), ['cantor']);
});

test('seed novo, reload e restart não mudam dias já sorteados', t => {
  const file = path.join(tempDir(t), 'calendar.json');
  const now = at('2030-03-20T15:00:00Z'); // depois da virada
  const tracks = inventedTracks();
  const first = new Calendar({ file, start: START, log: quietLog });
  assert.ok(first.sync(tracks, now));
  const today = first.gameDay(now);
  const drawn = [];
  for (let d = addDays(today, -1); d <= addDays(today, 7); d = addDays(d, 1)) drawn.push(first.entry('alfa', d, tracks.alfa.tracks));
  assert.ok(drawn.every(Boolean), 'faltam dias sorteados a frente');

  // Lista nova: sai a musica de hoje, entram outras.
  const changed = inventedTracks();
  changed.alfa.tracks = changed.alfa.tracks.filter(x => x.title !== drawn[1].title);
  changed.alfa.tracks.push({ title: 'Nova', artist: 'Artista Novo', album: '', cover: '', preview: '', deezerId: 9999 });
  assert.ok(first.sync(changed, now));
  const restarted = new Calendar({ file, start: START, log: quietLog });
  assert.ok(restarted.sync(changed, now + 3600000));
  for (const before of drawn) {
    const after = restarted.entry('alfa', before.day, changed.alfa.tracks);
    assert.deepEqual(after, before, `dia ${before.day} mudou`);
  }
});

test('calendar.json inválido é recusado pelo parseCalendar', () => {
  assert.throws(() => parseCalendar('{"version": 99, "start": "2030-03-12", "modes": {}}'), /versão/);
  assert.throws(() => parseCalendar('{"version": 1, "start": "2030-02-30", "modes": {}}'), /virada/);
  assert.throws(() => parseCalendar('{"version": 1, "start": "2030-03-12", "modes": []}'), /modos/);
});
