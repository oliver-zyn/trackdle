const MAX_GUESSES  = 5;
const AUDIO_SECS   = [1, 2, 5, 10, 16, 30];
const BLUR_STEPS   = [22, 14, 7, 3, 0.5, 0];
const BRIGHT_STEPS = [0.28, 0.45, 0.65, 0.82, 0.96, 1];

let daily = null, guesses = [], phase = 'playing';
let sugs = [], activeIdx = -1, progressTimer = null, isPlaying = false, audioReady = false, audioFailed = false;
let countdownInterval = null;
let modes = [];
let currentMode = localStorage.getItem('trackdle_mode') || 'popular';
const audioEl = document.getElementById('audio');
audioEl.volume = (localStorage.getItem('trackdle_volume') || 80) / 100;

function utcDay() {
  return new Date().toISOString().slice(0, 10);
}

// O dia do jogo e o do servidor (o calendar.js vira o dia a 00h UTC ate a data de virada
// do calendario, padrao 12/01/2027, e a 00h de Brasilia dali em diante), nunca o do
// relogio local. O utcDay so cobre o tempo antes da primeira resposta.
function todayKey() {
  return daily?.day || utcDay();
}

function stateKey(mode = currentMode) { return `trackdle_state_${mode}`; }

function loadState() {
  try {
    const raw = localStorage.getItem(stateKey());
    if (!raw) return null;
    const state = JSON.parse(raw);
    if (state.day !== todayKey()) return null;
    return state;
  } catch { return null; }
}

function saveState() {
  localStorage.setItem(stateKey(), JSON.stringify({
    day: todayKey(),
    guesses: guesses,
    phase: phase,
  }));
}

function statsKey() { return `trackdle_stats_${currentMode}`; }

function loadStats() {
  try {
    const raw = localStorage.getItem(statsKey());
    return raw ? JSON.parse(raw) : { played: 0, won: 0, streak: 0, maxStreak: 0, dist: [0,0,0,0,0] };
  } catch { return { played: 0, won: 0, streak: 0, maxStreak: 0, dist: [0,0,0,0,0] }; }
}

function saveStats(stats) {
  localStorage.setItem(statsKey(), JSON.stringify(stats));
}

// Tempo UTC de um dia "YYYY-MM-DD" que existe no calendario, ou null.
function dayTime(day) {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, d] = day.split('-').map(Number);
  const time = Date.UTC(y, m - 1, d);
  // Date.UTC aceita 31/02 (vira 03/03) e le o ano 0050 como 1950: a data tem de voltar igual.
  const date = new Date(time);
  if (Number.isNaN(time) || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return time;
}

// Dia anterior ao dia do servidor, em UTC puro, sem o fuso do aparelho. Dia invalido: null.
function prevDay(day) {
  const time = dayTime(day);
  return time === null ? null : new Date(time - 86400000).toISOString().slice(0, 10);
}

// Campos novos nas estatisticas (as chaves continuam as mesmas):
// lastWinDay: dia da ultima vitoria; lastPlayedDay: dia do ultimo resultado gravado.
// Sem lastPlayedDay, a estatistica e antiga (de antes das datas): a sequencia vale como esta.
function currentStreak(stats) {
  const yesterday = prevDay(daily?.day);
  // Sem um dia valido do servidor nao da para comparar: mostra a sequencia salva.
  if (!stats.lastPlayedDay || !yesterday) return stats.streak || 0;
  // Comparacao de texto funciona com YYYY-MM-DD. Vitoria antes de ontem: a sequencia acabou.
  return stats.lastWinDay && stats.lastWinDay >= yesterday ? stats.streak || 0 : 0;
}

function recordResult() {
  const day = daily?.day;
  const stats = loadStats();
  // Grava so dia valido e posterior ao ultimo gravado. O mesmo dia (recarregar, outra aba) ou
  // um dia anterior (aba aberta desde ontem, dia do servidor que voltou) nao conta.
  if (dayTime(day) === null || (stats.lastPlayedDay && day <= stats.lastPlayedDay)) {
    renderModes();
    return;
  }
  const legacy = !stats.lastPlayedDay;
  stats.played++;
  if (phase === 'won') {
    stats.won++;
    // Continua so se a ultima vitoria foi ontem. Na estatistica antiga, sem data, soma 1
    // para ninguem perder a sequencia na publicacao.
    const keeps = legacy || stats.lastWinDay === prevDay(day);
    stats.streak = keeps ? (stats.streak || 0) + 1 : 1;
    if (stats.streak > (stats.maxStreak || 0)) stats.maxStreak = stats.streak;
    stats.dist[guesses.length - 1]++;
    stats.lastWinDay = day;
  } else {
    stats.streak = 0;
  }
  stats.lastPlayedDay = day;
  saveStats(stats);
  renderModes();
}

