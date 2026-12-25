// Player: o play() sai no toque, e o tempo do trecho conta com o som, nao com o relogio.
// Os testes seguem a mesma pagina, na ordem.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeStorage, openGame, settle } from './tela.js';

const { $, document, pass, skip } = await openGame({
  storage: fakeStorage({ trackdle_seen_help: '1' }),
  now: Date.parse('2026-12-28T12:00:00Z'),
  today: () => ({ title: 'Um', artist: 'Cantora', cover: '', day: '2026-12-28', nextDayIn: 43200, dayNumber: 7 }),
});
const audio = $('audio');
const playing = () => $('btn-play').classes.has('playing');
const label = () => $('dur-label').textContent;

test('iPhone: o toque chama play() mesmo sem o canplaythrough', async () => {
  assert.equal(audio.readyState, 0);
  $('btn-play').click();
  assert.equal(audio.plays, 1); // no proprio toque, sem esperar nada
  assert.deepEqual([playing(), label()], [true, 'carregando áudio...']);
  // A carga nao gasta o trecho de 1 s.
  await pass(5000);
  assert.equal(playing(), true);
  audio.arrive();
  await settle();
  assert.equal(label(), 'ouvir 1 segundo');
  await pass(900);
  assert.equal(playing(), true);
  await pass(100);
  assert.deepEqual([playing(), audio.paused], [false, true]);
});

test('áudio já carregado: toca na hora, pelo tempo do trecho', async () => {
  $('btn-play').click();
  assert.equal(label(), 'ouvir 1 segundo');
  await settle();
  await pass(1000);
  assert.equal(playing(), false);
});

test('som que sai depois do evento "playing": o trecho não encurta', async () => {
  audio.lag = 300;
  $('btn-play').click();
  await settle();
  await pass(1000);
  assert.equal(playing(), true);
  await pass(300);
  assert.equal(playing(), false);
  audio.lag = 0;
});

test('rede lenta no meio do trecho: a espera não corta o que falta', async () => {
  skip();
  $('btn-play').click();
  await settle();
  await pass(500);
  audio.stall();
  assert.deepEqual([$('progress-fill').style.transition, $('progress-fill').style.width], ['none', '3.125%']);
  await pass(8000);
  assert.equal(playing(), true);
  audio.arrive();
  await pass(1400);
  assert.equal(playing(), true);
  await pass(100);
  assert.equal(playing(), false);
});

test('segundo toque durante a carga cancela, sem aviso de erro', async () => {
  audio.load();
  $('btn-play').click();
  $('btn-play').click();
  await settle();
  assert.deepEqual([playing(), label()], [false, 'ouvir 2 segundos']);
  assert.equal(document.querySelector('.toast'), null);
  audio.arrive();
  assert.equal(playing(), false);
});

test('carga que falha depois do toque: só o aviso do player', async () => {
  $('btn-audio-retry').click();
  $('btn-play').click();
  audio.error = { code: 4 };
  audio.onerror();
  audio.settle?.('NotSupportedError');
  await settle();
  assert.equal(playing(), false);
  assert.equal($('player-error').classes.has('hidden'), false);
  assert.equal(document.querySelector('.toast'), null);
});

test('play() recusado pelo navegador: volta ao início e avisa', async () => {
  $('btn-audio-retry').click();
  audio.error = null;
  $('btn-play').click();
  const original = console.error;
  console.error = () => {};
  audio.settle('NotAllowedError');
  await settle();
  console.error = original;
  assert.equal(playing(), false);
  assert.equal(document.querySelector('.toast').textContent, 'erro ao tocar áudio');
});
