// @ts-check
// Campo de busca e lista de sugestoes.

import { byId, esc, inputById } from './dom.js';
import { alreadyTried, suggestionsNote } from './rules.js';
import { game } from './state.js';

/** @typedef {import('./types.js').Suggestion} Suggestion */

const SEARCH_MIN_CHARS = 2;
const SEARCH_MAX_RESULTS = 5;
const SEARCH_ERRORS = {
  down: 'busca indisponível: o deezer não respondeu.',
  generic: 'busca indisponível. tente de novo em instantes.',
  busy: 'muitas buscas seguidas. espere um pouco.',
  offline: 'sem conexão com o servidor.',
};

const EMPTY_NOTE = 'nada com esse nome. tente o artista ou parte do título.';

/** @type {Suggestion[]} */
let sugs = [];
let activeIdx = -1;
let debounceTimer = 0;
/** @type {AbortController | null} */
let searchController = null;
// A lista vale so para o texto em searchQuery.
/** @type {'idle' | 'loading' | 'results' | 'empty' | 'error'} */
let searchState = 'idle';
let searchQuery = '', searchError = '', searchSeq = 0;
// O jogador fechou a lista (Esc, clique fora ou envio): a resposta que chegar depois
// so atualiza o conteudo, sem abrir por cima do jogo. Digitar ou voltar ao campo reabre.
let dropdownClosedByPlayer = false;
// A lista abre por cima do play: clique num item logo que ela aparece provavelmente
// mirava o que estava embaixo e e ignorado. Enter e setas nao passam por essa regra.
const ITEM_CLICK_GUARD_MS = 300;
let dropdownShownAt = -Infinity;
/** @type {(track: Suggestion) => void} */
let onPick = () => {};

/** @param {string} val */
function searchKey(val) {
  return String(val || '').trim().toLowerCase();
}

function currentSearchKey() {
  return searchKey(inputById('ginput').value);
}

// Esquece a lista e descarta as respostas que ainda vao chegar.
export function resetSearch() {
  if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = 0; }
  if (searchController) { searchController.abort(); searchController = null; }
  searchSeq++;
  sugs = []; activeIdx = -1;
  searchQuery = ''; searchState = 'idle'; searchError = '';
  hideDropdown();
  // Escondida nao basta: sem limpar, o HTML guarda os itens da busca anterior (ex.: outro modo).
  byId('dropdown').innerHTML = '';
  announce('');
}

// O leitor de tela le esta linha, que fica sempre na pagina: um aviso que nasce ja com o
// texto, como os da lista, pode nao ser lido.
/** @param {string} text */
function announce(text) {
  byId('search-status').textContent = text;
}

/** @param {string} val */
function handleInput(val) {
  dropdownClosedByPlayer = false;
  const key = searchKey(val);
  // So mudou espaco ou maiuscula: a lista atual continua valendo.
  if (searchState !== 'idle' && key === searchQuery) { showDropdown(); return; }
  resetSearch();
  if (key.length < SEARCH_MIN_CHARS) return;
  searchQuery = key;
  searchState = 'loading';
  renderDropdown();
  const seq = searchSeq;
  debounceTimer = window.setTimeout(() => searchDeezer(key, seq), 300);
}

function retrySearch() {
  const key = currentSearchKey();
  resetSearch();
  if (key.length < SEARCH_MIN_CHARS) return;
  searchQuery = key;
  searchState = 'loading';
  renderDropdown();
  searchDeezer(key, searchSeq);
  inputById('ginput').focus();
}

/**
 * @param {string} q
 * @param {number} seq
 */
async function searchDeezer(q, seq) {
  if (searchController) searchController.abort();
  const controller = new AbortController();
  searchController = controller;
  let data = null, error = '';

  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
    data = await res.json().catch(() => null);
    if (res.status === 429) error = SEARCH_ERRORS.busy;
    else if ([502, 503, 504].includes(res.status)) error = SEARCH_ERRORS.down;
    else if (!res.ok || !Array.isArray(data)) error = SEARCH_ERRORS.generic;
  } catch (err) {
    if (/** @type {Error} */ (err).name === 'AbortError') return;
    error = SEARCH_ERRORS.offline;
  }

  if (searchController === controller) searchController = null;
  // Resposta fora de ordem ou de um texto que o jogador ja mudou: descarta.
  if (seq !== searchSeq || q !== currentSearchKey()) return;
  activeIdx = -1;
  if (error) {
    sugs = [];
    searchState = 'error';
    searchError = error;
  } else {
    sugs = /** @type {Partial<Suggestion>[]} */ (data).slice(0, SEARCH_MAX_RESULTS)
      .map(t => ({ title: String(t?.title || ''), artist: String(t?.artist || '') }))
      .filter(t => t.title);
    searchState = sugs.length ? 'results' : 'empty';
  }
  renderDropdown();
}

