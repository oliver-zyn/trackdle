import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Calendar, gameDay, secondsToNextDay, addDays } from '../src/calendar.ts';
import { inventedTracks, tempDir, quietLog } from './helpers.js';

// Virada de producao (T-005): ate 11/01/2027 o dia vira a 00h UTC; a partir de
// 12/01/2027, a 00h de Brasilia (03h UTC). O dia 11/01 dura 27 h.
const START = '2027-01-12';
const at = iso => Date.parse(iso);

test('antes da virada, o dia vira à meia-noite UTC', () => {
  assert.equal(gameDay(at('2027-01-10T23:59:59Z'), START), '2027-01-10');
  assert.equal(gameDay(at('2027-01-11T00:00:00Z'), START), '2027-01-11');
  assert.equal(secondsToNextDay(at('2027-01-10T12:00:00Z'), START), 12 * 3600);
});

test('o último dia antigo dura 27 h e termina à 00h de Brasília do dia da virada', () => {
  assert.equal(secondsToNextDay(at('2027-01-11T00:00:00Z'), START), 27 * 3600);
  assert.equal(gameDay(at('2027-01-12T02:59:59Z'), START), '2027-01-11');
  assert.equal(secondsToNextDay(at('2027-01-12T02:59:59Z'), START), 1);
  assert.equal(gameDay(at('2027-01-12T03:00:00Z'), START), '2027-01-12');
  assert.equal(secondsToNextDay(at('2027-01-12T03:00:00Z'), START), 24 * 3600);
});

test('depois da virada, o dia vira à meia-noite de Brasília (03h UTC)', () => {
  assert.equal(gameDay(at('2027-01-13T02:59:59Z'), START), '2027-01-12');
  assert.equal(gameDay(at('2027-01-13T03:00:00Z'), START), '2027-01-13');
  assert.equal(secondsToNextDay(at('2027-02-01T15:00:00Z'), START), 12 * 3600);
});

test('na troca de fuso, as datas seguem consecutivas e o nextDayIn aponta a troca', () => {
  // Instante em que cada dia comecou, amostrando de 15 em 15 minutos.
  const starts = new Map();
  let prev = gameDay(at('2027-01-08T00:00:00Z'), START);
  for (let t = at('2027-01-08T00:00:00Z'); t <= at('2027-01-16T00:00:00Z'); t += 15 * 60000) {
    const day = gameDay(t, START);
    if (day !== prev) {
      assert.equal(day, addDays(prev, 1), `dia pulado ou repetido em ${new Date(t).toISOString()}`);
      starts.set(day, t);
      prev = day;
    }
    const s = secondsToNextDay(t, START);
    assert.equal(gameDay(t + s * 1000, START), addDays(day, 1), `nextDayIn errado em ${new Date(t).toISOString()}`);
    if (s > 1) assert.equal(gameDay(t + (s - 1) * 1000, START), day);
  }
  const hours = day => (starts.get(addDays(day, 1)) - starts.get(day)) / 3600000;
  assert.equal(hours('2027-01-10'), 24);
  assert.equal(hours('2027-01-11'), 27);
  assert.equal(hours('2027-01-12'), 24);
  assert.equal(hours('2027-01-13'), 24);
});

test('preview aceita hoje e ontem, recusa outro dia, e o que não é um dia vira hoje (inclusive na virada)', t => {
  const calendar = new Calendar({ file: path.join(tempDir(t), 'calendar.json'), start: START, log: quietLog });
  const now = at('2027-01-12T03:30:00Z'); // 00h30 de Brasilia do primeiro dia novo
  assert.ok(calendar.sync(inventedTracks(), now));
  assert.equal(calendar.gameDay(now), '2027-01-12');
  assert.equal(calendar.previewDay('2027-01-12', now), '2027-01-12');
  assert.equal(calendar.previewDay('2027-01-11', now), '2027-01-11');
  for (const other of ['2027-01-10', '2027-01-13', '2026-12-01']) assert.equal(calendar.previewDay(other, now), null, other);
  for (const other of ['2027-02-30', 'ontem', '', undefined, ['2027-01-11'], { day: '2027-01-11' }]) {
    assert.equal(calendar.previewDay(other, now), '2027-01-12', `previewDay(${JSON.stringify(other)})`);
  }
});
