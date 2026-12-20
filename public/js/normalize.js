// @ts-check
// Regra que diz quando duas faixas sao a mesma musica. Fica sozinha neste modulo para o
// servidor passar a importar daqui; ate la, e a mesma regra do normalize() do calendar.js:
// mudou um, mude o outro.

/**
 * @param {unknown} s
 * @returns {string}
 */
export function normalize(s) {
  return String(s || '').toLowerCase()
    .replace(/\s*\(.*?\)\s*/g, '')
    .replace(/\s+-\s+.*$/, '')
    .replace(/\s*\b(feat|ft)\b\.?.*$/, '')
    .trim();
}

/**
 * Mesma chave que o /api/search usa para juntar as copias de uma musica.
 * @param {unknown} title
 * @param {unknown} artist
 */
export function trackKey(title, artist) {
  return `${normalize(title)}|${normalize(artist)}`;
}