function renderDropdown() {
  const drop = byId('dropdown');
  if (searchState === 'idle') { hideDropdown(); return; }
  if (searchState === 'loading') {
    drop.innerHTML = '<div class="sug-loading">buscando...</div>';
  } else if (searchState === 'empty') {
    // Fica na tela ate o jogador mudar o texto.
    drop.innerHTML = `<div class="sug-loading">${EMPTY_NOTE}</div>`;
  } else if (searchState === 'error') {
    drop.innerHTML = `<div class="sug-error">${esc(searchError)}` +
      '<button type="button" class="sug-retry">tentar de novo</button></div>';
    drop.querySelector('.sug-retry')?.addEventListener('click', retrySearch);
  } else {
    drop.innerHTML = '';
    const list = document.createElement('div');
    list.id = 'sug-list';
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', 'sugestões');
    drop.appendChild(list);
    sugs.forEach((s, i) => {
      const tried = alreadyTried(s, game.guesses);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `sug-${i}`;
      btn.setAttribute('role', 'option');
      // Fora do Tab: o foco fica no campo e as setas navegam; o Tab vai direto ao "pular".
      btn.tabIndex = -1;
      btn.className = 'sug-item' + (i === activeIdx ? ' active' : '');
      // aria-disabled em vez de disabled: o toque ainda chega aqui, mostra o aviso
      // e nao tira o foco do campo (o teclado do celular nao fecha).
      if (tried) btn.setAttribute('aria-disabled', 'true');
      btn.innerHTML = `<span class="sug-album">${esc(s.title)}</span>` +
        `<span class="sug-artist">${esc(s.artist)}${tried ? ' \u00B7 você já tentou essa' : ''}</span>`;
      btn.addEventListener('click', () => {
        if (performance.now() - dropdownShownAt < ITEM_CLICK_GUARD_MS) return;
        pickSuggestion(i);
      });
      list.appendChild(btn);
    });
    drop.insertAdjacentHTML('beforeend',
      '<div class="sug-hint">enter escolhe a primeira \u00B7 \u2191 \u2193 para navegar</div>');
    // Os itens acabaram de aparecer no lugar do "buscando...", que e bem menor.
    dropdownShownAt = performance.now();
  }
  showDropdown();
  // Lista que o jogador fechou nao e anunciada.
  if (byId('dropdown').classList.contains('hidden')) return;
  if (searchState === 'results') announce(suggestionsNote(sugs.length));
  else if (searchState === 'empty') announce(EMPTY_NOTE);
  else if (searchState === 'error') announce(searchError);
}

// Conta ao leitor de tela se a lista esta aberta e qual sugestao esta destacada.
function syncField() {
  const input = inputById('ginput');
  const open = searchState === 'results' && !byId('dropdown').classList.contains('hidden');
  input.setAttribute('aria-expanded', String(open));
  // A lista so existe na pagina com os resultados na tela.
  if (open) input.setAttribute('aria-controls', 'sug-list'); else input.removeAttribute('aria-controls');
  if (open && activeIdx >= 0) input.setAttribute('aria-activedescendant', `sug-${activeIdx}`);
  else input.removeAttribute('aria-activedescendant');
  document.querySelectorAll('.sug-item').forEach((el, i) =>
    el.setAttribute('aria-selected', String(i === activeIdx)));
}

function showDropdown() {
  if (searchState === 'idle' || dropdownClosedByPlayer) return;
  const drop = byId('dropdown');
  if (drop.classList.contains('hidden')) dropdownShownAt = performance.now();
  drop.classList.remove('hidden');
  placeDropdown();
  syncField();
}

function hideDropdown() {
  byId('dropdown').classList.add('hidden');
  syncField();
}

// Fechada pelo jogador: so reabre quando ele digita ou volta ao campo.
export function closeDropdown() {
  dropdownClosedByPlayer = true;
  hideDropdown();
}

// Ao voltar para o campo, mostra de novo a lista do texto que esta nele.
function reopenDropdown() {
  dropdownClosedByPlayer = false;
  if (searchState !== 'idle' && searchQuery === currentSearchKey()) showDropdown();
}

// Abre a lista do lado em que ela cabe inteira na area visivel (o visualViewport
// desconta o teclado do celular): acima; senao, abaixo; senao, no lado maior,
// com a altura limitada e rolagem por dentro.
function placeDropdown() {
  const drop = byId('dropdown');
  if (drop.classList.contains('hidden')) return;
  const vv = window.visualViewport;
  const viewTop = vv ? vv.offsetTop : 0;
  const viewHeight = vv ? vv.height : window.innerHeight;
  const field = byId('ginput').getBoundingClientRect();
  const above = field.top - viewTop;
  const below = viewTop + viewHeight - field.bottom;
  // Medir tira o limite de altura e zera a rolagem interna: guarda para devolver depois.
  const scroll = drop.scrollTop;
  drop.classList.remove('below');
  drop.style.maxHeight = '';
  const need = drop.offsetHeight + 8;
  if (above >= need) return;
  if (below >= need) { drop.classList.add('below'); return; }
  if (below > above) drop.classList.add('below');
  drop.style.maxHeight = `${Math.max(Math.max(above, below) - 8, 0)}px`;
  drop.scrollTop = scroll;
}

