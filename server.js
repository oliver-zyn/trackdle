const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const RELOAD_SECRET = process.env.RELOAD_SECRET || '';
// Quantos proxies ficam na frente do app (1 no Render ou no Railway). Sem isso,
// o rate limit ve o IP do proxy e todos os jogadores dividem o mesmo limite.
const proxyHops = Number(process.env.TRUST_PROXY || 0);
const TRUST_PROXY = Number.isInteger(proxyHops) && proxyHops > 0 ? proxyHops : 0;
if (!TRUST_PROXY && process.env.TRUST_PROXY && process.env.TRUST_PROXY !== '0') {
  console.warn(`TRUST_PROXY="${process.env.TRUST_PROXY}" ignorado: use o numero de proxies (ex.: 1).`);
}
const DEEZER_TIMEOUT_MS = 5000;
const AUDIO_TIMEOUT_MS = 15000;
// Os links de preview do Deezer expiram em cerca de 15 minutos.
const PREVIEW_TTL_MS = 10 * 60 * 1000;
// Mesmo padrao do seed.js: no container, aponta para o volume (/data/tracks.json).
const TRACKS_FILE = process.env.TRACKS_FILE
  ? path.resolve(process.env.TRACKS_FILE)
  : path.join(__dirname, 'tracks.json');
const AUDIO_ERROR = 'não foi possível carregar o áudio do deezer. tente novamente em instantes.';
const SEARCH_ERROR = 'busca indisponível: o deezer não respondeu. tente novamente em instantes.';

app.disable('x-powered-by');
if (TRUST_PROXY > 0) app.set('trust proxy', TRUST_PROXY);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const rateLimits = new Map();
function rateLimit(maxPerMin) {
  return (req, res, next) => {
    const ip = req.ip;
    const now = Date.now();
    const entry = rateLimits.get(ip);
    if (entry && now - entry.start < 60000) {
      if (entry.count >= maxPerMin) {
        return res.status(429).json({ error: 'muitas requisições. tente novamente em breve.' });
      }
      entry.count++;
    } else {
      rateLimits.set(ip, { start: now, count: 1 });
    }
    next();
  };
}

setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of rateLimits) {
    if (now - entry.start > 60000) rateLimits.delete(ip);
  }
}, 120000);

let tracksData = {};

// Lanca erro em vez de sair: no /api/reload, um arquivo ausente nao derruba o servidor.
function loadTracks() {
  if (!fs.existsSync(TRACKS_FILE)) {
    throw new Error(`${TRACKS_FILE} não encontrado. rode "npm run seed" primeiro.`);
  }
  tracksData = JSON.parse(fs.readFileSync(TRACKS_FILE, 'utf-8'));
  const modes = Object.keys(tracksData);
  console.log(`Musicas carregadas: ${modes.map(m => `${m}(${tracksData[m].tracks.length})`).join(', ')}`);
}

try {
  loadTracks();
} catch (err) {
  console.error(`Nao foi possivel carregar as musicas: ${err.message}`);
  process.exit(1);
}

// Aceita so modos do proprio tracks.json (nada de "__proto__" ou "constructor").
function getCategory(mode) {
  if (typeof mode !== 'string' || !Object.hasOwn(tracksData, mode)) return null;
  const category = tracksData[mode];
  return Array.isArray(category?.tracks) && category.tracks.length > 0 ? category : null;
}

// Express 4 nao trata erro de handler async: sem isso, uma excecao derruba o processo.
const route = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

// O dia do jogo vira a meia-noite UTC, igual para todos os jogadores.
function dayIdx(count, now = Date.now()) {
  return Math.floor((now - Date.UTC(2024, 0, 1)) / 86400000) % count;
}

