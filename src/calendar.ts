// Calendario da musica do dia. Fica gravado em disco (calendar.json, na mesma
// pasta do tracks.json; no Docker, o volume /data, que entra no backup) e diz
// qual musica sai em cada dia de cada modo. Assim, rodar o seed, recarregar a
// lista ou reiniciar o servidor nao troca a musica de um dia ja sorteado.
//
// Antes da data de virada (start), vale a regra antiga: tracks[dias % total],
// com o dia virando a meia-noite UTC. Os dias que ainda vao sair pela regra
// antiga (e os 30 dias antes da virada) sao gravados na criacao do arquivo,
// com a lista daquele momento.
// A partir da virada, cada volta do catalogo e embaralhada sem repetir artista
// em 7 dias, e o dia vira a meia-noite de Brasilia (UTC-3, sem horario de verao).
// O sorteio e feito em blocos de 7 dias, com 7 a 13 dias gravados a frente:
// um seed novo muda a volta atual a partir do proximo bloco, sem mexer nos
// dias ja gravados.
//
// Na troca, o ultimo dia antigo dura 27 h (da meia-noite UTC ate a meia-noite
// de Brasilia do dia seguinte): as datas seguem consecutivas, sem dia pulado
// nem repetido, e o "#numero" continua do dia anterior.
//
// As funcoes soltas sao puras (recebem data, lista ou instante e devolvem o
// resultado). A classe Calendar guarda o calendario em memoria, e so o load()
// e o save() leem e gravam o arquivo. Sem Express: o src/server.ts e o
// scripts/conferir-calendario.js usam o mesmo codigo.

import fs from 'node:fs';
import path from 'node:path';
import { normalize } from '../public/js/normalize.js';
import type { LooseTrack, Logger, Track, TracksData } from './types.ts';

// Um dia do calendario, como fica gravado no calendar.json.
export interface CalendarEntry {
  day: string;
  number: number;
  cycle: number;
  title: string;
  artist: string;
  album: string;
  cover: string;
  deezerId: number | null;
  preview: string;
}

export interface CalendarData {
  version: number;
  start: string;
  modes: Map<string, CalendarEntry[]>;
}

// O que o sorteio guarda de cada musica ja tocada ou por tocar.
interface Slot {
  key: string;
  artists: string[];
}
interface Item extends Slot {
  track: Track;
}

const VERSION = 1;
// Data de virada padrao (o CALENDAR_START do ambiente troca).
export const DEFAULT_START = '2027-01-12';
// Primeiro dia que pode ser jogado de novo (o ARCHIVE_START do ambiente troca). O
// calendario de producao foi criado em 20/12/2026: os dias anteriores que ele tem foram
// gravados depois de passar, com a lista daquele momento, e podem nao ser o que se jogou.
export const DEFAULT_ARCHIVE_START = '2026-12-20';
// Quantos dias antes de hoje podem ser jogados.
export const PAST_DAYS = 30;
const DAY_MS = 86400000;
const BRT_OFFSET_MS = 3 * 3600000;
const LEGACY_EPOCH = '2024-01-01';
// O mesmo artista so volta depois de 7 dias.
export const ARTIST_GAP = 7;
// Entre duas voltas, a mesma musica fica pelo menos 30 dias longe (ou meia
// volta, se o catalogo for pequeno).
const SONG_GAP = 30;
// O sorteio e feito em blocos de 7 dias, sempre com pelo menos 7 dias a frente
// de hoje. So o que ja esta sorteado fica fixo: um seed novo entra no proximo
// bloco (musica nova na volta atual, musica que saiu da lista fora dela).
export const BLOCK_DAYS = 7;
export const AHEAD_DAYS = 7;
const MAX_ATTEMPTS = 300;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// ---------- datas (AAAA-MM-DD) ----------