// Resultado de hoje de um modo ('won', 'lost' ou null), pelo estado salvo dele.
function dayResult(mode) {
  if (!daily) return null;
  try {
    const state = JSON.parse(localStorage.getItem(stateKey(mode)));
    if (!state || state.day !== daily.day) return null;
    return state.phase === 'won' || state.phase === 'lost' ? state.phase : null;
  } catch { return null; }
}

function resultLabel(name, result) {
  return `${name}, ${result === 'won' ? 'acertou' : 'errou'} hoje`;
}

function showView(name) {
  ['loading','error','game'].forEach(v =>
    document.getElementById(`view-${v}`).classList.toggle('hidden', v !== name)
  );
}

const SUBTITLE = 'adivinhe a música do dia pelo trecho de áudio';
const LOAD_ERRORS = {
  offline: 'erro ao conectar com o servidor.',
  generic: 'não foi possível carregar a música do dia.',
};

// Erro com texto para o jogador. O detalhe tecnico (em ingles, do navegador) vai so para o console.
class LoadError extends Error {
  constructor(message, detail) {
    super(message);
    this.detail = detail;
  }
}

async function getJson(url) {
  let res;
  try {
    res = await fetch(url);
  } catch (err) {
    throw new LoadError(LOAD_ERRORS.offline, err);
  }
  let data;
  try {
    data = await res.json();
  } catch (err) {
    // A conexao caiu no meio da resposta (TypeError); o resto e corpo que nao e JSON.
    if (err instanceof TypeError) throw new LoadError(LOAD_ERRORS.offline, err);
  }
  if (!res.ok) {
    // As mensagens de erro da API ja vem em portugues; outra resposta (ex.: do proxy) nao.
    const msg = typeof data?.error === 'string' && data.error ? data.error : LOAD_ERRORS.generic;
    throw new LoadError(msg, `${url}: HTTP ${res.status}`);
  }
  if (data === undefined) throw new LoadError(LOAD_ERRORS.generic, `${url}: resposta sem JSON`);
  return data;
}

async function fetchModes() {
  const data = await getJson('/api/modes');
  if (!Array.isArray(data)) throw new LoadError(LOAD_ERRORS.generic, '/api/modes: resposta sem lista');
  return data;
}

async function fetchToday(mode) {
  const data = await getJson(`/api/today?mode=${encodeURIComponent(mode)}`);
  // Sem dia ou sem musica, o jogo abriria quebrado: melhor a tela de erro.
  if (typeof data?.day !== 'string' || !data.title) {
    throw new LoadError(LOAD_ERRORS.generic, '/api/today: resposta sem musica');
  }
  return data;
}

// Tela de erro da carga: texto em portugues e o subtitulo sem o "carregando...".
function showLoadError(err) {
  console.error('trackdle: falha ao carregar o jogo', err instanceof LoadError ? err.detail : err);
  document.getElementById('error-msg').textContent =
    err instanceof LoadError ? err.message : LOAD_ERRORS.generic;
  document.getElementById('logo-sub').textContent = SUBTITLE;
  showView('error');
}

function renderModes() {
  const wrap = document.getElementById('mode-selector');
  wrap.innerHTML = '';
  modes.forEach(m => {
    const btn = document.createElement('button');
    btn.className = 'mode-btn' + (m.id === currentMode ? ' active' : '');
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
    btn.onclick = () => switchMode(m.id);
    wrap.appendChild(btn);
  });
}

async function switchMode(mode) {
  // Ja aberto: nada a fazer. Na tela de erro, a pilula tenta de novo, mesmo que o daily seja
  // deste modo (ele carregou antes, outro modo falhou e a volta tambem falhou).
  const failed = !document.getElementById('view-error').classList.contains('hidden');
  if (mode === currentMode && daily?.mode === mode && !failed) return;
  // Cada modo guarda o proprio progresso: troca sem perguntar e retoma de onde parou.
  hideModal();
  stopAudio();
  currentMode = mode;
  localStorage.setItem('trackdle_mode', mode);
  renderModes();
  await loadDaily();
}

let loadSeq = 0;

