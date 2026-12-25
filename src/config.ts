// Configuracao do servidor e do seed, lida do ambiente. Sem efeito colateral:
// devolve os valores e os avisos, e quem chama decide o que escrever no log.
import path from 'node:path';
import { DEFAULT_ARCHIVE_START, DEFAULT_START } from './calendar.ts';

export interface Config {
  port: number | string;
  reloadSecret: string;
  trustProxy: number;
  tracksFile: string;
  calendarFile: string;
  calendarStart: string;
  archiveStart: string;
  warnings: string[];
}

type Env = Record<string, string | undefined>;

// Pasta do projeto (onde ficam o package.json e, fora do Docker, o tracks.json).
export const ROOT_DIR = path.join(import.meta.dirname, '..');

// Mesmo arquivo para o servidor e o seed: no container, aponta para o volume (/data/tracks.json).
export function tracksFileFrom(env: Env): string {
  return env.TRACKS_FILE ? path.resolve(env.TRACKS_FILE) : path.join(ROOT_DIR, 'tracks.json');
}

export function readConfig(env: Env = process.env): Config {
  const warnings: string[] = [];
  // Quantos proxies ficam na frente do app (1 no Render ou no Railway). Sem isso,
  // o rate limit ve o IP do proxy e todos os jogadores dividem o mesmo limite.
  const proxyHops = Number(env.TRUST_PROXY || 0);
  const trustProxy = Number.isInteger(proxyHops) && proxyHops > 0 ? proxyHops : 0;
  if (!trustProxy && env.TRUST_PROXY && env.TRUST_PROXY !== '0') {
    warnings.push(`TRUST_PROXY="${env.TRUST_PROXY}" ignorado: use o numero de proxies (ex.: 1).`);
  }
  const tracksFile = tracksFileFrom(env);
  return {
    port: env.PORT || 3000,
    reloadSecret: env.RELOAD_SECRET || '',
    trustProxy,
    tracksFile,
    // O calendario fica na mesma pasta do tracks.json (no container, o volume /data).
    calendarFile: env.CALENDAR_FILE
      ? path.resolve(env.CALENDAR_FILE)
      : path.join(path.dirname(tracksFile), 'calendar.json'),
    // Data em que comecam o calendario embaralhado e a virada a meia-noite de
    // Brasilia. So vale na criacao do calendar.json; depois, vale a gravada nele.
    // Num primeiro deploy depois dessa data, use uma data futura no ambiente.
    calendarStart: env.CALENDAR_START || DEFAULT_START,
    // Primeiro dia que aparece nos dias anteriores. Se o calendar.json for criado de novo,
    // use o dia seguinte ao da criacao: ate ela, os dias sao refeitos com a lista do momento.
    archiveStart: env.ARCHIVE_START || DEFAULT_ARCHIVE_START,
    warnings,
  };
}
