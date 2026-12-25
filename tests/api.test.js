import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, fakeDeezer, fakeAudio, inventedTracks } from './helpers.js';

const AUDIO_ERROR = 'não foi possível carregar o áudio do deezer. tente novamente em instantes.';
const SEARCH_ERROR = 'busca indisponível: o deezer não respondeu. tente novamente em instantes.';
const at = iso => Date.parse(iso);

// Lista inventada com um modo sem musicas (nao aparece e da 404).
function tracksWithEmptyMode() {
  return { ...inventedTracks(), vazio: { name: 'Vazio', description: 'sem músicas', tracks: [] } };
}

async function audioOf(res) {
  return Buffer.from(await res.arrayBuffer());
}

test('os testes não saem para a internet', async () => {
  await assert.rejects(fetch('https://api.deezer.com/track/1'), /rede bloqueada/);
});

test('/api/modes: só modos com músicas, na ordem do arquivo', async t => {
  const { get } = await startApp(t, { tracks: tracksWithEmptyMode() });
  const res = await get('/api/modes');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [
    { id: 'alfa', name: 'Modo Alfa', description: 'lista inventada para os testes', count: 123 },
    { id: 'beta', name: 'Modo Beta', description: 'outra lista inventada', count: 50 },
  ]);
});

test('/api/modes: nome e descrição de um modo conhecido vêm do src/categories.ts', async t => {
  const tracks = { br: { name: 'Nome velho', description: 'descricao velha', tracks: inventedTracks().beta.tracks }, ...inventedTracks() };
  const { get } = await startApp(t, { tracks });
  const [br, alfa] = await (await get('/api/modes')).json();
  assert.deepEqual(br, { id: 'br', name: 'Brasil', description: 'o melhor da música brasileira', count: 50 });
  assert.equal(alfa.description, 'lista inventada para os testes');
});

test('cabeçalhos de segurança e sem x-powered-by; o jogo é servido em /', async t => {
  const { get } = await startApp(t);
  for (const p of ['/', '/api/modes']) {
    const res = await get(p);
    assert.equal(res.status, 200, p);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(res.headers.get('x-powered-by'), null);
  }
  assert.match((await get('/')).headers.get('content-type'), /text\/html/);
});

test('/api/today: música do calendário, dia e nextDayIn do relógio do jogo', async t => {
  const { get, clock, calendar, api } = await startApp(t);
  // Antes da virada (2030-03-12): dia UTC.
  clock.now = at('2030-02-20T23:30:00Z');
  let body = await (await get('/api/today?mode=alfa')).json();
  let entry = calendar.entry('alfa', '2030-02-20', []);
  assert.deepEqual(body, {
    title: entry.title,
    artist: entry.artist,
    album: entry.album,
    cover: entry.cover,
    mode: 'alfa',
    day: '2030-02-20',
    nextDayIn: 30 * 60,
    dayNumber: entry.number,
    deezerUrl: `https://www.deezer.com/track/${entry.deezerId}`,
  });

  // Depois da virada: 01h UTC ainda e o dia anterior em Brasilia. O sync e o
  // que o app roda de hora em hora (sorteia os blocos que faltam).
  clock.now = at('2030-03-15T01:00:00Z');
  assert.ok(api.syncCalendar());
  body = await (await get('/api/today?mode=beta')).json();
  entry = calendar.entry('beta', '2030-03-14', []);
  assert.equal(body.day, '2030-03-14');
  assert.equal(body.nextDayIn, 2 * 3600);
  assert.equal(body.title, entry.title);
  assert.equal(body.dayNumber, entry.number);
});

test('/api/today: faixa sem id do Deezer vem sem link', async t => {
  const tracks = inventedTracks();
  for (const track of tracks.alfa.tracks) track.deezerId = null;
  const { get } = await startApp(t, { tracks });
  assert.equal((await (await get('/api/today?mode=alfa')).json()).deezerUrl, null);
});

test('modo inválido é recusado com 404, sem mexer no protótipo', async t => {
  const { get } = await startApp(t, { tracks: tracksWithEmptyMode() });
  const modes = ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'vazio', 'nao-existe'];
  for (const route of ['/api/today', '/api/preview']) {
    for (const mode of modes) {
      const res = await get(`${route}?mode=${encodeURIComponent(mode)}`);
      assert.equal(res.status, 404, `${route} ${mode}`);
      assert.deepEqual(await res.json(), { error: 'modo não encontrado.' });
    }
    for (const query of ['mode=alfa&mode=beta', 'mode[]=alfa', 'mode[x]=alfa', 'mode[__proto__]=alfa']) {
      assert.equal((await get(`${route}?${query}`)).status, 404, `${route}?${query}`);
    }
  }
  // Sem modo, vale "popular", que a lista inventada nao tem.
  assert.equal((await get('/api/today')).status, 404);
  assert.equal(({}).tracks, undefined);
  assert.equal(Object.getPrototypeOf({}), Object.prototype);
});

