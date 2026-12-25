// Ponto de entrada (node src/server.ts): le o ambiente, carrega o tracks.json,
// cria o calendario e sobe o app (src/app.ts). As rotas e as regras ficam nos
// outros modulos de src/.
import path from 'node:path';
import { Calendar } from './calendar.ts';
import { createApp } from './app.ts';
import { readConfig } from './config.ts';
import { loadTracksFile } from './tracks.ts';
import type { TracksData } from './types.ts';

const config = readConfig();
for (const warning of config.warnings) console.warn(warning);
const { port: PORT, tracksFile: TRACKS_FILE, calendarFile: CALENDAR_FILE } = config;

const loadTracks = (): TracksData => loadTracksFile(TRACKS_FILE);

let tracks: TracksData;
try {
  tracks = loadTracks();
} catch (err) {
  console.error(`Nao foi possivel carregar as musicas: ${(err as Error).message}`);
  process.exit(1);
}

let calendar: Calendar;
try {
  calendar = new Calendar({ file: CALENDAR_FILE, start: config.calendarStart, archiveStart: config.archiveStart });
  // Na subida, o calendario precisa estar gravado: sem ele, um restart poderia
  // sortear outra musica para hoje.
  if (!calendar.sync(tracks, Date.now())) {
    throw new Error(`a pasta ${path.dirname(CALENDAR_FILE)} precisa aceitar escrita (no Docker, dono uid 1000)`);
  }
} catch (err) {
  console.error(`calendário: não foi possível iniciar (${(err as Error).message}).`);
  process.exit(1);
}

// O createApp tambem liga a manutencao de tempos em tempos (calendario e caches).
const { app } = createApp({
  tracks,
  loadTracks,
  calendar,
  reloadSecret: config.reloadSecret,
  trustProxy: config.trustProxy,
});

// No Express 5, um erro do listen (ex.: porta em uso) chega aqui em vez de ser
// lancado: sai com erro, como antes.
const server = app.listen(PORT, err => {
  if (err) {
    console.error(`Nao foi possivel abrir a porta ${PORT}: ${err.message}`);
    process.exit(1);
  }
  console.log(`Trackdle rodando em http://localhost:${PORT}`);
});

// No container o node e o PID 1 e ignora SIGTERM e SIGINT sem handler: o docker
// stop esperaria 10 s e mataria o processo. Espera as respostas em andamento por
// ate 5 s (o audio do Deezer pode levar 15 s) e sai.
function shutdown(signal: string): void {
  console.log(`${signal} recebido, encerrando.`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
