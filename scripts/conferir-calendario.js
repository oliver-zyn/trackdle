#!/usr/bin/env node
// Confere o calendario da musica do dia (calendar.js) contra uma copia do
// tracks.json: simula o deploy, a virada, seeds novos, reloads e restarts por
// pelo menos 1 ano e confere as regras. Nao mexe em nada fora de uma pasta
// temporaria. Por padrao nao mostra nomes de musicas nem de artistas.
//
//   node scripts/conferir-calendario.js --tracks <tracks.json> [opcoes]
//
//   --virada AAAA-MM-DD   data de virada (padrao: a do calendar.js)
//   --deploy AAAA-MM-DD   dia do deploy simulado (padrao: hoje, em UTC)
//   --dias N              dias simulados depois do deploy (padrao: 730)
//   --saida <arquivo>     grava o calendario do deploy simulado (para testar o servidor)
//   --calendario <arq>    so confere um calendar.json existente, sem gravar nada
//   --nomes               mostra musica e artista nas falhas (da spoiler)

const fs = require('fs');
const os = require('os');
const path = require('path');
const cal = require('../calendar');

const { Calendar, addDays, artistKeys, catalogOf, songKey, songGapFor, legacyEntry, toDay, isDay } = cal;
const DAY_MS = 86400000;
const HOUR_MS = 3600000;
// Regra da tarefa, independente da constante do calendar.js.
const ARTIST_GAP = 7;

// ---------- argumentos ----------

function parseArgs(argv) {
  const opts = { virada: cal.DEFAULT_START, deploy: toDay(Date.now()), dias: 730, nomes: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`falta o valor de ${a}`);
      return argv[++i];
    };
    if (a === '--tracks') opts.tracks = next();
    else if (a === '--virada') opts.virada = next();
    else if (a === '--deploy') opts.deploy = next();
    else if (a === '--dias') opts.dias = Number(next());
    else if (a === '--saida') opts.saida = next();
    else if (a === '--calendario') opts.calendario = next();
    else if (a === '--nomes') opts.nomes = true;
    else throw new Error(`opção desconhecida: ${a}`);
  }
  if (!opts.tracks) throw new Error('informe --tracks <tracks.json>');
  if (!isDay(opts.virada)) throw new Error('--virada precisa ser AAAA-MM-DD');
  if (!isDay(opts.deploy)) throw new Error('--deploy precisa ser AAAA-MM-DD');
  if (!Number.isInteger(opts.dias) || opts.dias < 365) throw new Error('--dias precisa ser um inteiro de pelo menos 365');
  return opts;
}

let opts;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (err) {
  console.error(`erro: ${err.message}`);
  process.exit(2);
}

// ---------- resultado ----------

let failures = 0;
function report(ok, text, details = []) {
  console.log(`${ok ? '✓' : '✗'} ${text}`);
  if (!ok) {
    failures++;
    for (const d of details.slice(0, 10)) console.log(`    - ${d}`);
    if (details.length > 10) console.log(`    - e mais ${details.length - 10}`);
  }
}

function label(e) {
  if (!e) return '(vazio)';
  return opts.nomes ? `#${e.number} ${e.title} · ${e.artist}` : `#${e.number}`;
}

const logs = [];
const quietLog = {
  log: m => logs.push(['log', m]),
  warn: m => logs.push(['warn', m]),
  error: m => logs.push(['error', m]),
};

const clone = x => JSON.parse(JSON.stringify(x));
const tracksData = JSON.parse(fs.readFileSync(opts.tracks, 'utf-8'));
const modes = Object.keys(tracksData).filter(m => Array.isArray(tracksData[m]?.tracks) && tracksData[m].tracks.length);

// ---------- regras sobre um calendario pronto ----------

