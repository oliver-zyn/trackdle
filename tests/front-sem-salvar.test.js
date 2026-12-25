// Navegador que nao deixa ler nem gravar (cookies bloqueados): o localStorage lanca erro.
// Os testes seguem a mesma pagina, na ordem.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadStats } from '../public/js/storage.js';
import { openGame, settle } from './tela.js';

const { $, commitGuess, pass, pill, skip, view, visible, window } = await openGame({
  search: '?mode=popular',
  now: Date.parse('2026-12-28T12:00:00Z'),
  today: () => ({ title: 'Um', artist: 'Cantora', cover: '', day: '2026-12-28', nextDayIn: 43200, dayNumber: 7 }),
});

test('sem armazenamento: o jogo abre', () => {
  assert.equal(view(), 'game');
  assert.equal($('volume-slider').value, '80');
  // O modo do link continua no endereco: recarregar abre nele.
  assert.equal(window.history.replaced, 0);
});

test('sem armazenamento: a rodada termina, abre o resultado e conta na estatística', async () => {
  skip();
  commitGuess({ title: 'Um', artist: 'Cantora' });
  await pass(1400);
  assert.equal(visible('modal'), true);
  assert.equal($('modal-streak').textContent, '1');
});

test('sem armazenamento: trocar de modo e voltar mantém a rodada enquanto a página está aberta', async () => {
  pill('rock').click();
  await settle();
  assert.deepEqual([view(), visible('input-area')], ['game', true]);
  $('volume-slider').value = '35';
  $('volume-slider').dispatch('input');
  pill('popular').click();
  await settle();
  assert.equal(visible('input-area'), false);
  assert.equal($('history').children.length, 2);
  assert.equal(loadStats().played, 1);
});
