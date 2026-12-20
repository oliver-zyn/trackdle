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

// O dia do jogo e o do servidor (vira a meia-noite UTC), nao o do relogio local.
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

async function fetchModes() {
  const res = await fetch('/api/modes');
  return res.json();
}

async function fetchToday(mode) {
  const res = await fetch(`/api/today?mode=${encodeURIComponent(mode)}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `Erro ${res.status}`);
  }
  return res.json();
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
  if (mode === currentMode && daily) return;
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
    document.getElementById('logo-sub').textContent = 'adivinhe a musica do dia pelo trecho de audio';
    document.getElementById('btn-stats').classList.remove('hidden');
    initGame();
    showView('game');
  } catch (err) {
    if (seq !== loadSeq) return;
    document.getElementById('error-msg').textContent =
      err instanceof TypeError ? 'Erro ao conectar com o servidor.' : err.message;
    showView('error');
  }
}

function retryLoad() {
  if (modes.length) loadDaily(); else init();
}

function loadAudio(retry) {
  audioReady = false;
  audioFailed = false;
  document.getElementById('player-error').classList.add('hidden');
  // O dia vai no endereco para o navegador nao reaproveitar o audio de ontem.
  const params = new URLSearchParams({ mode: daily.mode, day: daily.day });
  if (retry) params.set('retry', Date.now());
  audioEl.src = `/api/preview?${params}`;
  audioEl.load();
}

function retryAudio() {
  loadAudio(true);
}

function initGame() {
  sugs = []; activeIdx = -1;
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

function updateCover() {
  const n  = guesses.length;
  const b  = phase !== 'playing' ? 0   : BLUR_STEPS[Math.min(n, BLUR_STEPS.length-1)];
  const br = phase !== 'playing' ? 1   : BRIGHT_STEPS[Math.min(n, BRIGHT_STEPS.length-1)];
  const img = document.getElementById('cover-img');
  img.style.filter = `blur(${b}px) brightness(${br})`;
  img.alt = phase !== 'playing' ? `Capa: ${daily.album}` : 'Capa oculta - adivinhe a musica';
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
    showToast('audio indisponivel');
    return;
  }
  if (!audioReady) {
    showToast('carregando audio...');
    return;
  }

  audioEl.currentTime = 0;
  audioEl.play().catch(() => {
    showToast('erro ao tocar audio');
    isPlaying = false;
    btn.innerHTML = '\u25B6';
    return;
  });
  isPlaying = true;
  btn.innerHTML = '\u23F8';
  fill.style.transition = 'none'; fill.style.width = '0%';
  requestAnimationFrame(() => {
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

let debounceTimer = null;
let searchController = null;

function handleInput(val) {
  activeIdx = -1;
  if (debounceTimer) clearTimeout(debounceTimer);

  if (val.trim().length >= 2) {
    showDropdownLoading();
    debounceTimer = setTimeout(() => searchDeezer(val.trim()), 300);
  } else {
    if (searchController) searchController.abort();
    sugs = [];
    document.getElementById('dropdown').classList.add('hidden');
  }
}

function showDropdownLoading() {
  const drop = document.getElementById('dropdown');
  drop.innerHTML = '<div class="sug-loading">buscando...</div>';
  drop.classList.remove('hidden');
}

function showDropdownError(msg) {
  sugs = [];
  const drop = document.getElementById('dropdown');
  drop.innerHTML = `<div class="sug-error" role="alert">${esc(msg)}</div>`;
  drop.classList.remove('hidden');
}

async function searchDeezer(q) {
  if (searchController) searchController.abort();
  searchController = new AbortController();

  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: searchController.signal });
    const data = await res.json().catch(err => {
      if (err.name === 'AbortError') throw err;
      return null;
    });
    if (!res.ok || !Array.isArray(data)) {
      showDropdownError(data?.error || 'Busca indisponivel. Tente novamente em instantes.');
      return;
    }
    sugs = data.map(t => ({ title: t.title, artist: t.artist }));
    if (sugs.length) {
      renderDropdown();
      document.getElementById('dropdown').classList.remove('hidden');
    } else {
      const drop = document.getElementById('dropdown');
      drop.innerHTML = '<div class="sug-loading">nenhum resultado</div>';
      drop.classList.remove('hidden');
      setTimeout(() => drop.classList.add('hidden'), 1500);
    }
  } catch (err) {
    if (err.name === 'AbortError') return;
    showDropdownError('Erro ao conectar com o servidor.');
  }
}

function esc(s) {
  const el = document.createElement('span');
  el.textContent = s;
  return el.innerHTML;
}

function renderDropdown() {
  const drop = document.getElementById('dropdown');
  drop.innerHTML = '';
  sugs.forEach((s, i) => {
    const d = document.createElement('div');
    d.className = 'sug-item' + (i === activeIdx ? ' active' : '');
    d.innerHTML = `<span class="sug-album">${esc(s.title)}</span><span class="sug-artist">\u2014 ${esc(s.artist)}</span>`;
    d.onclick = () => commitGuess(i);
    drop.appendChild(d);
  });
}

function handleKey(e) {
  if      (e.key === 'ArrowDown' && sugs.length) { e.preventDefault(); activeIdx = Math.min(activeIdx+1, sugs.length-1); renderDropdown(); }
  else if (e.key === 'ArrowUp')                  { e.preventDefault(); activeIdx = Math.max(activeIdx-1, -1); renderDropdown(); }
  else if (e.key === 'Enter' && activeIdx >= 0)  { e.preventDefault(); commitGuess(activeIdx); }
  else if (e.key === 'Escape')                   { document.getElementById('dropdown').classList.add('hidden'); }
}

document.addEventListener('click', e => {
  if (!e.target.closest('.input-wrap')) {
    document.getElementById('dropdown')?.classList.add('hidden');
  }
});

function commitGuess(idx) {
  if (phase !== 'playing') return;
  const picked  = sugs[idx];
  // Mesma regra do normalize() do server.js.
  const normalize = s => s.toLowerCase()
    .replace(/\s*\(.*?\)\s*/g, '')
    .replace(/\s+-\s+.*$/, '')
    .replace(/\s*\b(feat|ft)\b\.?.*$/, '')
    .trim();
  const correctArtist = normalize(picked.artist) === normalize(daily.artist);
  const correct = normalize(picked.title) === normalize(daily.title) && correctArtist;
  guesses.push({ title: picked.title, artist: picked.artist, correct, correctArtist, skipped: false });

  document.getElementById('ginput').value = '';
  sugs = []; document.getElementById('dropdown').classList.add('hidden');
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
      ? `proxima musica em ${left}`
      : 'nova musica disponivel! recarregue a pagina';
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
  document.getElementById('modal-track').textContent  = `album: ${daily.album}`;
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
    <div class="stat-box"><div class="stat-num">${pct}%</div><div class="stat-label">vitorias</div></div>
    <div class="stat-box"><div class="stat-num">${currentStreak(stats)}</div><div class="stat-label">sequencia<br>atual</div></div>
    <div class="stat-box"><div class="stat-num">${stats.maxStreak}</div><div class="stat-label">melhor<br>sequencia</div></div>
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
    await loadDaily();

    if (!localStorage.getItem('trackdle_seen_help')) {
      showHelp();
      localStorage.setItem('trackdle_seen_help', '1');
    }
  } catch (err) {
    document.getElementById('error-msg').textContent = 'Erro ao conectar com o servidor.';
    showView('error');
  }
}

init();
