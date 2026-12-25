// @ts-check
// Abrir e fechar as janelas: so a de cima recebe foco, teclado e leitor de tela.

import { byId } from './dom.js';

/** @typedef {'modal' | 'past-modal' | 'stats-modal' | 'help-modal'} DialogId */

// Na ordem do index.html: com duas abertas (o resultado chega com a ajuda na tela), a
// ultima fica por cima.
/** @type {DialogId[]} */
export const DIALOGS = ['modal', 'past-modal', 'stats-modal', 'help-modal'];

/** @type {Element | null} */
let returnFocus = null;

/** @param {DialogId} id */
export const isOpen = id => !byId(id).classList.contains('hidden');
export const topDialog = () => DIALOGS.findLast(isOpen);

/** @param {DialogId} id */
export function openDialog(id) {
  if (!topDialog()) returnFocus = document.activeElement;
  byId(id).classList.remove('hidden');
  sync();
}

/** @param {DialogId} id */
export function closeDialog(id) {
  if (!isOpen(id)) return;
  byId(id).classList.add('hidden');
  sync();
}

function sync() {
  const top = topDialog();
  byId('page').inert = Boolean(top);
  for (const id of DIALOGS) byId(id).inert = id !== top;
  if (!top) { restoreFocus(); return; }
  // O foco vai para a janela, e nao para um botao: o resultado abre sozinho, e um Enter
  // dado nessa hora nao pode acionar nada.
  const panel = /** @type {HTMLElement} */ (byId(top).querySelector('.modal'));
  if (!panel.contains(document.activeElement)) panel.focus();
}

// Volta para onde o jogador estava. Se o elemento sumiu (o campo, no fim da rodada) ou nao
// havia foco (ajuda da primeira visita), vai para o proximo passo do jogo.
function restoreFocus() {
  const target = [returnFocus, byId('btn-see-result'), byId('btn-play')].find(el =>
    el && el !== document.body && el.getClientRects().length > 0);
  returnFocus = null;
  /** @type {HTMLElement | undefined} */ (target)?.focus();
}
