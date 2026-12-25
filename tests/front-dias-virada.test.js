// Dias anteriores com a rodada de ontem ainda na tela, e com outra aba aberta. Os testes
// seguem a mesma pagina, na ordem.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeStorage, openGame, settle } from './tela.js';

const DAY_S = 86400;
const miss = { skipped: true, correct: false };
const server = { day: '2027-03-10', nextDayIn: 3600 };
const songOf = day => ({ title: `Música de ${day}`, artist: 'Cantora', album: '', cover: '', day, dayNumber: 7, deezerUrl: null });
const storage = fakeStorage({
  trackdle_seen_help: '1',
  trackdle_stats_popular: JSON.stringify({ played: 9, won: 8, streak: 5, maxStreak: 6, dist: [1, 2, 3, 1, 1], lastWinDay: '2027-03-09', lastPlayedDay: '2027-03-09' }),
});
const { $, commitGuess, pass, requests, skip, visible } = await openGame({
  storage,
  now: Date.parse('2027-03-10T12:00:00Z'),
  today: () => ({ ...songOf(server.day), ...server }),
  past: u => ({
    body: u.pathname === '/api/days'
      ? ['2027-03-12', '2027-03-11', '2027-03-10', '2027-03-08'].map(day => ({ day, dayNumber: 7, audio: true }))
      : { ...songOf(u.searchParams.get('day')), mode: 'popular', audio: true },
  }),
});
const stored = key => JSON.parse(storage.items.get(`trackdle_${key}_popular`) ?? 'null');
const row = day => $('past-list').children.map(li => li.children[0]).find(b => b.dataset.day === day);
const openList = async () => { $('btn-past').click(); await settle(); };
const pick = async day => { await openList(); row(day).click(); await settle(); };
const guess = day => commitGuess({ title: `Música de ${day}`, artist: 'Cantora' });
const nextDay = day => Object.assign(server, { day, nextDayIn: DAY_S });

test('ouvida ontem e sem palpite: na lista, ela continua sendo a rodada que conta', async () => {
  $('btn-play').click();
  await settle();
  nextDay('2027-03-11');
  await pass(3600 * 1000 + 30000);
  assert.equal(visible('day-notice'), true);
  await pick('2027-03-10');
  assert.deepEqual([visible('past-modal'), visible('past-bar')], [false, false]);
  guess('2027-03-10');
  assert.deepEqual([stored('stats').streak, stored('stats').lastWinDay], [6, '2027-03-10']);
  await pass(1400);
});

test('o servidor virou e a página ainda não: a rodada de hoje também não vira dia anterior', async () => {
  $('btn-modal-new-day').click();
  await settle();
  skip();
  for (const first of [null, '2027-03-08']) {
    // Vindo direto da rodada, ou de outro dia anterior.
    if (first) await pick(first);
    await pick('2027-03-11');
    assert.deepEqual([visible('past-bar'), $('history').children.length], [false, 1], first ?? 'direto');
  }
});

test('duas abas: a rodada de ontem terminada depois da de hoje começar aparece com o resultado', async () => {
  nextDay('2027-03-12');
  await pass(DAY_S * 1000);
  // A outra aba comecou o dia 12.
  const other = JSON.stringify({ day: '2027-03-12', guesses: [miss], phase: 'playing' });
  storage.items.set('trackdle_past_popular', JSON.stringify({ '2027-03-11': { guesses: [miss], phase: 'playing' } }));
  storage.items.set('trackdle_state_popular', other);
  guess('2027-03-11');
  assert.equal(stored('stats').streak, 7);
  assert.equal(storage.items.get('trackdle_state_popular'), other);
  await pass(1400);
  $('btn-close-modal').click();
  await openList();
  assert.match(row('2027-03-11').attributes['aria-label'], /: acertou em 2 tentativas$/);
  $('btn-close-past').click();
});

test('duas abas: sem resultado, vale a rodada mais adiantada', async () => {
  await pick('2027-03-08');
  storage.items.set('trackdle_past_popular', JSON.stringify({ '2027-03-08': { guesses: [miss, miss, miss], phase: 'playing' } }));
  skip();
  assert.equal(stored('past')['2027-03-08'].guesses.length, 3);
  skip();
  skip();
  skip();
  guess('2027-03-08');
  assert.deepEqual([stored('past')['2027-03-08'].guesses.length, stored('past')['2027-03-08'].phase], [5, 'won']);
  assert.ok(requests.length > 0);
});
