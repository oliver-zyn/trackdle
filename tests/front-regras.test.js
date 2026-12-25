import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIO_SECS, STEP_SECS, alreadyTried, applyResult, barPercent, clipSecs, currentStreak, dayTime, emptyStats, formatRemaining,
  judgeGuess, modeUrl, openingMode, prevDay, resultLabel, shareText,
} from '../public/js/rules.js';
import { trackKey } from '../public/js/normalize.js';

const stats = extra => ({ ...emptyStats(), ...extra });
const win = (s, day, guessCount = 1) => applyResult(s, { day, won: true, guessCount });
const loss = (s, day) => applyResult(s, { day, won: false, guessCount: 5 });

test('dia: só datas que existem, e o dia anterior em UTC', () => {
  assert.equal(dayTime('2026-02-31'), null);
  assert.equal(dayTime('2026-1-01'), null);
  assert.equal(dayTime(undefined), null);
  assert.equal(prevDay('2027-01-01'), '2026-12-31');
  assert.equal(prevDay('2028-03-01'), '2028-02-29');
  assert.equal(prevDay('x'), null);
});

test('sequência: vitórias em dias seguidos somam, dia pulado recomeça, derrota zera', () => {
  let s = win(emptyStats(), '2026-12-10', 2);
  assert.deepEqual([s.played, s.won, s.streak, s.maxStreak, s.dist[1]], [1, 1, 1, 1, 1]);
  s = win(s, '2026-12-11');
  assert.deepEqual([s.streak, s.maxStreak], [2, 2]);
  s = win(s, '2026-12-14');
  assert.deepEqual([s.streak, s.maxStreak], [1, 2]);
  s = loss(s, '2026-12-15');
  assert.deepEqual([s.played, s.won, s.streak, s.maxStreak], [4, 3, 0, 2]);
});

test('sequência: o mesmo dia, um dia anterior ou um dia inválido não contam', () => {
  const s = win(emptyStats(), '2026-12-10');
  assert.equal(win(s, '2026-12-10'), null);
  assert.equal(win(s, '2026-12-09'), null);
  assert.equal(win(s, undefined), null);
  assert.equal(win(s, 'amanhã'), null);
});

test('sequência: não muda a estatística recebida', () => {
  const before = stats({ dist: [1, 0, 0, 0, 0], played: 1, won: 1 });
  win(before, '2026-12-10', 1);
  assert.deepEqual(before.dist, [1, 0, 0, 0, 0]);
  assert.equal(before.played, 1);
});

test('sequência: estatística antiga, sem data, é mantida e a vitória soma 1', () => {
  const old = stats({ played: 9, won: 8, streak: 5, maxStreak: 5 });
  assert.equal(currentStreak(old, '2026-12-20'), 5);
  const s = win(old, '2026-12-20');
  assert.deepEqual([s.streak, s.maxStreak, s.lastWinDay, s.lastPlayedDay], [6, 6, '2026-12-20', '2026-12-20']);
});

test('sequência mostrada: vale a vitória de hoje ou de ontem, senão é 0', () => {
  const s = stats({ streak: 3, lastWinDay: '2026-12-18', lastPlayedDay: '2026-12-18' });
  assert.equal(currentStreak(s, '2026-12-19'), 3);
  assert.equal(currentStreak(s, '2026-12-18'), 3);
  assert.equal(currentStreak(s, '2026-12-20'), 0);
  assert.equal(currentStreak(s, undefined), 3);
});

test('palpite: música certa, só o artista, ou nada', () => {
  const answer = { title: 'Dona (Ao Vivo)', artist: 'Roupa Nova' };
  assert.deepEqual(judgeGuess({ title: 'Dona', artist: 'Roupa Nova' }, answer),
    { title: 'Dona', artist: 'Roupa Nova', correct: true, correctArtist: true, skipped: false });
  const same = judgeGuess({ title: 'Outra', artist: 'roupa nova' }, answer);
  assert.deepEqual([same.correct, same.correctArtist], [false, true]);
  const none = judgeGuess({ title: 'Dona', artist: 'Outro' }, answer);
  assert.deepEqual([none.correct, none.correctArtist], [false, false]);
});

