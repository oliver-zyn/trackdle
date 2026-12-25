// Pagina aberta de um dia para o outro. Os testes seguem a mesma pagina, na ordem.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeStorage, openGame, settle } from './tela.js';

const DAY_S = 86400;
const songs = { '2026-12-28': 'Um', '2026-12-29': 'Dois', '2026-12-30': 'Três', '2026-12-31': 'Quatro' };
const server = { day: '2026-12-28', nextDayIn: 60 };
const storage = fakeStorage({ trackdle_seen_help: '1' });
const { $, commitGuess, document, net, pass, pill, requests, skip, view, visible, window } = await openGame({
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
  assert.match($('day-notice-text').textContent, /termine esta rodada antes/);
});

test('aviso: o botão para o som e abre a música nova', async () => {
  $('btn-play').click();
  await settle();
  assert.equal($('audio').paused, false);
  $('btn-new-day').click();
  assert.equal($('audio').paused, true);
  await settle();
  assert.deepEqual(requests, ['/api/today?mode=popular']);
  assert.deepEqual([view(), visible('day-notice')], ['game', false]);
});

test('texto no campo também é rodada começada', async () => {
  $('ginput').value = 'qua';
  await pass(DAY_S * 1000);
  assert.deepEqual([requests.length, visible('day-notice')], [0, true]);
  $('ginput').value = '';
  // Sem texto e sem trecho ouvido desde a carga, troca sozinha.
  await pass(30000);
  assert.deepEqual([requests.length, visible('day-notice')], [1, false]);
});

test('sem rede na volta: o jogo fica na tela com o aviso e tenta de novo', async () => {
  net.down = true;
  await pass(DAY_S * 1000);
  await comeBack();
  assert.deepEqual([view(), visible('day-notice'), $('day-notice-text').textContent], ['game', true, 'já tem música nova!']);
  net.down = false;
  requests.length = 0;
  await pass(30000);
  assert.deepEqual([requests.length, view(), visible('day-notice')], [1, 'game', false]);
});

test('jogada feita enquanto a música nova ainda carrega não some', async () => {
  let release;
  net.wait = new Promise(resolve => { release = resolve; });
  await pass(DAY_S * 1000);
  assert.equal(requests.length, 1);
  right(); // acerta de primeira, antes da resposta
  net.wait = null;
  release();
  await settle();
  assert.deepEqual([$('history').children.length, visible('input-area'), visible('day-notice')], [1, false, true]);
  $('btn-new-day').click();
  await settle();
  storage.items.delete('trackdle_state_popular');
  $('btn-new-day').click();
  await settle();
  assert.equal(visible('input-area'), true);
});

test('página que volta do histórico do navegador também confere o dia', async () => {
  document.hidden = true;
  await pass(DAY_S * 1000);
  document.hidden = false;
  window.dispatch('pageshow', { persisted: true });
  await settle();
  assert.equal(requests.length, 1);
});

test('rodada em andamento não some ao passar por outro modo', async () => {
  skip();
  skip();
  await pass(DAY_S * 1000);
  const { src } = $('audio');
  pill('rock').click();
  await settle();
  assert.deepEqual([requests, $('history').children.length], [['/api/today?mode=rock'], 0]);
  pill('popular').click();
  await settle();
  assert.equal(requests.length, 1);
  assert.deepEqual([$('history').children.length, $('audio').src, visible('day-notice')], [2, src, true]);
  $('btn-new-day').click();
  await settle();
  assert.deepEqual([requests.length, visible('day-notice')], [2, false]);
  // Com o jogo de hoje aberto, trocar de modo busca de novo, como sempre.
  storage.items.delete('trackdle_state_popular');
  pill('rock').click();
  await settle();
  pill('popular').click();
  await settle();
  assert.deepEqual([requests.length, $('history').children.length], [4, 0]);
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
