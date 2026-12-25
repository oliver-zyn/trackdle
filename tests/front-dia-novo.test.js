// Pagina aberta de um dia para o outro. Os testes seguem a mesma pagina, na ordem.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeStorage, openGame, settle } from './tela.js';

const DAY_S = 86400;
const songs = { '2026-12-28': 'Um', '2026-12-29': 'Dois', '2026-12-30': 'Três', '2026-12-31': 'Quatro' };
const server = { day: '2026-12-28', nextDayIn: 60 };
const storage = fakeStorage({ trackdle_seen_help: '1' });
const { $, commitGuess, document, pass, pill, requests, skip, view, visible } = await openGame({
  storage,
  now: Date.parse('2026-12-28T23:59:00Z'),
  today: () => ({ title: songs[server.day], artist: 'Cantora', album: '', cover: '', dayNumber: 7, ...server }),
});
const saved = (what, mode = 'popular') => JSON.parse(storage.items.get(`trackdle_${what}_${mode}`) ?? 'null');
const comeBack = async () => { document.dispatch('visibilitychange'); await settle(); };
const nextDay = (day, nextDayIn = DAY_S) => Object.assign(server, { day, nextDayIn });
const right = () => commitGuess({ title: songs[server.day], artist: 'Cantora' });

beforeEach(() => { requests.length = 0; });

test('antes da virada, voltar para a aba ou tocar no modo não muda nada', async () => {
  await comeBack();
  pill('popular').click();
  await pass(30000);
  assert.deepEqual(requests, []);
  assert.equal(visible('day-notice'), false);
});

test('rodada em andamento: avisa, não some, e a vitória ainda conta para o dia dela', async () => {
  skip();
  nextDay('2026-12-29');
  await pass(30000); // passou da virada com a pagina na tela
  for (const back of [comeBack, async () => pill('popular').click()]) {
    await back();
    assert.deepEqual(requests, []);
    assert.equal(visible('day-notice'), true);
    assert.match($('day-notice-text').textContent, /termine esta rodada antes/);
  }
  assert.equal(saved('state').guesses.length, 1);

  commitGuess({ title: 'Um', artist: 'Cantora' });
  assert.equal(saved('stats').lastWinDay, '2026-12-28');
  assert.equal($('day-notice-text').textContent, 'já tem música nova!');
  await pass(1400);
  assert.equal(visible('modal'), true);
  assert.equal(visible('btn-modal-new-day'), true);
});

test('rodada terminada: fica na tela, e o botão do resultado abre a música nova', async () => {
  await pass(60000);
  assert.deepEqual(requests, []);
  $('btn-modal-new-day').click();
  await settle();
  assert.deepEqual(requests, ['/api/today?mode=popular']);
  assert.deepEqual([view(), visible('modal'), visible('day-notice'), visible('input-area')], ['game', false, false, true]);
  right();
  // A sequencia continua: 28 e 29 seguidos.
  assert.deepEqual([saved('stats').streak, saved('stats').lastWinDay], [2, '2026-12-29']);
  await pass(1400);
  assert.equal(visible('btn-modal-new-day'), false);
});

test('rodada terminada: voltar para a aba no dia seguinte já mostra a música nova', async () => {
  nextDay('2026-12-30');
  document.hidden = true;
  await pass(DAY_S * 1000);
  assert.deepEqual(requests, []); // escondida, espera
  document.hidden = false;
  await comeBack();
  assert.deepEqual(requests, ['/api/today?mode=popular']);
  assert.equal(visible('modal'), false);
  assert.match($('audio').src, /day=2026-12-30/);
});

test('rodada não começada: a página na tela troca sozinha; com o trecho ouvido, avisa', async () => {
  nextDay('2026-12-31');
  await pass(DAY_S * 1000);
  assert.deepEqual(requests, ['/api/today?mode=popular']);
  assert.match($('audio').src, /day=2026-12-31/);

  $('audio').arrive();
  $('btn-play').click();
  await settle();
  await pass(DAY_S * 1000);
  assert.equal(requests.length, 1);
  assert.equal(visible('day-notice'), true);
});

test('aba velha não apaga o resultado mais novo, feito em outra aba', async () => {
  const other = JSON.stringify({ day: '2027-01-01', guesses: [{ title: 'Cinco', artist: 'A', correct: true, skipped: false }], phase: 'won' });
  storage.items.set('trackdle_state_popular', other);
  skip();
  assert.equal(storage.items.get('trackdle_state_popular'), other);
  // A de um dia anterior e trocada, como sempre.
  storage.items.set('trackdle_state_popular', other.replace('2027-01-01', '2026-12-30'));
  skip();
  assert.deepEqual([saved('state').day, saved('state').guesses.length], ['2026-12-31', 2]);
});
