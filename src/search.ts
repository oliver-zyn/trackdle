import { normalize } from './calendar.ts';

export interface SearchResult {
  title: string;
  artist: string;
}

// Junta as copias da mesma musica pela chave do jogo (titulo e artista normalizados).
// Fica a primeira na ordem do Deezer, com o titulo dela.
export function uniqueTracks(list: unknown, max: number): SearchResult[] {
  const seen = new Set<string>();
  const results: SearchResult[] = [];
  for (const t of (Array.isArray(list) ? list : []) as ({ title?: unknown; artist?: { name?: unknown } } | null | undefined)[]) {
    const title = typeof t?.title === 'string' ? t.title : '';
    const artist = typeof t?.artist?.name === 'string' ? t.artist.name : '';
    if (!title) continue;
    const key = `${normalize(title)}|${normalize(artist)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({ title, artist });
    if (results.length >= max) break;
  }
  return results;
}