// Express 4 -> 5: a query segue lida como antes (qs). Com o parser simples do
// Express 5, "mode[]=beta" seria ignorado e a resposta viria do modo "popular".
test('query com colchetes continua recusada mesmo com o modo popular na lista', async t => {
  const tracks = { popular: inventedTracks().alfa, ...inventedTracks() };
  const { get } = await startApp(t, { tracks });
  assert.equal((await get('/api/today')).status, 200);
  for (const route of ['/api/today', '/api/preview']) {
    for (const query of ['mode[]=beta', 'mode[x]=beta', 'day[]=2030-02-19&mode[]=beta']) {
      const res = await get(`${route}?${query}`);
      assert.equal(res.status, 404, `${route}?${query}`);
      assert.deepEqual(await res.json(), { error: 'modo não encontrado.' });
    }
  }
});

test('/api/preview: áudio de hoje e de ontem; outro dia vira hoje', async t => {
  const { get, clock, calendar } = await startApp(t);
  clock.now = at('2030-02-20T15:00:00Z');
  const today = calendar.entry('alfa', '2030-02-20', []);
  const yesterday = calendar.entry('alfa', '2030-02-19', []);
  assert.notEqual(today.deezerId, yesterday.deezerId);

  let res = await get('/api/preview?mode=alfa');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/mpeg');
  assert.equal(res.headers.get('accept-ranges'), 'bytes');
  assert.equal(res.headers.get('cache-control'), `public, max-age=${9 * 3600}`);
  assert.deepEqual(await audioOf(res), fakeAudio(today.deezerId));

  res = await get('/api/preview?mode=alfa&day=2030-02-19');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=3600');
  assert.deepEqual(await audioOf(res), fakeAudio(yesterday.deezerId));

  for (const day of ['2030-02-18', '2030-02-21', 'ontem', '2030-02-19&day=2030-02-20']) {
    res = await get(`/api/preview?mode=alfa&day=${day}`);
    assert.deepEqual(await audioOf(res), fakeAudio(today.deezerId), `day=${day}`);
  }
});

test('/api/preview: Range com 206 e 416', async t => {
  const { get, clock, calendar } = await startApp(t);
  clock.now = at('2030-02-20T15:00:00Z');
  const full = fakeAudio(calendar.entry('alfa', '2030-02-20', []).deezerId);

  let res = await get('/api/preview?mode=alfa', { Range: 'bytes=0-99' });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-range'), 'bytes 0-99/1000');
  assert.deepEqual(await audioOf(res), full.subarray(0, 100));

  res = await get('/api/preview?mode=alfa', { Range: 'bytes=900-' });
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('content-range'), 'bytes 900-999/1000');
  assert.deepEqual(await audioOf(res), full.subarray(900));

  res = await get('/api/preview?mode=alfa', { Range: 'bytes=5000-6000' });
  assert.equal(res.status, 416);
  assert.equal(res.headers.get('content-range'), 'bytes */1000');

  // Mais de um trecho: manda o arquivo inteiro.
  res = await get('/api/preview?mode=alfa', { Range: 'bytes=0-1,5-6' });
  assert.equal(res.status, 200);
  assert.deepEqual(await audioOf(res), full);
});