function dayMs(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

export function toDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function isDay(s: unknown): s is string {
  if (typeof s !== 'string' || !DAY_RE.test(s)) return false;
  const ms = dayMs(s);
  // O Date.parse aceita 2027-02-30 (vira 02/03): confere a volta.
  return Number.isFinite(ms) && toDay(ms) === s;
}

export function addDays(day: string, n: number): string {
  return toDay(dayMs(day) + n * DAY_MS);
}

function daysBetween(a: string, b: string): number {
  return Math.round((dayMs(b) - dayMs(a)) / DAY_MS);
}

// ---------- relogio do jogo ----------

// Instante em que o dia "day" comeca: meia-noite UTC antes da virada,
// meia-noite de Brasilia (03h UTC) a partir dela.
export function dayStart(day: string, start: string): number {
  return dayMs(day) + (day >= start ? BRT_OFFSET_MS : 0);
}

export function gameDay(now: number, start: string): string {
  if (now >= dayStart(start, start)) return toDay(now - BRT_OFFSET_MS);
  const utc = toDay(now);
  // Das 00h as 03h UTC do dia da virada ainda vale o ultimo dia antigo.
  return utc < start ? utc : addDays(start, -1);
}

export function secondsToNextDay(now: number, start: string): number {
  const next = dayStart(addDays(gameDay(now, start), 1), start);
  return Math.max(1, Math.ceil((next - now) / 1000));
}

// ---------- musicas ----------

// O normalize() e o mesmo do palpite no navegador, por isso mora em public/js/.
export { normalize };

// Versoes ("ao vivo", "remaster") contam como a mesma musica.
export function songKey(t: { title: string; artist: string }): string {
  return `${normalize(t.title)}|${normalize(t.artist)}`;
}

// Separa duplas e participacoes ("A & B", "A e B", "A, B"): se um dos nomes
// repetir, conta como o mesmo artista. Erra para o lado de separar demais.
export function artistKeys(artist: unknown): string[] {
  const base = String(artist || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const parts = base
    .split(/\s*[,&]\s*|\s+(?:e|and|x|com|with|feat\.?|ft\.?|part\.?)\s+/)
    .map(p => p.trim())
    .filter(p => p.length > 1);
  return parts.length ? [...new Set(parts)] : [base];
}

// Convidado no titulo ("Musica (feat. X)", "Musica (with X)", "Musica ft. X").
export function featuredIn(title: unknown): string {
  const m = String(title || '').match(
    /[([]\s*(?:feat\.?|ft\.?|featuring|with|part\.?|participacao(?: especial)?(?: de)?|participação(?: especial)?(?: de)?)\s+([^)\]]+)[)\]]|\s(?:feat\.?|ft\.?|featuring)\s+(.+)$/i
  );
  return m ? (m[1] || m[2] || '').trim() : '';
}

// Todos os artistas de uma musica: o principal (com duplas separadas) e os
// convidados do titulo. Qualquer um deles conta para a regra dos 7 dias.
export function artistsOf(t: { title?: unknown; artist?: unknown } | null | undefined): string[] {
  const main = artistKeys(t?.artist);
  const guest = featuredIn(t?.title);
  return guest ? [...new Set([...main, ...artistKeys(guest)])] : main;
}

// Uma musica por chave (titulo e artista normalizados), na ordem da lista.
export function catalogOf(tracks: unknown): Track[] {
  const seen = new Set<string>();
  const list: Track[] = [];
  for (const t of (Array.isArray(tracks) ? tracks : []) as (LooseTrack | null | undefined)[]) {
    if (!t || typeof t.title !== 'string' || typeof t.artist !== 'string' || !t.title || !t.artist) continue;
    const key = songKey({ title: t.title, artist: t.artist });
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(t as Track);
  }
  return list;
}

const text = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : String(v));

// Sempre com os tipos que o parseCalendar exige, mesmo com uma faixa estranha na lista.
function makeEntry(day: string, number: number, cycle: number, t: unknown): CalendarEntry {
  const track: LooseTrack = t && typeof t === 'object' ? t : {};
  return {
    day,
    number,
    cycle,
    title: text(track.title),
    artist: text(track.artist),
    album: text(track.album),
    cover: text(track.cover),
    deezerId: Number.isFinite(track.deezerId) ? (track.deezerId as number) : null,
    preview: text(track.preview),
  };
}

// Regra antiga: tracks[dias desde 2024-01-01 % total], numero = posicao + 1.
export function legacyEntry(day: string, tracks: readonly unknown[]): CalendarEntry {
  const idx = Math.floor((dayMs(day) - dayMs(LEGACY_EPOCH)) / DAY_MS) % tracks.length;
  return makeEntry(day, idx + 1, 0, tracks[idx]);
}

// ---------- sorteio ----------

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Gerador com semente (mulberry32): a mesma lista e a mesma data dao a mesma ordem.
function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function songGapFor(n: number): number {
  return Math.min(SONG_GAP, Math.floor(n / 2));
}