function utcDay(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function secondsUntilNextDay(now = Date.now()) {
  const next = new Date(now);
  next.setUTCHours(24, 0, 0, 0);
  return Math.max(1, Math.ceil((next - now) / 1000));
}

function normalize(s) {
  return (s || '').toLowerCase()
    .replace(/\s*\(.*?\)\s*/g, '')
    .replace(/\s+-\s+.*$/, '')
    .replace(/\s*\b(feat|ft)\b\.?.*$/, '')
    .trim();
}

async function deezer(pathAndQuery) {
  const res = await fetch(`https://api.deezer.com${pathAndQuery}`, {
    signal: AbortSignal.timeout(DEEZER_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || 'erro do Deezer');
  return data;
}

app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/modes', (req, res) => {
  const modes = Object.entries(tracksData)
    .filter(([, cat]) => cat.tracks.length > 0)
    .map(([id, cat]) => ({
      id,
      name: cat.name,
      description: cat.description,
      count: cat.tracks.length,
    }));
  res.json(modes);
});

const previewCache = new Map();

function previewKey(track, now = Date.now()) {
  return `${utcDay(now)}:${track.deezerId}`;
}

async function freshPreview(track) {
  const cacheKey = previewKey(track);
  const cached = previewCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < PREVIEW_TTL_MS) return cached;

  let found = null;
  try {
    const data = await deezer(`/track/${track.deezerId}`);
    if (data.preview) found = data;
  } catch (err) {
    console.warn(`Deezer: faixa ${track.deezerId} falhou (${err.message})`);
  }

  if (!found) {
    try {
      const q = `${track.title} ${track.artist}`;
      const data = await deezer(`/search/track?q=${encodeURIComponent(q)}&limit=10`);
      // So aceita a mesma faixa do mesmo artista, para nao tocar outra musica.
      found = (data.data || []).find(t =>
        t.preview &&
        normalize(t.title) === normalize(track.title) &&
        normalize(t.artist?.name) === normalize(track.artist)
      ) || null;
    } catch (err) {
      console.warn(`Deezer: busca por "${track.title}" falhou (${err.message})`);
    }
  }

  if (!found) return cached || { preview: track.preview, cover: track.cover };

  const result = {
    preview: found.preview,
    cover: found.album?.cover_xl || found.album?.cover_big || track.cover,
    ts: Date.now(),
  };
  previewCache.set(cacheKey, result);
  return result;
}

setInterval(() => {
  const today = utcDay();
  for (const [key] of previewCache) {
    if (!key.startsWith(today)) previewCache.delete(key);
  }
}, 3600000);

const audioCache = new Map();
const DAY_MS = 86400000;

// O front manda o dia que carregou. Se o pedido chegar depois da virada, o audio
// continua sendo o da musica que ele esta tentando adivinhar (so hoje ou ontem).
function resolveDay(param, now) {
  const yesterday = now - DAY_MS;
  if (param === utcDay(yesterday)) return { day: utcDay(yesterday), ts: yesterday };
  return { day: utcDay(now), ts: now };
}

// Responde pedidos com Range (o Safari exige para tocar audio).
function sendAudio(req, res, buffer, maxAge) {
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', `public, max-age=${maxAge}`);
  const ranges = req.headers.range ? req.range(buffer.length) : null;
  if (ranges === -1) {
    res.setHeader('Content-Range', `bytes */${buffer.length}`);
    return res.status(416).end();
  }
  if (Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1) {
    const { start, end } = ranges[0];
    res.setHeader('Content-Range', `bytes ${start}-${end}/${buffer.length}`);
    return res.status(206).end(buffer.subarray(start, end + 1));
  }
  res.send(buffer);
}

app.get('/api/preview', route(async (req, res) => {
  const mode = req.query.mode || 'popular';
  const category = getCategory(mode);
  if (!category) {
    return res.status(404).json({ error: 'modo não encontrado.' });
  }

  const now = Date.now();
  const { day, ts } = resolveDay(req.query.day, now);
  const audioCacheKey = `${day}:${mode}`;
  // Sem o dia no endereco, o navegador so pode guardar o audio ate a virada.
  const maxAge = day === utcDay(now) ? secondsUntilNextDay(now) : 3600;

  if (audioCache.has(audioCacheKey)) return sendAudio(req, res, audioCache.get(audioCacheKey), maxAge);

  const track = category.tracks[dayIdx(category.tracks.length, ts)];
  const fresh = await freshPreview(track);
  if (!fresh.preview) return res.status(502).json({ error: AUDIO_ERROR });

  try {
    const audioRes = await fetch(fresh.preview, { signal: AbortSignal.timeout(AUDIO_TIMEOUT_MS) });
    if (!audioRes.ok) throw new Error(`HTTP ${audioRes.status}`);
    const type = audioRes.headers.get('content-type') || '';
    const buffer = Buffer.from(await audioRes.arrayBuffer());
    if (!type.startsWith('audio/') || buffer.length === 0) {
      throw new Error(`resposta invalida (${type || 'sem tipo'}, ${buffer.length} bytes)`);
    }

    const keep = [utcDay(now), utcDay(now - DAY_MS)];
    for (const [key] of audioCache) {
      if (!keep.some(d => key.startsWith(d))) audioCache.delete(key);
    }
    audioCache.set(audioCacheKey, buffer);
    sendAudio(req, res, buffer, maxAge);
  } catch (err) {
    console.warn(`Deezer: audio do modo "${mode}" falhou (${err.message})`);
    // O link pode ter expirado: a proxima tentativa pede um novo ao Deezer.
    previewCache.delete(previewKey(track, now));
    res.status(502).json({ error: AUDIO_ERROR });
  }
}));

