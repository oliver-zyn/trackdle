import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import { addDays, normalize } from './calendar.ts';
import type { Calendar, CalendarEntry } from './calendar.ts';
import { getCategory, listModes } from './modes.ts';
import { createRateLimit } from './limits.ts';
import { uniqueTracks } from './search.ts';
import type { SearchResult } from './search.ts';
import { sendAudio } from './audio.ts';
import { createDeezer } from './deezer.ts';
import type { DeezerData, FetchFn } from './deezer.ts';
import type { TracksData } from './types.ts';

const AUDIO_TIMEOUT_MS = 15000;
// Os links de preview do Deezer expiram em cerca de 15 minutos.
const PREVIEW_TTL_MS = 10 * 60 * 1000;
const AUDIO_ERROR = 'não foi possível carregar o áudio do deezer. tente novamente em instantes.';
const SEARCH_ERROR = 'busca indisponível: o deezer não respondeu. tente novamente em instantes.';
const CALENDAR_ERROR = 'música do dia indisponível. tente de novo em instantes.';
const DAY_ERROR = 'o áudio deste dia não está mais disponível. recarregue a página.';
const LIMIT_ERROR = 'muitas requisições. tente novamente em breve.';
const QUERY_ERROR = 'busca longa demais. use até 100 letras.';
// Buscas novas por minuto e IP: quem joga faz de 3 a 10, e as repetidas saem do cache.
const SEARCHES_PER_MIN = 60;
// Downloads por minuto e IP. No dia a dia sao no maximo 2 por modo (hoje e ontem), para
// todos os jogadores somados; so chega aqui quem insiste com o Deezer fora do ar.
const DOWNLOADS_PER_MIN = 20;
// Igual ao maxlength do campo no index.html.
const SEARCH_MAX_CHARS = 100;
const SEARCH_CACHE_TTL = 600000;
const SEARCH_MAX_RESULTS = 5;
// O Deezer devolve varias copias da mesma faixa: pede mais para sobrarem 5 diferentes.
const SEARCH_DEEZER_LIMIT = 25;

// Link de audio e capa de uma faixa (ts: quando o Deezer respondeu; sem ts, e o do seed).
interface Preview {
  preview: string;
  cover: string;
  ts?: number;
}

export interface AppOptions {
  tracks: TracksData;
  loadTracks: () => TracksData;
  calendar: Calendar;
  reloadSecret?: string;
  trustProxy?: number;
  fetch?: FetchFn;
  now?: () => number;
  publicDir?: string;
  setInterval?: (fn: () => void, ms: number) => unknown;
}

export interface TrackdleApp {
  app: express.Express;
  syncCalendar: () => boolean;
  pruneRateLimits: () => void;
  prunePreviewCache: () => void;
}

// Pagina da faixa no Deezer. O calendario guarda null quando a faixa veio sem id.
function deezerPage(id: number | null): string | null {
  return id !== null && Number.isSafeInteger(id) && id > 0 ? `https://www.deezer.com/track/${id}` : null;
}

