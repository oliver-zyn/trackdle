// @ts-check
// Audio do trecho: carga, tocar, parar e volume.

import { byId, inputById, showToast } from './dom.js';
import { AUDIO_SECS, MAX_GUESSES } from './rules.js';
import { game, today } from './state.js';
import { savedVolume, saveVolume } from './storage.js';

const audioEl = /** @type {HTMLAudioElement} */ (document.getElementById('audio'));
let progressTimer = 0, isPlaying = false, audioReady = false, audioFailed = false;

/** Segundos do trecho na rodada atual. */
function clipSecs() {
  return game.phase !== 'playing' ? 30 : AUDIO_SECS[Math.min(game.guesses.length, AUDIO_SECS.length - 1)];
}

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
  const secs = clipSecs();
  byId('round-label').textContent = game.phase === 'playing'
    ? `tentativa ${n + 1} de ${MAX_GUESSES}` : 'fim de jogo';
  byId('dur-label').textContent = game.phase === 'playing'
    ? `ouvir ${secs} segundo${secs !== 1 ? 's' : ''}` : 'ouvir trecho completo';
  const btn = /** @type {HTMLButtonElement} */ (byId('btn-play'));
  btn.disabled = false; btn.innerHTML = '\u25B6';
  isPlaying = false;
}

export function togglePlay() {
  if (isPlaying) stopAudio(); else playClip();
}

function playClip() {
  if (progressTimer) clearTimeout(progressTimer);
  const secs = clipSecs();
  const btn = byId('btn-play');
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
  isPlaying = true;
  btn.innerHTML = '\u23F8';
  fill.style.transition = 'none'; fill.style.width = '0%';
  requestAnimationFrame(() => {
    // Parou antes deste quadro (erro no play ou parada logo em seguida): a barra fica zerada.
    if (!isPlaying) return;
    fill.style.transition = `width ${secs}s linear`; fill.style.width = '100%';
  });
  progressTimer = window.setTimeout(() => stopAudio(), secs * 1000);
}

export function stopAudio() {
  if (progressTimer) { clearTimeout(progressTimer); progressTimer = 0; }
  audioEl.pause(); audioEl.currentTime = 0;
  isPlaying = false;
  byId('btn-play').innerHTML = '\u25B6';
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
