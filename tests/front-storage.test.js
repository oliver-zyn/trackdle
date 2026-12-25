// As chaves e o formato do localStorage sao o progresso de quem ja joga. Os nomes aparecem
// por extenso aqui de proposito: se um deles mudar no storage.js, o teste falha.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { game } from '../public/js/state.js';
import {
  dayResult, loadState, loadStats, markHelpSeen, saveMode, saveState, saveStats,
  saveVolume, savedMode, savedVolume, seenHelp,
} from '../public/js/storage.js';

const stored = new Map();
let full = false;
globalThis.localStorage = {
  getItem: key => stored.get(key) ?? null,
  setItem: (key, value) => {
    if (full) throw new Error('QuotaExceededError');
    stored.set(key, String(value));
  },
};

const DAY = '2026-12-20';
const guesses = [{ skipped: true, correct: false }];
const stats = { played: 9, won: 8, streak: 5, maxStreak: 5, dist: [1, 2, 3, 1, 1] };

beforeEach(() => {
  stored.clear();
  full = false;
  game.currentMode = 'rock';
  game.daily = { day: DAY };
  game.guesses = [];
  game.phase = 'playing';
});

test('jogo salvo: a rodada de hoje é lida da chave do modo', () => {
  stored.set('trackdle_state_rock', `{"day":"${DAY}","guesses":[{"skipped":true,"correct":false}],"phase":"lost"}`);
  assert.deepEqual(loadState(), { day: DAY, guesses, phase: 'lost' });
  assert.equal(dayResult('rock'), 'lost');
  assert.equal(dayResult('pop'), null);
});

test('jogo salvo: rodada de outro dia ou texto estragado não voltam', () => {
  stored.set('trackdle_state_rock', '{"day":"2026-12-19","guesses":[],"phase":"won"}');
  assert.equal(loadState(), null);
  assert.equal(dayResult('rock'), null);
  stored.set('trackdle_state_rock', '{');
  assert.equal(loadState(), null);
  assert.equal(dayResult('rock'), null);
});

test('jogo salvo: grava na mesma chave e no mesmo formato', () => {
  game.guesses = guesses;
  game.phase = 'won';
  saveState();
  assert.deepEqual([...stored], [['trackdle_state_rock', `{"day":"${DAY}","guesses":[{"skipped":true,"correct":false}],"phase":"won"}`]]);
});

test('estatísticas: lidas e gravadas na chave do modo', () => {
  assert.deepEqual(loadStats(), { played: 0, won: 0, streak: 0, maxStreak: 0, dist: [0, 0, 0, 0, 0] });
  stored.set('trackdle_stats_rock', JSON.stringify(stats));
  assert.deepEqual(loadStats(), stats);
  stored.clear();
  saveStats(stats);
  assert.deepEqual([...stored], [['trackdle_stats_rock', JSON.stringify(stats)]]);
});

test('modo, volume e ajuda vista: mesmas chaves', () => {
  assert.deepEqual([savedMode(), savedVolume(), seenHelp()], [null, '80', false]);
  saveMode('br');
  saveVolume('35');
  markHelpSeen();
  assert.deepEqual([...stored], [['trackdle_mode', 'br'], ['trackdle_volume', '35'], ['trackdle_seen_help', '1']]);
  assert.deepEqual([savedMode(), savedVolume(), seenHelp()], ['br', '35', true]);
});

test('armazenamento cheio: vale o que está na memória, até poder gravar de novo', () => {
  stored.set('trackdle_stats_rock', JSON.stringify({ ...stats, played: 1 }));
  full = true;
  game.guesses = guesses;
  game.phase = 'lost';
  saveState();
  saveStats(stats);
  assert.equal(saveMode('rock'), false);
  assert.deepEqual([loadState()?.phase, dayResult('rock'), savedMode()], ['lost', 'lost', 'rock']);
  assert.deepEqual(loadStats(), stats);
  assert.equal(stored.size, 1);

  full = false;
  saveStats({ ...stats, played: 10 });
  assert.equal(saveMode('rock'), true);
  assert.equal(JSON.parse(stored.get('trackdle_stats_rock')).played, 10);
  // Depois de gravar, volta a valer o navegador (outra aba pode ter mudado).
  stored.set('trackdle_stats_rock', JSON.stringify({ ...stats, played: 11 }));
  assert.equal(loadStats().played, 11);
});
