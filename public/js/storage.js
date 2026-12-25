// @ts-check
// Tudo que fica no localStorage. Os nomes das chaves nao mudam: sao o progresso de quem ja joga.

import { dayTime, daysBefore, emptyStats } from './rules.js';
import { game } from './state.js';

/** @typedef {import('./types.js').PastRound} PastRound */
/** @typedef {import('./types.js').PastRounds} PastRounds */
/** @typedef {import('./types.js').SavedState} SavedState */
/** @typedef {import('./types.js').Stats} Stats */

const stateKey = (mode = game.currentMode) => `trackdle_state_${mode}`;
const statsKey = (mode = game.currentMode) => `trackdle_stats_${mode}`;
const pastKey = (mode = game.currentMode) => `trackdle_past_${mode}`;

// Os mesmos 30 dias do servidor (PAST_DAYS em src/calendar.ts).
const PAST_DAYS = 30;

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
  // A de ontem fica nos dias anteriores, com o resultado.
  if (dayTime(saved?.day) !== null && String(saved?.day) > todayKey()) { keepPastRound(todayKey(), game); return; }
  write(stateKey(), JSON.stringify({
    day: todayKey(),
    guesses: game.guesses,
    phase: game.phase,
  }));
  // A rodada de um dia que ja passou deu lugar a de hoje: vai para os dias anteriores.
  if (saved && dayTime(saved.day) !== null && saved.day !== todayKey() && isPastRound(saved)) keepPastRound(saved.day, saved);
}

/**
 * @param {unknown} round
 * @returns {round is PastRound}
 */
function isPastRound(round) {
  const { guesses, phase } = /** @type {Partial<PastRound>} */ (round ?? {});
  return Array.isArray(guesses) && guesses.length > 0 && ['playing', 'won', 'lost'].includes(phase ?? '');
}

/**
 * Rodadas guardadas dos dias anteriores, sem o que estiver estragado.
 * @param {string} [mode]
 * @returns {PastRounds}
 */
function pastRounds(mode) {
  try {
    return Object.fromEntries(Object.entries(JSON.parse(read(pastKey(mode)) ?? '{}') ?? {})
      .filter(([day, round]) => dayTime(day) !== null && isPastRound(round)));
  } catch { return {}; }
}

// So os ultimos 30 dias. Uma aba aberta desde ontem tem um "hoje" atrasado: ela guarda um dia
// a mais, em vez de apagar um que ainda vale.
/** @param {PastRounds} rounds */
function inWindow(rounds) {
  const first = daysBefore(todayKey(), PAST_DAYS) ?? '';
  return Object.fromEntries(Object.entries(rounds).filter(([day]) => day >= first));
}

/**
 * @param {string} day
 * @param {PastRound} round
 */
function keepPastRound(day, { guesses, phase }) {
  const rounds = pastRounds();
  // Duas abas: vale o primeiro resultado e, sem resultado, a rodada mais adiantada.
  const kept = rounds[day];
  if (kept && (kept.phase !== 'playing' || (phase === 'playing' && kept.guesses.length > guesses.length))) return;
  write(pastKey(), JSON.stringify(inWindow({ ...rounds, [day]: { guesses, phase } })));
}

/**
 * Rodada de um dia anterior no modo atual. A que foi jogada quando o dia era o de hoje pode
 * ainda estar na chave de hoje.
 * @param {string} day
 * @returns {PastRound | null}
 */
export function pastRound(day) {
  const kept = pastRounds()[day];
  if (kept) return kept;
  const state = savedRound();
  return state?.day === day && isPastRound(state) ? state : null;
}

/** Guarda a rodada do dia anterior que esta na tela. */
export function savePastRound() {
  if (game.past) keepPastRound(game.past.day, game);
}

/** Apaga o que saiu dos ultimos 30 dias, em todos os modos. */
export function prunePastRounds() {
  for (const { id } of game.modes) {
    const rounds = pastRounds(id);
    const kept = inWindow(rounds);
    if (Object.keys(kept).length < Object.keys(rounds).length) write(pastKey(id), JSON.stringify(kept));
  }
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
