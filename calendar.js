// Calendario da musica do dia. Fica gravado em disco (calendar.json, na mesma
// pasta do tracks.json; no Docker, o volume /data, que entra no backup) e diz
// qual musica sai em cada dia de cada modo. Assim, rodar o seed, recarregar a
// lista ou reiniciar o servidor nao troca a musica de um dia ja sorteado.
//
// Antes da data de virada (start), vale a regra antiga: tracks[dias % total],
// com o dia virando a meia-noite UTC. Os dias que ainda vao sair pela regra
// antiga sao gravados na criacao do arquivo, com a lista daquele momento.
// A partir da virada, cada volta do catalogo e embaralhada sem repetir artista
// em 7 dias, e o dia vira a meia-noite de Brasilia (UTC-3, sem horario de verao).
//
// Na troca, o ultimo dia antigo dura 27 h (da meia-noite UTC ate a meia-noite
// de Brasilia do dia seguinte): as datas seguem consecutivas, sem dia pulado
// nem repetido, e o "#numero" continua do dia anterior.
//
// As funcoes soltas sao puras (recebem data, lista ou instante e devolvem o
// resultado). A classe Calendar guarda o calendario em memoria, e so o load()
// e o save() leem e gravam o arquivo. Sem Express: o server.js e o
// scripts/conferir-calendario.js usam o mesmo codigo.

const fs = require('fs');

const VERSION = 1;
// Data de virada padrao (o CALENDAR_START do ambiente troca).
const DEFAULT_START = '2027-01-12';
const DAY_MS = 86400000;
const BRT_OFFSET_MS = 3 * 3600000;
const LEGACY_EPOCH = '2024-01-01';
// O mesmo artista so volta depois de 7 dias.
const ARTIST_GAP = 7;
// Entre duas voltas, a mesma musica fica pelo menos 30 dias longe (ou meia
// volta, se o catalogo for pequeno).
const SONG_GAP = 30;
// Quantos dias ficam sorteados a frente de hoje (sempre mais de 1 ano).
const HORIZON_DAYS = 400;
const MAX_ATTEMPTS = 300;
const MODE_RE = /^[a-z0-9_-]{1,40}$/i;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---------- datas (AAAA-MM-DD) ----------

function dayMs(day) {
  return Date.parse(`${day}T00:00:00Z`);
}

