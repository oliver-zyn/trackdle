// @ts-check
// Audio do trecho: carga, tocar, parar e volume.

import { byId, inputById, showToast } from './dom.js';
import { MAX_GUESSES, STEP_SECS, barPercent, clipSecs } from './rules.js';
import { game, today } from './state.js';
import { savedVolume, saveVolume } from './storage.js';

const audioEl = /** @type {HTMLAudioElement} */ (document.getElementById('audio'));
let progressTimer = 0, isPlaying = false, audioReady = false, audioFailed = false;

const currentSecs = () => clipSecs(game.phase, game.guesses.length);

/** @param {boolean} [retry] */
export function loadAudio(retry) {
  const daily = today();
  audioReady = false;
  audioFailed = false;
  byId('player-error').classList.add('hidden');
  // O dia vai no endereco: o navegador nao reaproveita o audio de ontem, e depois da
  // virada o servidor ainda manda o audio da musica deste dia (aceita hoje ou ontem).
  const params = new URLSearchParams({ mode: daily.mode, day: daily.day });
  if (retry) params.set('retry', String(Date.now()));
  audioEl.src = `/api/preview?${params}`;
  audioEl.load();
}

/** Audio da musica recem-carregada. */
export function startAudio() {
  audioEl.oncanplaythrough = () => {
    audioReady = true;
  };
  audioEl.onerror = () => {
    audioReady = false;
    audioFailed = true;
    stopAudio();
    byId('player-error').classList.remove('hidden');
  };
  loadAudio(false);
}

export function updatePlayer() {
  const n = game.guesses.length;
  const secs = currentSecs();
  byId('round-label').textContent = game.phase === 'playing'
    ? `tentativa ${n + 1} de ${MAX_GUESSES}` : 'fim de jogo';
  byId('dur-label').textContent = game.phase === 'playing'
    ? `ouvir ${secs} segundo${secs !== 1 ? 's' : ''}` : 'ouvir trecho completo';
  const btn = /** @type {HTMLButtonElement} */ (byId('btn-play'));
  btn.disabled = false;
  setPlaying(false);
  renderSteps();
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
  if (progressTimer) clearTimeout(progressTimer);
  const secs = currentSecs();
  const fill = byId('progress-fill');

  if (audioFailed) {
    byId('player-error').classList.remove('hidden');
    showToast('áudio indisponível');
    return;
  }
  if (!audioReady) {
    showToast('carregando áudio...');
    return;
  }

  audioEl.currentTime = 0;
  audioEl.play().catch(err => {
    // pause() ou load() antes de o play() comecar (parar, trocar de modo ou de trecho)
    // interrompe o pedido: nao e falha do audio, entao nao tem aviso. Se ninguem arrumou
    // o player (interrupcao que nao veio do stopAudio), ele volta ao inicio.
    if (err?.name === 'AbortError') {
      if (isPlaying && audioEl.paused) stopAudio();
      return;
    }
    console.error('trackdle: erro ao tocar o audio', err);
    stopAudio();
    showToast('erro ao tocar áudio');
  });
  setPlaying(true);
  fill.style.transition = 'none'; fill.style.width = '0%';
  requestAnimationFrame(() => {
    // Parou antes deste quadro (erro no play ou parada logo em seguida): a barra fica zerada.
    if (!isPlaying) return;
    fill.style.transition = `width ${secs}s linear`; fill.style.width = `${barPercent(secs)}%`;
  });
  progressTimer = window.setTimeout(() => stopAudio(), secs * 1000);
}

export function stopAudio() {
  if (progressTimer) { clearTimeout(progressTimer); progressTimer = 0; }
  audioEl.pause(); audioEl.currentTime = 0;
  setPlaying(false);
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