async function loadDaily() {
  // Se o jogador trocar de modo de novo antes da resposta, so a ultima vale.
  const seq = ++loadSeq;
  // Na troca de modo, o subtitulo e as pilulas ficam; so o jogo da lugar ao carregando.
  showView('loading');

  try {
    document.getElementById('loading-msg').textContent = 'buscando faixa...';
    const data = await fetchToday(currentMode);
    if (seq !== loadSeq) return;
    daily = { ...data, loadedAt: Date.now() };
    // So com o dia do servidor da para marcar nas pilulas os modos jogados hoje.
    renderModes();
    document.getElementById('logo-sub').textContent = SUBTITLE;
    document.getElementById('btn-stats').classList.remove('hidden');
    initGame();
    showView('game');
  } catch (err) {
    if (seq !== loadSeq) return;
    showLoadError(err);
  }
}

function retryLoad() {
  if (modes.length) loadDaily(); else init();
}

function loadAudio(retry) {
  audioReady = false;
  audioFailed = false;
  document.getElementById('player-error').classList.add('hidden');
  // O dia vai no endereco: o navegador nao reaproveita o audio de ontem, e depois da
  // virada o servidor ainda manda o audio da musica deste dia (aceita hoje ou ontem).
  const params = new URLSearchParams({ mode: daily.mode, day: daily.day });
  if (retry) params.set('retry', Date.now());
  audioEl.src = `/api/preview?${params}`;
  audioEl.load();
}

function retryAudio() {
  loadAudio(true);
}

function initGame() {
  resetSearch();
  stopAudio();
  const cover = document.getElementById('cover-img');
  cover.style.visibility = '';
  cover.onerror = () => { cover.style.visibility = 'hidden'; };
  cover.src = daily.cover;
  // O brilho dourado e da vitoria do modo anterior: o proximo comeca sem ele.
  document.querySelector('.cover-frame').classList.remove('won');
  document.getElementById('history').innerHTML = '';
  document.getElementById('ginput').value = '';
  document.getElementById('modal').classList.add('hidden');
  audioEl.oncanplaythrough = () => {
    audioReady = true;
  };
  audioEl.onerror = () => {
    audioReady = false;
    audioFailed = true;
    stopAudio();
    document.getElementById('player-error').classList.remove('hidden');
  };
  loadAudio(false);

  const saved = loadState();
  if (saved && saved.guesses.length > 0) {
    guesses = saved.guesses;
    phase = saved.phase;
    guesses.forEach(g => addGuessRow(g, false));
    if (phase !== 'playing') {
      document.getElementById('input-area').classList.add('hidden');
      setTimeout(showModal, 600);
    } else {
      document.getElementById('input-area').classList.remove('hidden');
    }
  } else {
    guesses = [];
    phase = 'playing';
    document.getElementById('input-area').classList.remove('hidden');
  }

  updateCover(); renderPips(); updatePlayer(); updateAttLeft();
  updateResultButton();

  if (phase === 'playing') {
    setTimeout(() => document.getElementById('ginput')?.focus(), 100);
  }
}

// Algumas faixas do seed vem sem album ('' ou ausente).
function albumName() {
  return typeof daily?.album === 'string' ? daily.album.trim() : '';
}

function updateCover() {
  const n  = guesses.length;
  const b  = phase !== 'playing' ? 0   : BLUR_STEPS[Math.min(n, BLUR_STEPS.length-1)];
  const br = phase !== 'playing' ? 1   : BRIGHT_STEPS[Math.min(n, BRIGHT_STEPS.length-1)];
  const img = document.getElementById('cover-img');
  img.style.filter = `blur(${b}px) brightness(${br})`;
  const album = albumName();
  img.alt = phase === 'playing' ? 'capa oculta - adivinhe a música'
    : album ? `capa: ${album}` : 'capa do álbum';
  document.getElementById('cover-scan').style.opacity = phase !== 'playing' ? '0' : '1';
}

function renderPips(animateLast) {
  const wrap = document.getElementById('pips');
  wrap.innerHTML = '';
  for (let i = 0; i < MAX_GUESSES; i++) {
    const g  = guesses[i];
    const bg = !g ? 'rgba(255,255,255,0.12)' : g.correct ? '#5CB85C' : g.skipped ? '#555' : (g.correctArtist ? '#E8A020' : '#D95F5F');
    const d  = document.createElement('div');
    d.className = 'pip';
    if (animateLast && g && i === guesses.length - 1) d.classList.add('pop');
    d.style.background = bg;
    wrap.appendChild(d);
  }
}

