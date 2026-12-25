// @ts-check
// Audio do trecho: carga, tocar, parar e volume.

import { byId, inputById, showToast } from './dom.js';
import { MAX_GUESSES, STEP_SECS, barPercent, clipSecs } from './rules.js';
import { game, song } from './state.js';
import { savedVolume, saveVolume } from './storage.js';

const audioEl = /** @type {HTMLAudioElement} */ (document.getElementById('audio'));
// readyState em que da para tocar (HTMLMediaElement.HAVE_FUTURE_DATA).
const CAN_PLAY = 3;
let progressTimer = 0, isPlaying = false, audioFailed = false, heard = false;

const currentSecs = () => clipSecs(game.phase, game.guesses.length);

/** O jogador ja tocou o trecho desta musica nesta pagina. */
export const clipHeard = () => heard;

/** @param {boolean} [retry] */
export function loadAudio(retry) {
  const { mode, day } = song();
  audioFailed = false;
  byId('player-error').classList.add('hidden');
  // O dia vai no endereco: o navegador nao reaproveita o audio de ontem, e depois da
  // virada o servidor ainda manda o audio da musica deste dia (aceita hoje ou ontem).
  const params = new URLSearchParams({ mode, day });
  if (retry) params.set('retry', String(Date.now()));
  audioEl.src = `${game.past ? '/api/days/preview' : '/api/preview'}?${params}`;
  audioEl.load();
}

/** Audio da musica recem-carregada. */
export function startAudio() {
  heard = false;
  audioEl.onplaying = startClock;
  audioEl.onwaiting = holdClock;
  audioEl.onerror = () => {
    audioFailed = true;
    stopAudio();
    byId('player-error').classList.remove('hidden');
  };
  loadAudio(false);
}

export function updatePlayer() {
  const n = game.guesses.length;
  byId('round-label').textContent = game.phase === 'playing'
    ? `tentativa ${n + 1} de ${MAX_GUESSES}` : 'fim de jogo';
  renderDuration(false);
  const btn = /** @type {HTMLButtonElement} */ (byId('btn-play'));
  btn.disabled = false;
  setPlaying(false);
  renderSteps();
}

/** @param {boolean} loading */
function renderDuration(loading) {
  const secs = currentSecs();
  byId('dur-label').textContent = loading ? 'carregando áudio...'
    : game.phase === 'playing' ? `ouvir ${secs} segundo${secs !== 1 ? 's' : ''}` : 'ouvir trecho completo';
}

// O toque durante o trecho para e volta ao inicio: o icone e o rotulo sao de parar, nao de pausa.
/** @param {boolean} playing */
function setPlaying(playing) {
  isPlaying = playing;
  const btn = byId('btn-play');
  btn.classList.toggle('playing', playing);
  btn.setAttribute('aria-label', playing ? 'parar trecho' : 'tocar trecho');
}

// Marcas de 1, 2, 5, 10 e 16 s, com o trecho ja liberado mais claro. No fim da rodada toca o
// trecho completo, que nao cabe nessa escala: a barra fica sem degraus.
function renderSteps() {
  const ended = game.phase !== 'playing';
  const secs = currentSecs();
  byId('progress').classList.toggle('ended', ended);
  byId('progress-open').style.width = `${barPercent(secs)}%`;
  const cuts = byId('progress-cuts');
  const labels = byId('progress-labels');
  cuts.innerHTML = '';
  labels.innerHTML = '';
  if (ended) return;
  STEP_SECS.forEach((step, i) => {
    const label = document.createElement('span');
    label.textContent = i === STEP_SECS.length - 1 ? `${step}s` : String(step);
    label.style.left = `${barPercent(step)}%`;
    label.classList.toggle('current', step === secs);
    labels.appendChild(label);
    if (i === STEP_SECS.length - 1) return;
    const cut = document.createElement('span');
    cut.style.left = `${barPercent(step)}%`;
    cuts.appendChild(cut);
  });
}

export function togglePlay() {
  if (isPlaying) stopAudio(); else playClip();
}