let placeFrame = 0;
function schedulePlaceDropdown() {
  if (placeFrame) return;
  placeFrame = requestAnimationFrame(() => { placeFrame = 0; placeDropdown(); });
}

// Destaca o item sem redesenhar a lista e o mantem visivel quando ela rola por dentro.
function highlightSuggestion() {
  const drop = byId('dropdown');
  const items = /** @type {NodeListOf<HTMLElement>} */ (drop.querySelectorAll('.sug-item'));
  items.forEach((el, i) => el.classList.toggle('active', i === activeIdx));
  syncField();
  const el = items[activeIdx];
  if (!el) return;
  if (el.offsetTop < drop.scrollTop) drop.scrollTop = el.offsetTop;
  else if (el.offsetTop + el.offsetHeight > drop.scrollTop + drop.clientHeight) {
    drop.scrollTop = el.offsetTop + el.offsetHeight - drop.clientHeight;
  }
}

/** Setas pulam as musicas ja tentadas; acima da primeira, nada fica destacado. @param {1 | -1} dir */
function moveHighlight(dir) {
  let i = activeIdx + dir;
  while (i >= 0 && i < sugs.length && alreadyTried(sugs[i], game.guesses)) i += dir;
  if (i >= sugs.length) return;
  activeIdx = Math.max(i, -1);
  highlightSuggestion();
}

/** Clique ou Enter: so vale para a lista do texto que esta no campo agora. @param {number} idx */
function pickSuggestion(idx) {
  if (searchState !== 'results' || searchQuery !== currentSearchKey()) return;
  if (sugs[idx]) onPick(sugs[idx]);
}

/** @param {KeyboardEvent} e */
function handleKey(e) {
  // Teclas da composicao (IME): o Safari manda o Enter dela com isComposing falso e keyCode 229.
  if (e.isComposing || e.keyCode === 229) return;
  const current = searchState === 'results' && searchQuery === currentSearchKey();
  const open = !byId('dropdown').classList.contains('hidden');
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!current) return;
    e.preventDefault();
    // Seta no campo e pedido do jogador: reabre a lista que ele fechou.
    dropdownClosedByPlayer = false;
    showDropdown();
    moveHighlight(e.key === 'ArrowDown' ? 1 : -1);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    // Carregando, erro, lista fechada ou de outro texto: nao envia nada.
    if (!current || !open) return;
    pickSuggestion(activeIdx >= 0 ? activeIdx : 0);
  } else if (e.key === 'Escape') {
    closeDropdown();
  }
}

/**
 * Liga os eventos do campo e da lista.
 * @param {(track: Suggestion) => void} pick  chamado quando o jogador escolhe uma sugestao
 */
export function initSearch(pick) {
  onPick = pick;
  const input = inputById('ginput');
  input.addEventListener('input', () => handleInput(input.value));
  input.addEventListener('keydown', handleKey);
  input.addEventListener('focus', reopenDropdown);
  input.addEventListener('click', reopenDropdown);

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', schedulePlaceDropdown);
    window.visualViewport.addEventListener('scroll', schedulePlaceDropdown);
  }
  window.addEventListener('resize', schedulePlaceDropdown);
  window.addEventListener('scroll', schedulePlaceDropdown, { passive: true });

  // Tocar na lista nao tira o foco do campo (o teclado do celular continua aberto).
  byId('dropdown').addEventListener('mousedown', e => e.preventDefault());

  // Saiu com o Tab: a lista fecha, senao cobre o player.
  const wrap = /** @type {HTMLElement} */ (input.closest('.input-wrap'));
  wrap.addEventListener('focusout', e => {
    if (e.relatedTarget && !wrap.contains(/** @type {Node} */ (e.relatedTarget))) closeDropdown();
  });
  // Esc com o foco no "tentar de novo".
  byId('dropdown').addEventListener('keydown', e => {
    if (e.key === 'Escape') { input.focus(); closeDropdown(); }
  });

  document.addEventListener('click', e => {
    // composedPath: o botao clicado pode ja ter saido da pagina (ex.: "tentar de novo").
    if (!e.composedPath().some(el => /** @type {Element} */ (el).classList?.contains('input-wrap'))) closeDropdown();
  });
}
