// Dias anteriores na tela falsa. Os testes seguem a mesma pagina, na ordem.
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fakeStorage, openGame, settle } from './tela.js';

const DAY_S = 86400;
const before = (day, n) => new Date(Date.parse(day) - n * DAY_S * 1000).toISOString().slice(0, 10);
const server = { day: '2027-03-10', nextDayIn: 3600 };
const silent = new Set(['2027-03-05']);
const broken = new Set(['2027-03-04']);
const numberOf = day => 500 + Math.round((Date.parse(day) - Date.parse('2027-03-10')) / DAY_S / 1000);
const titleOf = day => `Música de ${day}`;
const songOf = day => ({ title: titleOf(day), artist: 'Cantora', album: '', cover: `capa-${day}`, day, dayNumber: numberOf(day), deezerUrl: `https://deezer.teste.invalid/${day}` });
const known = new Set();

const oldStats = { played: 9, won: 8, streak: 5, maxStreak: 6, dist: [1, 2, 3, 1, 1], lastWinDay: '2027-03-09', lastPlayedDay: '2027-03-09' };
const storage = fakeStorage({
  trackdle_seen_help: '1',
  trackdle_stats_popular: JSON.stringify(oldStats),
  // Jogada ontem, quando era a de hoje.
  trackdle_state_popular: JSON.stringify({ day: '2027-03-09', guesses: [{ skipped: true, correct: false }, { title: titleOf('2027-03-09'), artist: 'Cantora', correct: true, correctArtist: true, skipped: false }], phase: 'won' }),
  // Fora da janela, no ultimo dia dela e estragada.
  trackdle_past_popular: JSON.stringify({ '2027-02-07': { guesses: [{ skipped: true, correct: false }], phase: 'lost' }, '2027-02-08': { guesses: [{ skipped: true, correct: false }], phase: 'lost' }, 'ontem': 1, '2027-03-01': null }),
  trackdle_past_rock: JSON.stringify({ '2026-12-20': { guesses: [{ skipped: true, correct: false }], phase: 'lost' } }),
});
const { $, commitGuess, document, net, pass, pill, requests, skip, view, visible, window } = await openGame({
  storage,
  now: Date.parse('2027-03-10T12:00:00Z'),
  today: () => ({ ...songOf(server.day), ...server }),
  past(url) {
    const day = url.searchParams.get('day');
    if (url.pathname === '/api/days') {
      return { body: Array.from({ length: 30 }, (_, i) => before(server.day, i + 1)).map(d => ({ day: d, dayNumber: numberOf(d), audio: !known.has(d) })) };
    }
    if (broken.has(day)) return { status: 404, body: { error: 'este dia não está disponível.' } };
    if (silent.has(day)) known.add(day);
    return { body: { ...songOf(day), mode: url.searchParams.get('mode'), audio: !silent.has(day) } };
  },
});
const raw = key => storage.items.get(key) ?? null;
const past = (mode = 'popular') => JSON.parse(raw(`trackdle_past_${mode}`) ?? '{}');
const todayKeys = () => ['popular', 'rock'].flatMap(m => [raw(`trackdle_state_${m}`), raw(`trackdle_stats_${m}`)]);
const rows = () => $('past-list').children.map(li => li.children[0]);
const row = day => rows().find(b => b.dataset.day === day);
const openList = async () => { $('btn-past').click(); await settle(); };
const play = async day => { await openList(); row(day).click(); await settle(); };
const guess = day => commitGuess({ title: titleOf(day), artist: 'Cantora' });

beforeEach(() => { requests.length = 0; });

test('a tela inicial é a música de hoje; a limpeza tira só o que saiu dos 30 dias', () => {
  assert.equal(view(), 'game');
  assert.equal(visible('past-bar'), false);
  assert.equal(visible('past-modal'), false);
  assert.match($('audio').src, /^\/api\/preview\?.*day=2027-03-10/);
  assert.deepEqual(Object.keys(past()), ['2027-02-08']);
  assert.deepEqual(past('rock'), {});
});