test('erro inesperado numa rota async vai ao tratador (500) e o servidor segue no ar', async t => {
  // Como na imagem (NODE_ENV=production): o tratador padrao nao mostra a pilha.
  const env = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  let started;
  try {
    started = await startApp(t);
  } finally {
    if (env === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = env;
  }
  const { get, clock, calendar } = started;
  clock.now = at('2030-02-20T15:00:00Z');
  const entry = calendar.entry;
  calendar.entry = () => {
    throw new Error('falha simulada no calendario');
  };
  const original = console.error;
  console.error = () => {}; // o tratador padrao escreve a pilha no console
  try {
    for (const p of ['/api/preview?mode=alfa', '/api/today?mode=alfa']) {
      const res = await get(p);
      assert.equal(res.status, 500, p);
      assert.doesNotMatch(await res.text(), /falha simulada no calendario/);
    }
  } finally {
    console.error = original;
    calendar.entry = entry;
  }
  assert.equal((await get('/api/preview?mode=alfa')).status, 200);
});

test('/api/preview: guarda o áudio do dia e pede link novo ao Deezer só uma vez', async t => {
  const deezer = fakeDeezer();
  const { get, clock } = await startApp(t, { deezer });
  clock.now = at('2030-02-20T15:00:00Z');
  await (await get('/api/preview?mode=alfa')).arrayBuffer();
  const calls = deezer.calls.length;
  assert.equal(calls, 2); // /track/<id> e o mp3
  await (await get('/api/preview?mode=alfa')).arrayBuffer();
  await (await get('/api/preview?mode=alfa', { Range: 'bytes=0-9' })).arrayBuffer();
  assert.equal(deezer.calls.length, calls);
});

test('/api/preview: sem link na faixa, procura a mesma música e o mesmo artista', async t => {
  let wanted;
  const deezer = fakeDeezer({
    fail: ['/track/'],
    search: () => ({
      data: [
        { title: wanted.title, artist: { name: 'Outro Artista' }, preview: 'https://cdn.teste.invalid/novo-1.mp3' },
        { title: `${wanted.title} (Ao Vivo)`, artist: { name: wanted.artist }, preview: 'https://cdn.teste.invalid/novo-2.mp3' },
      ],
    }),
  });
  const { get, clock, calendar } = await startApp(t, { deezer });
  clock.now = at('2030-02-20T15:00:00Z');
  wanted = calendar.entry('alfa', '2030-02-20', []);
  const res = await get('/api/preview?mode=alfa');
  assert.equal(res.status, 200);
  assert.deepEqual(await audioOf(res), fakeAudio(2));
});

test('/api/preview: 502 quando o áudio do Deezer falha', async t => {
  const { get, clock } = await startApp(t, { deezer: fakeDeezer({ fail: ['cdn.teste.invalid'] }) });
  clock.now = at('2030-02-20T15:00:00Z');
  const res = await get('/api/preview?mode=alfa');
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: AUDIO_ERROR });
});

test('/api/search: junta cópias e versões, até 5, na ordem do Deezer', async t => {
  const deezer = fakeDeezer({
    search: () => ({
      data: [
        { title: 'Tempo Perdido', artist: { name: 'Banda A' } },
        { title: 'Tempo Perdido', artist: { name: 'Banda A' } },
        { title: 'Tempo Perdido (Ao Vivo)', artist: { name: 'Banda A' } },
        { title: 'Tempo Perdido - Remastered', artist: { name: 'BANDA A' } },
        { title: 'Tempo Perdido', artist: { name: 'Cantora B' } },
        { title: 'Tempo', artist: { name: 'Banda C' } },
        { title: '', artist: { name: 'Sem Título' } },
        { title: 'Tempo Bom', artist: { name: 'Banda D' } },
        { title: 'Tempo Bom feat. E', artist: { name: 'Banda D' } },
        { title: 'Tempos Modernos', artist: { name: 'Banda F' } },
        { title: 'Tempo Rei', artist: { name: 'Banda G' } },
      ],
    }),
  });
  const { get } = await startApp(t, { deezer });
  const res = await get('/api/search?q=Tempo');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), [
    { title: 'Tempo Perdido', artist: 'Banda A' },
    { title: 'Tempo Perdido', artist: 'Cantora B' },
    { title: 'Tempo', artist: 'Banda C' },
    { title: 'Tempo Bom', artist: 'Banda D' },
    { title: 'Tempos Modernos', artist: 'Banda F' },
  ]);
  const searchCall = deezer.calls.find(c => c.includes('/search/track'));
  assert.match(searchCall, /[?&]q=tempo&limit=25$/);

  // Mesma busca em seguida: vem do cache, sem chamar o Deezer.
  const calls = deezer.calls.length;
  await (await get('/api/search?q=%20TEMPO%20')).json();
  assert.equal(deezer.calls.length, calls);
});

test('/api/search: texto curto, lista ou objeto no q dão lista vazia', async t => {
  const deezer = fakeDeezer();
  const { get } = await startApp(t, { deezer });
  for (const query of ['', 'q=', 'q=a', 'q=%20a%20', 'q=ab&q=cd', 'q[x]=abc']) {
    const res = await get(`/api/search?${query}`);
    assert.equal(res.status, 200, query);
    assert.deepEqual(await res.json(), [], query);
  }
  assert.equal(deezer.calls.length, 0);
});

test('/api/search: 502 quando o Deezer falha', async t => {
  const { get } = await startApp(t, { deezer: fakeDeezer({ fail: ['/search/track'] }) });
  const res = await get('/api/search?q=tempo');
  assert.equal(res.status, 502);
  assert.deepEqual(await res.json(), { error: SEARCH_ERROR });
});

