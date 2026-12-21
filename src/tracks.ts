// Leitura do tracks.json (gerado pelo src/seed.ts).
import fs from 'node:fs';
import type { Logger, TracksData } from './types.ts';

// Lanca erro em vez de sair: no /api/reload, um arquivo ausente ou quebrado nao
// derruba o servidor, e a lista anterior continua no ar.
export function loadTracksFile(file: string, log: Pick<Logger, 'log'> = console): TracksData {
  if (!fs.existsSync(file)) {
    throw new Error(`${file} não encontrado. rode "npm run seed" primeiro.`);
  }
  const data = JSON.parse(fs.readFileSync(file, 'utf-8'));
  const modes = Object.keys(data);
  // Um modo sem lista de musicas lanca erro aqui (data[m].tracks.length).
  log.log(`Musicas carregadas: ${modes.map(m => `${m}(${data[m].tracks.length})`).join(', ')}`);
  return data;
}
