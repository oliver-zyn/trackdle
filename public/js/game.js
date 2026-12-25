// @ts-check
// Rodada: carregar o modo, mostrar o jogo, palpites e pular.

import { fetchToday, LoadError, LOAD_ERRORS } from './api.js';
import { byId, imgById, inputById, esc, showConfetti, showToast, showView } from './dom.js';
import { albumName, hideModal, showModal } from './modals.js';
import { clipHeard, loadAudio, startAudio, stopAudio, updatePlayer } from './player.js';
import {
  BLUR_STEPS, BRIGHT_STEPS, MAX_GUESSES, alreadyTried, applyResult, dayNames, dayOver, judgeGuess, resultLabel,
} from './rules.js';
import { closeDropdown, resetSearch } from './search.js';
import { game, song } from './state.js';
import {
  dayResult, loadState, loadStats, pastRound, prunePastRounds, saveMode, savePastRound, savedRound, saveState, saveStats,
} from './storage.js';

/** @typedef {import('./types.js').Daily} Daily */
/** @typedef {import('./types.js').Guess} Guess */
/** @typedef {import('./types.js').PastSong} PastSong */
/** @typedef {import('./types.js').Suggestion} Suggestion */

const SUBTITLE = 'adivinhe a música do dia pelo trecho de áudio';
let loadSeq = 0;
// loadSeq da carga feita sem pedido do jogador que ainda espera a resposta (0: nenhuma).
let quietSeq = 0;
/** @type {Map<string, Daily>} Ultima musica carregada de cada modo nesta pagina. */
const loaded = new Map();

/** Tela de erro da carga: texto em portugues e o subtitulo sem o "carregando...". @param {unknown} err */
export function showLoadError(err) {
  console.error('trackdle: falha ao carregar o jogo', err instanceof LoadError ? err.detail : err);
  byId('error-msg').textContent = err instanceof LoadError ? err.message : LOAD_ERRORS.generic;
  byId('logo-sub').textContent = SUBTITLE;
  showView('error');
}

export function renderModes() {
  const wrap = byId('mode-selector');
  // Os botoes sao refeitos: quem trocou de modo pelo teclado continua no mesmo botao.
  const focused = wrap.contains(document.activeElement)
    ? /** @type {HTMLElement} */ (document.activeElement).dataset.mode : undefined;
  wrap.innerHTML = '';
  game.modes.forEach(m => {
    const btn = document.createElement('button');
    btn.dataset.mode = m.id;
    btn.setAttribute('aria-pressed', String(m.id === game.currentMode));
    btn.className = 'mode-btn' + (m.id === game.currentMode ? ' active' : '');
    btn.textContent = m.name;
    btn.title = m.description;
    // O simbolo e so visual; o leitor de tela le o rotulo ("Rock, errou hoje").
    const result = dayResult(m.id);
    if (result) {
      const st = document.createElement('span');
      st.className = 'st ' + (result === 'won' ? 'ok' : 'no');
      st.textContent = result === 'won' ? '\u2713' : '\u2717';
      st.setAttribute('aria-hidden', 'true');
      btn.appendChild(st);
      btn.setAttribute('aria-label', resultLabel(m.name, result));
    }
    btn.addEventListener('click', () => switchMode(m.id));
    wrap.appendChild(btn);
    if (m.id === focused) btn.focus();
  });
}

/** @param {string} mode */
export async function switchMode(mode) {
  // Ja aberto: nada a fazer. Na tela de erro, a pilula tenta de novo, mesmo que o daily seja
  // deste modo (ele carregou antes, outro modo falhou e a volta tambem falhou).
  const failed = !byId('view-error').classList.contains('hidden');
  if (mode === game.currentMode && game.daily?.mode === mode && !failed) {
    if (game.past) leavePast(); else checkDay(true);
    return;
  }
  // Cada modo guarda o proprio progresso: troca sem perguntar e retoma de onde parou.
  hideModal();
  stopAudio();
  game.past = null;
  game.currentMode = mode;
  saveMode(mode);
  renderModes();
  const unfinished = overdueRound(mode);
  if (unfinished) {
    loadSeq++; // descarta a resposta de outro modo que ainda esteja a caminho
    openDaily(unfinished);
    checkDay(false);
    return;
  }
  await loadDaily();
}

