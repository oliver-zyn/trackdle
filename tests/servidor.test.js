// Sobe o server.js de verdade (ponto de entrada) com uma lista inventada numa
// pasta temporaria: confere o que so ele faz (ambiente, carga do tracks.json,
// calendario na subida e ligacao com o app). Nao chama o Deezer.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const { addDays, toDay } = require('../src/calendar');
const { inventedTracks, tempDir } = require('./helpers');

const SERVER = path.join(__dirname, '..', 'server.js');
const realFetch = globalThis.fetch;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    }).on('error', reject);
  });
}

// Roda o server.js e espera ele subir ("Trackdle rodando") ou sair.
function run(t, env) {
  const proc = spawn(process.execPath, [SERVER], { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  proc.stdout.on('data', d => { output += d; });
  proc.stderr.on('data', d => { output += d; });
  const exited = new Promise(resolve => proc.on('exit', code => resolve(code)));
  t.after(() => {
    if (proc.exitCode === null) proc.kill();
    return exited;
  });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`o servidor nao subiu em 15 s:\n${output}`)), 15000);
    proc.stdout.on('data', () => {
      if (output.includes('Trackdle rodando')) {
        clearTimeout(timer);
        resolve();
      }
    });
    exited.then(code => {
      clearTimeout(timer);
      if (!output.includes('Trackdle rodando')) resolve(code);
    });
  });
  return { proc, ready, exited, output: () => output };
}

function baseEnv(dir, port) {
  // Virada daqui a 20 dias: so grava os dias antigos de ontem em diante.
  return {
    PORT: String(port),
    TRACKS_FILE: path.join(dir, 'tracks.json'),
    CALENDAR_FILE: '',
    CALENDAR_START: addDays(toDay(Date.now()), 20),
    RELOAD_SECRET: 'segredo-do-teste',
    TRUST_PROXY: '1',
  };
}

test('server.js: sobe com a lista e o calendário da pasta, e liga o app ao ambiente', async t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'tracks.json'), JSON.stringify(inventedTracks()));
  const port = await freePort();
  const server = run(t, baseEnv(dir, port));
  assert.equal(await server.ready, undefined, server.output());
  const base = `http://127.0.0.1:${port}`;

  assert.match(server.output(), /Musicas carregadas: alfa\(123\), beta\(50\)/);
  assert.ok(fs.existsSync(path.join(dir, 'calendar.json')), 'calendar.json na pasta do TRACKS_FILE');
  // A virada gravada e a do CALENDAR_START do ambiente, nao a padrao.
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'calendar.json'), 'utf-8'));
  assert.equal(saved.start, baseEnv(dir, port).CALENDAR_START);
  assert.equal((await realFetch(`${base}/api/modes`)).status, 200);
  const today = await (await realFetch(`${base}/api/today?mode=alfa`)).json();
  assert.equal(today.day, toDay(Date.now()));

  // TRUST_PROXY=1: o limite da busca vale por jogador (X-Forwarded-For), nao pelo proxy.
  const search = ip => realFetch(`${base}/api/search?q=a`, { headers: { 'X-Forwarded-For': ip } });
  for (let i = 0; i < 60; i++) assert.equal((await search('203.0.113.1')).status, 200);
  assert.equal((await search('203.0.113.1')).status, 429);
  assert.equal((await search('203.0.113.2')).status, 200);

  // RELOAD_SECRET e a carga do arquivo: lista nova entra; lista quebrada da 500
  // e a anterior continua no ar.
  const reload = () => realFetch(`${base}/api/reload`, { method: 'POST', headers: { 'x-reload-secret': 'segredo-do-teste' } });
  const bigger = { ...inventedTracks(), gama: inventedTracks().beta };
  fs.writeFileSync(path.join(dir, 'tracks.json'), JSON.stringify(bigger));
  assert.equal((await reload()).status, 200);
  assert.deepEqual((await (await realFetch(`${base}/api/modes`)).json()).map(m => m.id), ['alfa', 'beta', 'gama']);
  fs.writeFileSync(path.join(dir, 'tracks.json'), JSON.stringify({ ...bigger, torto: { name: 'Sem lista' } }));
  assert.equal((await reload()).status, 500);
  assert.equal((await realFetch(`${base}/api/today?mode=gama`)).status, 200);
});

test('server.js: sem o tracks.json, sai com erro', async t => {
  const dir = tempDir(t);
  const server = run(t, baseEnv(dir, await freePort()));
  assert.equal(await server.ready, 1);
  assert.match(server.output(), /Nao foi possivel carregar as musicas: .*não encontrado/);
});

test('server.js: sem poder gravar o calendário, sai com erro', async t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'tracks.json'), JSON.stringify(inventedTracks()));
  const env = { ...baseEnv(dir, await freePort()), CALENDAR_FILE: path.join(dir, 'nao-existe', 'calendar.json') };
  const server = run(t, env);
  assert.equal(await server.ready, 1);
  assert.match(server.output(), /calendário: não foi possível iniciar/);
});
