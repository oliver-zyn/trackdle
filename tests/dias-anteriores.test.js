// Dias anteriores: os ultimos 30, por modo, pelo relogio do jogo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { Calendar, addDays } from '../src/calendar.ts';
import { createAudioCache } from '../src/audio.ts';
import { readConfig } from '../src/config.ts';
import { fakeAudio, fakeDeezer, inventedTracks, quietLog, startApp, tempDir } from './helpers.js';

const at = iso => Date.parse(iso);
const DAY_MS = 86400000;
const REFUSED = { error: 'este dia não está disponível.' };
const TODAY = '2030-02-20';
const body = async res => JSON.parse(await res.text());
const ip = value => ({ 'X-Forwarded-For': value });

// Joga o jogo dia a dia (meio-dia UTC) e anota o que o /api/today mostrou em cada um.
async function liveDays({ get, clock, api }, count, mode = 'alfa') {
  const seen = new Map();
  for (let i = 0; i < count; i++) {
    if (i) clock.now += DAY_MS;
    api.syncCalendar();
    const { nextDayIn, ...song } = await body(await get(`/api/today?mode=${mode}`));
    assert.ok(nextDayIn > 0);
    seen.set(song.day, song);
  }
  return seen;
}

test('/api/days: os últimos 30 dias, do mais novo ao mais antigo, sem hoje e sem o nome da música', async t => {
  const app = await startApp(t);
  await liveDays(app, 35);
  const list = await body(await app.get('/api/days?mode=alfa'));
  const today = app.calendar.gameDay(app.clock.now);
  assert.deepEqual(list.map(d => d.day), Array.from({ length: 30 }, (_, i) => addDays(today, -1 - i)));
  for (const item of list) assert.deepEqual(Object.keys(item), ['day', 'dayNumber', 'audio']);
  // Outro modo tem a propria lista; modo desconhecido e recusado como nas outras rotas.
  assert.equal((await body(await app.get('/api/days?mode=beta'))).length, 30);
  for (const query of ['mode=__proto__', 'mode=nao-existe', 'mode=alfa&mode=beta', 'mode[]=alfa']) {
    for (const route of ['/api/days', '/api/days/song', '/api/days/preview']) {
      const res = await app.get(`${route}?${query}&day=${list[0].day}`);
      assert.equal(res.status, 404, `${route}?${query}`);
      assert.deepEqual(await body(res), { error: 'modo não encontrado.' });
    }
  }
});

test('cada dia dá a mesma música e o mesmo "#número" de quando foi o de hoje, mesmo com lista nova no meio', async t => {
  const other = inventedTracks();
  other.alfa.tracks = other.alfa.tracks.slice(7).reverse();
  let next = inventedTracks();
  const app = await startApp(t, { reloadSecret: 'segredo', loadTracks: () => next });
  // 20/02 a 21/03: passa pela virada do calendario (12/03).
  const before = await liveDays(app, 10);
  next = other;
  assert.equal((await app.post('/api/reload', { 'x-reload-secret': 'segredo' })).status, 200);
  app.clock.now += DAY_MS;
  const seen = new Map([...before, ...await liveDays(app, 20)]);
  app.clock.now += DAY_MS;
  assert.equal(seen.size, 30);
  const list = await body(await app.get('/api/days?mode=alfa'));
  assert.equal(list.length, 30);
  for (const { day, dayNumber } of list) {
    app.clock.now += 60000; // sem encostar nos limites por IP
    const { audio, cover, ...song } = await body(await app.get(`/api/days/song?mode=alfa&day=${day}`));
    const { cover: seedCover, ...then } = seen.get(day);
    assert.deepEqual(song, then, day);
    assert.equal(dayNumber, then.dayNumber, day);
    assert.equal(audio, true);
    assert.ok(cover && seedCover);
    const sound = await app.get(`/api/days/preview?mode=alfa&day=${day}`);
    const id = Number(then.deezerUrl.split('/').pop());
    assert.deepEqual(Buffer.from(await sound.arrayBuffer()), fakeAudio(id), day);
  }
});