/**
 * Musica de um dia que ja acabou, com a rodada pela metade: o servidor so manda a de hoje,
 * entao voltar ao modo precisa da que esta na pagina.
 * @param {string} mode
 */
function overdueRound(mode) {
  const daily = loaded.get(mode);
  if (!daily || !dayOver(daily, Date.now())) return null;
  const round = savedRound(mode);
  return round?.day === daily.day && round.phase === 'playing' && round.guesses.length > 0 ? daily : null;
}

/** Volta do dia anterior para a musica de hoje, do ponto em que ela estava. */
export function leavePast() {
  if (!game.past) return;
  hideModal();
  stopAudio();
  game.past = null;
  const daily = /** @type {Daily} */ (game.daily);
  const back = dayOver(daily, Date.now()) ? overdueRound(game.currentMode) : daily;
  if (!back) { loadDaily(); return; }
  openDaily(back);
  checkDay(false);
}

/**
 * O dia escolhido na lista ja esta na tela, ou e o da rodada que ainda vale para a sequencia
 * (comecada antes da virada, ou com o servidor ja no dia seguinte e a pagina ainda nao):
 * volta para ela, em vez de abrir como dia anterior.
 * @param {string} day
 * @returns {boolean}
 */
export function resumeDay(day) {
  if (song().day === day) return true;
  const { daily } = game;
  if (daily?.day !== day || (dayOver(daily, Date.now()) && !overdueRound(game.currentMode))) return false;
  leavePast();
  return true;
}

/** @param {PastSong} past */
export function openPast(past) {
  loadSeq++; // a musica de hoje que estiver a caminho nao entra por cima
  game.past = past;
  const { short, weekday } = dayNames(past.day);
  byId('logo-sub').textContent = `música de ${weekday}, ${short}`;
  initGame();
  showView('game');
}

/** @param {Daily} daily */
function openDaily(daily) {
  game.daily = daily;
  loaded.set(game.currentMode, daily);
  // So com o dia do servidor da para marcar nas pilulas os modos jogados hoje.
  renderModes();
  byId('logo-sub').textContent = SUBTITLE;
  byId('btn-stats').classList.remove('hidden');
  initGame();
  showView('game');
}

/**
 * Carrega a musica de hoje do modo atual.
 * @param {boolean} [quiet]  sem pedido do jogador: o jogo fica na tela ate a resposta, e uma
 *   falha (o aparelho acordou antes da rede) so mostra o aviso com o botao
 */
export async function loadDaily(quiet) {
  // Se o jogador trocar de modo de novo antes da resposta, so a ultima vale.
  const seq = ++loadSeq;
  quietSeq = quiet ? seq : 0;
  const tries = game.guesses.length;
  if (!quiet) {
    stopAudio();
    // Na troca de modo, o subtitulo e as pilulas ficam; so o jogo da lugar ao carregando.
    showView('loading');
  }

  try {
    byId('loading-msg').textContent = 'buscando faixa...';
    const data = await fetchToday(game.currentMode);
    if (seq !== loadSeq) return;
    // O jogador comecou ou terminou a rodada enquanto a resposta vinha: ela nao some.
    if (quiet && (roundStarted() || game.guesses.length !== tries)) { showDayNotice(); return; }
    openDaily({ ...data, loadedAt: Date.now() });
    prunePastRounds();
  } catch (err) {
    if (seq !== loadSeq) return;
    if (quiet) showDayNotice(); else showLoadError(err);
  } finally {
    if (quietSeq === seq) quietSeq = 0;
  }
}