// Confere artista em 7 dias, musica repetida dentro da volta, distancia entre
// voltas, numeros e datas consecutivas. "legacyTracks" e a lista usada na
// criacao (para os dias antes do arquivo); "cycleKeys", se vier, e o catalogo
// esperado de cada volta.
function checkRules(c, legacyTracks, cycleKeys, stats) {
  const problems = { artist: [], song: [], gap: [], numbers: [], legacy: [], cycleSet: [] };
  for (const mode of c.data.modes.keys()) {
    const list = c.data.modes.get(mode);
    const tracks = legacyTracks[mode]?.tracks || [];
    const st = (stats[mode] = stats[mode] || {});
    st.dias = list.length;
    st.primeiro = list[0]?.day;
    st.ultimo = list[list.length - 1]?.day;
    st.voltas = new Set(list.filter(e => e.cycle > 0).map(e => e.cycle)).size;
    st.menorDistancia = Infinity;

    // Dias antes da virada: iguais a regra antiga com a lista da criacao.
    for (const e of list.filter(x => x.day < c.start)) {
      const old = tracks.length ? legacyEntry(e.day, tracks) : null;
      if (!old || old.deezerId !== e.deezerId || old.title !== e.title || old.number !== e.number) {
        problems.legacy.push(`${mode} ${e.day}: ${label(e)} em vez de ${label(old)}`);
      }
    }

    // Numeros e datas: do ultimo dia antigo em diante, sempre +1.
    const from = list.findIndex(e => e.day >= addDays(c.start, -1));
    for (let i = Math.max(1, from + 1); i < list.length; i++) {
      if (list[i].number !== list[i - 1].number + 1 || list[i].day !== addDays(list[i - 1].day, 1)) {
        problems.numbers.push(`${mode} ${list[i].day}: #${list[i].number} depois de #${list[i - 1].number} (${list[i - 1].day})`);
      }
    }

    const entryAt = d => c.entry(mode, d, tracks);
    const lastSeen = new Map();
    // Comeca 30 dias antes da virada para pegar a distancia da regra antiga.
    for (let d = addDays(c.start, -30); d <= st.ultimo; d = addDays(d, 1)) {
      const e = entryAt(d);
      if (!e) continue;
      if (d >= c.start) {
        const mine = artistKeys(e.artist);
        for (let k = 1; k < ARTIST_GAP; k++) {
          const prev = entryAt(addDays(d, -k));
          if (prev && artistKeys(prev.artist).some(a => mine.includes(a))) {
            problems.artist.push(`${mode} ${d}: mesmo artista de ${k} dia(s) antes (${label(prev)} e ${label(e)})`);
          }
        }
        // Menor distancia real entre dois dias do mesmo artista (estatistica).
        for (let k = 1; k <= 60; k++) {
          const prev = entryAt(addDays(d, -k));
          if (prev && artistKeys(prev.artist).some(a => mine.includes(a))) {
            st.menorDistancia = Math.min(st.menorDistancia, k);
            break;
          }
        }
        const key = songKey(e);
        if (lastSeen.has(key)) {
          const prev = lastSeen.get(key);
          const cycleSize = list.filter(x => x.cycle === e.cycle).length;
          if (prev.cycle === e.cycle) {
            problems.song.push(`${mode} ${d}: música repetida na mesma volta (${label(prev)} e ${label(e)})`);
          } else if (Math.round((Date.parse(d) - Date.parse(prev.day)) / DAY_MS) < songGapFor(cycleSize)) {
            problems.gap.push(`${mode} ${d}: música voltou depois de ${Math.round((Date.parse(d) - Date.parse(prev.day)) / DAY_MS)} dias (${label(e)})`);
          }
        }
      }
      lastSeen.set(songKey(e), e);
    }

    // Cada volta tem o catalogo inteiro daquele momento, uma vez cada.
    if (cycleKeys?.[mode]) {
      for (const [cycle, expected] of cycleKeys[mode]) {
        const got = list.filter(e => e.cycle === cycle).map(songKey);
        const gotSet = new Set(got);
        const missing = [...expected].filter(k => !gotSet.has(k)).length;
        const extra = [...gotSet].filter(k => !expected.has(k)).length;
        if (got.length !== expected.size || missing || extra) {
          problems.cycleSet.push(`${mode} volta ${cycle}: ${got.length} dias, catálogo de ${expected.size}, ${missing} faltando, ${extra} a mais`);
        }
      }
    }
  }
  return problems;
}

// ---------- relogio ----------