function updatePlayer() {
  const n    = guesses.length;
  const secs = phase !== 'playing' ? 30 : AUDIO_SECS[Math.min(n, AUDIO_SECS.length-1)];
  document.getElementById('round-label').textContent = phase === 'playing'
    ? `tentativa ${n+1} de ${MAX_GUESSES}` : 'fim de jogo';
  document.getElementById('dur-label').textContent = phase === 'playing'
    ? `ouvir ${secs} segundo${secs !== 1 ? 's' : ''}` : 'ouvir trecho completo';
  const btn = document.getElementById('btn-play');
  btn.disabled = false; btn.innerHTML = '\u25B6';
  isPlaying = false;
}

function updateAttLeft() {
  const r = MAX_GUESSES - guesses.length;
  document.getElementById('att-left').textContent =
    `${r} tentativa${r !== 1 ? 's' : ''} restante${r !== 1 ? 's' : ''}`;
}

function vibrate(pattern) {
  if (navigator.vibrate) navigator.vibrate(pattern);
}

function setVolume(val) {
  audioEl.volume = val / 100;
  localStorage.setItem('trackdle_volume', val);
  updateVolumeIcon();
}

function toggleMute() {
  const slider = document.getElementById('volume-slider');
  if (audioEl.volume > 0) {
    slider.dataset.prev = slider.value;
    slider.value = 0;
    audioEl.volume = 0;
  } else {
    const prev = slider.dataset.prev || 80;
    slider.value = prev;
    audioEl.volume = prev / 100;
  }
  updateVolumeIcon();
}

function updateVolumeIcon() {
  const waves = document.getElementById('volume-waves');
  waves.style.display = audioEl.volume === 0 ? 'none' : '';
}

function togglePlay() {
  if (isPlaying) stopAudio(); else playClip();
}

function playClip() {
  if (progressTimer) clearTimeout(progressTimer);
  const n    = guesses.length;
  const secs = phase !== 'playing' ? 30 : AUDIO_SECS[Math.min(n, AUDIO_SECS.length-1)];
  const btn  = document.getElementById('btn-play');
  const fill = document.getElementById('progress-fill');

  if (audioFailed) {
    document.getElementById('player-error').classList.remove('hidden');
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
  progressTimer = setTimeout(() => stopAudio(), secs * 1000);
}

function stopAudio() {
  if (progressTimer) { clearTimeout(progressTimer); progressTimer = null; }
  audioEl.pause(); audioEl.currentTime = 0;
  isPlaying = false;
  document.getElementById('btn-play').innerHTML = '\u25B6';
  const fill = document.getElementById('progress-fill');
  fill.style.transition = 'width .4s'; fill.style.width = '0%';
}

const SEARCH_MIN_CHARS = 2;
const SEARCH_MAX_RESULTS = 5;
const SEARCH_ERRORS = {
  down: 'busca indisponível: o deezer não respondeu.',
  generic: 'busca indisponível. tente de novo em instantes.',
  busy: 'muitas buscas seguidas. espere um pouco.',
  offline: 'sem conexão com o servidor.',
};
let debounceTimer = null;
let searchController = null;
// A lista vale so para o texto em searchQuery. searchState: idle, loading, results, empty ou error.
let searchQuery = '', searchState = 'idle', searchError = '', searchSeq = 0;
// O jogador fechou a lista (Esc, clique fora ou envio): a resposta que chegar depois
// so atualiza o conteudo, sem abrir por cima do jogo. Digitar ou voltar ao campo reabre.
let dropdownClosedByPlayer = false;
// A lista abre por cima do play: clique num item logo que ela aparece provavelmente
// mirava o que estava embaixo e e ignorado. Enter e setas nao passam por essa regra.
const ITEM_CLICK_GUARD_MS = 300;
let dropdownShownAt = -Infinity;

// Mesma regra do normalize() do calendar.js (usado pelo server.js): mudou um, mude o outro.
function normalize(s) {
  return String(s || '').toLowerCase()
    .replace(/\s*\(.*?\)\s*/g, '')
    .replace(/\s+-\s+.*$/, '')
    .replace(/\s*\b(feat|ft)\b\.?.*$/, '')
    .trim();
}

// Mesma chave que o /api/search usa para juntar as copias de uma musica.
function trackKey(title, artist) {
  return `${normalize(title)}|${normalize(artist)}`;
}

function alreadyTried(track) {
  const key = trackKey(track.title, track.artist);
  return guesses.some(g => !g.skipped && trackKey(g.title, g.artist) === key);
}

function searchKey(val) {
  return String(val || '').trim().toLowerCase();
}

function currentSearchKey() {
  return searchKey(document.getElementById('ginput').value);
}

// Esquece a lista e descarta as respostas que ainda vao chegar.
function resetSearch() {
  if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
  if (searchController) { searchController.abort(); searchController = null; }
  searchSeq++;
  sugs = []; activeIdx = -1;
  searchQuery = ''; searchState = 'idle'; searchError = '';
  hideDropdown();
  // Escondida nao basta: sem limpar, o HTML guarda os itens da busca anterior (ex.: outro modo).
  document.getElementById('dropdown').innerHTML = '';
}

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
  debounceTimer = setTimeout(() => searchDeezer(key, seq), 300);
}