function roundStarted() {
  return game.phase === 'playing' &&
    (game.guesses.length > 0 || clipHeard() || inputById('ginput').value.trim() !== '');
}

/**
 * Com a pagina aberta de um dia para o outro, carrega a musica nova ou avisa que ela saiu.
 * Rodada comecada nunca some sozinha. A terminada so troca quando o jogador volta para a
 * aba ou toca no modo: com ele olhando, o resultado fica na tela.
 * @param {boolean} returning
 */
export function checkDay(returning) {
  if (!game.daily || game.past || byId('view-game').classList.contains('hidden') || !dayOver(game.daily, Date.now())) return;
  // Rede parada: em vez de pedir de novo por cima, mostra o botao.
  if (quietSeq || roundStarted() || (game.phase !== 'playing' && !returning)) showDayNotice();
  else loadDaily(true);
}

function showDayNotice() {
  const text = roundStarted()
    ? 'já tem música nova. termine esta rodada antes: se for para a nova, esta deixa de contar para a sequência.'
    : 'já tem música nova!';
  byId('day-notice').classList.remove('hidden');
  // Trocar por um texto igual faria o leitor de tela repetir o aviso.
  if (byId('day-notice-text').textContent !== text) byId('day-notice-text').textContent = text;
}

function initGame() {
  resetSearch();
  stopAudio();
  const cover = imgById('cover-img');
  cover.style.visibility = '';
  cover.onerror = () => { cover.style.visibility = 'hidden'; };
  cover.src = song().cover;
  // O brilho dourado e da vitoria do modo anterior: o proximo comeca sem ele.
  document.querySelector('.cover-frame')?.classList.remove('won');
  byId('history').innerHTML = '';
  byId('day-notice').classList.add('hidden');
  byId('day-notice-text').textContent = '';
  inputById('ginput').value = '';
  hideModal();
  startAudio();
  renderPastBar();

  const saved = game.past ? pastRound(game.past.day) : loadState();
  if (saved && saved.guesses.length > 0) {
    game.guesses = saved.guesses;
    game.phase = saved.phase;
    game.guesses.forEach(g => addGuessRow(g, false));
    if (game.phase !== 'playing') {
      byId('input-area').classList.add('hidden');
      setTimeout(showModal, 600);
    } else {
      byId('input-area').classList.remove('hidden');
    }
  } else {
    game.guesses = [];
    game.phase = 'playing';
    byId('input-area').classList.remove('hidden');
  }

  updateCover(); renderPips(); updatePlayer(); updateAttLeft();
  updateResultButton();

  if (game.phase === 'playing') focusInput(100);
}

function renderPastBar() {
  byId('past-bar').classList.toggle('hidden', !game.past);
  byId('past-text').textContent = game.past
    ? `dia anterior: ${dayNames(game.past.day).full}, #${game.past.dayNumber}. não conta para a sequência nem para as estatísticas.` : '';
}

/** @param {number} ms */
function focusInput(ms) {
  setTimeout(() => document.getElementById('ginput')?.focus(), ms);
}

function updateCover() {
  const n = game.guesses.length;
  const playing = game.phase === 'playing';
  const b = playing ? BLUR_STEPS[Math.min(n, BLUR_STEPS.length - 1)] : 0;
  const br = playing ? BRIGHT_STEPS[Math.min(n, BRIGHT_STEPS.length - 1)] : 1;
  const img = imgById('cover-img');
  img.style.filter = `blur(${b}px) brightness(${br})`;
  const album = albumName();
  img.alt = playing ? 'capa oculta - adivinhe a música'
    : album ? `capa: ${album}` : 'capa do álbum';
  byId('cover-scan').style.opacity = playing ? '1' : '0';
}

