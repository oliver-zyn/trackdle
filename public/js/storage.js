// @ts-check
// Tudo que fica no localStorage. Os nomes das chaves nao mudam: sao o progresso de quem ja joga.

import { dayTime, emptyStats } from './rules.js';
import { game } from './state.js';

/** @typedef {import('./types.js').SavedState} SavedState */
/** @typedef {import('./types.js').Stats} Stats */

const stateKey = (mode = game.currentMode) => `trackdle_state_${mode}`;
const statsKey = (mode = game.currentMode) => `trackdle_stats_${mode}`;

// O que o navegador nao deixou gravar (cookies bloqueados, espaco cheio) vale enquanto a
// pagina estiver aberta: da para jogar, so nao fica salvo.
/** @type {Map<string, string>} */
const unsaved = new Map();

/** @param {string} key */
function read(key) {
  const kept = unsaved.get(key);
  if (kept !== undefined) return kept;
  try { return localStorage.getItem(key); } catch { return null; }
}

/**
 * @param {string} key
 * @param {string} value
 * @returns {boolean} se ficou salvo no navegador
 */
function write(key, value) {
  try {
    localStorage.setItem(key, value);
    unsaved.delete(key);
    return true;
  } catch {
    unsaved.set(key, value);
    return false;
  }
}

// O dia do jogo e o do servidor (o calendar.js vira o dia a 00h UTC ate a data de virada
// do calendario, padrao 12/01/2027, e a 00h de Brasilia dali em diante), nunca o do
// relogio local. A data do aparelho so cobre o tempo antes da primeira resposta.
function todayKey() {
  return game.daily?.day || new Date().toISOString().slice(0, 10);
}

/**
 * Rodada salva de um modo, de qualquer dia.
 * @param {string} [mode]
 * @returns {SavedState | null}
 */
export function savedRound(mode) {
  try { return JSON.parse(read(stateKey(mode)) ?? 'null'); } catch { return null; }
}

/** @returns {SavedState | null} */
export function loadState() {
  const state = savedRound();
  return state?.day === todayKey() ? state : null;
}

export function saveState() {
  // Pagina aberta desde ontem: a rodada de hoje, feita em outra aba, nao pode sumir.
  const saved = savedRound();
  if (dayTime(saved?.day) !== null && String(saved?.day) > todayKey()) return;
  write(stateKey(), JSON.stringify({
    day: todayKey(),
    guesses: game.guesses,
    phase: game.phase,
  }));
}

/** @returns {Stats} */
export function loadStats() {
  try {
    const raw = read(statsKey());
    return raw ? JSON.parse(raw) : emptyStats();
  } catch { return emptyStats(); }
}

/** @param {Stats} stats */
export function saveStats(stats) {
  write(statsKey(), JSON.stringify(stats));
}

/**
 * Resultado de hoje de um modo ('won', 'lost' ou null), pelo estado salvo dele.
 * @param {string} mode
 * @returns {'won' | 'lost' | null}
 */
export function dayResult(mode) {
  const state = game.daily && savedRound(mode);
  if (!state || state.day !== game.daily?.day) return null;
  return state.phase === 'won' || state.phase === 'lost' ? state.phase : null;
}

export const savedMode = () => read('trackdle_mode');
/** @param {string} mode */
export const saveMode = mode => write('trackdle_mode', mode);
export const savedVolume = () => read('trackdle_volume') || '80';
/** @param {string} volume */
export const saveVolume = volume => write('trackdle_volume', volume);
export const seenHelp = () => Boolean(read('trackdle_seen_help'));
export const markHelpSeen = () => write('trackdle_seen_help', '1');
