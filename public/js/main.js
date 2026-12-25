// @ts-check
// Ponto de entrada: liga os eventos da pagina e carrega o jogo.

import { fetchModes } from './api.js';
import { byId, inputById } from './dom.js';
import {
  checkDay, commitGuess, leavePast, loadDaily, renderModes, retryAudio, showLoadError, skip, switchMode,
} from './game.js';
import { initModals, showHelp } from './modals.js';
import { initPast } from './past.js';
import { initVolume, setVolume, toggleMute, togglePlay } from './player.js';
import { openingMode } from './rules.js';
import { initSearch } from './search.js';
import { game } from './state.js';
import { markHelpSeen, saveMode, savedMode, seenHelp } from './storage.js';

// O modo do link vira o ultimo jogado e sai do endereco: se ficasse, recarregar a pagina
// desfaria uma troca de modo feita depois.
/** @param {string} mode */
function keepLinkedMode(mode) {
  // Sem poder salvar, o modo continua no endereco e recarregar abre nele.
  if (!saveMode(mode)) return;
  const url = new URL(window.location.href);
  url.searchParams.delete('mode');
  window.history.replaceState(null, '', url);
}

async function init() {
  initVolume();

  try {
    game.modes = await fetchModes();
    const { mode, fromLink } = openingMode({
      search: window.location.search, saved: savedMode(), modes: game.modes,
    });
    game.currentMode = mode;
    if (fromLink) keepLinkedMode(mode);
    renderModes();
  } catch (err) {
    showLoadError(err);
    return;
  }
  // O loadDaily mostra o proprio erro. A ajuda fica fora do try: uma falha nela
  // nao pode trocar o jogo pela tela de erro.
  await loadDaily();

  if (!seenHelp()) {
    showHelp();
    markHelpSeen();
  }
}

initModals(switchMode);
initSearch(commitGuess);
initPast();
byId('btn-retry').addEventListener('click', () => {
  if (game.modes.length) loadDaily(); else init();
});
byId('btn-play').addEventListener('click', togglePlay);
byId('btn-mute').addEventListener('click', toggleMute);
const slider = inputById('volume-slider');
slider.addEventListener('input', () => setVolume(slider.value));
byId('btn-audio-retry').addEventListener('click', retryAudio);
byId('btn-skip').addEventListener('click', skip);
byId('btn-new-day').addEventListener('click', () => loadDaily());
byId('btn-back-today').addEventListener('click', leavePast);

// A pagina pode ficar aberta de um dia para o outro. O intervalo cobre quem esta com ela na
// tela; um setTimeout ate a virada atrasaria com o computador suspenso.
document.addEventListener('visibilitychange', () => { if (!document.hidden) checkDay(true); });
window.addEventListener('pageshow', e => { if (e.persisted) checkDay(true); });
setInterval(() => { if (!document.hidden) checkDay(false); }, 30000);

init();
