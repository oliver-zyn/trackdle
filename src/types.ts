// Formatos compartilhados entre os modulos. So tipos: somem na execucao.

// Uma musica do tracks.json (gerada pelo seed a partir do Deezer).
export interface Track {
  title: string;
  artist: string;
  album: string;
  preview: string;
  cover: string;
  deezerId: number;
}

// O tracks.json vem do disco: os campos podem faltar ou ter outro tipo, e quem
// le confere antes de usar.
export type LooseTrack = { [K in keyof Track]?: unknown };

export interface Category {
  name?: unknown;
  description?: unknown;
  tracks?: unknown;
}

// Conteudo do tracks.json: { <modo>: { name, description, tracks } }.
export type TracksData = Record<string, Category>;

// O que o calendario e o app escrevem no log (o console serve).
export interface Logger {
  log(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}