test('hoje, futuro, fora da janela e o que não é um dia: sempre a mesma recusa, sem ir ao Deezer', async t => {
  const app = await startApp(t);
  await liveDays(app, 32);
  const today = app.calendar.gameDay(app.clock.now);
  // O calendario ja sabe a musica de amanha e a de 31 dias atras.
  for (const n of [1, 0, -31]) assert.ok(app.calendar.entry('alfa', addDays(today, n), []));
  const last = addDays(today, -1);
  const queries = [
    ...[0, 1, 6, 200, -31, -32, -400].map(n => `day=${addDays(today, n)}`),
    '', 'day=', 'day=ontem', 'day=2030-02-30', 'day=0000-00-00', 'day=__proto__', 'day=constructor',
    `day=${last}T00:00:00Z`, `day=%20${last}`, `day=${last}%00`, `day=${last}&day=${last}`, `day[]=${last}`, `day[x]=${last}`, 'day[__proto__]=x',
  ];
  const calls = app.deezer.calls.length;
  for (const route of ['song', 'preview']) {
    for (const query of queries) {
      const res = await app.get(`/api/days/${route}?mode=alfa&${query}`);
      assert.equal(res.status, 404, `${route} ${query}`);
      assert.deepEqual(await body(res), REFUSED, `${route} ${query}`);
    }
    assert.equal((await app.get(`/api/days/${route}?mode=alfa&day=${addDays(today, -30)}`)).status, 200);
  }
  assert.equal(app.deezer.calls.length, calls + 2);
});

test('dia que não está gravado, ou de antes do ARCHIVE_START, não aparece', async t => {
  // Criado em 20/02, o calendario gravou desde 10/02, com a lista daquele momento.
  const app = await startApp(t, { archiveStart: TODAY, now: at('2030-02-23T12:00:00Z') });
  const days = async () => (await body(await app.get('/api/days?mode=alfa'))).map(d => d.day);
  assert.deepEqual(await days(), ['2030-02-22', '2030-02-21', TODAY]);
  assert.ok(app.calendar.entry('alfa', '2030-02-19', []));
  assert.deepEqual(await body(await app.get('/api/days/song?mode=alfa&day=2030-02-19')), REFUSED);

  // Sem o ARCHIVE_START no meio, a regra antiga refeita com a lista de agora tambem nao vale.
  const old = await startApp(t, { now: at('2030-02-23T12:00:00Z') });
  assert.ok(old.calendar.entry('alfa', '2030-02-01', old.tracks.alfa.tracks));
  assert.deepEqual((await body(await old.get('/api/days?mode=alfa'))).at(-1).day, '2030-02-10');
  assert.deepEqual(await body(await old.get('/api/days/song?mode=alfa&day=2030-02-01')), REFUSED);
});

test('ARCHIVE_START: 20/12/2026 por padrão, o do ambiente quando existe, e data inválida é erro', t => {
  assert.equal(readConfig({}).archiveStart, '2026-12-20');
  assert.equal(readConfig({ ARCHIVE_START: '2027-02-01' }).archiveStart, '2027-02-01');
  const file = path.join(tempDir(t), 'calendar.json');
  assert.throws(() => new Calendar({ file, start: '2027-01-12', archiveStart: '2027-02-30', log: quietLog }), /primeiro dia anterior/);
});

test('na virada de 11 para 12/01/2027 e no dia de 27 h, a janela anda um dia por vez', t => {
  const calendar = new Calendar({ file: path.join(tempDir(t), 'calendar.json'), start: '2027-01-12', log: quietLog });
  const { alfa } = inventedTracks();
  const tracks = { alfa };
  const numbers = new Map();
  let today = null;
  const HOUR = 3600000;
  // De meia em meia hora perto da virada; de 3 em 3 horas nos outros dias.
  const near = time => time >= at('2027-01-10T12:00:00Z') && time < at('2027-01-13T12:00:00Z');
  for (let time = at('2026-12-20T15:00:00Z'); time < at('2027-02-20T00:00:00Z'); time += near(time) ? HOUR / 2 : 3 * HOUR) {
    calendar.sync(tracks, time);
    const day = calendar.gameDay(time);
    const list = calendar.pastEntries('alfa', time);
    if (day !== today) {
      if (today) assert.equal(day, addDays(today, 1));
      today = day;
      numbers.set(day, calendar.entry('alfa', day, []).number);
    }
    // Todos os dias jogados desde 20/12, ate 30, sem buraco e com o numero da epoca.
    const played = [...numbers].slice(0, -1).reverse().slice(0, 30);
    assert.deepEqual(list.map(e => [e.day, e.number]), played, new Date(time).toISOString());
  }
  assert.equal(numbers.size, 62);
  assert.equal(numbers.get('2027-01-12'), numbers.get('2027-01-11') + 1);
  // 02h de 12/01 em UTC ainda e o dia 11: ele so entra na lista as 03h.
  assert.equal(calendar.pastEntry('alfa', '2027-01-11', at('2027-01-12T02:59:59Z')), null);
  assert.equal(calendar.pastEntry('alfa', '2027-01-11', at('2027-01-12T03:00:00Z'))?.day, '2027-01-11');
});