// Amostra o relogio de 10 em 10 minutos e confere: datas consecutivas, troca a
// meia-noite UTC antes da virada e a meia-noite de Brasilia depois, e o
// nextDayIn batendo com a troca de verdade.
function checkClock(start, fromMs, toMs) {
  const step = 10 * 60000;
  const samples = [];
  for (let t = Math.floor(fromMs / step) * step; t <= toMs; t += step) {
    samples.push({ t, day: cal.gameDay(t, start), secs: cal.secondsToNextDay(t, start) });
  }
  const errors = [];
  const changes = [];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    if (a.day === b.day) continue;
    if (b.day !== addDays(a.day, 1)) errors.push(`${new Date(b.t).toISOString()}: de ${a.day} para ${b.day}`);
    changes.push(b);
    const utcHour = new Date(b.t).getUTCHours();
    const expectedHour = b.day >= start ? 3 : 0;
    if (utcHour !== expectedHour || new Date(b.t).getUTCMinutes() !== 0) {
      errors.push(`${b.day} começou às ${new Date(b.t).toISOString()} (esperado ${expectedHour}h UTC)`);
    }
  }
  // nextDayIn: o instante da proxima troca observada.
  let next = null;
  for (let i = samples.length - 1; i >= 0; i--) {
    const s = samples[i];
    if (i + 1 < samples.length && samples[i + 1].day !== s.day) next = samples[i + 1].t;
    if (next !== null && s.t + s.secs * 1000 !== next) {
      errors.push(`${new Date(s.t).toISOString()}: nextDayIn ${s.secs}s, troca real em ${(next - s.t) / 1000}s`);
    }
  }
  // Duracao: 24 h em todo dia, menos o ultimo dia antigo (27 h).
  for (let i = 1; i < changes.length; i++) {
    const day = changes[i - 1].day;
    const hours = (changes[i].t - changes[i - 1].t) / HOUR_MS;
    const expected = day === addDays(start, -1) ? 27 : 24;
    if (hours !== expected) errors.push(`${day} durou ${hours} h (esperado ${expected} h)`);
  }
  return { errors, samples: samples.length, changes: changes.length };
}

// ---------- conferencia de um calendar.json existente ----------

if (opts.calendario) {
  console.log(`conferência de ${opts.calendario} (lista: ${opts.tracks})\n`);
  let parsed;
  try {
    parsed = cal.parseCalendar(fs.readFileSync(opts.calendario, 'utf-8'));
  } catch (err) {
    report(false, `arquivo inválido: ${err.message}`);
    process.exit(1);
  }
  const c = new Calendar({ file: opts.calendario, start: parsed.start, log: quietLog });
  c.load(Date.now());
  const now = Date.now();
  const stats = {};
  const p = checkRules(c, tracksData, null, stats);
  report(!p.legacy.length, 'dias antes da virada iguais à regra antiga com esta lista', p.legacy);
  report(!p.numbers.length, '"#número" e datas seguidos desde o último dia antigo', p.numbers);
  report(!p.artist.length, `nenhum artista repete em menos de ${ARTIST_GAP} dias a partir da virada`, p.artist);
  report(!p.song.length, 'nenhuma música repete dentro da mesma volta', p.song);
  report(!p.gap.length, 'música que volta na volta seguinte respeita a distância mínima', p.gap);
  const today = c.gameDay(now);
  const short = [...c.data.modes].filter(([, l]) => l[l.length - 1].day < addDays(today, 365)).map(([m]) => m);
  report(!short.length, `calendário cobre pelo menos 1 ano a partir de hoje (${today})`, short);
  const missing = modes.filter(m => !c.entry(m, today, tracksData[m].tracks));
  report(!missing.length, 'todos os modos têm música hoje', missing);
  printStats(stats, c);
  finish();
}

// ---------- simulacao ----------

function printStats(stats, c) {
  console.log('\nresumo por modo');
  console.log('modo      músicas únicas  artistas  dias no arquivo  voltas  menor distância do mesmo artista');
  for (const mode of Object.keys(stats)) {
    const st = stats[mode];
    const tracks = tracksData[mode]?.tracks || [];
    const catalog = catalogOf(tracks);
    const artists = new Set(catalog.flatMap(t => artistKeys(t.artist))).size;
    const dist = st.menorDistancia === Infinity ? '-' : `${st.menorDistancia} dias`;
    console.log(`${mode.padEnd(10)}${String(catalog.length).padStart(14)}  ${String(artists).padStart(8)}  ${String(st.dias).padStart(15)}  ${String(st.voltas).padStart(6)}  ${dist.padStart(10)}  (${st.primeiro} a ${st.ultimo})`);
  }
  console.log(`virada: ${c.start}`);
}