app.get('/api/today', (req, res) => {
  const mode = req.query.mode || 'popular';
  const category = getCategory(mode);

  if (!category) {
    return res.status(404).json({ error: 'modo não encontrado.' });
  }

  const now = Date.now();
  const idx = dayIdx(category.tracks.length, now);
  const track = category.tracks[idx];
  // Nao espera o Deezer: a capa do seed serve, e o audio vem do /api/preview.
  const cached = previewCache.get(previewKey(track, now));

  res.json({
    title: track.title,
    artist: track.artist,
    album: track.album,
    cover: cached?.cover || track.cover,
    mode: mode,
    day: utcDay(now),
    nextDayIn: secondsUntilNextDay(now),
    dayNumber: idx + 1,
  });
});

const searchCache = new Map();
const SEARCH_CACHE_TTL = 600000;
const SEARCH_MAX_RESULTS = 5;
// O Deezer devolve varias copias da mesma faixa: pede mais para sobrarem 5 diferentes.
const SEARCH_DEEZER_LIMIT = 25;

// Junta as copias da mesma musica pela chave do jogo (titulo e artista normalizados).
// Fica a primeira na ordem do Deezer, com o titulo dela.
function uniqueTracks(list, max) {
  const seen = new Set();
  const results = [];
  for (const t of Array.isArray(list) ? list : []) {
    const title = typeof t?.title === 'string' ? t.title : '';
    const artist = typeof t?.artist?.name === 'string' ? t.artist.name : '';
    if (!title) continue;
    const key = `${normalize(title)}|${normalize(artist)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ title, artist });
    if (results.length >= max) break;
  }
  return results;
}

app.get('/api/search', rateLimit(60), route(async (req, res) => {
  // O q pode vir como array ou objeto (?q=a&q=b, ?q[x]=1): so texto vale.
  const q = (typeof req.query.q === 'string' ? req.query.q : '').trim().toLowerCase();
  if (q.length < 2) return res.json([]);

  const cached = searchCache.get(q);
  if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL) {
    return res.json(cached.data);
  }

  try {
    const data = await deezer(`/search/track?q=${encodeURIComponent(q)}&limit=${SEARCH_DEEZER_LIMIT}`);
    const results = uniqueTracks(data.data, SEARCH_MAX_RESULTS);

    searchCache.set(q, { data: results, ts: Date.now() });

    if (searchCache.size > 500) {
      const now = Date.now();
      for (const [key, val] of searchCache) {
        if (now - val.ts > SEARCH_CACHE_TTL) searchCache.delete(key);
      }
    }

    res.json(results);
  } catch (err) {
    console.warn(`Deezer: busca ${JSON.stringify(q)} falhou (${err.message})`);
    res.status(502).json({ error: SEARCH_ERROR });
  }
}));

app.post('/api/reload', (req, res) => {
  if (!RELOAD_SECRET || req.headers['x-reload-secret'] !== RELOAD_SECRET) {
    return res.status(403).json({ error: 'não autorizado.' });
  }
  try {
    loadTracks();
    // A lista nova pode mudar a musica do dia: descarta o audio e os links antigos.
    audioCache.clear();
    previewCache.clear();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

const server = app.listen(PORT, () => {
  console.log(`Trackdle rodando em http://localhost:${PORT}`);
});

// No container o node e o PID 1 e ignora SIGTERM e SIGINT sem handler: o docker
// stop esperaria 10 s e mataria o processo. Espera as respostas em andamento por
// ate 5 s (o audio do Deezer pode levar 15 s) e sai.
function shutdown(signal) {
  console.log(`${signal} recebido, encerrando.`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