// Compara o segredo em tempo constante. Os dois lados viram sha256 (32 bytes), porque
// o timingSafeEqual exige o mesmo tamanho e o tamanho do segredo tambem nao deve vazar.
function sameSecret(given: unknown, expected: string): boolean {
  if (typeof given !== 'string' || !expected) return false;
  const a = crypto.createHash('sha256').update(given).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

// Cria o app Express sem tocar no disco nem abrir porta: o src/server.ts carrega o
// tracks.json, cria o calendario e chama o listen. Os testes passam uma lista
// inventada, um calendario numa pasta temporaria, um fetch falso e um relogio.
//
//   tracks       conteudo do tracks.json
//   loadTracks   () => conteudo novo do tracks.json (usado no /api/reload)
//   calendar     Calendar (src/calendar.ts) ja sincronizado
//   reloadSecret valor do header x-reload-secret do /api/reload ('' desliga)
//   trustProxy   quantos proxies ficam na frente do app (0: nenhum)
//   setInterval  registra a manutencao de tempos em tempos (calendario e caches)
//
// Devolve o app e as rotinas de manutencao (os testes chamam direto).
export function createApp({
  tracks,
  loadTracks,
  calendar,
  reloadSecret = '',
  trustProxy = 0,
  fetch: fetchFn = globalThis.fetch,
  now = Date.now,
  publicDir = path.join(import.meta.dirname, '..', 'public'),
  setInterval: every = globalThis.setInterval,
}: AppOptions): TrackdleApp {
  let tracksData = tracks;
  const deezer = createDeezer(fetchFn);
  const app = express();

  app.disable('x-powered-by');
  // O Express 5 le a query com o parser simples; o extended (qs) e o de antes:
  // ?mode[]=br e ?q[x]=a continuam virando lista ou objeto, recusados pelas rotas.
  // Erro em rota async vai sozinho ao tratador de erro (o route() do Express 4 saiu).
  app.set('query parser', 'extended');
  if (trustProxy > 0) app.set('trust proxy', trustProxy);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const searchLimit = createRateLimit(SEARCHES_PER_MIN, now);
  const downloadLimit = createRateLimit(DOWNLOADS_PER_MIN, now);

  app.use(express.static(publicDir));

  app.get('/api/modes', (req, res) => {
    res.json(listModes(tracksData));
  });

  const previewCache = new Map<string, Preview>();

  function previewKey(track: CalendarEntry, day: string): string {
    return `${day}:${track.deezerId}`;
  }

  async function freshPreview(track: CalendarEntry, day: string): Promise<Preview> {
    const cacheKey = previewKey(track, day);
    const cached = previewCache.get(cacheKey);
    if (cached && now() - (cached.ts ?? 0) < PREVIEW_TTL_MS) return cached;

    let found: DeezerData | null = null;
    try {
      const data = await deezer(`/track/${track.deezerId}`);
      if (data.preview) found = data;
    } catch (err) {
      console.warn(`Deezer: faixa ${track.deezerId} falhou (${(err as Error).message})`);
    }

    if (!found) {
      try {
        const q = `${track.title} ${track.artist}`;
        const data = await deezer(`/search/track?q=${encodeURIComponent(q)}&limit=10`);
        // So aceita a mesma faixa do mesmo artista, para nao tocar outra musica.
        found = ((data.data || []) as DeezerData[]).find(t =>
          t.preview &&
          normalize(t.title) === normalize(track.title) &&
          normalize(t.artist?.name) === normalize(track.artist)
        ) || null;
      } catch (err) {
        console.warn(`Deezer: busca por "${track.title}" falhou (${(err as Error).message})`);
      }
    }

    if (!found) return cached || { preview: track.preview, cover: track.cover };

    const result: Preview = {
      preview: found.preview,
      cover: found.album?.cover_xl || found.album?.cover_big || track.cover,
      ts: now(),
    };
    previewCache.set(cacheKey, result);
    return result;
  }

  const audioCache = new Map<string, Buffer>();
  // Um download so por dia e modo: quem pede enquanto ele anda espera o mesmo.
  const downloads = new Map<string, Promise<Buffer | null>>();

  // Baixa o audio e guarda; null quando o Deezer nao entregou (o motivo vai para o log).
  async function downloadAudio(track: CalendarEntry, day: string, mode: string): Promise<Buffer | null> {
    const fresh = await freshPreview(track, day);
    if (!fresh.preview) return null;
    try {
      const audioRes = await fetchFn(fresh.preview, { signal: AbortSignal.timeout(AUDIO_TIMEOUT_MS) });
      if (!audioRes.ok) throw new Error(`HTTP ${audioRes.status}`);
      const type = audioRes.headers.get('content-type') || '';
      const buffer = Buffer.from(await audioRes.arrayBuffer());
      if (!type.startsWith('audio/') || buffer.length === 0) {
        throw new Error(`resposta invalida (${type || 'sem tipo'}, ${buffer.length} bytes)`);
      }

      const today = calendar.gameDay(now());
      const keep = [today, addDays(today, -1)];
      for (const [key] of audioCache) {
        if (!keep.some(d => key.startsWith(d))) audioCache.delete(key);
      }
      audioCache.set(`${day}:${mode}`, buffer);
      return buffer;
    } catch (err) {
      console.warn(`Deezer: audio do modo "${mode}" falhou (${(err as Error).message})`);
      // O link pode ter expirado: a proxima tentativa pede um novo ao Deezer.
      previewCache.delete(previewKey(track, day));
      return null;
    }
  }

  app.get('/api/preview', async (req, res) => {
    const mode = req.query.mode || 'popular';
    const category = getCategory(tracksData, mode);
    if (!category) {
      return res.status(404).json({ error: 'modo não encontrado.' });
    }

    const time = now();
    // O front manda o dia que carregou. Se o pedido chegar depois da virada, o audio
    // continua sendo o da musica que ele esta tentando adivinhar (so hoje ou ontem).
    const today = calendar.gameDay(time);
    const day = calendar.previewDay(req.query.day, time);
    // Tocar a musica de hoje para quem adivinha a de anteontem enganaria o jogador.
    if (!day) return res.status(404).json({ error: DAY_ERROR });
    const audioCacheKey = `${day}:${mode}`;
    // Sem o dia no endereco, o navegador so pode guardar o audio ate a virada.
    const maxAge = day === today ? calendar.secondsToNextDay(time) : 3600;

    const stored = audioCache.get(audioCacheKey);
    if (stored) return sendAudio(req, res, stored, maxAge);

    const track = calendar.entry(mode as string, day, category.tracks);
    if (!track) return res.status(503).json({ error: CALENDAR_ERROR });
    let download = downloads.get(audioCacheKey);
    if (!download) {
      if (!downloadLimit.allow(req.ip)) return res.status(429).json({ error: LIMIT_ERROR });
      download = downloadAudio(track, day, mode as string).finally(() => downloads.delete(audioCacheKey));
      downloads.set(audioCacheKey, download);
    }
    const buffer = await download;
    if (!buffer) return res.status(502).json({ error: AUDIO_ERROR });
    sendAudio(req, res, buffer, maxAge);
  });

  app.get('/api/today', (req, res) => {
    const mode = req.query.mode || 'popular';
    const category = getCategory(tracksData, mode);

    if (!category) {
      return res.status(404).json({ error: 'modo não encontrado.' });
    }

    const time = now();
    const day = calendar.gameDay(time);
    const track = calendar.entry(mode as string, day, category.tracks);
    if (!track) return res.status(503).json({ error: CALENDAR_ERROR });
    // Nao espera o Deezer: a capa do seed serve, e o audio vem do /api/preview.
    const cached = previewCache.get(previewKey(track, day));

    res.json({
      title: track.title,
      artist: track.artist,
      album: track.album,
      cover: cached?.cover || track.cover,
      mode: mode,
      day,
      nextDayIn: calendar.secondsToNextDay(time),
      dayNumber: track.number,
      deezerUrl: deezerPage(track.deezerId),
    });
  });

  const searchCache = new Map<string, { data: SearchResult[]; ts: number }>();

  app.get('/api/search', async (req, res) => {
    // O q pode vir como array ou objeto (?q=a&q=b, ?q[x]=1): so texto vale.
    const text = (typeof req.query.q === 'string' ? req.query.q : '').trim();
    if (text.length > SEARCH_MAX_CHARS) return res.status(400).json({ error: QUERY_ERROR });
    const q = text.toLowerCase();
    if (q.length < 2) return res.json([]);

    const cached = searchCache.get(q);
    if (cached && now() - cached.ts < SEARCH_CACHE_TTL) {
      return res.json(cached.data);
    }
    if (!searchLimit.allow(req.ip)) return res.status(429).json({ error: LIMIT_ERROR });

    try {
      const data = await deezer(`/search/track?q=${encodeURIComponent(q)}&limit=${SEARCH_DEEZER_LIMIT}`);
      const results = uniqueTracks(data.data, SEARCH_MAX_RESULTS);

      searchCache.set(q, { data: results, ts: now() });

      if (searchCache.size > 500) {
        const time = now();
        for (const [key, val] of searchCache) {
          if (time - val.ts > SEARCH_CACHE_TTL) searchCache.delete(key);
        }
      }

      res.json(results);
    } catch (err) {
      console.warn(`Deezer: busca ${JSON.stringify(q)} falhou (${(err as Error).message})`);
      res.status(502).json({ error: SEARCH_ERROR });
    }
  });

  app.post('/api/reload', (req, res) => {
    if (!sameSecret(req.headers['x-reload-secret'], reloadSecret)) {
      return res.status(403).json({ error: 'não autorizado.' });
    }
    try {
      tracksData = loadTracks();
      // A lista nova nao muda os dias ja sorteados; so entra nas proximas voltas.
      const saved = calendar.sync(tracksData, now());
      // Descarta o audio e os links guardados, que podem ter vencido.
      audioCache.clear();
      previewCache.clear();
      if (!saved) return res.status(500).json({ error: 'lista recarregada, mas o calendário não foi gravado. veja o log.' });
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Sorteia mais dias quando o calendario chega perto do fim e tenta de novo
  // gravar o que ficou so na memoria. Usa a lista atual (a do ultimo reload).
  const syncCalendar = (): boolean => calendar.sync(tracksData, now());
  function pruneRateLimits(): void {
    searchLimit.prune();
    downloadLimit.prune();
  }
  function prunePreviewCache(): void {
    const today = calendar.gameDay(now());
    for (const [key] of previewCache) {
      if (!key.startsWith(today)) previewCache.delete(key);
    }
  }

  // Manutencao de tempos em tempos, registrada junto com o app para nao ficar
  // esquecida no src/server.ts. Os testes passam um setInterval que so anota.
  every(pruneRateLimits, 120000);
  every(() => {
    try {
      syncCalendar();
    } catch (err) {
      console.error(`calendário: falha ao completar (${(err as Error).message}).`);
    }
  }, 3600000);
  every(prunePreviewCache, 3600000);

  return { app, syncCalendar, pruneRateLimits, prunePreviewCache };
}