test('a lista diz que não conta, e mostra os dias jogados e o resultado', async () => {
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const note = html.match(/id="past-note">([\s\S]*?)<\/p>/)[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
  assert.match(note, /últimos 30 dias\. não conta para a sequência nem para as estatísticas/);
  await openList();
  assert.deepEqual(requests, ['/api/days?mode=popular']);
  assert.equal(visible('past-modal'), true);
  assert.equal($('past-mode').textContent, 'popular');
  assert.equal(rows().length, 30);
  // Jogado quando era hoje, perdido como dia anterior e ainda nao jogado.
  assert.equal(row('2027-03-09').attributes['aria-label'], '09/03, terça-feira, número 499: acertou em 2 tentativas');
  assert.equal(row('2027-02-08').attributes['aria-label'], '08/02, segunda-feira, número 470: errou');
  assert.equal(row('2027-03-08').attributes['aria-label'], '08/03, segunda-feira, número 498: jogar');
  assert.match(row('2027-03-09').textContent, /09\/03.*#499.*\u2713 2\/5/);
  // Nada do nome das musicas na lista.
  assert.equal(rows().some(b => /Música/.test(b.textContent + b.attributes['aria-label'])), false);
  $('btn-close-past').click();
  assert.equal(visible('past-modal'), false);
});

test('teclado: com a lista aberta, a página atrás fica inerte, e o Esc fecha', async () => {
  await openList();
  assert.deepEqual([$('page').inert, $('past-modal').inert], [true, false]);
  document.dispatch('keydown', { key: 'Escape' });
  assert.deepEqual([visible('past-modal'), $('page').inert], [false, false]);
});

test('jogar um dia anterior não muda a rodada, a sequência nem as estatísticas de hoje', async () => {
  skip();
  commitGuess({ title: 'Outra', artist: 'Alguém' });
  const kept = todayKeys();
  const history = $('history').children.length;
  requests.length = 0;

  await play('2027-03-08');
  assert.deepEqual(requests, ['/api/days?mode=popular', '/api/days/song?mode=popular&day=2027-03-08']);
  assert.deepEqual([visible('past-modal'), visible('past-bar'), visible('input-area')], [false, true, true]);
  assert.match($('past-text').textContent, /08\/03\/2027, #498\. não conta para a sequência nem para as estatísticas/);
  assert.match($('audio').src, /^\/api\/days\/preview\?mode=popular&day=2027-03-08$/);
  assert.equal($('history').children.length, 0);
  assert.equal($('cover-img').src, 'capa-2027-03-08');

  skip();
  guess('2027-03-08');
  await pass(1400);
  assert.equal(visible('modal'), true);
  assert.equal($('modal-album').textContent, titleOf('2027-03-08'));
  assert.match($('modal-past').textContent, /08\/03\/2027: não conta/);
  assert.deepEqual([visible('modal-stats'), visible('modal-next'), visible('btn-modal-new-day'), $('modal-countdown').textContent], [false, false, true, '']);
  assert.deepEqual(past()['2027-03-08'].phase, 'won');
  assert.deepEqual(todayKeys(), kept);
  assert.equal(pill('popular').children.length, 0); // hoje continua sem resultado

  // Volta do ponto em que estava, sem pedir nada ao servidor.
  requests.length = 0;
  $('btn-modal-new-day').click();
  await settle();
  assert.deepEqual(requests, []);
  assert.deepEqual([visible('modal'), visible('past-bar'), $('history').children.length], [false, false, history]);
  assert.match($('audio').src, /^\/api\/preview\?.*day=2027-03-10/);
  assert.equal($('logo-sub').textContent, 'adivinhe a música do dia pelo trecho de áudio');
  assert.deepEqual(todayKeys(), kept);
});

test('perder também não conta, e o dia jogado reabre no resultado', async () => {
  const kept = todayKeys();
  await play('2027-03-07');
  for (let i = 0; i < 5; i++) skip();
  await pass(1400);
  assert.deepEqual([past()['2027-03-07'].phase, $('modal-title').textContent], ['lost', 'era essa!']);
  $('btn-close-modal').click();
  await play('2027-03-08');
  await pass(600);
  assert.deepEqual([visible('modal'), $('modal-title').textContent, visible('input-area')], [true, 'acertou!', false]);
  // A janela de estatisticas segue sendo a de hoje.
  $('btn-stats').click();
  assert.deepEqual(todayKeys(), kept);
  $('btn-close-stats').click();
  $('btn-back-today').click();
  await settle();
  assert.equal(visible('past-bar'), false);
});

test('compartilhar um dia anterior diz qual é o dia, e o link não leva a ele', async () => {
  await play('2027-03-08');
  await pass(600);
  $('btn-share').click();
  await settle();
  const text = $('share-text').value;
  assert.equal(text, 'TRACKDLE #498 (popular)\ndia anterior: 08/03/2027\n\u2B1C\u{1F7E9}\n2/5\nhttps://jogo.teste.invalid/?mode=popular');
  assert.equal(text.includes('Música'), false);
  // O botao do proprio modo tambem volta para hoje.
  pill('popular').click();
  await settle();
  assert.deepEqual([visible('modal'), visible('past-bar'), view()], [false, false, 'game']);
});

test('rodada pela metade: continua de onde parou, e trocar de modo sai do dia anterior', async () => {
  await play('2027-03-06');
  skip();
  skip();
  pill('rock').click();
  await settle();
  assert.deepEqual([visible('past-bar'), $('history').children.length], [false, 0]);
  await openList();
  assert.match(row('2027-03-06').attributes['aria-label'], /: jogar$/); // o rock tem a propria lista
  $('btn-close-past').click();
  pill('popular').click();
  await settle();
  await openList();
  assert.match(row('2027-03-06').attributes['aria-label'], /: em andamento$/);
  row('2027-03-06').click();
  await settle();
  assert.equal($('history').children.length, 2);
  await openList();
  assert.equal(row('2027-03-06').attributes['aria-current'], 'true');
  requests.length = 0;
  row('2027-03-06').click(); // ja esta nele
  await settle();
  assert.deepEqual([requests.length, visible('past-modal'), $('history').children.length], [0, false, 2]);
  $('btn-back-today').click();
  await settle();
});

test('dia sem áudio: fica indisponível na lista, sem travar os outros nem sair do jogo de hoje', async () => {
  const history = $('history').children.length;
  await play('2027-03-05');
  assert.deepEqual([visible('past-modal'), visible('past-bar')], [true, false]);
  assert.match($('past-status').textContent, /não tem o áudio de 05\/03/);
  assert.equal(row('2027-03-05').attributes['aria-disabled'], 'true');
  assert.match(row('2027-03-05').attributes['aria-label'], /indisponível/);
  requests.length = 0;
  row('2027-03-05').click();
  await settle();
  assert.deepEqual(requests, []); // ja se sabe
  // Recusa do servidor: a mensagem fica na janela.
  row('2027-03-04').click();
  await settle();
  assert.deepEqual([visible('past-modal'), $('past-status').textContent], [true, 'este dia não está disponível.']);
  assert.equal($('history').children.length, history);
  row('2027-03-03').click();
  await settle();
  assert.equal(visible('past-bar'), true);
  $('btn-back-today').click();
  await settle();
});

test('dia já jogado que ficou sem áudio: ainda abre o resultado', async () => {
  known.add('2027-03-08');
  await openList();
  assert.match(row('2027-03-08').attributes['aria-label'], /acertou em 2 tentativas/);
  row('2027-03-08').click();
  await settle();
  await pass(600);
  assert.deepEqual([visible('past-bar'), visible('modal')], [true, true]);
  known.delete('2027-03-08');
  $('btn-back-today').click();
  await settle();
});

test('sem rede: a janela explica e o botão carrega de novo; fechar descarta a resposta', async () => {
  net.down = true;
  await openList();
  assert.deepEqual([$('past-status').textContent, visible('btn-past-retry'), rows().length], ['erro ao conectar com o servidor.', true, 0]);
  net.down = false;
  $('btn-past-retry').click();
  await settle();
  assert.deepEqual([$('past-status').textContent, visible('btn-past-retry'), rows().length], ['', false, 30]);
  let release;
  net.wait = new Promise(resolve => { release = resolve; });
  row('2027-03-02').click();
  await settle();
  $('btn-close-past').click();
  net.wait = null;
  release();
  await settle();
  assert.deepEqual([visible('past-bar'), view()], [false, 'game']);
});

test('duas abas: o resultado feito em outra não é trocado, e o de hoje fica como está', async () => {
  await play('2027-03-06');
  const other = { '2027-03-06': { guesses: [{ title: 'x', artist: 'y', correct: true, skipped: false }], phase: 'won' } };
  const todayWon = JSON.stringify({ day: '2027-03-10', guesses: [{ title: 'x', artist: 'y', correct: true, skipped: false }], phase: 'won' });
  const kept = raw('trackdle_state_popular');
  storage.items.set('trackdle_past_popular', JSON.stringify({ ...past(), ...other }));
  storage.items.set('trackdle_state_popular', todayWon);
  skip();
  assert.deepEqual(past()['2027-03-06'], other['2027-03-06']);
  assert.ok(past()['2027-03-08']); // os outros dias continuam la
  assert.equal(raw('trackdle_state_popular'), todayWon);
  // De volta a hoje, vale o que a outra aba fez.
  $('btn-back-today').click();
  await pass(600);
  assert.deepEqual([visible('input-area'), visible('modal')], [false, true]);
  $('btn-close-modal').click();
  storage.items.set('trackdle_state_popular', kept);
  pill('rock').click();
  await settle();
  pill('popular').click();
  await settle();
});

test('na virada com um dia anterior aberto: nada interrompe, e voltar traz a música nova', async () => {
  const stats = raw('trackdle_stats_popular');
  await play('2027-03-03');
  skip();
  Object.assign(server, { day: '2027-03-11', nextDayIn: DAY_S });
  requests.length = 0;
  await pass(2 * 3600 * 1000);
  document.dispatch('visibilitychange');
  window.dispatch('pageshow', { persisted: true });
  await settle();
  assert.deepEqual([requests.length, visible('past-bar'), visible('day-notice'), $('history').children.length], [0, true, false, 1]);
  guess('2027-03-03');
  assert.equal(past()['2027-03-03'].phase, 'won');
  assert.equal(raw('trackdle_stats_popular'), stats);
  // A de ontem tinha 2 tentativas: ela volta, com o aviso, e ainda conta para a sequencia.
  $('btn-back-today').click();
  await settle();
  assert.deepEqual([requests.length, $('history').children.length, visible('day-notice')], [0, 2, true]);
  await openList();
  assert.match(row('2027-03-10').attributes['aria-label'], /: em andamento$/);
  requests.length = 0;
  row('2027-03-10').click(); // na lista, ela e a mesma rodada, nao um dia anterior
  await settle();
  assert.deepEqual([requests.length, visible('past-bar'), $('history').children.length], [0, false, 2]);
});

test('ao começar a música nova, a rodada de ontem vai para os dias anteriores', async () => {
  const kept = JSON.parse(raw('trackdle_state_popular'));
  $('btn-new-day').click();
  await settle();
  guess('2027-03-11');
  assert.deepEqual(JSON.parse(raw('trackdle_state_popular')).day, '2027-03-11');
  assert.deepEqual(past()['2027-03-10'], { guesses: kept.guesses, phase: 'playing' });
  const stats = JSON.parse(raw('trackdle_stats_popular'));
  assert.deepEqual([stats.played, stats.streak, stats.lastWinDay], [10, 1, '2027-03-11']);
  await play('2027-03-10');
  assert.equal($('history').children.length, 2);
  guess('2027-03-10');
  assert.equal(past()['2027-03-10'].phase, 'won');
  assert.deepEqual(JSON.parse(raw('trackdle_stats_popular')), stats);
  // Hoje ja foi ganha: a pilula continua com o resultado dela.
  assert.equal(pill('popular').attributes['aria-label'], 'popular, acertou hoje');
  await pass(1400);
});

test('virada sem rodada começada: voltar carrega a música nova', async () => {
  Object.assign(server, { day: '2027-03-12', nextDayIn: DAY_S });
  await pass(DAY_S * 1000);
  requests.length = 0;
  $('btn-back-today').click();
  await settle();
  assert.deepEqual(requests, ['/api/today?mode=popular']);
  assert.deepEqual([view(), visible('past-bar'), $('history').children.length], ['game', false, 0]);
  assert.match($('audio').src, /^\/api\/preview\?.*day=2027-03-12/);
});

test('música nova a caminho não entra por cima do dia anterior que abriu antes dela', async () => {
  await openList();
  let release;
  Object.assign(server, { day: '2027-03-13' });
  net.wait = new Promise(resolve => { release = resolve; });
  await pass(DAY_S * 1000);
  assert.deepEqual(requests.slice(-1), ['/api/today?mode=popular']);
  net.wait = null;
  row('2027-03-02').click();
  await settle();
  assert.equal(visible('past-bar'), true);
  release();
  await settle();
  assert.deepEqual([visible('past-bar'), visible('day-notice'), $('logo-sub').textContent], [true, false, 'música de terça-feira, 02/03']);
  assert.match($('audio').src, /day=2027-03-02/);
});