function playClip() {
  if (audioFailed) {
    byId('player-error').classList.remove('hidden');
    showToast('áudio indisponível');
    return;
  }
  heard = true;
  setPlaying(true);
  if (audioEl.readyState < CAN_PLAY) renderDuration(true);
  // Sem esperar o audio carregar: o iPhone pode so carregar depois de um play() pedido no
  // toque. O tempo do trecho comeca com o som (startClock), nao aqui.
  audioEl.play().then(startClock, err => {
    // pause() ou load() antes de o play() comecar (parar, trocar de modo ou de trecho)
    // interrompe o pedido: nao e falha do audio, entao nao tem aviso. Se ninguem arrumou
    // o player (interrupcao que nao veio do stopAudio), ele volta ao inicio.
    if (err?.name === 'AbortError') {
      if (isPlaying && audioEl.paused) stopAudio();
      return;
    }
    // Falha da carga: o onerror ja mostra o aviso no player.
    if (audioEl.error) return;
    console.error('trackdle: erro ao tocar o audio', err);
    stopAudio();
    showToast('erro ao tocar áudio');
  });
}

function clearClock() {
  if (progressTimer) { clearTimeout(progressTimer); progressTimer = 0; }
}

// Para a barra no ponto do trecho em que o som esta e devolve os segundos que faltam.
function freezeBar() {
  const secs = currentSecs();
  const at = Math.min(audioEl.currentTime, secs);
  const fill = byId('progress-fill');
  fill.style.transition = 'none'; fill.style.width = `${barPercent(secs) * (at / secs)}%`;
  return secs - at;
}

// O som comecou ou voltou de uma espera da rede: conta o que falta do trecho.
function startClock() {
  if (!isPlaying || audioEl.readyState < CAN_PLAY) return;
  clearClock();
  renderDuration(false);
  const left = freezeBar();
  progressTimer = window.setTimeout(endClock, left * 1000);
  const timer = progressTimer;
  requestAnimationFrame(() => {
    // Parou ou recomecou antes deste quadro: a barra ja esta no lugar certo.
    if (timer !== progressTimer) return;
    const fill = byId('progress-fill');
    fill.style.transition = `width ${left}s linear`; fill.style.width = `${barPercent(currentSecs())}%`;
  });
}

// O som pode sair um pouco depois do evento "playing" (saida de audio ainda abrindo, fone sem
// fio): se a posicao nao chegou ao fim do trecho, conta o que falta.
function endClock() {
  const missing = currentSecs() - audioEl.currentTime;
  if (missing > 0.05 && !audioEl.paused && !audioEl.ended) startClock(); else stopAudio();
}

// A rede nao acompanhou: a espera nao gasta o tempo do trecho.
function holdClock() {
  if (!isPlaying) return;
  clearClock();
  freezeBar();
  renderDuration(true);
}

export function stopAudio() {
  clearClock();
  audioEl.pause(); audioEl.currentTime = 0;
  setPlaying(false);
  renderDuration(false);
  const fill = byId('progress-fill');
  fill.style.transition = 'width .4s'; fill.style.width = '0%';
}

export function initVolume() {
  const volume = savedVolume();
  inputById('volume-slider').value = volume;
  audioEl.volume = Number(volume) / 100;
  updateVolumeIcon();
}

/** @param {string} val */
export function setVolume(val) {
  audioEl.volume = Number(val) / 100;
  saveVolume(val);
  updateVolumeIcon();
}

export function toggleMute() {
  const slider = inputById('volume-slider');
  if (audioEl.volume > 0) {
    slider.dataset.prev = slider.value;
    slider.value = '0';
    audioEl.volume = 0;
  } else {
    const prev = slider.dataset.prev || '80';
    slider.value = prev;
    audioEl.volume = Number(prev) / 100;
  }
  updateVolumeIcon();
}

function updateVolumeIcon() {
  const muted = audioEl.volume === 0;
  byId('volume-waves').style.display = muted ? 'none' : '';
  byId('btn-mute').setAttribute('aria-pressed', String(muted));
}
