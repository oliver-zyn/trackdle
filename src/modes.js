// Modos de jogo do tracks.json ({ <id>: { name, description, tracks } }).
const { CATEGORIES } = require('./categories');

// Nome e descricao vem do src/categories.js; o tracks.json guarda os da epoca do seed.
// Um modo que so existe no tracks.json continua com os textos dele.
const CATEGORY_TEXTS = new Map(CATEGORIES.map(c => [c.id, c]));

// Aceita so modos do proprio tracks.json (nada de "__proto__" ou "constructor").
function getCategory(tracksData, mode) {
  if (typeof mode !== 'string' || !Object.hasOwn(tracksData, mode)) return null;
  const category = tracksData[mode];
  return Array.isArray(category?.tracks) && category.tracks.length > 0 ? category : null;
}

// Modos com musicas, na ordem do arquivo (resposta do /api/modes).
function listModes(tracksData) {
  return Object.entries(tracksData)
    .filter(([, cat]) => Array.isArray(cat?.tracks) && cat.tracks.length > 0)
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

module.exports = { getCategory, listModes };