function retrySearch() {
  const key = currentSearchKey();
  resetSearch();
  if (key.length < SEARCH_MIN_CHARS) return;
  searchQuery = key;
  searchState = 'loading';
  renderDropdown();
  searchDeezer(key, searchSeq);
  document.getElementById('ginput').focus();
}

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
    if (err.name === 'AbortError') return;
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
    sugs = data.slice(0, SEARCH_MAX_RESULTS)
      .map(t => ({ title: String(t?.title || ''), artist: String(t?.artist || '') }))
      .filter(t => t.title);
    searchState = sugs.length ? 'results' : 'empty';
  }
  renderDropdown();
}

function esc(s) {
  const el = document.createElement('span');
  el.textContent = s;
  return el.innerHTML;
}

function renderDropdown() {
  const drop = document.getElementById('dropdown');
  if (searchState === 'idle') { hideDropdown(); return; }
  if (searchState === 'loading') {
    drop.innerHTML = '<div class="sug-loading" role="status">buscando...</div>';
  } else if (searchState === 'empty') {
    // Fica na tela ate o jogador mudar o texto.
    drop.innerHTML = '<div class="sug-loading" role="status">nada com esse nome. tente o artista ou parte do título.</div>';
  } else if (searchState === 'error') {
    drop.innerHTML = `<div class="sug-error" role="alert">${esc(searchError)}` +
      '<button type="button" class="sug-retry" onclick="retrySearch()">tentar de novo</button></div>';
  } else {
    drop.innerHTML = '';
    sugs.forEach((s, i) => {
      const tried = alreadyTried(s);
      const btn = document.createElement('button');
      btn.type = 'button';
      // Fora do Tab: o foco fica no campo e as setas navegam; o Tab vai direto ao "pular".
      btn.tabIndex = -1;
      btn.className = 'sug-item' + (i === activeIdx ? ' active' : '');
      // aria-disabled em vez de disabled: o toque ainda chega aqui, mostra o aviso
      // e nao tira o foco do campo (o teclado do celular nao fecha).
      if (tried) btn.setAttribute('aria-disabled', 'true');
      btn.innerHTML = `<span class="sug-album">${esc(s.title)}</span>` +
        `<span class="sug-artist">${esc(s.artist)}${tried ? ' \u00B7 você já tentou essa' : ''}</span>`;
      btn.onclick = () => {
        if (performance.now() - dropdownShownAt < ITEM_CLICK_GUARD_MS) return;
        pickSuggestion(i);
      };
      drop.appendChild(btn);
    });
    drop.insertAdjacentHTML('beforeend',
      '<div class="sug-hint">enter escolhe a primeira \u00B7 \u2191 \u2193 para navegar</div>');
    // Os itens acabaram de aparecer no lugar do "buscando...", que e bem menor.
    dropdownShownAt = performance.now();
  }
  showDropdown();
}

function showDropdown() {
  if (searchState === 'idle' || dropdownClosedByPlayer) return;
  const drop = document.getElementById('dropdown');
  if (drop.classList.contains('hidden')) dropdownShownAt = performance.now();
  drop.classList.remove('hidden');
  placeDropdown();
}

function hideDropdown() {
  document.getElementById('dropdown').classList.add('hidden');
}

// Fechada pelo jogador: so reabre quando ele digita ou volta ao campo.
function closeDropdown() {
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
  const drop = document.getElementById('dropdown');
  if (drop.classList.contains('hidden')) return;
  const vv = window.visualViewport;
  const viewTop = vv ? vv.offsetTop : 0;
  const viewHeight = vv ? vv.height : window.innerHeight;
  const field = document.getElementById('ginput').getBoundingClientRect();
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
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', schedulePlaceDropdown);
  window.visualViewport.addEventListener('scroll', schedulePlaceDropdown);
}
window.addEventListener('resize', schedulePlaceDropdown);
window.addEventListener('scroll', schedulePlaceDropdown, { passive: true });

