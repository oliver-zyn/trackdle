// @ts-check
// Regras do jogo que nao dependem da tela nem do localStorage (testadas em tests/).

import { normalize, trackKey } from './normalize.js';

/** @typedef {import('./types.js').Guess} Guess */
/** @typedef {import('./types.js').Mode} Mode */
/** @typedef {import('./types.js').PastRound} PastRound */
/** @typedef {import('./types.js').Phase} Phase */
/** @typedef {import('./types.js').Stats} Stats */
/** @typedef {import('./types.js').Suggestion} Suggestion */

export const MAX_GUESSES = 5;
export const AUDIO_SECS = [1, 2, 5, 10, 16, 30];
/** Degraus da barra do player: um por tentativa. */
export const STEP_SECS = AUDIO_SECS.slice(0, MAX_GUESSES);
export const BLUR_STEPS = [22, 14, 7, 3, 0.5, 0];
export const BRIGHT_STEPS = [0.28, 0.45, 0.65, 0.82, 0.96, 1];

/** @returns {Stats} */
export function emptyStats() {
  return { played: 0, won: 0, streak: 0, maxStreak: 0, dist: [0, 0, 0, 0, 0] };
}

/**
 * Tempo UTC de um dia "YYYY-MM-DD" que existe no calendario, ou null.
 * @param {unknown} day
 * @returns {number | null}
 */
export function dayTime(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split('-').map(Number);
  const time = Date.UTC(y, m - 1, d);
  // Date.UTC aceita 31/02 (vira 03/03) e le o ano 0050 como 1950: a data tem de voltar igual.
  const date = new Date(time);
  if (Number.isNaN(time) || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return time;
}

/**
 * Dia anterior ao dia do servidor, em UTC puro, sem o fuso do aparelho. Dia invalido: null.
 * @param {unknown} day
 */
export const prevDay = day => daysBefore(day, 1);

/**
 * @param {unknown} day
 * @param {number} count
 */
export function daysBefore(day, count) {
  const time = dayTime(day);
  return time === null ? null : new Date(time - count * 86400000).toISOString().slice(0, 10);
}

const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];

/**
 * Dia "YYYY-MM-DD" valido em portugues, sem o fuso do aparelho.
 * @param {string} day
 */
export function dayNames(day) {
  const [year, month, date] = day.split('-');
  const weekday = WEEKDAYS[new Date(dayTime(day) ?? 0).getUTCDay()];
  return { weekday, short: `${date}/${month}`, full: `${date}/${month}/${year}` };
}

/**
 * Situacao de um dia anterior na lista: o texto curto da tela e o do leitor de tela.
 * @param {PastRound | null} round
 * @param {boolean} audio
 * @returns {{ kind: 'won' | 'lost' | 'playing' | 'none' | 'new', text: string, spoken: string }}
 */
export function pastStatus(round, audio) {
  const tries = round?.guesses.length ?? 0;
  if (round?.phase === 'won') {
    return { kind: 'won', text: `\u2713 ${tries}/${MAX_GUESSES}`, spoken: `acertou em ${tries} tentativa${tries !== 1 ? 's' : ''}` };
  }
  if (round?.phase === 'lost') return { kind: 'lost', text: `\u2717 X/${MAX_GUESSES}`, spoken: 'errou' };
  if (!audio) return { kind: 'none', text: 'indisponível', spoken: 'indisponível, sem áudio no deezer' };
  if (tries) return { kind: 'playing', text: 'em andamento', spoken: 'em andamento' };
  return { kind: 'new', text: 'jogar', spoken: 'jogar' };
}

// Campos novos nas estatisticas (as chaves continuam as mesmas):
// lastWinDay: dia da ultima vitoria; lastPlayedDay: dia do ultimo resultado gravado.
// Sem lastPlayedDay, a estatistica e antiga (de antes das datas): a sequencia vale como esta.

/**
 * @param {Stats} stats
 * @param {string | undefined} day  dia do servidor
 */
export function currentStreak(stats, day) {
  const yesterday = prevDay(day);
  // Sem um dia valido do servidor nao da para comparar: mostra a sequencia salva.
  if (!stats.lastPlayedDay || !yesterday) return stats.streak || 0;
  // Comparacao de texto funciona com YYYY-MM-DD. Vitoria antes de ontem: a sequencia acabou.
  return stats.lastWinDay && stats.lastWinDay >= yesterday ? stats.streak || 0 : 0;
}

/**
 * Estatisticas depois de uma rodada terminada, ou null quando o resultado nao conta:
 * so grava dia valido e posterior ao ultimo gravado. O mesmo dia (recarregar, outra aba) ou
 * um dia anterior (aba aberta desde ontem, dia do servidor que voltou) nao conta.
 * @param {Stats} stats
 * @param {{ day: string | undefined, won: boolean, guessCount: number }} result
 * @returns {Stats | null}
 */