test('palpite repetido: conta pela música, ignora os pulados', () => {
  const guesses = [{ skipped: true, correct: false }, { title: 'Song - Remastered', artist: 'A', skipped: false, correct: false }];
  assert.equal(alreadyTried({ title: 'Song', artist: 'a' }, guesses), true);
  assert.equal(alreadyTried({ title: 'Song', artist: 'B' }, guesses), false);
});

test('chave da música: a mesma do /api/search', () => {
  assert.equal(trackKey('Dona (Ao Vivo)', 'Roupa Nova'), 'dona|roupa nova');
});

test('texto de compartilhar: igual ao de antes, sem nomes de músicas', () => {
  const guesses = [
    { skipped: true, correct: false },
    { correct: false, correctArtist: false, skipped: false, title: 'x', artist: 'y' },
    { correct: false, correctArtist: true, skipped: false, title: 'x', artist: 'y' },
    { correct: true, correctArtist: true, skipped: false, title: 'x', artist: 'y' },
  ];
  assert.equal(shareText({ dayNumber: 177, modeName: 'Pop', guesses, phase: 'won', url: 'https://trackdle.com.br' }),
    'TRACKDLE #177 (Pop)\n⬜🟥🟨🟩\n4/5\nhttps://trackdle.com.br');
  assert.equal(shareText({ dayNumber: 1, modeName: 'Rock', guesses: [guesses[0]], phase: 'lost', url: 'u' }),
    'TRACKDLE #1 (Rock)\n⬜\nX/5\nu');
});

test('link do modo: o endereço compartilhado abre o mesmo modo', () => {
  const modes = ['popular', 'br', 'rock'].map(id => ({ id, name: id, description: '', count: 1 }));
  const { search } = new URL(modeUrl('https://trackdle.com.br', 'br'));
  assert.equal(search, '?mode=br');
  assert.deepEqual(openingMode({ search, saved: 'rock', modes }), { mode: 'br', fromLink: true });
});

test('abertura: sem link, ou com um modo que não existe, vale o último jogado', () => {
  const modes = ['alfa', 'popular', 'rock'].map(id => ({ id, name: id, description: '', count: 1 }));
  const open = (search, saved, list = modes) => openingMode({ search, saved, modes: list });
  for (const search of ['', '?mode=', '?mode=nada', '?mode=__proto__', '?mode=ROCK', '?mode[]=rock', '?utm=rock']) {
    assert.deepEqual(open(search, 'rock'), { mode: 'rock', fromLink: false }, search);
    assert.equal(open(search, null).mode, 'popular', search);
    assert.equal(open(search, 'saiu').mode, 'alfa', search);
  }
  assert.equal(open('', null, []).mode, 'popular');
});

test('contagem até a próxima música e rótulo dos modos', () => {
  assert.equal(formatRemaining(3723000), '01:02:03');
  assert.equal(formatRemaining(0), null);
  assert.equal(formatRemaining(NaN), null);
  assert.equal(resultLabel('Rock', 'lost'), 'Rock, errou hoje');
});

// O README promete estes tempos; o ultimo e o do trecho completo, no fim da rodada.
test('duração do trecho a cada tentativa', () => {
  assert.deepEqual(AUDIO_SECS, [1, 2, 5, 10, 16, 30]);
});

test('barra do player: um degrau por tentativa, na escala de 16 s', () => {
  assert.deepEqual(STEP_SECS, [1, 2, 5, 10, 16]);
  assert.deepEqual([0, 1, 2, 3, 4].map(n => clipSecs('playing', n)), STEP_SECS);
  assert.deepEqual(STEP_SECS.map(barPercent), [6.25, 12.5, 31.25, 62.5, 100]);
});

test('barra do player: no fim da rodada, o trecho completo enche a barra', () => {
  for (const phase of ['won', 'lost']) assert.equal(clipSecs(phase, 1), 30);
  assert.equal(barPercent(30), 100);
});