// Tocar na lista nao tira o foco do campo (o teclado do celular continua aberto).
document.getElementById('dropdown').addEventListener('mousedown', e => e.preventDefault());

// Destaca o item sem redesenhar a lista e o mantem visivel quando ela rola por dentro.
function highlightSuggestion() {
  const drop = document.getElementById('dropdown');
  const items = drop.querySelectorAll('.sug-item');
  items.forEach((el, i) => el.classList.toggle('active', i === activeIdx));
  const el = items[activeIdx];
  if (!el) return;
  if (el.offsetTop < drop.scrollTop) drop.scrollTop = el.offsetTop;
  else if (el.offsetTop + el.offsetHeight > drop.scrollTop + drop.clientHeight) {
    drop.scrollTop = el.offsetTop + el.offsetHeight - drop.clientHeight;
  }
}

// Setas pulam as musicas ja tentadas; acima da primeira, nada fica destacado.
function moveHighlight(dir) {
  let i = activeIdx + dir;
  while (i >= 0 && i < sugs.length && alreadyTried(sugs[i])) i += dir;
  if (i >= sugs.length) return;
  activeIdx = Math.max(i, -1);
  highlightSuggestion();
}

// Clique ou Enter: so vale para a lista do texto que esta no campo agora.
function pickSuggestion(idx) {
  if (searchState !== 'results' || searchQuery !== currentSearchKey()) return;
  commitGuess(idx);
}

