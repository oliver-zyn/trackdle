// @ts-check
// Janela dos dias anteriores: lista do modo atual, com o que ja foi jogado.

import { LOAD_ERRORS, LoadError, fetchPastDays, fetchPastSong } from './api.js';
import { closeDialog, isOpen, openDialog } from './dialogs.js';
import { byId } from './dom.js';
import { openPast, resumeDay } from './game.js';
import { dayNames, pastStatus } from './rules.js';
import { game } from './state.js';
import { pastRound } from './storage.js';

/** @typedef {import('./types.js').PastDay} PastDay */

// So o ultimo pedido vale: a janela pode ser fechada, ou outro dia escolhido, antes da resposta.
let seq = 0;
/** @type {PastDay[]} */
let days = [];

/** @param {number} mine */
const current = mine => mine === seq && isOpen('past-modal');

/**
 * @param {string} text
 * @param {boolean} [retry]  mostra o botao de carregar a lista de novo
 */
function setStatus(text, retry = false) {
  byId('past-status').textContent = text;
  byId('btn-past-retry').classList.toggle('hidden', !retry);
}

/** @param {unknown} err */
function errorText(err) {
  console.error('trackdle: falha nos dias anteriores', err instanceof LoadError ? err.detail : err);
  return err instanceof LoadError ? err.message : LOAD_ERRORS.past;
}

function showPast() {
  byId('past-mode').textContent = game.modes.find(m => m.id === game.currentMode)?.name ?? '';
  openDialog('past-modal');
  loadDays();
}

async function loadDays() {
  const mine = ++seq;
  days = [];
  renderDays();
  setStatus('carregando...');
  try {
    const list = await fetchPastDays(game.currentMode);
    if (!current(mine)) return;
    days = list;
    renderDays();
    setStatus(days.length ? '' : 'ainda não há dias anteriores para jogar.');
  } catch (err) {
    if (current(mine)) setStatus(errorText(err), true);
  }
}

function renderDays() {
  const list = byId('past-list');
  list.innerHTML = '';
  for (const item of days) {
    const { weekday, short } = dayNames(item.day);
    const status = pastStatus(pastRound(item.day), item.audio);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'past-day';
    btn.dataset.day = item.day;
    btn.setAttribute('aria-label', `${short}, ${weekday}, número ${item.dayNumber}: ${status.spoken}`);
    if (game.past?.day === item.day) btn.setAttribute('aria-current', 'true');
    // Ainda recebe foco: o leitor de tela diz por que o dia nao abre.
    if (status.kind === 'none') btn.setAttribute('aria-disabled', 'true');
    for (const [name, text] of [['date', short], ['week', weekday.slice(0, 3)], ['num', `#${item.dayNumber}`], [`result ${status.kind}`, status.text]]) {
      const part = document.createElement('span');
      part.className = `past-${name}`;
      part.textContent = text;
      btn.appendChild(part);
    }
    btn.addEventListener('click', () => pick(item));
    const row = document.createElement('li');
    row.appendChild(btn);
    list.appendChild(row);
  }
}

/** @param {PastDay} item */
async function pick(item) {
  const { day } = item;
  const mine = ++seq;
  if (resumeDay(day)) { closeDialog('past-modal'); return; }
  const round = pastRound(day);
  const finished = Boolean(round && round.phase !== 'playing');
  if (!item.audio && !finished) { setStatus(noAudioText(day)); return; }
  setStatus(`abrindo ${dayNames(day).short}...`);
  try {
    const past = await fetchPastSong(game.currentMode, day);
    if (!current(mine)) return;
    item.audio = past.audio;
    if (!past.audio && !finished) {
      // So a linha deste dia muda; as outras continuam jogaveis.
      renderDays();
      focusDay(day);
      setStatus(noAudioText(day));
      return;
    }
    closeDialog('past-modal');
    openPast(past);
  } catch (err) {
    if (current(mine)) setStatus(errorText(err));
  }
}

/** @param {string} day */
const noAudioText = day => `o deezer não tem o áudio de ${dayNames(day).short}. escolha outro dia.`;

// Os botoes foram refeitos: quem usa o teclado continua no mesmo dia.
/** @param {string} day */
function focusDay(day) {
  for (const row of byId('past-list').children) {
    const btn = /** @type {HTMLElement} */ (row.children[0]);
    if (btn.dataset.day === day) btn.focus();
  }
}

export function initPast() {
  byId('btn-past').addEventListener('click', showPast);
  byId('btn-past-retry').addEventListener('click', loadDays);
  byId('btn-close-past').addEventListener('click', () => closeDialog('past-modal'));
}