export function applyResult(stats, { day, won, guessCount }) {
  if (!day || dayTime(day) === null || (stats.lastPlayedDay && day <= stats.lastPlayedDay)) return null;
  const next = { ...stats, dist: [...stats.dist] };
  next.played++;
  if (won) {
    next.won++;
    // Continua so se a ultima vitoria foi ontem. Na estatistica antiga, sem data, soma 1
    // para ninguem perder a sequencia na publicacao.
    const keeps = !stats.lastPlayedDay || stats.lastWinDay === prevDay(day);
    next.streak = keeps ? (stats.streak || 0) + 1 : 1;
    if (next.streak > (next.maxStreak || 0)) next.maxStreak = next.streak;
    next.dist[guessCount - 1]++;
    next.lastWinDay = day;
  } else {
    next.streak = 0;
  }
  next.lastPlayedDay = day;
  return next;
}

/**
 * Julga um palpite contra a musica do dia.
 * @param {Suggestion} picked
 * @param {Suggestion} answer
 * @returns {Guess}
 */
export function judgeGuess(picked, answer) {
  const correctArtist = normalize(picked.artist) === normalize(answer.artist);
  const correct = normalize(picked.title) === normalize(answer.title) && correctArtist;
  return { title: picked.title, artist: picked.artist, correct, correctArtist, skipped: false };
}

/**
 * A mesma musica de uma tentativa anterior nao gasta chance.
 * @param {Suggestion} track
 * @param {Guess[]} guesses
 */
export function alreadyTried(track, guesses) {
  const key = trackKey(track.title, track.artist);
  return guesses.some(g => !g.skipped && trackKey(g.title, g.artist) === key);
}

/**
 * Texto de compartilhar. O de um dia anterior (pastDay) diz de que dia e.
 * @param {{ dayNumber: number, modeName: string, guesses: Guess[], phase: Phase, url: string, pastDay?: string }} game
 */
export function shareText({ dayNumber, modeName, guesses, phase, url, pastDay }) {
  const emojis = guesses.map(g => g.correct ? '\u{1F7E9}' : g.skipped ? '\u2B1C' : (g.correctArtist ? '\u{1F7E8}' : '\u{1F7E5}')).join('');
  const score = phase === 'won' ? `${guesses.length}/${MAX_GUESSES}` : `X/${MAX_GUESSES}`;
  const when = pastDay ? `\ndia anterior: ${dayNames(pastDay).full}` : '';
  return `TRACKDLE #${dayNumber} (${modeName})${when}\n${emojis}\n${score}\n${url}`;
}

/**
 * Segundos do trecho: o degrau da tentativa ou, no fim da rodada, o trecho completo.
 * @param {Phase} phase
 * @param {number} guessCount
 */
export function clipSecs(phase, guessCount) {
  return phase === 'playing' ? STEP_SECS[Math.min(guessCount, STEP_SECS.length - 1)] : AUDIO_SECS[AUDIO_SECS.length - 1];
}

/**
 * Onde um tempo cai na barra, em %: ela vai de 0 ao ultimo degrau.
 * @param {number} secs
 */
export function barPercent(secs) {
  return Math.min(secs / STEP_SECS[STEP_SECS.length - 1], 1) * 100;
}

/**
 * O que o leitor de tela ouve quando as sugestoes chegam.
 * @param {number} count
 */
export function suggestionsNote(count) {
  return `${count} ${count === 1 ? 'sugestão' : 'sugestões'}. setas para navegar, enter escolhe a primeira.`;
}

/**
 * Endereco que abre o jogo direto num modo.
 * @param {string} origin
 * @param {string} mode
 */
export function modeUrl(origin, mode) {
  return `${origin}/?mode=${encodeURIComponent(mode)}`;
}

/**
 * Modo da abertura: o do link (?mode=), se existir; senao, o ultimo jogado; senao, o primeiro.
 * @param {{ search: string, saved: string | null, modes: Mode[] }} from
 * @returns {{ mode: string, fromLink: boolean }}
 */
export function openingMode({ search, saved, modes }) {
  /** @param {string} id */
  const exists = id => modes.some(m => m.id === id);
  const linked = new URLSearchParams(search).get('mode');
  if (linked && exists(linked)) return { mode: linked, fromLink: true };
  const last = saved || 'popular';
  return { mode: exists(last) ? last : modes[0]?.id || 'popular', fromLink: false };
}

/**
 * O dia da musica carregada ja acabou. Conta pelo tempo que o servidor informou na carga,
 * entao serve em qualquer fuso e no dia de 27 h da troca de horario do jogo.
 * @param {{ nextDayIn: number, loadedAt: number }} daily
 * @param {number} now
 */
export function dayOver({ nextDayIn, loadedAt }, now) {
  return now - loadedAt >= nextDayIn * 1000;
}

/**
 * "HH:MM:SS" ate a proxima musica, ou null quando o tempo acabou.
 * @param {number} ms
 */
export function formatRemaining(ms) {
  if (!(ms > 0)) return null;
  const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
  const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0');
  const s = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

/**
 * @param {string} name
 * @param {Phase} result
 */
export function resultLabel(name, result) {
  return `${name}, ${result === 'won' ? 'acertou' : 'errou'} hoje`;
}