// Uma tentativa de ordenar a volta inteira. history sao os dias anteriores
// (do mais antigo ao mais novo; null quando o dia nao existe). Devolve null
// se travar, a nao ser em "relaxed", que escolhe o menos ruim.
function tryOrder(items: Item[], history: (Slot | null)[], songGap: number, random: () => number, relaxed: boolean): Track[] | null {
  const left = new Map<string, number>();
  for (const it of items) for (const a of it.artists) left.set(a, (left.get(a) || 0) + 1);
  // Todo artista dos items esta no "left": o "?? 0" nunca vale.
  const count = (a: string): number => left.get(a) ?? 0;
  const remaining = items.slice();
  const seq = history.slice();
  const out: Track[] = [];
  // Ultima posicao de cada artista e de cada musica, para o modo "relaxed".
  const lastArtist = new Map<string, number>();
  const lastSong = new Map<string, number>();
  const mark = (it: Slot, i: number): void => {
    lastSong.set(it.key, i);
    for (const a of it.artists) lastArtist.set(a, i);
  };
  seq.forEach((it, i) => it && mark(it, i));

  while (remaining.length) {
    const pos = seq.length;
    const recentArtists = new Set<string>();
    for (let i = Math.max(0, pos - (ARTIST_GAP - 1)); i < pos; i++) {
      const slot = seq[i];
      if (slot) for (const a of slot.artists) recentArtists.add(a);
    }
    const recentSongs = new Set<string>();
    for (let i = Math.max(0, pos - songGap); i < pos; i++) {
      const slot = seq[i];
      if (slot) recentSongs.add(slot.key);
    }

    let pool = remaining.filter(it => !recentSongs.has(it.key) && !it.artists.some(a => recentArtists.has(a)));
    if (!pool.length) {
      if (!relaxed) return null;
      // Sem saida: fica com a musica cujo artista apareceu ha mais tempo.
      const distance = (it: Item): number => {
        const last = Math.max(lastSong.get(it.key) ?? -1, ...it.artists.map(a => lastArtist.get(a) ?? -1));
        return last < 0 ? Infinity : pos - last;
      };
      let best = remaining[0];
      let bestDistance = distance(best);
      for (const it of remaining) {
        const d = distance(it);
        if (d > bestDistance) {
          best = it;
          bestDistance = d;
        }
      }
      pool = [best];
    }

    // Artista com mais musicas sobrando sai antes, para nao acumular no fim.
    const weights = pool.map(it => Math.max(...it.artists.map(count)) ** 2);
    const total = weights.reduce((s, w) => s + w, 0);
    let r = random() * total;
    let chosen = pool[pool.length - 1];
    for (let i = 0; i < pool.length; i++) {
      r -= weights[i];
      if (r < 0) { chosen = pool[i]; break; }
    }

    remaining.splice(remaining.indexOf(chosen), 1);
    for (const a of chosen.artists) left.set(a, count(a) - 1);
    mark(chosen, seq.length);
    seq.push(chosen);
    out.push(chosen.track);
  }
  return out;
}

// Ordena as musicas que faltam na volta, respeitando os dias anteriores.
// songGap: distancia minima para a mesma musica (padrao: pelo tamanho da lista).
export function orderCycle(
  catalog: Track[],
  history: ({ title: string; artist: string } | null)[],
  seedText: string,
  songGap: number = songGapFor(catalog.length),
): { order: Track[]; attempt: number; relaxed: boolean } {
  const items: Item[] = catalog.map(track => ({ track, key: songKey(track), artists: artistsOf(track) }));
  const hist = history.map(e => (e ? { key: songKey(e), artists: artistsOf(e) } : null));
  // Se um artista tem musicas demais para caber a cada 7 dias, nem tenta: as
  // 300 tentativas so travariam o servidor por segundos.
  const perArtist = new Map<string, number>();
  for (const it of items) for (const a of it.artists) perArtist.set(a, (perArtist.get(a) || 0) + 1);
  const heaviest = Math.max(0, ...perArtist.values());
  const feasible = ARTIST_GAP * (heaviest - 1) + 1 <= items.length;
  for (let attempt = 0; feasible && attempt < MAX_ATTEMPTS; attempt++) {
    const order = tryOrder(items, hist, songGap, seededRandom(hashSeed(`${seedText}#${attempt}`)), false);
    if (order) return { order, attempt, relaxed: false };
  }
  // No modo "relaxed" o tryOrder sempre devolve uma ordem: o "?? []" nunca vale.
  const order = tryOrder(items, hist, songGap, seededRandom(hashSeed(seedText)), true) ?? [];
  return { order, attempt: MAX_ATTEMPTS, relaxed: true };
}