test('/api/search: 60 por minuto por IP, depois 429', async t => {
  const { get, clock } = await startApp(t);
  for (let i = 0; i < 60; i++) assert.equal((await get('/api/search?q=a')).status, 200);
  const blocked = await get('/api/search?q=a');
  assert.equal(blocked.status, 429);
  assert.deepEqual(await blocked.json(), { error: 'muitas requisições. tente novamente em breve.' });
  clock.now += 60000;
  assert.equal((await get('/api/search?q=a')).status, 200);
});

test('/api/reload: exige o segredo, relê a lista e responde 500 se falhar', async t => {
  const reloaded = { ...inventedTracks(), gama: { name: 'Modo Gama', description: 'nova', tracks: inventedTracks().beta.tracks } };
  let next = reloaded;
  const deezer = fakeDeezer();
  const { post, get, calendar } = await startApp(t, {
    deezer,
    reloadSecret: 'segredo-de-teste',
    loadTracks: () => {
      if (next instanceof Error) throw next;
      return next;
    },
  });
  // Audio de hoje guardado antes do reload (link novo do Deezer e o mp3).
  await (await get('/api/preview?mode=alfa')).arrayBuffer();
  assert.equal(deezer.calls.length, 2);
  for (const headers of [{}, { 'x-reload-secret': 'errado' }, { 'x-reload-secret': '' }]) {
    const res = await post('/api/reload', headers);
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'não autorizado.' });
  }
  let res = await post('/api/reload', { 'x-reload-secret': 'segredo-de-teste' });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.deepEqual((await (await get('/api/modes')).json()).map(m => m.id), ['alfa', 'beta', 'gama']);
  assert.equal((await get('/api/today?mode=gama')).status, 200);
  // O reload grava o modo novo no calendario (sem cair na regra antiga) e o
  // /api/preview usa a lista nova.
  const gama = calendar.entry('gama', '2030-02-20', []);
  assert.ok(gama, 'reload sem o modo novo no calendário');
  res = await get('/api/preview?mode=gama');
  assert.equal(res.status, 200);
  assert.deepEqual(await audioOf(res), fakeAudio(gama.deezerId));
  // O audio e o link guardados antes do reload foram descartados: pede os dois de novo.
  const calls = deezer.calls.length;
  await (await get('/api/preview?mode=alfa')).arrayBuffer();
  assert.equal(deezer.calls.length, calls + 2);

  next = new Error('tracks.json não encontrado. rode "npm run seed" primeiro.');
  res = await post('/api/reload', { 'x-reload-secret': 'segredo-de-teste' });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: 'tracks.json não encontrado. rode "npm run seed" primeiro.' });
  // A lista anterior continua no ar.
  assert.equal((await get('/api/today?mode=gama')).status, 200);
});

test('manutenção de hora em hora: completa o calendário com a lista do último reload', async t => {
  const reloaded = { ...inventedTracks(), gama: { name: 'Modo Gama', description: 'nova', tracks: inventedTracks().beta.tracks } };
  const { post, get, clock, calendar, timers } = await startApp(t, { reloadSecret: 'segredo-de-teste', loadTracks: () => reloaded });
  // Limite da busca a cada 2 min; calendario e links do Deezer a cada hora.
  assert.deepEqual(timers.map(x => x.ms), [120000, 3600000, 3600000]);
  assert.equal((await post('/api/reload', { 'x-reload-secret': 'segredo-de-teste' })).status, 200);

  // Depois da virada (2030-03-12) ainda sem sorteio: sem a manutencao, a musica
  // do dia ficaria indisponivel.
  clock.now = at('2030-03-20T15:00:00Z');
  assert.equal((await get('/api/today?mode=gama')).status, 503);
  for (const { fn } of timers) fn();
  for (const mode of ['alfa', 'beta', 'gama']) {
    assert.equal((await get(`/api/today?mode=${mode}`)).status, 200, mode);
    assert.ok(calendar.entry(mode, '2030-03-27', []), `${mode} sem os 7 dias à frente`);
  }

  // Um erro no sorteio vai para o log e nao derruba o processo.
  const sync = calendar.sync;
  const original = console.error;
  const logged = [];
  calendar.sync = () => {
    throw new Error('falha simulada no sorteio');
  };
  console.error = msg => logged.push(msg);
  try {
    for (const { fn } of timers) fn();
  } finally {
    console.error = original;
    calendar.sync = sync;
  }
  assert.deepEqual(logged, ['calendário: falha ao completar (falha simulada no sorteio).']);
});

test('/api/reload: sem RELOAD_SECRET configurado, sempre 403', async t => {
  const { post } = await startApp(t, { reloadSecret: '' });
  for (const headers of [{}, { 'x-reload-secret': '' }, { 'x-reload-secret': 'qualquer' }]) {
    assert.equal((await post('/api/reload', headers)).status, 403);
  }
});