function finish() {
  const warns = logs.filter(([kind]) => kind !== 'log');
  if (warns.length) {
    console.log(`\navisos do calendário (${warns.length}):`);
    for (const [kind, m] of warns.slice(0, 20)) console.log(`  [${kind}] ${m}`);
  }
  console.log(failures ? `\n${failures} conferência(s) falharam.` : '\ntudo certo.');
  process.exit(failures ? 1 : 0);
}

function snapshot(c) {
  const map = new Map();
  for (const [mode, list] of c.data.modes) for (const e of list) map.set(`${mode}|${e.day}`, JSON.stringify(e));
  return map;
}

// Simula um seed novo: some 1 de cada 10 musicas, a ordem muda e entram 3 novas.
function reseed(data, round) {
  const out = clone(data);
  for (const mode of Object.keys(out)) {
    const list = out[mode].tracks.filter((_, i) => (i + round) % 10 !== 0).reverse();
    for (let k = 1; k <= 3; k++) {
      list.push({ title: `faixa teste ${round}-${k}`, artist: `artista teste ${round}-${k}`, album: '', preview: '', cover: '', deezerId: -(round * 10 + k) });
    }
    out[mode].tracks = list;
  }
  return out;
}

function recordCycles(c, tracks, cycleKeys) {
  for (const [mode, list] of c.data.modes) {
    const known = (cycleKeys[mode] = cycleKeys[mode] || new Map());
    for (const e of list) {
      if (e.cycle > 0 && !known.has(e.cycle)) known.set(e.cycle, new Set(catalogOf(tracks[mode]?.tracks).map(songKey)));
    }
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'trackdle-calendario-'));
try {
  console.log('conferência do calendário');
  console.log(`lista: ${opts.tracks}`);
  console.log(`modos: ${modes.map(m => `${m} (${catalogOf(tracksData[m].tracks).length} músicas únicas)`).join(', ')}`);
  console.log(`virada: ${opts.virada} · deploy simulado: ${opts.deploy} · dias simulados: ${opts.dias}\n`);

  // 1. Deploy: cria o calendario as 12h de Brasilia do dia do deploy.
  const file = path.join(tmp, 'calendar.json');
  const deployNow = Date.parse(`${opts.deploy}T15:00:00Z`);
  let c = new Calendar({ file, start: opts.virada, log: quietLog });
  const t0 = Date.now();
  const saved = c.sync(tracksData, deployNow);
  const genMs = Date.now() - t0;
  const expectedStart = opts.deploy < opts.virada ? opts.virada : addDays(opts.deploy, 1);
  report(saved && fs.existsSync(file), `deploy: calendário criado e gravado (${genMs} ms, ${(fs.statSync(file).size / 1024).toFixed(0)} KB)`);
  report(c.start === expectedStart, `deploy: virada em ${c.start} (esperado ${expectedStart})`);
  if (opts.saida) {
    fs.copyFileSync(file, opts.saida);
    console.log(`  calendário do deploy gravado em ${opts.saida}`);
  }
  {
    const expectedPinned = Math.max(0, Math.round((Date.parse(c.start) - Date.parse(addDays(opts.deploy, -1))) / DAY_MS));
    const wrong = modes.filter(m => c.data.modes.get(m).filter(e => e.day < c.start).length !== expectedPinned);
    report(!wrong.length, `deploy: ${expectedPinned} dias antes da virada gravados por modo, de ontem até a véspera da virada`, wrong);
    const again = path.join(tmp, 'de-novo.json');
    new Calendar({ file: again, start: opts.virada, log: quietLog }).sync(tracksData, deployNow + 2 * HOUR_MS);
    report(fs.readFileSync(again, 'utf-8') === fs.readFileSync(file, 'utf-8'),
      'deploy: mesma lista e mesmo dia geram o mesmo calendário (um restart sem o arquivo gravado não sortearia outro)');
  }

  // Antes da virada, o jogo continua igual ao codigo antigo: mesmo dia, mesmo
  // nextDayIn (menos no ultimo dia antigo), mesma musica e mesmo numero.
  {
    const diffs = [];
    for (let t = deployNow - DAY_MS; t < Date.parse(`${c.start}T00:00:00Z`); t += 30 * 60000) {
      const oldDay = toDay(t);
      const next = new Date(t);
      next.setUTCHours(24, 0, 0, 0);
      const oldSecs = Math.max(1, Math.ceil((next - t) / 1000));
      if (c.gameDay(t) !== oldDay) diffs.push(`${new Date(t).toISOString()}: dia ${c.gameDay(t)} em vez de ${oldDay}`);
      if (oldDay !== addDays(c.start, -1) && c.secondsToNextDay(t) !== oldSecs) diffs.push(`${new Date(t).toISOString()}: nextDayIn diferente`);
      for (const m of modes) {
        const e = c.entry(m, oldDay, tracksData[m].tracks);
        const old = legacyEntry(oldDay, tracksData[m].tracks);
        if (!e || e.deezerId !== old.deezerId || e.number !== old.number) diffs.push(`${m} ${oldDay}: ${label(e)} em vez de ${label(old)}`);
      }
    }
    report(!diffs.length, `antes da virada: dia, música, "#número" e nextDayIn iguais ao código atual (de ${addDays(opts.deploy, -1)} a ${addDays(c.start, -1)})`, diffs);
  }

  // 2. Relogio, da vespera do deploy ate 400 dias depois da virada.
  {
    const r = checkClock(c.start, deployNow - DAY_MS, Date.parse(`${addDays(c.start, 400)}T00:00:00Z`));
    report(!r.errors.length, `relógio: ${r.changes} viradas de dia em ${r.samples} amostras; datas seguidas, 00h UTC antes, 00h de Brasília depois, último dia antigo com 27 h, nextDayIn certo`, r.errors);
    const t = Date.parse(`${c.start}T01:30:00Z`);
    report(c.gameDay(t) === addDays(c.start, -1) && c.secondsToNextDay(t) === 5400,
      `relógio: às 22h30 de Brasília da véspera da virada ainda é ${addDays(c.start, -1)}, com 1h30 para a troca`);
  }

  // 3. Dia a dia por --dias dias, com seeds novos, reloads e restarts.
  {
    let tracks = clone(tracksData);
    const cycleKeys = {};
    recordCycles(c, tracks, cycleKeys);
    let snap = snapshot(c);
    const changed = [];
    const coverage = [];
    const served = [];
    const preview = [];
    const shown = new Map();
    let reseeds = 0;
    let restarts = 0;
    let goneServed = 0;
    for (let i = 0; i <= opts.dias; i++) {
      const hour = (i * 7) % 24;
      const t = Date.parse(`${addDays(opts.deploy, i)}T${String(hour).padStart(2, '0')}:17:00Z`);
      // O dia 2 cai antes da virada (deploy com folga): seed novo e restart ali tambem.
      if (i === 2 || i % 97 === 50) {
        tracks = reseed(tracks, i);
        reseeds++;
      }
      if (i === 3 || i % 61 === 30) {
        c = new Calendar({ file, start: opts.virada, log: quietLog });
        restarts++;
      }
      if (!c.sync(tracks, t)) changed.push(`dia ${i}: não gravou`);
      recordCycles(c, tracks, cycleKeys);

      const now = snapshot(c);
      for (const [k, v] of snap) if (now.get(k) !== v) changed.push(`${k.split('|')[0]} ${k.split('|')[1]} mudou`);
      snap = now;

      const today = c.gameDay(t);
      for (const m of modes) {
        const list = c.data.modes.get(m);
        if (!list || list[list.length - 1].day < addDays(today, 365)) coverage.push(`${m} em ${today}: só até ${list?.[list.length - 1]?.day}`);
        const e = c.entry(m, today, tracks[m].tracks);
        if (!e || !e.title || !e.artist || e.deezerId === undefined) served.push(`${m} ${today}: sem dados`);
        else if (!tracks[m].tracks.some(x => x.deezerId === e.deezerId)) goneServed++;
        const y = addDays(today, -1);
        if (c.previewDay(y, t) !== y || c.previewDay(today, t) !== today || c.previewDay('2000-01-01', t) !== today || c.previewDay(undefined, t) !== today) {
          preview.push(`${today}: dia do preview errado`);
        }
        if (!c.entry(m, y, tracks[m].tracks)) preview.push(`${m} ${y}: ontem sem música`);
        // O que ja apareceu para o jogador (hoje e ontem) nunca muda.
        for (const d of [y, today]) {
          const got = c.entry(m, d, tracks[m].tracks);
          const sig = got ? `${got.deezerId}|${got.number}|${got.title}` : 'nada';
          const key = `${m} ${d}`;
          if (!shown.has(key)) shown.set(key, sig);
          else if (shown.get(key) !== sig) changed.push(`${key}: música servida mudou (${label(got)})`);
        }
      }
    }
    report(!changed.length, `seed, reload e restart: nenhum dia já sorteado mudou (${opts.dias} dias, ${reseeds} seeds novos, ${restarts} restarts)`, changed);
    report(!coverage.length, 'calendário sempre com pelo menos 1 ano sorteado à frente', coverage);
    report(!served.length && goneServed > 0, `música que saiu da lista ainda sai com os dados (${goneServed} dias servidos com música que já não estava na lista)`, served);
    report(!preview.length, '/api/preview aceita hoje e ontem; qualquer outro dia vira hoje', preview);

    const stats = {};
    const p = checkRules(c, tracksData, cycleKeys, stats);
    report(!p.legacy.length, 'dias gravados antes da virada iguais à regra antiga com a lista do deploy', p.legacy);
    report(!p.numbers.length, '"#número" sobe 1 por dia desde o último dia antigo, sem salto na virada', p.numbers);
    report(!p.artist.length, `nenhum artista repete em menos de ${ARTIST_GAP} dias a partir da virada (inclui os dias antigos antes dela)`, p.artist);
    report(!p.song.length, 'nenhuma música (versões contam como uma) repete dentro da mesma volta', p.song);
    report(!p.cycleSet.length, 'cada volta tem o catálogo inteiro do modo naquele momento, uma vez cada', p.cycleSet);
    report(!p.gap.length, 'música que volta na volta seguinte respeita a distância mínima', p.gap);
    printStats(stats, c);
    console.log('');
  }

  // 4. Deploy atrasado: depois da virada configurada, ou entre 00h e 03h UTC dela.
  for (const [name, iso, expected] of [
    ['deploy 3 dias depois da virada', `${addDays(opts.virada, 3)}T15:00:00Z`, addDays(opts.virada, 4)],
    ['deploy às 22h de Brasília da véspera da virada', `${opts.virada}T01:00:00Z`, addDays(opts.virada, 1)],
    ['deploy às 19h de Brasília da véspera da virada', `${addDays(opts.virada, -1)}T22:00:00Z`, opts.virada],
  ]) {
    const f = path.join(tmp, `atrasado-${expected}.json`);
    const now = Date.parse(iso);
    const late = new Calendar({ file: f, start: opts.virada, log: quietLog });
    late.sync(tracksData, now);
    const errors = [];
    if (late.start !== expected) errors.push(`virada ${late.start}, esperado ${expected}`);
    if (late.gameDay(now) !== toDay(now)) errors.push(`dia ${late.gameDay(now)}, o código atual mostrava ${toDay(now)}`);
    for (const m of modes) {
      const e = late.entry(m, toDay(now), tracksData[m].tracks);
      if (e?.deezerId !== legacyEntry(toDay(now), tracksData[m].tracks).deezerId) errors.push(`${m}: música de hoje mudou no deploy`);
    }
    errors.push(...checkClock(late.start, now - DAY_MS, now + 5 * DAY_MS).errors);
    report(!errors.length, `${name}: o dia em andamento não muda e a virada passa para ${expected}`, errors);
  }

  // 5. Arquivo estragado e pasta sem escrita.
  {
    const f = path.join(tmp, 'estragado.json');
    fs.writeFileSync(f, '{"version": 1, "start": ');
    const broken = new Calendar({ file: f, start: opts.virada, log: quietLog });
    const ok = broken.sync(tracksData, deployNow);
    const kept = fs.readdirSync(tmp).some(n => n.startsWith('estragado.json.invalido-'));
    report(ok && kept && cal.parseCalendar(fs.readFileSync(f, 'utf-8')).start === opts.virada,
      'calendar.json estragado: guarda uma cópia e cria de novo');

    const noDir = new Calendar({ file: path.join(tmp, 'nao-existe', 'calendar.json'), start: opts.virada, log: quietLog });
    report(noDir.sync(tracksData, deployNow) === false, 'pasta sem escrita: sync avisa que não gravou (o servidor não sobe)');
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
finish();