// ---------- arquivo ----------

// Grava no disco a entrada da pasta (o rename). No Windows nao da para abrir
// pasta assim; ali o rename ja basta.
function syncDir(dir: string): void {
  let fd: number | undefined;
  try {
    fd = fs.openSync(dir, 'r');
    fs.fsyncSync(fd);
  } catch {
    // sem suporte nesta plataforma
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export function serialize(data: CalendarData): string {
  const modes = [...data.modes].map(([mode, list]) =>
    `    ${JSON.stringify(mode)}: [${list.length ? '\n' + list.map(e => `      ${JSON.stringify(e)}`).join(',\n') + '\n    ' : ''}]`);
  return `{\n  "version": ${data.version},\n  "start": ${JSON.stringify(data.start)},\n  "modes": {\n${modes.join(',\n')}\n  }\n}\n`;
}

// Valida o arquivo inteiro: datas consecutivas, "#numero" subindo 1 por dia a
// partir da virada, voltas e dados da musica com os tipos certos.
export function parseCalendar(raw: string): CalendarData {
  const d = JSON.parse(raw);
  if (!d || d.version !== VERSION) throw new Error(`versão ${d?.version} desconhecida`);
  if (!isDay(d.start)) throw new Error('data de virada inválida');
  if (!d.modes || typeof d.modes !== 'object' || Array.isArray(d.modes)) throw new Error('sem modos');
  const modes = new Map<string, CalendarEntry[]>();
  for (const [mode, list] of Object.entries<unknown>(d.modes)) {
    if (!mode || !Array.isArray(list)) throw new Error(`modo "${mode}" inválido`);
    list.forEach((e, i) => {
      const prev = list[i - 1];
      const ok = e && isDay(e.day) && Number.isInteger(e.number) && Number.isInteger(e.cycle) &&
        (e.day < d.start ? e.cycle === 0 : e.cycle > 0) &&
        ['title', 'artist', 'album', 'cover', 'preview'].every(k => typeof e[k] === 'string') &&
        (e.deezerId === null || Number.isFinite(e.deezerId)) &&
        (!prev || e.day === addDays(prev.day, 1)) &&
        (!prev || e.day < d.start || e.number === prev.number + 1);
      if (!ok) throw new Error(`modo "${mode}", item ${i + 1} inválido`);
    });
    modes.set(mode, list);
  }
  return { version: VERSION, start: d.start, modes };
}

export class Calendar {
  file: string;
  configuredStart: string;
  archiveStart: string;
  log: Logger;
  data: CalendarData | null;
  byDay: Map<string, Map<string, CalendarEntry>>;
  dirty: boolean;

  // file: caminho do calendar.json; start: data de virada (AAAA-MM-DD) usada
  // so na criacao do arquivo; depois vale a gravada nele. archiveStart: primeiro dia
  // que pode ser jogado de novo.
  constructor({ file, start, archiveStart = DEFAULT_ARCHIVE_START, log = console }: { file: string; start: string; archiveStart?: string; log?: Logger }) {
    if (!isDay(start)) throw new Error(`data de virada inválida: "${start}" (use AAAA-MM-DD)`);
    if (!isDay(archiveStart)) throw new Error(`primeiro dia anterior inválido: "${archiveStart}" (use AAAA-MM-DD)`);
    this.file = file;
    this.configuredStart = start;
    this.archiveStart = archiveStart;
    this.log = log;
    this.data = null;
    this.byDay = new Map();
    this.dirty = false;
  }

  // O calendario em memoria: so existe depois do primeiro sync() (ou load()).
  private loaded(): CalendarData {
    if (!this.data) throw new Error('calendário ainda não carregado: rode o sync() antes.');
    return this.data;
  }

  get start(): string {
    return this.loaded().start;
  }

  gameDay(now: number): string {
    return gameDay(now, this.start);
  }

  secondsToNextDay(now: number): number {
    return secondsToNextDay(now, this.start);
  }

  // O front manda o dia que carregou: aceita hoje ou ontem. Outro dia do calendario da
  // null (pagina aberta ha dias), e o que nao for um dia vira hoje.
  previewDay(param: unknown, now: number): string | null {
    const today = this.gameDay(now);
    if (!isDay(param) || param === today) return today;
    return param === addDays(today, -1) ? param : null;
  }

  // Musica do dia. Dias anteriores ao calendario seguem a regra antiga.
  entry(mode: string, day: string, tracks: unknown): CalendarEntry | null {
    const found = this.byDay.get(mode)?.get(day);
    if (found) return found;
    if (day < this.start && Array.isArray(tracks) && tracks.length) return legacyEntry(day, tracks);
    return null;
  }

  // Dias que podem ser jogados de novo, do mais novo ao mais antigo: os ultimos 30, sem
  // contar hoje. So vale o que esta gravado: refazer a regra antiga com a lista de agora
  // daria outra musica.
  pastEntries(mode: string, now: number): CalendarEntry[] {
    const today = this.gameDay(now);
    const oldest = addDays(today, -PAST_DAYS);
    const first = oldest > this.archiveStart ? oldest : this.archiveStart;
    return (this.loaded().modes.get(mode) ?? []).filter(e => e.day >= first && e.day < today).reverse();
  }

  // Musica de um desses dias; null para qualquer outra coisa (hoje, futuro, data invalida).
  pastEntry(mode: string, day: unknown, now: number): CalendarEntry | null {
    return this.pastEntries(mode, now).find(e => e.day === day) ?? null;
  }

  // Le (ou cria) o arquivo, completa os dias que faltam e grava. Roda na
  // subida, no reload e de hora em hora. Devolve false se nao conseguiu gravar.
  sync(tracksData: TracksData | null | undefined, now: number): boolean {
    if (!this.data) this.load(now);
    let changed = false;
    for (const [mode, category] of Object.entries(tracksData || {})) {
      const tracks = category?.tracks;
      if (!Array.isArray(tracks)) continue;
      // Um modo com problema nao impede os outros nem a subida.
      try {
        if (this.extend(mode, tracks, now)) changed = true;
      } catch (err) {
        this.log.error(`calendário: modo "${mode}" não foi completado (${(err as Error).message}).`);
      }
    }
    if (changed || this.dirty) return this.save();
    return true;
  }

  load(now: number): void {
    let raw: string | null = null;
    try {
      raw = fs.readFileSync(this.file, 'utf-8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }

    if (raw !== null) {
      try {
        const data = parseCalendar(raw);
        this.data = data;
        for (const [mode, list] of data.modes) this.byDay.set(mode, new Map(list.map(e => [e.day, e])));
        if (data.start !== this.configuredStart) {
          this.log.warn(`calendário: vale a virada gravada no arquivo (${data.start}), não a configurada (${this.configuredStart}).`);
        }
        return;
      } catch (err) {
        const bad = `${this.file}.invalido-${now}`;
        try {
          fs.renameSync(this.file, bad);
          this.log.error(`calendário: ${this.file} inválido (${(err as Error).message}); guardado em ${bad} e criado de novo.`);
        } catch (renameErr) {
          const e = renameErr as NodeJS.ErrnoException;
          this.log.error(`calendário: ${this.file} inválido (${(err as Error).message}) e não foi possível guardá-lo (${e.code || e.message}).`);
        }
      }
    }

    // Arquivo novo, sempre com a data configurada. Refazer depois da virada um
    // arquivo perdido, com a mesma lista, da o mesmo calendario (o sorteio tem
    // semente fixa) e o mesmo relogio. Num primeiro deploy depois da data,
    // defina um CALENDAR_START futuro, senao o dia em andamento muda.
    const start = this.configuredStart;
    this.data = { version: VERSION, start, modes: new Map() };
    this.byDay = new Map();
    this.dirty = true;
    this.log.log(`calendário: criando ${this.file} (virada em ${start}).`);
    const today = gameDay(now, start);
    if (this.archiveStart < today) {
      this.log.warn(`calendário: os dias antes de ${today} vão ser gravados com a lista atual. se o site já estava no ar com outra, use ARCHIVE_START=${today} para eles não aparecerem nos dias anteriores.`);
    }
    if (today >= start) {
      this.log.warn(`calendário: a virada (${start}) já passou; os dias desde ela foram sorteados de novo com a lista atual.`);
    }
  }

  push(mode: string, entry: CalendarEntry): void {
    this.loaded().modes.get(mode)?.push(entry);
    this.byDay.get(mode)?.set(entry.day, entry);
  }

  // Garante o modo sorteado ate pelo menos 7 dias a frente, em blocos de 7.
  extend(mode: string, tracks: unknown[], now: number): boolean {
    const data = this.loaded();
    const start = this.start;
    const today = this.gameDay(now);
    let changed = false;

    let list = data.modes.get(mode);
    if (!list || !list.length) {
      // Sem musica na lista e sem nada gravado: espera a lista (nao grava []).
      if (!tracks.length) return false;
      list = [];
      data.modes.set(mode, list);
      this.byDay.set(mode, new Map());
      changed = true;
      // Antes da virada, grava os dias que ainda saem pela regra antiga (desde
      // ontem, que o /api/preview ainda aceita), com a lista de agora. Grava
      // tambem os 30 dias antes da virada, que o primeiro sorteio usa para nao
      // repetir musica: assim um seed novo antes da virada nao muda esse passado.
      // Arquivo criado depois da virada: so esses 30 dias, e o sorteio refaz
      // tudo desde a virada.
      const pinFrom = [addDays(today, -1), addDays(start, -SONG_GAP)].sort()[0];
      for (let d = pinFrom; d < start; d = addDays(d, 1)) this.push(mode, legacyEntry(d, tracks));
    }

    const catalog = catalogOf(tracks);
    const need = addDays(today, AHEAD_DAYS);
    while (!list.length || list[list.length - 1].day < need) {
      const last = list[list.length - 1];
      // Depois do ultimo dia gravado (na primeira vez, a vespera da virada).
      const first = last ? addDays(last.day, 1) : start;
      if (!catalog.length) {
        this.log.error(`calendário: modo "${mode}" sem músicas na lista; não dá para sortear a partir de ${first}.`);
        break;
      }
      this.fillBlock(mode, list, catalog, tracks, first);
      changed = true;
    }
    return changed;
  }

  // Sorteia os 7 dias a partir de "first". Continua a volta atual com o que
  // falta dela na lista de agora; quando a volta acaba, comeca outra.
  fillBlock(mode: string, list: CalendarEntry[], catalog: Track[], tracks: unknown[], first: string): void {
    const blockEnd = addDays(first, BLOCK_DAYS - 1);
    let day = first;
    while (day <= blockEnd) {
      const last = list[list.length - 1];
      let cycle = last && last.cycle > 0 ? last.cycle : 0;
      const played = new Set<string>();
      if (cycle) {
        for (let i = list.length - 1; i >= 0 && list[i].cycle === cycle; i--) played.add(songKey(list[i]));
      }
      let pool = catalog.filter(t => !played.has(songKey(t)));
      if (!cycle || !pool.length) {
        cycle += 1;
        pool = catalog;
      }

      const history: (CalendarEntry | null)[] = [];
      for (let i = SONG_GAP; i >= 1; i--) history.push(this.entry(mode, addDays(day, -i), tracks));
      const { order, relaxed } = orderCycle(pool, history, `${mode}|${day}`, songGapFor(catalog.length));
      if (relaxed) {
        this.log.warn(`calendário: modo "${mode}", a partir de ${day}: não deu para evitar artista repetido em 7 dias em todos os dias.`);
      }
      // O "#numero" continua do dia anterior (na virada, do ultimo dia antigo).
      const number = (last || legacyEntry(addDays(this.start, -1), tracks)).number + 1;
      const take = order.slice(0, daysBetween(day, blockEnd) + 1);
      take.forEach((t, i) => this.push(mode, makeEntry(addDays(day, i), number + i, cycle, t)));
      day = addDays(day, take.length);
    }
  }

  // Grava num temporario, forca a escrita no disco e renomeia, para nunca
  // deixar o arquivo pela metade nem vazio depois de uma queda de energia.
  save(): boolean {
    const tmp = `${this.file}.${process.pid}.tmp`;
    try {
      const fd = fs.openSync(tmp, 'w');
      try {
        fs.writeFileSync(fd, serialize(this.loaded()), 'utf-8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, this.file);
      syncDir(path.dirname(this.file));
      this.dirty = false;
      return true;
    } catch (err) {
      try {
        fs.rmSync(tmp, { force: true });
      } catch {
        // sem como apagar o temporario; o proximo save tenta de novo
      }
      this.dirty = true;
      const e = err as NodeJS.ErrnoException;
      this.log.error(`calendário: não foi possível gravar ${this.file} (${e.code || e.message}).`);
      return false;
    }
  }
}