function handleKey(e) {
  // Teclas da composicao (IME): o Safari manda o Enter dela com isComposing falso e keyCode 229.
  if (e.isComposing || e.keyCode === 229) return;
  const current = searchState === 'results' && searchQuery === currentSearchKey();
  const open = !document.getElementById('dropdown').classList.contains('hidden');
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

document.addEventListener('click', e => {
  // composedPath: o botao clicado pode ja ter saido da pagina (ex.: "tentar de novo").
  if (!e.composedPath().some(el => el.classList?.contains('input-wrap'))) closeDropdown();
});

function commitGuess(idx) {
  if (phase !== 'playing') return;
  const picked  = sugs[idx];
  if (!picked) return;
  // A mesma musica de uma tentativa anterior nao gasta chance.
  if (alreadyTried(picked)) { showToast('você já tentou essa'); return; }
  const correctArtist = normalize(picked.artist) === normalize(daily.artist);
  const correct = normalize(picked.title) === normalize(daily.title) && correctArtist;
  guesses.push({ title: picked.title, artist: picked.artist, correct, correctArtist, skipped: false });

  document.getElementById('ginput').value = '';
  resetSearch();
  dropdownClosedByPlayer = true;
  stopAudio(); renderPips(true); addGuessRow(guesses[guesses.length-1], true); updateAttLeft();

  if (correct) {
    phase = 'won'; updateCover(); updatePlayer(); saveState(); recordResult();
    document.getElementById('input-area').classList.add('hidden');
    updateResultButton();
    vibrate([50, 50, 50, 50, 100]);
    document.querySelector('.cover-frame').classList.add('won');
    showConfetti();
    setTimeout(showModal, 1400);
  } else if (guesses.length >= MAX_GUESSES) {
    phase = 'lost'; updateCover(); updatePlayer(); saveState(); recordResult();
    document.getElementById('input-area').classList.add('hidden');
    updateResultButton();
    vibrate([200]);
    setTimeout(showModal, 1400);
  } else {
    updateCover(); updatePlayer(); saveState();
    vibrate([30]);
    setTimeout(() => document.getElementById('ginput')?.focus(), 100);
  }
}

function skip() {
  if (phase !== 'playing') return;
  guesses.push({ skipped: true, correct: false });
  stopAudio(); renderPips(true); addGuessRow(guesses[guesses.length-1], true); updateAttLeft();
  if (guesses.length >= MAX_GUESSES) {
    phase = 'lost'; updateCover(); updatePlayer(); saveState(); recordResult();
    document.getElementById('input-area').classList.add('hidden');
    updateResultButton();
    setTimeout(showModal, 1400);
  } else {
    updateCover(); updatePlayer(); saveState();
  }
}

function addGuessRow(g, animate) {
  const hist  = document.getElementById('history');
  const row   = document.createElement('div');
  row.className = 'guess-row';
  const sameArtist = !g.correct && !g.skipped && g.correctArtist;
  if (sameArtist) row.classList.add('guess-row-artist');
  if (!animate) row.style.animation = 'none';
  const icon  = g.correct ? '\u2713' : g.skipped ? '\u2013' : sameArtist ? '~' : '\u2717';
  const color = g.correct ? '#5CB85C' : sameArtist ? '#E8A020' : g.skipped ? '#666' : '#D95F5F';
  const text  = g.skipped ? 'pulado' : `${esc(g.title)}  \u00B7  ${esc(g.artist)}`;
  const tc    = g.skipped ? 'rgba(245,240,232,0.28)' : 'rgba(245,240,232,0.82)';
  row.innerHTML = `<span class="guess-icon" style="color:${color}">${icon}</span><span class="guess-text" style="color:${tc}">${text}</span>`;
  hist.appendChild(row);
}

// Conta a partir do tempo que o servidor informou, nao do relogio do aparelho.
function getTimeUntilNextDay() {
  const diff = daily.nextDayIn * 1000 - (Date.now() - daily.loadedAt);
  if (!(diff > 0)) return null;
  const h = String(Math.floor(diff / 3600000)).padStart(2, '0');
  const m = String(Math.floor((diff % 3600000) / 60000)).padStart(2, '0');
  const s = String(Math.floor((diff % 60000) / 1000)).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

function startCountdown() {
  if (countdownInterval) clearInterval(countdownInterval);
  const el = document.getElementById('modal-countdown');
  const update = () => {
    const left = getTimeUntilNextDay();
    el.textContent = left
      ? `próxima música em ${left}`
      : 'nova música disponível! recarregue a página';
  };
  update();
  countdownInterval = setInterval(update, 1000);
}

function showModal() {
  // Um setTimeout antigo pode disparar depois de trocar de modo: nao revela a resposta.
  // Com o outro modo ainda carregando, o fim mostraria o resultado do modo anterior.
  if (phase === 'playing' || document.getElementById('view-game').classList.contains('hidden')) return;
  // O setTimeout do fim do modo anterior pode chegar com este resultado ja aberto:
  // redesenhar apagaria o texto de copiar que o jogador acabou de abrir.
  const modal = document.getElementById('modal');
  const shownFor = `${currentMode}|${daily.day}`;
  if (!modal.classList.contains('hidden') && modal.dataset.shownFor === shownFor) return;
  const won = phase === 'won';
  const cover = document.getElementById('modal-cover');
  cover.style.display = '';
  cover.onerror = () => { cover.style.display = 'none'; };
  cover.src = daily.cover;
  document.getElementById('modal-title').textContent = won ? 'acertou!' : 'era essa!';
  document.getElementById('modal-title').style.color = won ? '#E8A020' : '#F5F0E8';
  document.getElementById('modal-album').textContent = daily.title;
  document.getElementById('modal-artist').textContent = daily.artist;
  // Sem album, a linha some em vez de ficar "álbum: ".
  const album = albumName();
  const albumEl = document.getElementById('modal-track');
  albumEl.textContent = album ? `álbum: ${album}` : '';
  albumEl.classList.toggle('hidden', !album);
  document.getElementById('modal-won').textContent    = won ? `em ${guesses.length} tentativa${guesses.length !== 1 ? 's' : ''}` : '';
  const stats = loadStats();
  document.getElementById('modal-streak').textContent = currentStreak(stats);
  document.getElementById('modal-best').textContent   = stats.maxStreak || 0;
  renderNext();
  hideShareText();
  startCountdown();
  modal.dataset.shownFor = shownFor;
  modal.classList.remove('hidden');
}

// Botoes dos outros modos: os que faltam levam direto para o modo; os jogados ficam apagados.
function renderNext() {
  const wrap = document.getElementById('modal-next');
  wrap.innerHTML = '';
  const others = modes.filter(m => m.id !== currentMode);
  const left = others.filter(m => !dayResult(m.id)).length;
  const msg = document.createElement('p');
  wrap.appendChild(msg);
  if (!left) {
    msg.className = 'next-done';
    msg.textContent = modes.length > 1
      ? `você jogou os ${modes.length} modos de hoje. até amanhã!`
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
    btn.onclick = () => switchMode(m.id);
    grid.appendChild(btn);
  });
  wrap.appendChild(grid);
}

function hideModal() {
  document.getElementById('modal').classList.add('hidden');
  if (countdownInterval) { clearInterval(countdownInterval); countdownInterval = null; }
}

function closeModal(e) {
  if (e.target.id === 'modal') hideModal();
}

function showConfetti() {
  const container = document.createElement('div');
  container.className = 'confetti-container';
  document.body.appendChild(container);
  const colors = ['#E8A020', '#5CB85C', '#D95F5F', '#F5F0E8', '#E8A020'];
  for (let i = 0; i < 40; i++) {
    const c = document.createElement('div');
    c.className = 'confetti';
    c.style.left = Math.random() * 100 + '%';
    c.style.background = colors[Math.floor(Math.random() * colors.length)];
    c.style.animationDuration = (1.5 + Math.random() * 2) + 's';
    c.style.animationDelay = Math.random() * 0.8 + 's';
    c.style.width = (5 + Math.random() * 6) + 'px';
    c.style.height = (5 + Math.random() * 6) + 'px';
    container.appendChild(c);
  }
  setTimeout(() => container.remove(), 4000);
}

function updateResultButton() {
  const btn = document.getElementById('btn-see-result');
  btn.classList.toggle('hidden', phase === 'playing');
}

function showHelp() {
  document.getElementById('help-modal').classList.remove('hidden');
}

function closeHelp(e) {
  if (e.target.id === 'help-modal') document.getElementById('help-modal').classList.add('hidden');
}

function showToast(msg) {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();
  const t = document.createElement('div');
  t.className = 'toast';
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 1800);
}

