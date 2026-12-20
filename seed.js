const fs = require('fs');
const path = require('path');

const CATEGORIES = [
  {
    id: 'popular',
    name: 'Mais Populares',
    description: 'As músicas mais icônicas de todos os tempos',
    playlists: [1257015791, 1036183001],
  },
  {
    id: 'br',
    name: 'Brasil',
    description: 'O melhor da música brasileira',
    playlists: [9544955922, 1505221293, 12994646443, 556502217],
  },
  {
    id: 'rock',
    name: 'Rock',
    description: 'Clássicos do rock em todas as eras',
    playlists: [1914493102, 1306931615],
  },
  {
    id: 'hiphop',
    name: 'Hip-Hop',
    description: 'Os essenciais do rap e hip-hop',
    playlists: [2341704526, 790589061, 6139657744],
  },
  {
    id: 'pop',
    name: 'Pop',
    description: 'Os maiores hits pop',
    playlists: [8291876982, 4888783264],
  },
];

async function fetchPlaylistTracks(playlistId) {
  const tracks = [];
  let url = `https://api.deezer.com/playlist/${playlistId}/tracks?limit=100`;

  while (url) {
    let res;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    } catch (err) {
      console.warn(`  [!] Falha ao buscar playlist ${playlistId}: ${err.message}`);
      break;
    }
    if (!res.ok) {
      console.warn(`  [!] Falha ao buscar playlist ${playlistId}: ${res.status}`);
      break;
    }
    const data = await res.json();
    if (data.error) {
      console.warn(`  [!] Erro na playlist ${playlistId}: ${data.error.message}`);
      break;
    }
    tracks.push(...(data.data || []));
    url = data.next || null;
  }

  return tracks;
}

function extractTracks(rawTracks) {
  const seen = new Set();
  const tracks = [];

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
function readExisting(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    const hasTracks = Object.values(data).some(cat => cat?.tracks?.length > 0);
    return hasTracks ? data : null;
  } catch {
    return null;
  }
}

async function main() {
  // Mesmo padrao do server.js: no container, aponta para o volume (/data/tracks.json).
  const outPath = process.env.TRACKS_FILE
    ? path.resolve(process.env.TRACKS_FILE)
    : path.join(__dirname, 'tracks.json');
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
    console.error(`Nao foi possivel gravar ${outPath} (${err.code}). Confira se a pasta ${outDir} existe ` +
      'e se o usuario do app pode escrever nela (na imagem Docker, o dono precisa ser o uid 1000).');
    process.exit(1);
  }

  console.log('TRACKDLE - Seed de musicas\n');

  const result = {};

  for (const cat of CATEGORIES) {
    console.log(`[${cat.id}] ${cat.name}`);
    const allTracks = [];

    for (const pid of cat.playlists) {
      console.log(`  Buscando playlist ${pid}...`);
      const tracks = await fetchPlaylistTracks(pid);
      console.log(`  -> ${tracks.length} tracks`);
      allTracks.push(...tracks);
    }

    const tracks = extractTracks(allTracks);
    console.log(`  = ${tracks.length} musicas unicas com preview\n`);

    result[cat.id] = {
      name: cat.name,
      description: cat.description,
      tracks: tracks,
    };
  }

  const warnings = [];
  for (const [id, cat] of Object.entries(result)) {
    if (cat.tracks.length === 0) {
      warnings.push(`[!] Categoria "${id}" ficou com 0 musicas!`);
    } else if (cat.tracks.length < 30) {
      warnings.push(`[!] Categoria "${id}" tem so ${cat.tracks.length} musicas (vai repetir rapido)`);
    }
  }

  if (warnings.length) {
    console.warn('\n' + warnings.join('\n'));
  }

  const totalTracks = Object.values(result).reduce((sum, c) => sum + c.tracks.length, 0);
  if (totalTracks === 0) {
    console.error('\nNenhuma musica encontrada em nenhuma categoria. Abortando.');
    process.exit(1);
  }

  if (existing) {
    for (const [id, cat] of Object.entries(result)) {
      if (cat.tracks.length === 0 && existing[id]?.tracks?.length > 0) {
        console.log(`  [!] Mantendo dados anteriores para "${id}" (${existing[id].tracks.length} musicas)`);
        result[id] = existing[id];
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
    console.log(`  ${id}: ${cat.tracks.length} musicas`);
  }
}

main().catch(err => {
  console.error('Erro fatal:', err);
  process.exit(1);
});
