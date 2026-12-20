const { normalize } = require('./calendar');

// Junta as copias da mesma musica pela chave do jogo (titulo e artista normalizados).
// Fica a primeira na ordem do Deezer, com o titulo dela.
function uniqueTracks(list, max) {
  const seen = new Set();
  const results = [];
  for (const t of Array.isArray(list) ? list : []) {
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

module.exports = { uniqueTracks };
