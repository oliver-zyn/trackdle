// Modos de jogo do tracks.json ({ <id>: { name, description, tracks } }).

// Aceita so modos do proprio tracks.json (nada de "__proto__" ou "constructor").
function getCategory(tracksData, mode) {
  if (typeof mode !== 'string' || !Object.hasOwn(tracksData, mode)) return null;
  const category = tracksData[mode];
  return Array.isArray(category?.tracks) && category.tracks.length > 0 ? category : null;
}

// Modos com musicas, na ordem do arquivo (resposta do /api/modes).
function listModes(tracksData) {
  return Object.entries(tracksData)
    .filter(([, cat]) => cat.tracks.length > 0)
    .map(([id, cat]) => ({
      id,
      name: cat.name,
      description: cat.description,
      count: cat.tracks.length,
    }));
}

module.exports = { getCategory, listModes };
