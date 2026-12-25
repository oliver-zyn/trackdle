// Gera o tracks.json com as musicas das playlists do Deezer (src/categories.ts).
//   node src/seed.ts               gera de novo
//   node src/seed.ts --if-missing  so se o arquivo nao existir ou estiver invalido
import fs from 'node:fs';
import path from 'node:path';
import { CATEGORIES } from './categories.ts';
import { tracksFileFrom } from './config.ts';
import type { Track, TracksData } from './types.ts';

// Faixa como vem do Deezer (/playlist/<id>/tracks).
interface DeezerTrack {
  id: number;
  title?: string;
  preview?: string;
  artist?: { name: string };
  album?: { title?: string; cover?: string; cover_big?: string; cover_xl?: string };
}

interface SeedCategory {
  name: string;
  description: string;
  tracks: Track[];
}

interface PlaylistPage {
  data: DeezerTrack[];
  next?: string;
}

// Esperas entre as tentativas de uma pagina. A cota do Deezer se renova a cada 5 s.
const RETRY_WAITS_MS = [2000, 6000];

async function fetchPage(url: string): Promise<PlaylistPage> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const page = await res.json();
  // O Deezer responde erro (cota, playlist apagada) com HTTP 200.
  if (page.error) throw new Error(page.error.message || 'erro do Deezer');
  if (!Array.isArray(page.data)) throw new Error('resposta sem lista de musicas');
  return page;
}

async function fetchPageWithRetry(url: string): Promise<PlaylistPage> {
  for (const wait of RETRY_WAITS_MS) {
    try {
      return await fetchPage(url);
    } catch (err) {
      console.warn(`  [!] ${(err as Error).message}; nova tentativa em ${wait / 1000} s`);
      await new Promise<void>(resolve => { setTimeout(resolve, wait); });
    }
  }
  return fetchPage(url);
}

// A playlist inteira ou um erro: uma parte dela nunca passa por completa.
async function fetchPlaylistTracks(playlistId: number): Promise<DeezerTrack[]> {
  const tracks: DeezerTrack[] = [];
  let url: string | undefined = `https://api.deezer.com/playlist/${playlistId}/tracks?limit=100`;
  while (url) {
    const page: PlaylistPage = await fetchPageWithRetry(url);
    tracks.push(...page.data);
    url = page.next;
  }
  return tracks;
}

function extractTracks(rawTracks: DeezerTrack[]): Track[] {
  const seen = new Set<string>();
  const tracks: Track[] = [];

  for (const t of rawTracks) {
    if (!t.title || !t.artist || !t.preview) continue;

    const key = `${t.title}::${t.artist.name}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    tracks.push({
      title: t.title,
      artist: t.artist.name,
      album: t.album?.title || '',
      preview: t.preview,
      cover: t.album?.cover_xl || t.album?.cover_big || t.album?.cover || '',
      deezerId: t.id,
    });
  }

  return tracks;
}

// Le o tracks.json atual; devolve null se nao existir ou estiver corrompido.
function readExisting(filePath: string): TracksData | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const hasTracks = Object.values<{ tracks?: unknown[] } | null>(data).some(cat => (cat?.tracks?.length ?? 0) > 0);
    return hasTracks ? data : null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  // Mesmo arquivo do servidor: no container, aponta para o volume (/data/tracks.json).
  const outPath = tracksFileFrom(process.env);
  const existing = readExisting(outPath);
  if (process.argv.includes('--if-missing')) {
    if (existing) return;
    if (fs.existsSync(outPath)) console.warn(`${outPath} invalido, gerando de novo.`);
  }

  // Confere antes de ir ao Deezer, para falhar logo e com uma mensagem clara.
  const outDir = path.dirname(outPath);
  try {
    fs.accessSync(outDir, fs.constants.W_OK);
  } catch (err) {
    console.error(`Nao foi possivel gravar ${outPath} (${(err as NodeJS.ErrnoException).code}). Confira se a pasta ${outDir} existe ` +
      'e se o usuario do app pode escrever nela (na imagem Docker, o dono precisa ser o uid 1000).');
    process.exit(1);
  }

  console.log('TRACKDLE - Seed de musicas\n');

  const result: Record<string, SeedCategory | TracksData[string]> = {};
  const fresh: Record<string, SeedCategory> = {};
  const failed: string[] = [];

  for (const cat of CATEGORIES) {
    console.log(`[${cat.id}] ${cat.name}`);
    const allTracks: DeezerTrack[] = [];

    try {
      for (const pid of cat.playlists) {
        console.log(`  Buscando playlist ${pid}...`);
        const tracks = await fetchPlaylistTracks(pid);
        console.log(`  -> ${tracks.length} tracks`);
        allTracks.push(...tracks);
      }
    } catch (err) {
      const before = existing?.[cat.id];
      failed.push(cat.id);
      console.error(`  [!] Playlist incompleta (${(err as Error).message}). ` +
        `${before ? 'Mantendo a lista anterior' : 'Sem lista anterior'} do modo "${cat.id}".\n`);
      if (before) result[cat.id] = before;
      continue;
    }

    const tracks = extractTracks(allTracks);
    console.log(`  = ${tracks.length} musicas unicas com preview\n`);

    fresh[cat.id] = {
      name: cat.name,
      description: cat.description,
      tracks: tracks,
    };
    result[cat.id] = fresh[cat.id];
  }

  // Sem nenhuma lista anterior, gravar os outros modos esconderia a falha: a proxima
  // subida acharia o arquivo (--if-missing) e o modo que falhou nunca entraria no jogo.
  if (failed.length && !existing) {
    console.error(`Falhou: ${failed.join(', ')}. Nada foi gravado; rode de novo.`);
    process.exit(1);
  }

  const warnings: string[] = [];
  for (const [id, cat] of Object.entries(fresh)) {
    if (cat.tracks.length === 0) {
      warnings.push(`[!] Categoria "${id}" ficou com 0 musicas!`);
    } else if (cat.tracks.length < 30) {
      warnings.push(`[!] Categoria "${id}" tem so ${cat.tracks.length} musicas (vai repetir rapido)`);
    }
  }

  if (warnings.length) {
    console.warn('\n' + warnings.join('\n'));
  }

  const totalTracks = Object.values(fresh).reduce((sum, c) => sum + c.tracks.length, 0);
  if (totalTracks === 0) {
    console.error('\nNenhuma musica encontrada em nenhuma categoria. Abortando.');
    process.exit(1);
  }

  if (existing) {
    for (const [id, cat] of Object.entries(fresh)) {
      const before = existing[id];
      if (cat.tracks.length === 0 && Array.isArray(before?.tracks) && before.tracks.length > 0) {
        console.log(`  [!] Mantendo dados anteriores para "${id}" (${before.tracks.length} musicas)`);
        result[id] = before;
      }
    }
  }

  // Grava num temporario e renomeia, para nunca deixar um tracks.json pela metade.
  const tmpPath = `${outPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(result, null, 2), 'utf-8');
  fs.renameSync(tmpPath, outPath);
  console.log(`\nSalvo em ${outPath}`);

  console.log('\nResumo:');
  for (const [id, cat] of Object.entries(result)) {
    console.log(`  ${id}: ${Array.isArray(cat.tracks) ? cat.tracks.length : 0} musicas`);
  }
  if (failed.length) {
    console.error(`\nFalhou: ${failed.join(', ')}. Esses modos nao mudaram; rode de novo.`);
    process.exitCode = 1;
  }
}

main().catch(err => {
  console.error('Erro fatal:', err);
  process.exit(1);
});
