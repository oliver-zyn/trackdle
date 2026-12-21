// Modos de jogo do tracks.json ({ <id>: { name, description, tracks } }).
import { CATEGORIES } from './categories.ts';
import type { Category, TracksData } from './types.ts';

// Um modo que pode ir ao jogo: tem lista de musicas, e ela nao esta vazia.
export type PlayableCategory = Category & { tracks: unknown[] };

export interface ModeInfo {
  id: string;
  name: unknown;
  description: unknown;
  count: number;
}

// Nome e descricao vem do src/categories.ts; o tracks.json guarda os da epoca do seed.
// Um modo que so existe no tracks.json continua com os textos dele.
const CATEGORY_TEXTS = new Map(CATEGORIES.map(c => [c.id, c]));

function playable(category: Category | null | undefined): category is PlayableCategory {
  return Array.isArray(category?.tracks) && category.tracks.length > 0;
}

// Aceita so modos do proprio tracks.json (nada de "__proto__" ou "constructor").
export function getCategory(tracksData: TracksData, mode: unknown): PlayableCategory | null {
  if (typeof mode !== 'string' || !Object.hasOwn(tracksData, mode)) return null;
  const category = tracksData[mode];
  return playable(category) ? category : null;
}

// Modos com musicas, na ordem do arquivo (resposta do /api/modes).
export function listModes(tracksData: TracksData): ModeInfo[] {
  return Object.entries(tracksData)
    .filter((entry): entry is [string, PlayableCategory] => playable(entry[1]))
    .map(([id, cat]) => {
      const texts = CATEGORY_TEXTS.get(id);
      return {
        id,
        name: texts?.name ?? cat.name,
        description: texts?.description ?? cat.description,
        count: cat.tracks.length,
      };
    });
}
