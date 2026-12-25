import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import type { Request, Response } from 'express';
import { addDays, normalize } from './calendar.ts';
import type { Calendar, CalendarEntry } from './calendar.ts';
import { getCategory, listModes } from './modes.ts';
import { createRateLimit } from './limits.ts';
import { uniqueTracks } from './search.ts';
import type { SearchResult } from './search.ts';
import { createAudioCache, sendAudio } from './audio.ts';
import { DEEZER_NO_DATA, DeezerError, createDeezer } from './deezer.ts';
import type { DeezerData, FetchFn } from './deezer.ts';
import type { TracksData } from './types.ts';

const AUDIO_TIMEOUT_MS = 15000;
// Os links de preview do Deezer expiram em cerca de 15 minutos.
const PREVIEW_TTL_MS = 10 * 60 * 1000;
const AUDIO_ERROR = 'não foi possível carregar o áudio do deezer. tente novamente em instantes.';
const SEARCH_ERROR = 'busca indisponível: o deezer não respondeu. tente novamente em instantes.';
const CALENDAR_ERROR = 'música do dia indisponível. tente de novo em instantes.';
const DAY_ERROR = 'o áudio deste dia não está mais disponível. recarregue a página.';
// A mesma resposta para hoje, futuro, fora da janela e data invalida: nao conta nada do calendario.
const PAST_DAY_ERROR = 'este dia não está disponível.';
const LIMIT_ERROR = 'muitas requisições. tente novamente em breve.';
const QUERY_ERROR = 'busca longa demais. use até 100 letras.';
// Buscas novas por minuto e IP: quem joga faz de 3 a 10, e as repetidas saem do cache.
const SEARCHES_PER_MIN = 60;
// Downloads por minuto e IP. No dia a dia sao no maximo 2 por modo (hoje e ontem), para
// todos os jogadores somados; so chega aqui quem insiste com o Deezer fora do ar.
const DOWNLOADS_PER_MIN = 20;
// Dias anteriores: contadores proprios, para quem joga varios nao gastar o limite da
// musica de hoje. Quem joga abre um ou dois por minuto.
const PAST_PER_MIN = 20;
const PAST_BURST = 5;
// Todos os IPs juntos. Cada dia novo sao 1 ou 2 pedidos a API do Deezer, que aceita cerca
// de 50 a cada 5 s: sobra para a musica de hoje e para a busca. Um IP so nao chega aqui,
// nem com duas rajadas coladas.
const PAST_BURST_ALL = 15;
const BURST_MS = 5000;
// Cerca de 50 audios de 30 s (480 KB cada). O container tem 256 MB, e guardar os 150 (30
// dias em 5 modos) gastaria uns 70 MB. Hoje e ontem ficam fora deste teto.
const PAST_AUDIO_MAX_BYTES = 24 * 1024 * 1024;
// Por quanto tempo vale a resposta "o Deezer nao tem o audio desta faixa".
const NO_AUDIO_TTL_MS = 60 * 60 * 1000;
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
  // O Deezer respondeu, e a faixa nao tem audio (diferente de ele nao responder).
  missing?: boolean;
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
  const pastLimit = createRateLimit(PAST_PER_MIN, now);
  const pastBurst = createRateLimit(PAST_BURST, now, BURST_MS);
  const pastBurstAll = createRateLimit(PAST_BURST_ALL, now, BURST_MS);
  const pastAllowed = (ip: string | undefined): boolean =>
    pastBurst.allow(ip) && pastLimit.allow(ip) && pastBurstAll.allow('');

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
    let answered = true;
    try {
      const data = await deezer(`/track/${track.deezerId}`);
      if (data.preview) found = data;
    } catch (err) {
      if (!(err instanceof DeezerError && err.code === DEEZER_NO_DATA)) answered = false;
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
        answered = false;
        console.warn(`Deezer: busca por "${track.title}" falhou (${(err as Error).message})`);
      }
    }

    if (!found) return { ...(cached || { preview: track.preview, cover: track.cover }), missing: answered };

    const result: Preview = {
      preview: found.preview,
      cover: found.album?.cover_xl || found.album?.cover_big || track.cover,
      ts: now(),
    };
    previewCache.set(cacheKey, result);
    return result;
  }

  const audioCache = new Map<string, Buffer>();
  const pastAudio = createAudioCache(PAST_AUDIO_MAX_BYTES);
  // Dia e modo sem audio no Deezer: quando ele respondeu isso.
  const noAudio = new Map<string, number>();
  // Um download so por dia e modo: quem pede enquanto ele anda espera o mesmo.
  const downloads = new Map<string, Promise<Buffer | null>>();

  // Baixa o audio e guarda; null quando o Deezer nao entregou (o motivo vai para o log).
  async function downloadAudio(track: CalendarEntry, day: string, mode: string): Promise<Buffer | null> {
    const key = `${day}:${mode}`;
    const fresh = await freshPreview(track, day);
    if (fresh.missing) noAudio.set(key, now()); else noAudio.delete(key);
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
      for (const [stored] of audioCache) {
        if (!keep.some(d => stored.startsWith(d))) audioCache.delete(stored);
      }
      if (keep.includes(day)) audioCache.set(key, buffer); else pastAudio.set(key, buffer);
      // O link do seed ainda funcionava.
      noAudio.delete(key);
      return buffer;
    } catch (err) {
      console.warn(`Deezer: audio do modo "${mode}" falhou (${(err as Error).message})`);
      // O link pode ter expirado: a proxima tentativa pede um novo ao Deezer.
      previewCache.delete(previewKey(track, day));
      return null;
    }
  }

  // Audio guardado ou baixado agora; null quando o Deezer nao entregou e 'busy' quando o
  // limite nao deixou pedir.
  function getAudio(track: CalendarEntry, day: string, mode: string, allowed: () => boolean): Buffer | Promise<Buffer | null> | 'busy' {
    const key = `${day}:${mode}`;
    const stored = audioCache.get(key) ?? pastAudio.get(key);
    if (stored) return stored;
    let download = downloads.get(key);
    if (!download) {
      if (!allowed()) return 'busy';
      download = downloadAudio(track, day, mode).finally(() => downloads.delete(key));
      downloads.set(key, download);
    }
    return download;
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
    // Sem o dia no endereco, o navegador so pode guardar o audio ate a virada.
    const maxAge = day === today ? calendar.secondsToNextDay(time) : 3600;

    const track = calendar.entry(mode as string, day, category.tracks);
    if (!track) return res.status(503).json({ error: CALENDAR_ERROR });
    const audio = await getAudio(track, day, mode as string, () => downloadLimit.allow(req.ip));
    if (audio === 'busy') return res.status(429).json({ error: LIMIT_ERROR });
    if (!audio) return res.status(502).json({ error: AUDIO_ERROR });
    sendAudio(req, res, audio, maxAge);
  });

  // O que o jogo precisa saber de uma musica, de hoje ou de um dia anterior.
  function songInfo(track: CalendarEntry, mode: string) {
    // Nao espera o Deezer: a capa do seed serve, e o audio vem de outra rota.
    const cached = previewCache.get(previewKey(track, track.day));
    return {
      title: track.title,
      artist: track.artist,
      album: track.album,
      cover: cached?.cover || track.cover,
      mode,
      day: track.day,
      dayNumber: track.number,
      deezerUrl: deezerPage(track.deezerId),
    };
  }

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
    res.json({ ...songInfo(track, mode as string), nextDayIn: calendar.secondsToNextDay(time) });
  });

  // ---------- dias anteriores ----------

  function knownNoAudio(mode: string, day: string): boolean {
    const since = noAudio.get(`${day}:${mode}`);
    return since !== undefined && now() - since < NO_AUDIO_TTL_MS;
  }

  // Le o modo e o dia do pedido; null depois de responder o erro.
  function pastRequest(req: Request, res: Response): { mode: string; track: CalendarEntry } | null {
    const mode = req.query.mode || 'popular';
    if (!getCategory(tracksData, mode)) {
      res.status(404).json({ error: 'modo não encontrado.' });
      return null;
    }
    const track = calendar.pastEntry(mode as string, req.query.day, now());
    if (!track) {
      res.status(404).json({ error: PAST_DAY_ERROR });
      return null;
    }
    return { mode: mode as string, track };
  }

  // Dias que da para jogar, sem o nome das musicas. "audio" e false quando ja se sabe que o
  // Deezer nao tem o da faixa; a lista nao pergunta nada a ele.
  app.get('/api/days', (req, res) => {
    const mode = req.query.mode || 'popular';
    if (!getCategory(tracksData, mode)) return res.status(404).json({ error: 'modo não encontrado.' });
    res.json(calendar.pastEntries(mode as string, now()).map(({ day, number }) =>
      ({ day, dayNumber: number, audio: !knownNoAudio(mode as string, day) })));
  });

  app.get('/api/days/song', async (req, res) => {
    const past = pastRequest(req, res);
    if (!past) return;
    const { mode, track } = past;
    // Baixa ja o audio: a rodada nao comeca num dia que nao da para ouvir. Com o Deezer fora
    // do ar ou no limite, ela abre, e o player mostra o erro com o "tentar de novo".
    if (!knownNoAudio(mode, track.day)) await getAudio(track, track.day, mode, () => pastAllowed(req.ip));
    res.json({ ...songInfo(track, mode), audio: !knownNoAudio(mode, track.day) });
  });

  app.get('/api/days/preview', async (req, res) => {
    const past = pastRequest(req, res);
    if (!past) return;
    const { mode, track } = past;
    if (knownNoAudio(mode, track.day)) return res.status(502).json({ error: AUDIO_ERROR });
    const audio = await getAudio(track, track.day, mode, () => pastAllowed(req.ip));
    if (audio === 'busy') return res.status(429).json({ error: LIMIT_ERROR });
    if (!audio) return res.status(502).json({ error: AUDIO_ERROR });
    sendAudio(req, res, audio, 3600);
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
      pastAudio.clear();
      noAudio.clear();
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
    for (const limit of [downloadLimit, pastLimit, pastBurst, pastBurstAll]) limit.prune();
  }
  function prunePreviewCache(): void {
    const today = calendar.gameDay(now());
    for (const [key] of previewCache) {
      if (!key.startsWith(today)) previewCache.delete(key);
    }
    for (const [key, since] of noAudio) {
      if (now() - since >= NO_AUDIO_TTL_MS) noAudio.delete(key);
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
