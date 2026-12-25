// @ts-check
// Janelas: resultado da rodada (com compartilhar), estatisticas e ajuda.

import { DIALOGS, closeDialog, isOpen, openDialog, topDialog } from './dialogs.js';
import { byId, imgById, showToast } from './dom.js';
import {
  MAX_GUESSES, currentStreak, dayNames, formatRemaining, modeUrl, resultLabel, shareText,
} from './rules.js';
import { game, song } from './state.js';
import { dayResult, loadState, loadStats } from './storage.js';

/** @typedef {import('./dialogs.js').DialogId} DialogId */

/** @type {(mode: string) => unknown} */
let goToMode = () => {};
let countdownInterval = 0;

/** Nome do album ('' quando a faixa vem sem). */
export function albumName() {
  const { album } = song();
  return typeof album === 'string' ? album.trim() : '';
}

// Conta a partir do tempo que o servidor informou, nao do relogio do aparelho.
function startCountdown() {
  if (countdownInterval) clearInterval(countdownInterval);
  const el = byId('modal-countdown');
  // Num dia anterior nao ha o que esperar: o botao volta para a musica de hoje.
  if (game.past) {
    el.textContent = '';
    byId('btn-modal-new-day').classList.remove('hidden');
    return;
  }
  const daily = /** @type {import('./types.js').Daily} */ (game.daily);
  const update = () => {
    const left = formatRemaining(daily.nextDayIn * 1000 - (Date.now() - daily.loadedAt));
    el.textContent = left ? `próxima música em ${left}` : 'já tem música nova!';
    byId('btn-modal-new-day').classList.toggle('hidden', Boolean(left));
  };
  update();
  countdownInterval = window.setInterval(update, 1000);
}

export function showModal() {
  // Um setTimeout antigo pode disparar depois de trocar de modo: nao revela a resposta.
  // Com o outro modo ainda carregando, o fim mostraria o resultado do modo anterior.
  if (game.phase === 'playing' || byId('view-game').classList.contains('hidden')) return;
  // O setTimeout do fim do modo anterior pode chegar com este resultado ja aberto:
  // redesenhar apagaria o texto de copiar que o jogador acabou de abrir.
  const daily = song();
  const modal = byId('modal');
  const shownFor = `${game.currentMode}|${daily.day}`;
  if (isOpen('modal') && modal.dataset.shownFor === shownFor) return;
  const won = game.phase === 'won';
  const cover = imgById('modal-cover');
  cover.style.display = '';
  cover.onerror = () => { cover.style.display = 'none'; };
  cover.src = daily.cover;
  byId('modal-title').textContent = won ? 'acertou!' : 'era essa!';
  byId('modal-title').classList.toggle('won', won);
  byId('modal-album').textContent = daily.title;
  byId('modal-artist').textContent = daily.artist;
  // Sem album, a linha some em vez de ficar "álbum: ".
  const album = albumName();
  const albumEl = byId('modal-track');
  albumEl.textContent = album ? `álbum: ${album}` : '';
  albumEl.classList.toggle('hidden', !album);
  byId('modal-won').textContent = won ? `em ${game.guesses.length} tentativa${game.guesses.length !== 1 ? 's' : ''}` : '';
  const isPast = Boolean(game.past);
  byId('modal-past').textContent = isPast ? `dia anterior, ${dayNames(daily.day).full}: não conta para a sequência nem para as estatísticas.` : '';
  byId('modal-past').classList.toggle('hidden', !isPast);
  byId('modal-stats').classList.toggle('hidden', isPast);
  byId('modal-next').classList.toggle('hidden', isPast);
  const stats = loadStats();
  byId('modal-streak').textContent = String(currentStreak(stats, daily.day));
  byId('modal-best').textContent = String(stats.maxStreak || 0);
  renderDeezerLink(daily.deezerUrl);
  renderNext();
  hideShareText();
  startCountdown();
  modal.dataset.shownFor = shownFor;
  openDialog('modal');
}

// O endereco so entra na pagina aqui, com a rodada terminada: antes, ele entregaria a resposta.
/** @param {string | null | undefined} url */
function renderDeezerLink(url) {
  const link = byId('btn-deezer');
  if (url) link.setAttribute('href', url); else link.removeAttribute('href');
  link.classList.toggle('hidden', !url);
}

// Botoes dos outros modos: os que faltam levam direto para o modo; os jogados ficam apagados.
function renderNext() {
  const wrap = byId('modal-next');
  wrap.innerHTML = '';
  const others = game.modes.filter(m => m.id !== game.currentMode);
  const left = others.filter(m => !dayResult(m.id)).length;
  const msg = document.createElement('p');
  wrap.appendChild(msg);
  if (!left) {
    msg.className = 'next-done';
    msg.textContent = game.modes.length > 1
      ? `você jogou os ${game.modes.length} modos de hoje. até amanhã!`
      : 'até amanhã!';
    return;
  }
  msg.textContent = left > 1 ? `ainda faltam ${left} músicas hoje` : 'ainda falta 1 música hoje';
  const grid = document.createElement('div');
  grid.className = 'next-grid';
  others.forEach(m => {
    const result = dayResult(m.id);
    const btn = document.createElement('button');
    btn.textContent = m.name;
    const st = document.createElement('span');
    st.setAttribute('aria-hidden', 'true');
    st.textContent = result === 'won' ? ' \u2713' : result === 'lost' ? ' \u2717' : ' \u2192';
    btn.appendChild(st);
    if (result) {
      btn.className = 'done';
      btn.setAttribute('aria-label', resultLabel(m.name, result));
    }
    btn.addEventListener('click', () => goToMode(m.id));
    grid.appendChild(btn);
  });
  wrap.appendChild(grid);
}