/** @param {boolean} [animateLast] */
function renderPips(animateLast) {
  const wrap = byId('pips');
  wrap.innerHTML = '';
  for (let i = 0; i < MAX_GUESSES; i++) {
    const g = game.guesses[i];
    const bg = !g ? 'rgba(255,255,255,0.12)' : g.correct ? '#5CB85C' : g.skipped ? '#555' : (g.correctArtist ? '#E8A020' : '#D95F5F');
    const d = document.createElement('div');
    d.className = 'pip';
    if (animateLast && g && i === game.guesses.length - 1) d.classList.add('pop');
    d.style.background = bg;
    wrap.appendChild(d);
  }
}

function updateAttLeft() {
  const r = MAX_GUESSES - game.guesses.length;
  byId('att-left').textContent =
    `${r} tentativa${r !== 1 ? 's' : ''} restante${r !== 1 ? 's' : ''}`;
}

/** @param {number[]} pattern */
function vibrate(pattern) {
  if (navigator.vibrate) navigator.vibrate(pattern);
}

/**
 * @param {Guess} g
 * @param {boolean} animate
 */
function addGuessRow(g, animate) {
  const hist = byId('history');
  const row = document.createElement('div');
  const kind = g.correct ? 'hit' : g.skipped ? 'skip' : g.correctArtist ? 'artist' : 'miss';
  row.className = `guess-row guess-row-${kind}`;
  if (!animate) row.style.animation = 'none';
  const icon = { hit: '\u2713', skip: '\u2013', artist: '~', miss: '\u2717' }[kind];
  const text = g.skipped ? 'pulado' : `${esc(g.title ?? '')}  \u00B7  ${esc(g.artist ?? '')}`;
  row.innerHTML = `<span class="guess-icon">${icon}</span><span class="guess-text">${text}</span>`;
  hist.appendChild(row);
}

function updateResultButton() {
  byId('btn-see-result').classList.toggle('hidden', game.phase === 'playing');
}

function saveRound() {
  if (game.past) savePastRound(); else saveState();
}

function recordResult() {
  // Dia anterior nao mexe na sequencia nem nas estatisticas.
  if (game.past) return;
  const stats = applyResult(loadStats(), {
    day: game.daily?.day, won: game.phase === 'won', guessCount: game.guesses.length,
  });
  if (stats) saveStats(stats);
  renderModes();
}

/**
 * Fecha a rodada: grava o resultado e abre a janela.
 * @param {'won' | 'lost'} phase
 */
function finish(phase) {
  game.phase = phase;
  updateCover(); updatePlayer(); saveRound(); recordResult();
  byId('input-area').classList.add('hidden');
  updateResultButton();
  checkDay(false);
}

/** Mostra a tentativa que acabou de entrar. */
function showLastGuess() {
  stopAudio(); renderPips(true); addGuessRow(game.guesses[game.guesses.length - 1], true); updateAttLeft();
}

/** @param {Suggestion} picked */
export function commitGuess(picked) {
  if (game.phase !== 'playing') return;
  if (alreadyTried(picked, game.guesses)) { showToast('você já tentou essa'); return; }
  const guess = judgeGuess(picked, song());
  game.guesses.push(guess);

  inputById('ginput').value = '';
  resetSearch();
  closeDropdown();
  showLastGuess();

  if (guess.correct) {
    finish('won');
    vibrate([50, 50, 50, 50, 100]);
    document.querySelector('.cover-frame')?.classList.add('won');
    showConfetti();
    setTimeout(showModal, 1400);
  } else if (game.guesses.length >= MAX_GUESSES) {
    finish('lost');
    vibrate([200]);
    setTimeout(showModal, 1400);
  } else {
    updateCover(); updatePlayer(); saveRound();
    vibrate([30]);
    focusInput(100);
  }
}

export function skip() {
  if (game.phase !== 'playing') return;
  game.guesses.push({ skipped: true, correct: false });
  showLastGuess();
  if (game.guesses.length >= MAX_GUESSES) {
    finish('lost');
    setTimeout(showModal, 1400);
  } else {
    updateCover(); updatePlayer(); saveRound();
  }
}

export function retryAudio() {
  loadAudio(true);
}
