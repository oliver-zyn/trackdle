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

test('/api/preview: áudio de hoje e de ontem; outro dia é recusado, e o que não é um dia vira hoje', async t => {
  const { get, clock, calendar, deezer } = await startApp(t);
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

  // Pagina aberta ha dois dias: a musica de hoje nao e a que ela esta adivinhando.
  const calls = deezer.calls.length;
  for (const day of ['2030-02-18', '2030-02-21', '2029-12-31']) {
    res = await get(`/api/preview?mode=alfa&day=${day}`);
    assert.equal(res.status, 404, `day=${day}`);
    assert.deepEqual(await res.json(), { error: 'o áudio deste dia não está mais disponível. recarregue a página.' });
  }
  assert.equal(deezer.calls.length, calls);

  for (const day of ['', 'ontem', '2030-02-30', '2030-02-19&day=2030-02-20']) {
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

test('/api/preview: depois de uma falha, pede um link novo em vez de repetir o vencido', async t => {
  const deezer = fakeDeezer({ fail: ['cdn.teste.invalid'] });
  const { get } = await startApp(t, { deezer });
  assert.equal((await get('/api/preview?mode=alfa')).status, 502);
  deezer.recover();
  assert.equal((await get('/api/preview?mode=alfa')).status, 200);
  assert.equal(deezer.calls.filter(c => c.includes('/track/')).length, 2);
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

// Pede como se viesse de cada endereco (o proxy da frente escreve o X-Forwarded-For).
const statuses = async (get, path, ips) => {
  const count = {};
  for (const [i, ip] of ips.entries()) {
    const res = await get(path(i), { 'X-Forwarded-For': ip });
    await res.arrayBuffer();
    count[res.status] = (count[res.status] || 0) + 1;
  }
  return count;
};
const repeat = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

test('/api/search: 60 buscas novas por minuto por IP, depois 429', async t => {
  const { get, clock } = await startApp(t);
  for (let i = 0; i < 60; i++) assert.equal((await get(`/api/search?q=nova${i}`)).status, 200);
  const blocked = await get('/api/search?q=outra');
  assert.equal(blocked.status, 429);
  assert.deepEqual(await blocked.json(), { error: 'muitas requisições. tente novamente em breve.' });
  // Texto curto e busca ja guardada nao vao ao Deezer: seguem valendo.
  for (const q of ['a', 'nova0', 'NOVA59']) assert.equal((await get(`/api/search?q=${q}`)).status, 200, q);
  clock.now += 60000;
  assert.equal((await get('/api/search?q=outra')).status, 200);
});

test('/api/search: busca repetida não gasta o limite de quem divide o IP', async t => {
  const { get } = await startApp(t);
  // 40 jogadores no mesmo IP, cada um com as mesmas 5 buscas.
  for (let i = 0; i < 200; i++) assert.equal((await get(`/api/search?q=musica${i % 5}`)).status, 200);
});

test('/api/search: o limite conta a rede /64 do IPv6 como um só', async t => {
  const { get } = await startApp(t, { trustProxy: 1 });
  const same = repeat(70, i => `2001:db8:1:1::${(i + 1).toString(16)}`);
  assert.deepEqual(await statuses(get, i => `/api/search?q=casa${i}`, same), { 200: 60, 429: 10 });
  // Outra rede e outros IPv4 nao sao afetados.
  const others = repeat(70, i => (i % 2 ? `2001:db8:1:${(i + 2).toString(16)}::1` : `203.0.113.${i + 1}`));
  assert.deepEqual(await statuses(get, i => `/api/search?q=rua${i}`, others), { 200: 70 });
});

test('/api/search: texto com mais de 100 letras é recusado sem ir ao Deezer', async t => {
  const { get, deezer } = await startApp(t);
  assert.equal((await get(`/api/search?q=%20${'a'.repeat(100)}%20`)).status, 200);
  assert.equal(deezer.calls.length, 1);
  for (const n of [101, 14000]) {
    const res = await get(`/api/search?q=${'b'.repeat(n)}`);
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: 'busca longa demais. use até 100 letras.' });
  }
  assert.equal(deezer.calls.length, 1);
});

test('/api/preview: pedidos juntos dividem um download só', async t => {
  const deezer = fakeDeezer();
  const answer = deezer.fetch;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let waiting = 0;
  deezer.fetch = async url => {
    waiting++;
    await gate;
    return answer(url);
  };
  const { get, calendar } = await startApp(t, { deezer });
  const today = fakeAudio(calendar.entry('alfa', '2030-02-20', []).deezerId);
  const yesterday = fakeAudio(calendar.entry('alfa', '2030-02-19', []).deezerId);
  const all = repeat(80, i => get(`/api/preview?mode=alfa&day=2030-02-${i % 2 ? 19 : 20}`, i % 4 ? {} : { Range: 'bytes=0-9' }));
  while (!waiting) await new Promise(resolve => setTimeout(resolve, 5));
  await new Promise(resolve => setTimeout(resolve, 150)); // os 80 ja chegaram
  release();
  for (const [i, res] of (await Promise.all(all)).entries()) {
    assert.equal(res.status, i % 4 ? 200 : 206);
    assert.deepEqual(await audioOf(res), (i % 2 ? yesterday : today).subarray(0, i % 4 ? 1000 : 10));
  }
  assert.equal(deezer.calls.length, 4); // /track/<id> e o mp3 de cada dia
});

test('/api/preview: com o Deezer fora do ar, um IP só dispara 20 downloads por minuto', async t => {
  const deezer = fakeDeezer({ fail: ['deezer.com', 'cdn.teste.invalid'] });
  const { get, clock } = await startApp(t, { deezer, trustProxy: 1 });
  const one = repeat(200, () => '203.0.113.9');
  assert.deepEqual(await statuses(get, () => '/api/preview?mode=alfa', one), { 502: 20, 429: 180 });
  assert.equal(deezer.calls.length, 60);

  // O Deezer volta: outro jogador baixa o audio, e ele passa a valer ate para o IP no limite.
  deezer.recover();
  assert.deepEqual(await statuses(get, () => '/api/preview?mode=alfa', ['203.0.113.9', '203.0.113.10', '203.0.113.9']), { 429: 1, 200: 2 });
  clock.now += 60000;
  assert.deepEqual(await statuses(get, () => '/api/preview?mode=beta', ['203.0.113.9']), { 200: 1 });
});

test('/api/preview: muita gente no mesmo IP joga todos os modos sem ser barrada', async t => {
  const { get } = await startApp(t, { trustProxy: 1 });
  const crowd = repeat(600, () => '203.0.113.9');
  assert.deepEqual(await statuses(get, i => `/api/preview?mode=${i % 2 ? 'alfa' : 'beta'}&day=2030-02-${i % 3 ? 20 : 19}`, crowd), { 200: 600 });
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