test('faixa sem áudio: o dia aparece como indisponível, e os outros continuam', async t => {
  const silent = new Set();
  const gone = new Set();
  const app = await startApp(t, { deezer: fakeDeezer({ silent, gone }), now: at('2030-02-25T12:00:00Z') });
  silent.add(app.calendar.entry('alfa', '2030-02-24', []).deezerId);
  gone.add(app.calendar.entry('alfa', '2030-02-23', []).deezerId);
  const missing = async () => (await body(await app.get('/api/days?mode=alfa'))).filter(d => !d.audio).map(d => d.day);
  // A lista nao pergunta nada ao Deezer; so quem abre o dia descobre.
  assert.deepEqual(await missing(), []);
  assert.equal(app.deezer.calls.length, 0);
  for (const day of ['2030-02-24', '2030-02-23']) {
    const res = await app.get(`/api/days/song?mode=alfa&day=${day}`);
    assert.deepEqual([res.status, (await body(res)).audio], [200, false], day);
  }
  assert.equal((await body(await app.get('/api/days/song?mode=alfa&day=2030-02-22'))).audio, true);
  assert.deepEqual(await missing(), ['2030-02-24', '2030-02-23']);
  // Ja se sabe: nao pergunta de novo durante 1 hora.
  const calls = app.deezer.calls.length;
  assert.equal((await app.get('/api/days/preview?mode=alfa&day=2030-02-24')).status, 502);
  assert.equal((await body(await app.get('/api/days/song?mode=alfa&day=2030-02-24'))).audio, false);
  assert.equal(app.deezer.calls.length, calls);
  silent.clear();
  app.clock.now += 3600000;
  assert.equal((await body(await app.get('/api/days/song?mode=alfa&day=2030-02-24'))).audio, true);
  assert.deepEqual(await missing(), []);
});

test('faixa sem áudio na API, mas com o link do seed ainda valendo: o dia continua disponível', async t => {
  const deezer = fakeDeezer();
  const answer = deezer.fetch;
  deezer.fetch = async url => (String(url).includes('/track/') ? new Response('{"preview": ""}') : answer(url));
  const app = await startApp(t, { deezer });
  assert.equal((await body(await app.get('/api/days/song?mode=alfa&day=2030-02-18'))).audio, true);
});

test('/api/reload também descarta o áudio e os avisos dos dias anteriores', async t => {
  const silent = new Set();
  const app = await startApp(t, { deezer: fakeDeezer({ silent }), reloadSecret: 'segredo' });
  silent.add(app.calendar.entry('alfa', '2030-02-17', []).deezerId);
  const open = async day => (await body(await app.get(`/api/days/song?mode=alfa&day=${day}`))).audio;
  assert.deepEqual([await open('2030-02-18'), await open('2030-02-17')], [true, false]);
  silent.clear();
  const calls = app.deezer.calls.length;
  await app.post('/api/reload', { 'x-reload-secret': 'segredo' });
  assert.deepEqual([await open('2030-02-18'), await open('2030-02-17')], [true, true]);
  assert.equal(app.deezer.calls.length, calls + 4); // /track/<id> e o mp3 de cada dia
});

test('Deezer fora do ar não marca o dia como indisponível', async t => {
  const deezer = fakeDeezer({ fail: ['deezer.com', 'cdn.teste.invalid'] });
  const app = await startApp(t, { deezer });
  const song = await body(await app.get('/api/days/song?mode=alfa&day=2030-02-18'));
  assert.equal(song.audio, true);
  assert.equal((await app.get('/api/days/preview?mode=alfa&day=2030-02-18')).status, 502);
  deezer.recover();
  assert.equal((await app.get('/api/days/preview?mode=alfa&day=2030-02-18')).status, 200);
});

test('a faixa sumiu, mas a busca pela mesma música falhou: ainda não é indisponível', async t => {
  const gone = new Set();
  const app = await startApp(t, { deezer: fakeDeezer({ gone, fail: ['/search/track'] }) });
  gone.add(app.calendar.entry('alfa', '2030-02-18', []).deezerId);
  assert.equal((await body(await app.get('/api/days/song?mode=alfa&day=2030-02-18'))).audio, true);
  app.deezer.recover();
  assert.equal((await body(await app.get('/api/days/song?mode=alfa&day=2030-02-18'))).audio, false);
});