function share() {
  const emojis = guesses.map(g => g.correct ? '\u{1F7E9}' : g.skipped ? '\u2B1C' : (g.correctArtist ? '\u{1F7E8}' : '\u{1F7E5}')).join('');
  const won = phase === 'won';
  const score = won ? `${guesses.length}/${MAX_GUESSES}` : `X/${MAX_GUESSES}`;
  const modeName = modes.find(m => m.id === currentMode)?.name || currentMode;
  const url = window.location.origin;
  const text = `TRACKDLE #${daily.dayNumber} (${modeName})\n${emojis}\n${score}\n${url}`;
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
function copyText(text) {
  Promise.resolve()
    .then(() => navigator.clipboard.writeText(text))
    .then(() => showToast('copiado!'), () => showShareText(text));
}

function showShareText(text) {
  const area = document.getElementById('share-text');
  area.value = text;
  area.classList.remove('hidden');
  document.getElementById('share-note').textContent = 'não deu para copiar. selecione o texto:';
  area.focus();
  area.select();
  area.setSelectionRange(0, text.length);
}

function hideShareText() {
  document.getElementById('share-note').textContent = '';
  document.getElementById('share-text').classList.add('hidden');
}

function showStats() {
  const stats = loadStats();
  const pct = stats.played ? Math.round((stats.won / stats.played) * 100) : 0;

  document.getElementById('stats-grid').innerHTML = `
    <div class="stat-box"><div class="stat-num">${stats.played}</div><div class="stat-label">jogos</div></div>
    <div class="stat-box"><div class="stat-num">${pct}%</div><div class="stat-label">vitórias</div></div>
    <div class="stat-box"><div class="stat-num">${currentStreak(stats)}</div><div class="stat-label">sequência<br>atual</div></div>
    <div class="stat-box"><div class="stat-num">${stats.maxStreak}</div><div class="stat-label">melhor<br>sequência</div></div>
  `;

  const maxDist = Math.max(...stats.dist, 1);
  const distEl = document.getElementById('stats-dist');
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

  document.getElementById('stats-modal').classList.remove('hidden');
}

function closeStats(e) {
  if (e.target.id === 'stats-modal') document.getElementById('stats-modal').classList.add('hidden');
}

async function init() {
  const savedVol = localStorage.getItem('trackdle_volume') || 80;
  document.getElementById('volume-slider').value = savedVol;
  audioEl.volume = savedVol / 100;
  updateVolumeIcon();

  try {
    modes = await fetchModes();
    if (!modes.find(m => m.id === currentMode)) {
      currentMode = modes[0]?.id || 'popular';
    }
    renderModes();
  } catch (err) {
    showLoadError(err);
    return;
  }
  // O loadDaily mostra o proprio erro. A ajuda fica fora do try: uma falha nela
  // (ex.: localStorage cheio) nao pode trocar o jogo pela tela de erro.
  await loadDaily();

  if (!localStorage.getItem('trackdle_seen_help')) {
    showHelp();
    try { localStorage.setItem('trackdle_seen_help', '1'); } catch {}
  }
}

init();
