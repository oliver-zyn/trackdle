// Apoio dos testes: lista inventada, Deezer falso e app numa porta livre.
// Nenhum teste usa o tracks.json ou o calendar.json de verdade, nem a internet.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Calendar } from '../src/calendar.ts';
import { createApp } from '../src/app.ts';

const realFetch = globalThis.fetch;

// So o servidor local do proprio teste: qualquer outro endereco falha na hora.
// O app recebe o fetch falso; isto pega o que escapar dele.
globalThis.fetch = async (url, init) => {
  const { hostname } = new URL(String(url));
  if (hostname === '127.0.0.1') return realFetch(url, init);
  throw new Error(`rede bloqueada nos testes: ${hostname}`);
};

// Lista inventada no formato do tracks.json. Os enderecos usam o dominio
// reservado .invalid, que nunca resolve.
function inventedTracks() {
  let id = 1000;
  const track = (title, artist) => {
    id++;
    return {
      title,
      artist,
      album: `Álbum ${id}`,
      cover: `https://img.teste.invalid/${id}.jpg`,
      preview: `https://cdn.teste.invalid/velho-${id}.mp3`,
      deezerId: id,
    };
  };
  const alfa = [];
  for (let i = 1; i <= 60; i++) {
    alfa.push(track(`Canção ${i}`, `Artista ${i}`));
    alfa.push(track(`Outra Canção ${i}`, `Artista ${i}`));
  }
  // Versao ao vivo (mesma musica), dupla e convidado no titulo.
  alfa.push(track('Canção 1 (Ao Vivo)', 'Artista 1'));
  alfa.push(track('Dueto', 'Artista 61 & Artista 62'));
  alfa.push(track('Encontro (feat. Artista 63)', 'Artista 64'));
  const beta = [];
  for (let i = 1; i <= 50; i++) beta.push(track(`Faixa ${i}`, `Banda ${(i % 40) + 1}`));
  return {
    alfa: { name: 'Modo Alfa', description: 'lista inventada para os testes', tracks: alfa },
    beta: { name: 'Modo Beta', description: 'outra lista inventada', tracks: beta },
  };
}

const quietLog = { log() {}, warn() {}, error() {} };

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'trackdle-teste-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Audio falso de uma faixa: bytes diferentes para cada id.
function fakeAudio(id, size = 1000) {
  const buf = Buffer.alloc(size);
  for (let i = 0; i < size; i++) buf[i] = (id * 31 + i) % 256;
  return buf;
}

const json = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });

// Deezer falso. /track/<id> da um link novo; o link devolve o audio da faixa.
// "search" responde o /search/track; "fail" faz falhar o que casar com o texto; "silent" sao
// os ids sem audio, e "gone" os que o Deezer diz que nao existem.
function fakeDeezer({ search = () => ({ data: [] }), fail = [], silent = new Set(), gone = new Set(), audioSize } = {}) {
  const calls = [];
  async function fetchFake(url) {
    const href = String(url);
    calls.push(href);
    if (fail.some(f => href.includes(f))) throw new Error('falha simulada');
    const u = new URL(href);
    if (u.hostname === 'api.deezer.com') {
      const track = u.pathname.match(/^\/track\/(\d+)$/);
      if (track) {
        const id = Number(track[1]);
        if (gone.has(id)) return json({ error: { type: 'DataException', message: 'no data', code: 800 } });
        if (silent.has(id)) return json({ id, preview: '', album: {} });
        return json({ id, preview: `https://cdn.teste.invalid/novo-${id}.mp3`, album: { cover_xl: `https://img.teste.invalid/xl-${id}.jpg` } });
      }
      if (u.pathname === '/search/track') return json(search(u.searchParams.get('q'), u));
      return json({ error: { message: 'rota falsa desconhecida' } });
    }
    const audio = href.match(/^https:\/\/cdn\.teste\.invalid\/(?:novo|velho)-(\d+)\.mp3$/);
    // O link do seed venceu: o de uma faixa sem audio nao toca mais.
    if (audio && (silent.has(Number(audio[1])) || gone.has(Number(audio[1])))) return new Response('', { status: 403 });
    if (audio) return new Response(fakeAudio(Number(audio[1]), audioSize), { headers: { 'content-type': 'audio/mpeg' } });
    throw new Error(`endereco inesperado no Deezer falso: ${href}`);
  }
  return { fetch: fetchFake, calls, recover: () => { fail = []; } };
}

// Sobe o app com a lista inventada, um calendario numa pasta temporaria e um
// relogio controlado pelo teste (clock.now). Fecha sozinho no fim do teste.
// Os timers de manutencao nao rodam sozinhos: ficam em "timers" ({ fn, ms }),
// para o teste chamar quando quiser.
async function startApp(t, { tracks = inventedTracks(), start = '2030-03-12', archiveStart, now, deezer = fakeDeezer(), reloadSecret = '', trustProxy = 0, loadTracks } = {}) {
  const dir = tempDir(t);
  const clock = { now: now ?? Date.parse('2030-02-20T15:00:00Z') };
  const calendar = new Calendar({ file: path.join(dir, 'calendar.json'), start, archiveStart, log: quietLog });
  if (!calendar.sync(tracks, clock.now)) throw new Error('calendario de teste nao gravou');
  const timers = [];
  const api = createApp({
    tracks,
    loadTracks: loadTracks || (() => tracks),
    calendar,
    reloadSecret,
    trustProxy,
    fetch: deezer.fetch,
    now: () => clock.now,
    setInterval: (fn, ms) => timers.push({ fn, ms }),
  });
  const server = await new Promise(resolve => {
    const s = api.app.listen(0, '127.0.0.1', () => resolve(s));
  });
  // Fecha tambem as conexoes keep-alive paradas (no Node 18, o close esperaria por elas).
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (p, headers = {}) => realFetch(base + p, { headers });
  const post = (p, headers = {}) => realFetch(base + p, { method: 'POST', headers });
  return { base, get, post, clock, calendar, deezer, api, dir, tracks, timers };
}

export { inventedTracks, fakeDeezer, fakeAudio, startApp, tempDir, quietLog };
