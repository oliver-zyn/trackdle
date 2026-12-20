// Ponto de entrada: le o ambiente, carrega o tracks.json, cria o calendario e
// sobe o app (src/app.js). As rotas e as regras ficam em src/.
const fs = require('fs');
const path = require('path');
const { Calendar, DEFAULT_START } = require('./src/calendar');
const { createApp } = require('./src/app');

const PORT = process.env.PORT || 3000;
const RELOAD_SECRET = process.env.RELOAD_SECRET || '';
// Quantos proxies ficam na frente do app (1 no Render ou no Railway). Sem isso,
// o rate limit ve o IP do proxy e todos os jogadores dividem o mesmo limite.
const proxyHops = Number(process.env.TRUST_PROXY || 0);
const TRUST_PROXY = Number.isInteger(proxyHops) && proxyHops > 0 ? proxyHops : 0;
if (!TRUST_PROXY && process.env.TRUST_PROXY && process.env.TRUST_PROXY !== '0') {
  console.warn(`TRUST_PROXY="${process.env.TRUST_PROXY}" ignorado: use o numero de proxies (ex.: 1).`);
}
// Mesmo padrao do seed.js: no container, aponta para o volume (/data/tracks.json).
const TRACKS_FILE = process.env.TRACKS_FILE
  ? path.resolve(process.env.TRACKS_FILE)
  : path.join(__dirname, 'tracks.json');
// O calendario fica na mesma pasta do tracks.json (no container, o volume /data).
const CALENDAR_FILE = process.env.CALENDAR_FILE
  ? path.resolve(process.env.CALENDAR_FILE)
  : path.join(path.dirname(TRACKS_FILE), 'calendar.json');
// Data em que comecam o calendario embaralhado e a virada a meia-noite de
// Brasilia. So vale na criacao do calendar.json; depois, vale a gravada nele.
// Num primeiro deploy depois dessa data, use uma data futura no ambiente.
const CALENDAR_START = process.env.CALENDAR_START || DEFAULT_START;

// Lanca erro em vez de sair: no /api/reload, um arquivo ausente nao derruba o servidor.
function loadTracks() {
  if (!fs.existsSync(TRACKS_FILE)) {
    throw new Error(`${TRACKS_FILE} não encontrado. rode "npm run seed" primeiro.`);
  }
  const data = JSON.parse(fs.readFileSync(TRACKS_FILE, 'utf-8'));
  const modes = Object.keys(data);
  console.log(`Musicas carregadas: ${modes.map(m => `${m}(${data[m].tracks.length})`).join(', ')}`);
  return data;
}

let tracks;
try {
  tracks = loadTracks();
} catch (err) {
  console.error(`Nao foi possivel carregar as musicas: ${err.message}`);
  process.exit(1);
}

let calendar;
try {
  calendar = new Calendar({ file: CALENDAR_FILE, start: CALENDAR_START });
  // Na subida, o calendario precisa estar gravado: sem ele, um restart poderia
  // sortear outra musica para hoje.
  if (!calendar.sync(tracks, Date.now())) {
    throw new Error(`a pasta ${path.dirname(CALENDAR_FILE)} precisa aceitar escrita (no Docker, dono uid 1000)`);
  }
} catch (err) {
  console.error(`calendário: não foi possível iniciar (${err.message}).`);
  process.exit(1);
}

const { app, syncCalendar, pruneRateLimits, prunePreviewCache } = createApp({
  tracks,
  loadTracks,
  calendar,
  reloadSecret: RELOAD_SECRET,
  trustProxy: TRUST_PROXY,
});

setInterval(pruneRateLimits, 120000);
setInterval(() => {
  try {
    syncCalendar();
  } catch (err) {
    console.error(`calendário: falha ao completar (${err.message}).`);
  }
}, 3600000);
setInterval(prunePreviewCache, 3600000);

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
function shutdown(signal) {
  console.log(`${signal} recebido, encerrando.`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
