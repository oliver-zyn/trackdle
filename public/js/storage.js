// @ts-check
// Tudo que fica no localStorage. Os nomes das chaves nao mudam: sao o progresso de quem ja joga.

import { emptyStats } from './rules.js';
import { game } from './state.js';

/** @typedef {import('./types.js').SavedState} SavedState */
/** @typedef {import('./types.js').Stats} Stats */

const stateKey = (mode = game.currentMode) => `trackdle_state_${mode}`;
const statsKey = (mode = game.currentMode) => `trackdle_stats_${mode}`;

// O dia do jogo e o do servidor (o calendar.js vira o dia a 00h UTC ate a data de virada
// do calendario, padrao 12/01/2027, e a 00h de Brasilia dali em diante), nunca o do
// relogio local. A data do aparelho so cobre o tempo antes da primeira resposta.
function todayKey() {
  return game.daily?.day || new Date().toISOString().slice(0, 10);
}

/** @returns {SavedState | null} */
export function loadState() {
  try {
    const raw = localStorage.getItem(stateKey());
    if (!raw) return null;
    const state = JSON.parse(raw);
    if (state.day !== todayKey()) return null;
    return state;
  } catch { return null; }
}

export function saveState() {
  localStorage.setItem(stateKey(), JSON.stringify({
    day: todayKey(),
    guesses: game.guesses,
    phase: game.phase,
  }));
}

/** @returns {Stats} */
export function loadStats() {
  try {
    const raw = localStorage.getItem(statsKey());
    return raw ? JSON.parse(raw) : emptyStats();
  } catch { return emptyStats(); }
}

/** @param {Stats} stats */
export function saveStats(stats) {
  localStorage.setItem(statsKey(), JSON.stringify(stats));
}

/**
 * Resultado de hoje de um modo ('won', 'lost' ou null), pelo estado salvo dele.
 * @param {string} mode
 * @returns {'won' | 'lost' | null}
 */
export function dayResult(mode) {
  if (!game.daily) return null;
  try {
    const state = JSON.parse(localStorage.getItem(stateKey(mode)) ?? 'null');
    if (!state || state.day !== game.daily.day) return null;
    return state.phase === 'won' || state.phase === 'lost' ? state.phase : null;
  } catch { return null; }
}

export const savedMode = () => localStorage.getItem('trackdle_mode');
/** @param {string} mode */
export const saveMode = mode => localStorage.setItem('trackdle_mode', mode);
export const savedVolume = () => localStorage.getItem('trackdle_volume') || '80';
/** @param {string} volume */
export const saveVolume = volume => localStorage.setItem('trackdle_volume', volume);
export const seenHelp = () => Boolean(localStorage.getItem('trackdle_seen_help'));
export function markHelpSeen() {
  // Uma falha aqui (ex.: localStorage cheio) nao pode derrubar o jogo.
  try { localStorage.setItem('trackdle_seen_help', '1'); } catch {}
}