export function hideModal() {
  closeDialog('modal');
  renderDeezerLink(null);
  if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = 0; }
}

function share() {
  const modeName = game.modes.find(m => m.id === game.currentMode)?.name || game.currentMode;
  const text = shareText({
    dayNumber: song().dayNumber,
    pastDay: game.past?.day,
    modeName,
    guesses: game.guesses,
    phase: game.phase,
    url: modeUrl(window.location.origin, game.currentMode),
  });
  hideShareText();
  if (navigator.share) {
    navigator.share({ text }).catch(err => {
      // Cancelar nao e falha; nos outros erros, tenta copiar.
      if (err?.name !== 'AbortError') copyText(text);
    });
  } else {
    copyText(text);
  }
}

// Sem permissao, ou fora de https (sem navigator.clipboard), mostra o texto para copiar a mao.
/** @param {string} text */
function copyText(text) {
  Promise.resolve()
    .then(() => navigator.clipboard.writeText(text))
    .then(() => showToast('copiado!'), () => showShareText(text));
}

/** @param {string} text */
function showShareText(text) {
  const area = /** @type {HTMLTextAreaElement} */ (byId('share-text'));
  area.value = text;
  area.classList.remove('hidden');
  byId('share-note').textContent = 'não deu para copiar. selecione o texto:';
  area.focus();
  area.select();
  area.setSelectionRange(0, text.length);
}

function hideShareText() {
  byId('share-note').textContent = '';
  byId('share-text').classList.add('hidden');
}

export function showStats() {
  const stats = loadStats();
  const pct = stats.played ? Math.round((stats.won / stats.played) * 100) : 0;

  byId('stats-grid').innerHTML = `
    <div class="stat-box"><div class="stat-num">${stats.played}</div><div class="stat-label">jogos</div></div>
    <div class="stat-box"><div class="stat-num">${pct}%</div><div class="stat-label">vitórias</div></div>
    <div class="stat-box"><div class="stat-num">${currentStreak(stats, game.daily?.day)}</div><div class="stat-label">sequência<br>atual</div></div>
    <div class="stat-box"><div class="stat-num">${stats.maxStreak}</div><div class="stat-label">melhor<br>sequência</div></div>
  `;

  const maxDist = Math.max(...stats.dist, 1);
  const distEl = byId('stats-dist');
  distEl.innerHTML = '';
  // Destaque pelo estado salvo do modo mostrado, no dia atual: carregando outro modo,
  // phase e guesses ainda sao do jogo anterior.
  const saved = loadState();
  const wonIn = saved?.phase === 'won' && Array.isArray(saved.guesses) ? saved.guesses.length : 0;
  for (let i = 0; i < MAX_GUESSES; i++) {
    const count = stats.dist[i];
    const pctW = Math.max((count / maxDist) * 100, 8);
    const isLast = wonIn === i + 1;
    distEl.innerHTML += `
      <div class="dist-row">
        <span class="dist-label">${i + 1}</span>
        <div class="dist-bar${isLast ? ' highlight' : ''}" style="width:${pctW}%">${count}</div>
      </div>
    `;
  }

  openDialog('stats-modal');
}

export function showHelp() {
  openDialog('help-modal');
}

/** @param {DialogId} id */
function close(id) {
  if (id === 'modal') hideModal(); else closeDialog(id);
}

/**
 * Liga os botoes das janelas.
 * @param {(mode: string) => unknown} switchMode
 */
export function initModals(switchMode) {
  goToMode = switchMode;
  byId('btn-help').addEventListener('click', showHelp);
  byId('btn-stats').addEventListener('click', showStats);
  byId('btn-see-result').addEventListener('click', showModal);
  byId('btn-share').addEventListener('click', share);
  byId('btn-close-modal').addEventListener('click', hideModal);
  // O modo atual com o dia acabado carrega a musica nova; num dia anterior, volta para hoje.
  byId('btn-modal-new-day').addEventListener('click', () => goToMode(game.currentMode));
  byId('btn-close-stats').addEventListener('click', () => close('stats-modal'));
  byId('btn-close-help').addEventListener('click', () => close('help-modal'));

  // Clique no fundo fecha a janela; clique dentro dela nao sai dela.
  for (const id of DIALOGS) {
    const overlay = byId(id);
    overlay.addEventListener('click', e => {
      if (e.target === overlay) close(id);
    });
    overlay.querySelector('.modal')?.addEventListener('click', e => e.stopPropagation());
  }
  document.addEventListener('keydown', e => {
    // O Esc que cancela a composicao de um acento (IME) nao fecha a janela.
    if (e.key !== 'Escape' || e.isComposing) return;
    const top = topDialog();
    if (top) close(top);
  });
}
