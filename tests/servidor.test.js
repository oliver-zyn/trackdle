// Sobe o src/server.ts de verdade (ponto de entrada) com uma lista inventada numa
// pasta temporaria: confere o que so ele faz (ambiente, carga do tracks.json,
// calendario na subida e ligacao com o app). Nao chama o Deezer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { addDays, toDay } from '../src/calendar.ts';
import { inventedTracks, tempDir } from './helpers.js';

const SERVER = path.join(import.meta.dirname, '..', 'src', 'server.ts');
const realFetch = globalThis.fetch;

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    }).on('error', reject);
  });
}

// Roda o src/server.ts e espera ele subir ("Trackdle rodando") ou sair.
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
    // Um proxy que nao existe: nada do que o servidor pedir sai desta maquina.
    NODE_USE_ENV_PROXY: '1',
    HTTPS_PROXY: 'http://127.0.0.1:9',
    NO_PROXY: '',
  };
}

test('src/server.ts: sobe com a lista e o calendário da pasta, e liga o app ao ambiente', async t => {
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
  // So a busca que vai ao Deezer conta, e aqui ele esta fora do ar (502).
  const search = ip => realFetch(`${base}/api/search?q=musica`, { headers: { 'X-Forwarded-For': ip } });
  for (let i = 0; i < 60; i++) assert.equal((await search('203.0.113.1')).status, 502);
  assert.equal((await search('203.0.113.1')).status, 429);
  assert.equal((await search('203.0.113.2')).status, 502);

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

test('src/server.ts: o ARCHIVE_START do ambiente vale nos dias anteriores', async t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'tracks.json'), JSON.stringify(inventedTracks()));
  const days = async extra => {
    const port = await freePort();
    const server = run(t, { ...baseEnv(dir, port), ...extra });
    assert.equal(await server.ready, undefined, server.output());
    return (await realFetch(`http://127.0.0.1:${port}/api/days?mode=alfa`)).json();
  };
  // O calendario novo grava desde ontem (ou antes).
  assert.ok((await days({ ARCHIVE_START: '2024-01-01' })).length > 0);
  assert.deepEqual(await days({ ARCHIVE_START: addDays(toDay(Date.now()), 1) }), []);
});

test('src/server.ts: sem o tracks.json, sai com erro', async t => {
  const dir = tempDir(t);
  const server = run(t, baseEnv(dir, await freePort()));
  assert.equal(await server.ready, 1);
  assert.match(server.output(), /Nao foi possivel carregar as musicas: .*não encontrado/);
});

test('src/server.ts: sem poder gravar o calendário, sai com erro', async t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'tracks.json'), JSON.stringify(inventedTracks()));
  const env = { ...baseEnv(dir, await freePort()), CALENDAR_FILE: path.join(dir, 'nao-existe', 'calendar.json') };
  const server = run(t, env);
  assert.equal(await server.ready, 1);
  assert.match(server.output(), /calendário: não foi possível iniciar/);
});

// No Windows o SIGTERM encerra o processo na hora, sem passar pelo handler: o
// teste roda no CI (Linux) e no container.
test('src/server.ts: no SIGTERM, fecha a porta e sai com 0', { skip: process.platform === 'win32' && 'SIGTERM sem handler no Windows' }, async t => {
  const dir = tempDir(t);
  fs.writeFileSync(path.join(dir, 'tracks.json'), JSON.stringify(inventedTracks()));
  const server = run(t, baseEnv(dir, await freePort()));
  assert.equal(await server.ready, undefined, server.output());
  server.proc.kill('SIGTERM');
  assert.equal(await server.exited, 0, server.output());
  assert.match(server.output(), /SIGTERM recebido, encerrando\./);
});
