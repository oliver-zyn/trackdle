const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const RELOAD_SECRET = process.env.RELOAD_SECRET || '';

app.disable('x-powered-by');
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
        return res.status(429).json({ error: 'Muitas requisicoes. Tente novamente em breve.' });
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

function loadTracks() {
  const filePath = path.join(__dirname, 'tracks.json');
  if (!fs.existsSync(filePath)) {
    console.error('tracks.json nao encontrado. Rode "npm run seed" primeiro.');
    process.exit(1);
  }
  tracksData = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  const modes = Object.keys(tracksData);
  console.log(`Musicas carregadas: ${modes.map(m => `${m}(${tracksData[m].tracks.length})`).join(', ')}`);
}

loadTracks();

function dayIdx(count) {
  return Math.floor((Date.now() - Date.UTC(2024, 0, 1)) / 86400000) % count;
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

async function freshPreview(track) {
  const today = new Date().toISOString().slice(0, 10);
  const cacheKey = `${today}:${track.deezerId}`;
  if (previewCache.has(cacheKey)) return previewCache.get(cacheKey);

  try {
    const res = await fetch(`https://api.deezer.com/track/${track.deezerId}`);
    const data = await res.json();
    if (data.preview) {
      const result = {
        preview: data.preview,
        cover: data.album?.cover_xl || data.album?.cover_big || track.cover,
      };
      previewCache.set(cacheKey, result);
      return result;
    }
  } catch {}

  try {
    const q = `${track.title} ${track.artist}`;
    const res = await fetch(`https://api.deezer.com/search/track?q=${encodeURIComponent(q)}&limit=10`);
    const data = await res.json();
    const match = (data.data || []).find(t => t.preview);
    if (match) {
      const result = {
        preview: match.preview,
        cover: match.album?.cover_xl || match.album?.cover_big || track.cover,
      };
      previewCache.set(cacheKey, result);
      return result;
    }
  } catch {}

  return { preview: track.preview, cover: track.cover };
}

setInterval(() => {
  const today = new Date().toISOString().slice(0, 10);
  for (const [key] of previewCache) {
    if (!key.startsWith(today)) previewCache.delete(key);
  }
}, 3600000);

const audioCache = new Map();

app.get('/api/preview', async (req, res) => {
  const mode = req.query.mode || 'popular';
  const category = tracksData[mode];
  if (!category || category.tracks.length === 0) {
    return res.status(404).end();
  }

  const idx = dayIdx(category.tracks.length);
  const today = new Date().toISOString().slice(0, 10);
  const audioCacheKey = `${today}:${mode}`;

  if (audioCache.has(audioCacheKey)) {
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(audioCache.get(audioCacheKey));
  }

  const track = category.tracks[idx];
  const fresh = await freshPreview(track);

  if (!fresh.preview) return res.status(404).end();

  try {
    const audioRes = await fetch(fresh.preview);
    if (!audioRes.ok) return res.status(502).end();

    const buffer = Buffer.from(await audioRes.arrayBuffer());

    audioCache.set(audioCacheKey, buffer);
    for (const [key] of audioCache) {
      if (!key.startsWith(today)) audioCache.delete(key);
    }

    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(buffer);
  } catch {
    res.status(502).end();
  }
});

app.get('/api/today', async (req, res) => {
  const mode = req.query.mode || 'popular';
  const category = tracksData[mode];

  if (!category || category.tracks.length === 0) {
    return res.status(404).json({ error: `Modo "${mode}" nao encontrado.` });
  }

  const idx = dayIdx(category.tracks.length);
  const track = category.tracks[idx];
  const fresh = await freshPreview(track);

  res.json({
    title: track.title,
    artist: track.artist,
    album: track.album,
    cover: fresh.cover,
    preview: fresh.preview,
    mode: mode,
    dayNumber: idx + 1,
  });
});

const searchCache = new Map();
const SEARCH_CACHE_TTL = 600000;

app.get('/api/search', rateLimit(60), async (req, res) => {
  const q = (req.query.q || '').trim().toLowerCase();
  if (q.length < 2) return res.json([]);

  const cached = searchCache.get(q);
  if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL) {
    return res.json(cached.data);
  }

  try {
    const dRes = await fetch(`https://api.deezer.com/search/track?q=${encodeURIComponent(q)}&limit=6`);
    const data = await dRes.json();

    if (data.error) {
      console.warn(`Deezer search error: ${data.error.message}`);
      return res.json([]);
    }

    const results = (data.data || []).map(t => ({
      title: t.title,
      artist: t.artist?.name || '',
    }));

    searchCache.set(q, { data: results, ts: Date.now() });

    if (searchCache.size > 500) {
      const now = Date.now();
      for (const [key, val] of searchCache) {
        if (now - val.ts > SEARCH_CACHE_TTL) searchCache.delete(key);
      }
    }

    res.json(results);
  } catch (err) {
    console.warn(`Deezer search failed: ${err.message}`);
    res.json([]);
  }
});

app.post('/api/reload', (req, res) => {
  if (!RELOAD_SECRET || req.headers['x-reload-secret'] !== RELOAD_SECRET) {
    return res.status(403).json({ error: 'Nao autorizado.' });
  }
  try {
    loadTracks();
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, () => {
  console.log(`Trackdle rodando em http://localhost:${PORT}`);
});