test('limites: quem joga vários dias não gasta o da música de hoje, e um IP não barra os outros', async t => {
  const app = await startApp(t, { trustProxy: 1, now: at('2030-03-08T12:00:00Z') });
  const days = (await body(await app.get('/api/days?mode=alfa'))).map(d => d.day);
  assert.ok(days.length >= 25);
  const open = async (day, from) => {
    const res = await app.get(`/api/days/preview?mode=alfa&day=${day}`, ip(from));
    await res.arrayBuffer();
    return res.status;
  };
  // Rajada: 5 dias novos; o resto espera. Dois minutos seguidos no mesmo ritmo, idem.
  const burst = [];
  for (const day of days.slice(0, 12)) burst.push(await open(day, '203.0.113.9'));
  assert.deepEqual(burst, [...Array(5).fill(200), ...Array(7).fill(429)]);
  // Os outros seguem jogando os dias anteriores, e ele continua com a musica de hoje.
  for (const [i, day] of days.slice(5, 10).entries()) assert.equal(await open(day, `203.0.113.${20 + i}`), 200);
  for (const mode of ['alfa', 'beta']) {
    assert.equal((await app.get(`/api/preview?mode=${mode}`, ip('203.0.113.9'))).status, 200);
  }
  // Dia ja guardado nao conta.
  for (let i = 0; i < 50; i++) assert.equal(await open(days[i % 10], '203.0.113.9'), 200);
  // No minuto, 20 dias novos por IP, mesmo sem rajada.
  const slow = [];
  for (const day of days.slice(0, 25)) {
    app.clock.now += 1500;
    const res = await app.get(`/api/days/preview?mode=beta&day=${day}`, ip('203.0.113.50'));
    await res.arrayBuffer();
    slow.push(res.status);
  }
  assert.deepEqual(slow, [...Array(20).fill(200), ...Array(5).fill(429)]);
});

test('limites: muitos IPs juntos deixam cota do Deezer para a música de hoje', async t => {
  const app = await startApp(t, { trustProxy: 1, now: at('2030-03-08T12:00:00Z') });
  const days = (await body(await app.get('/api/days?mode=alfa'))).map(d => d.day);
  const status = [];
  for (const [i, day] of days.entries()) {
    const res = await app.get(`/api/days/preview?mode=alfa&day=${day}`, ip(`198.51.100.${i + 1}`));
    await res.arrayBuffer();
    status.push(res.status);
  }
  assert.equal(status.filter(s => s === 200).length, 15);
  assert.ok(app.deezer.calls.filter(c => c.includes('api.deezer.com')).length <= 30);
  assert.equal((await app.get('/api/preview?mode=alfa', ip('198.51.100.1'))).status, 200);
});

test('cache: tem teto em bytes, e sai o áudio há mais tempo sem uso', () => {
  const cache = createAudioCache(100);
  cache.set('a', Buffer.alloc(40));
  cache.set('b', Buffer.alloc(40));
  assert.equal(cache.get('a')?.length, 40);
  cache.set('c', Buffer.alloc(40));
  assert.deepEqual(['a', 'b', 'c'].map(k => Boolean(cache.get(k))), [true, false, true]);
  assert.equal(cache.bytes(), 80);
  // O mesmo audio de novo nao soma duas vezes; um maior que o teto nao entra nem tira os outros.
  cache.set('a', Buffer.alloc(50));
  cache.set('d', Buffer.alloc(101));
  assert.deepEqual([cache.bytes(), cache.get('d')], [90, undefined]);
  cache.clear();
  assert.deepEqual([cache.bytes(), cache.get('a')], [0, undefined]);
});

test('cache: jogar todos os dias anteriores não tira o áudio de hoje nem o de ontem', async t => {
  const deezer = fakeDeezer({ audioSize: 1024 * 1024 });
  const app = await startApp(t, { deezer, now: at('2030-03-08T12:00:00Z') });
  const fetchAudio = async p => { const res = await app.get(p); await res.arrayBuffer(); return res.status; };
  const today = ['/api/preview?mode=alfa', '/api/preview?mode=alfa&day=2030-03-07'];
  for (const p of today) assert.equal(await fetchAudio(p), 200);
  for (const mode of ['alfa', 'beta']) {
    for (const { day } of await body(await app.get(`/api/days?mode=${mode}`))) {
      app.clock.now += 5000;
      assert.equal(await fetchAudio(`/api/days/preview?mode=${mode}&day=${day}`), 200, `${mode} ${day}`);
    }
  }
  const calls = deezer.calls.length;
  for (const p of [...today, '/api/days/preview?mode=alfa&day=2030-03-07']) assert.equal(await fetchAudio(p), 200);
  assert.equal(deezer.calls.length, calls);
  // O primeiro dia pedido ja saiu do teto de 24 MB e volta a ser baixado.
  await fetchAudio('/api/days/preview?mode=alfa&day=2030-03-06');
  assert.ok(deezer.calls.length > calls);
});