function toDay(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function isDay(s) {
  if (typeof s !== 'string' || !DAY_RE.test(s)) return false;
  const ms = dayMs(s);
  // O Date.parse aceita 2027-02-30 (vira 02/03): confere a volta.
  return Number.isFinite(ms) && toDay(ms) === s;
}

function addDays(day, n) {
  return toDay(dayMs(day) + n * DAY_MS);
}

// ---------- relogio do jogo ----------

// Instante em que o dia "day" comeca: meia-noite UTC antes da virada,
// meia-noite de Brasilia (03h UTC) a partir dela.
function dayStart(day, start) {
  return dayMs(day) + (day >= start ? BRT_OFFSET_MS : 0);
}

function gameDay(now, start) {
  if (now >= dayStart(start, start)) return toDay(now - BRT_OFFSET_MS);
  const utc = toDay(now);
  // Das 00h as 03h UTC do dia da virada ainda vale o ultimo dia antigo.
  return utc < start ? utc : addDays(start, -1);
}

function secondsToNextDay(now, start) {
  const next = dayStart(addDays(gameDay(now, start), 1), start);
  return Math.max(1, Math.ceil((next - now) / 1000));
}

// ---------- musicas ----------

// Mesma regra do commitGuess() em public/app.js: mudou um, mude o outro.
function normalize(s) {
  return (s || '').toLowerCase()
    .replace(/\s*\(.*?\)\s*/g, '')
    .replace(/\s+-\s+.*$/, '')
    .replace(/\s*\b(feat|ft)\b\.?.*$/, '')
    .trim();
}

// Versoes ("ao vivo", "remaster") contam como a mesma musica.
function songKey(t) {
  return `${normalize(t.title)}|${normalize(t.artist)}`;
}

// Separa duplas e participacoes ("A & B", "A e B", "A, B"): se um dos nomes
// repetir, conta como o mesmo artista. Erra para o lado de separar demais.
function artistKeys(artist) {
  const base = String(artist || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const parts = base
    .split(/\s*[,&]\s*|\s+(?:e|and|x|com|with|feat\.?|ft\.?|part\.?)\s+/)
    .map(p => p.trim())
    .filter(p => p.length > 1);
  return parts.length ? [...new Set(parts)] : [base];
}

// Uma musica por chave (titulo e artista normalizados), na ordem da lista.
function catalogOf(tracks) {
  const seen = new Set();
  const list = [];
  for (const t of Array.isArray(tracks) ? tracks : []) {
    if (!t || typeof t.title !== 'string' || typeof t.artist !== 'string' || !t.title || !t.artist) continue;
    const key = songKey(t);
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(t);
  }
  return list;
}

function makeEntry(day, number, cycle, t) {
  return {
    day,
    number,
    cycle,
    title: t.title,
    artist: t.artist,
    album: t.album || '',
    cover: t.cover || '',
    deezerId: t.deezerId,
    preview: t.preview || '',
  };
}

// Regra antiga: tracks[dias desde 2024-01-01 % total], numero = posicao + 1.
function legacyEntry(day, tracks) {
  const idx = Math.floor((dayMs(day) - dayMs(LEGACY_EPOCH)) / DAY_MS) % tracks.length;
  return makeEntry(day, idx + 1, 0, tracks[idx]);
}

// ---------- sorteio ----------

function hashSeed(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Gerador com semente (mulberry32): a mesma lista e a mesma data dao a mesma ordem.
function seededRandom(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function songGapFor(n) {
  return Math.min(SONG_GAP, Math.floor(n / 2));
}

// Uma tentativa de ordenar a volta inteira. history sao os dias anteriores
// (do mais antigo ao mais novo; null quando o dia nao existe). Devolve null
// se travar, a nao ser em "relaxed", que escolhe o menos ruim.
function tryOrder(items, history, songGap, random, relaxed) {
  const left = new Map();
  for (const it of items) for (const a of it.artists) left.set(a, (left.get(a) || 0) + 1);
  const remaining = items.slice();
  const seq = history.slice();
  const out = [];

  while (remaining.length) {
    const pos = seq.length;
    const recentArtists = new Set();
    for (let i = Math.max(0, pos - (ARTIST_GAP - 1)); i < pos; i++) {
      if (seq[i]) for (const a of seq[i].artists) recentArtists.add(a);
    }
    const recentSongs = new Set();
    for (let i = Math.max(0, pos - songGap); i < pos; i++) {
      if (seq[i]) recentSongs.add(seq[i].key);
    }

    let pool = remaining.filter(it => !recentSongs.has(it.key) && !it.artists.some(a => recentArtists.has(a)));
    if (!pool.length) {
      if (!relaxed) return null;
      // Sem saida: fica com a musica cujo artista apareceu ha mais tempo.
      const distance = it => {
        for (let i = pos - 1; i >= 0; i--) {
          if (seq[i] && (seq[i].key === it.key || seq[i].artists.some(a => it.artists.includes(a)))) return pos - i;
        }
        return Infinity;
      };
      let best = remaining[0];
      for (const it of remaining) if (distance(it) > distance(best)) best = it;
      pool = [best];
    }

    // Artista com mais musicas sobrando sai antes, para nao acumular no fim.
    const weights = pool.map(it => Math.max(...it.artists.map(a => left.get(a))) ** 2);
    const total = weights.reduce((s, w) => s + w, 0);
    let r = random() * total;
    let chosen = pool[pool.length - 1];
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r < 0) { chosen = pool[i]; break; }
    }

    remaining.splice(remaining.indexOf(chosen), 1);
    for (const a of chosen.artists) left.set(a, left.get(a) - 1);
    seq.push(chosen);
    out.push(chosen.track);
  }
  return out;
}

// Ordena o catalogo inteiro (uma volta) respeitando os dias anteriores.
function orderCycle(catalog, history, seedText) {
  const items = catalog.map(track => ({ track, key: songKey(track), artists: artistKeys(track.artist) }));
  const hist = history.map(e => (e ? { key: songKey(e), artists: artistKeys(e.artist) } : null));
  const songGap = songGapFor(items.length);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const order = tryOrder(items, hist, songGap, seededRandom(hashSeed(`${seedText}#${attempt}`)), false);
    if (order) return { order, attempt, relaxed: false };
  }
  const order = tryOrder(items, hist, songGap, seededRandom(hashSeed(seedText)), true);
  return { order, attempt: MAX_ATTEMPTS, relaxed: true };
}

// ---------- arquivo ----------

function serialize(data) {
  const modes = [...data.modes].map(([mode, list]) =>
    `    ${JSON.stringify(mode)}: [${list.length ? '\n' + list.map(e => `      ${JSON.stringify(e)}`).join(',\n') + '\n    ' : ''}]`);
  return `{\n  "version": ${data.version},\n  "start": ${JSON.stringify(data.start)},\n  "modes": {\n${modes.join(',\n')}\n  }\n}\n`;
}

// Valida o arquivo inteiro: datas consecutivas, numeros inteiros e dados da musica.
function parseCalendar(raw) {
  const d = JSON.parse(raw);
  if (!d || d.version !== VERSION) throw new Error(`versão ${d?.version} desconhecida`);
  if (!isDay(d.start)) throw new Error('data de virada inválida');
  if (!d.modes || typeof d.modes !== 'object' || Array.isArray(d.modes)) throw new Error('sem modos');
  const modes = new Map();
  for (const [mode, list] of Object.entries(d.modes)) {
    if (!MODE_RE.test(mode) || !Array.isArray(list)) throw new Error(`modo "${mode}" inválido`);
    list.forEach((e, i) => {
      const ok = e && isDay(e.day) && Number.isInteger(e.number) && Number.isInteger(e.cycle) &&
        typeof e.title === 'string' && typeof e.artist === 'string' &&
        (i === 0 || e.day === addDays(list[i - 1].day, 1));
      if (!ok) throw new Error(`modo "${mode}", item ${i + 1} inválido`);
    });
    modes.set(mode, list);
  }
  return { version: VERSION, start: d.start, modes };
}

class Calendar {
  // file: caminho do calendar.json; start: data de virada (AAAA-MM-DD) usada
  // so na criacao do arquivo; depois vale a gravada nele.
  constructor({ file, start, log = console }) {
    if (!isDay(start)) throw new Error(`data de virada inválida: "${start}" (use AAAA-MM-DD)`);
    this.file = file;
    this.configuredStart = start;
    this.log = log;
    this.data = null;
    this.byDay = new Map();
    this.dirty = false;
  }

  get start() {
    return this.data.start;
  }

  gameDay(now) {
    return gameDay(now, this.start);
  }

  secondsToNextDay(now) {
    return secondsToNextDay(now, this.start);
  }

  // O front manda o dia que carregou: aceita hoje ou ontem; o resto vira hoje.
  previewDay(param, now) {
    const today = this.gameDay(now);
    const yesterday = addDays(today, -1);
    return param === yesterday ? yesterday : today;
  }

  // Musica do dia. Dias anteriores ao calendario seguem a regra antiga.
  entry(mode, day, tracks) {
    const found = this.byDay.get(mode)?.get(day);
    if (found) return found;
    if (day < this.start && Array.isArray(tracks) && tracks.length) return legacyEntry(day, tracks);
    return null;
  }

  // Le (ou cria) o arquivo, completa os dias que faltam e grava. Roda na
  // subida, no reload e de hora em hora. Devolve false se nao conseguiu gravar.
  sync(tracksData, now) {
    if (!this.data) this.load(now);
    let changed = false;
    for (const [mode, category] of Object.entries(tracksData || {})) {
      if (!MODE_RE.test(mode) || !Array.isArray(category?.tracks)) continue;
      if (this.extend(mode, category.tracks, now)) changed = true;
    }
    if (changed || this.dirty) return this.save();
    return true;
  }

  load(now) {
    let raw = null;
    try {
      raw = fs.readFileSync(this.file, 'utf-8');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }

    if (raw !== null) {
      try {
        this.data = parseCalendar(raw);
        for (const [mode, list] of this.data.modes) this.byDay.set(mode, new Map(list.map(e => [e.day, e])));
        if (this.data.start !== this.configuredStart) {
          this.log.warn(`calendário: vale a virada gravada no arquivo (${this.data.start}), não a configurada (${this.configuredStart}).`);
        }
        return;
      } catch (err) {
        const bad = `${this.file}.invalido-${now}`;
        try {
          fs.renameSync(this.file, bad);
          this.log.error(`calendário: ${this.file} inválido (${err.message}); guardado em ${bad} e criado de novo.`);
        } catch (renameErr) {
          this.log.error(`calendário: ${this.file} inválido (${err.message}) e não foi possível guardá-lo (${renameErr.code || renameErr.message}).`);
        }
      }
    }

    // Arquivo novo: se a data de virada ja chegou, ela passa para amanha, para
    // o dia de hoje (que saiu pela regra antiga) nao mudar.
    const today = toDay(now);
    const start = today < this.configuredStart ? this.configuredStart : addDays(today, 1);
    if (start !== this.configuredStart) {
      this.log.warn(`calendário: a virada configurada (${this.configuredStart}) já passou; vale ${start}.`);
    }
    this.data = { version: VERSION, start, modes: new Map() };
    this.byDay = new Map();
    this.dirty = true;
    this.log.log(`calendário: criando ${this.file} (virada em ${start}).`);
  }

  push(mode, entry) {
    this.data.modes.get(mode).push(entry);
    this.byDay.get(mode).set(entry.day, entry);
  }

  // Garante o modo sorteado ate mais de 1 ano a frente, em voltas inteiras.
  extend(mode, tracks, now) {
    const start = this.start;
    const today = this.gameDay(now);
    let changed = false;

    let list = this.data.modes.get(mode);
    if (!list) {
      list = [];
      this.data.modes.set(mode, list);
      this.byDay.set(mode, new Map());
      changed = true;
      // Antes da virada, grava os dias que ainda saem pela regra antiga (desde
      // ontem, que o /api/preview ainda aceita), com a lista de agora.
      if (today < start && tracks.length) {
        for (let d = addDays(today, -1); d < start; d = addDays(d, 1)) this.push(mode, legacyEntry(d, tracks));
      }
    }

    const catalog = catalogOf(tracks);
    const until = addDays(today > start ? today : start, HORIZON_DAYS);
    for (;;) {
      const last = list[list.length - 1];
      const first = last ? addDays(last.day, 1) : (today < start ? start : today);
      if (first > until) break;
      if (!catalog.length) {
        this.log.error(`calendário: modo "${mode}" sem músicas na lista; não dá para sortear a partir de ${first}.`);
        break;
      }

      const history = [];
      for (let i = SONG_GAP; i >= 1; i--) history.push(this.entry(mode, addDays(first, -i), tracks));
      const { order, relaxed } = orderCycle(catalog, history, `${mode}|${first}`);
      if (relaxed) {
        this.log.warn(`calendário: modo "${mode}", volta a partir de ${first}: não deu para evitar artista repetido em 7 dias em todos os dias.`);
      }
      const number = last ? last.number + 1 : 1;
      const cycle = (last ? last.cycle : 0) + 1;
      order.forEach((t, i) => this.push(mode, makeEntry(addDays(first, i), number + i, cycle, t)));
      changed = true;
    }
    return changed;
  }

  // Grava num temporario e renomeia, para nunca deixar o arquivo pela metade.
  save() {
    const tmp = `${this.file}.tmp`;
    try {
      fs.writeFileSync(tmp, serialize(this.data), 'utf-8');
      fs.renameSync(tmp, this.file);
      this.dirty = false;
      return true;
    } catch (err) {
      this.dirty = true;
      this.log.error(`calendário: não foi possível gravar ${this.file} (${err.code || err.message}).`);
      return false;
    }
  }
}

module.exports = {
  Calendar,
  ARTIST_GAP,
  DEFAULT_START,
  HORIZON_DAYS,
  addDays,
  artistKeys,
  catalogOf,
  dayStart,
  gameDay,
  isDay,
  legacyEntry,
  normalize,
  orderCycle,
  parseCalendar,
  serialize,
  secondsToNextDay,
  songGapFor,
  songKey,
  toDay,
};
