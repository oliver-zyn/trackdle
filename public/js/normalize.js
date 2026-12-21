// @ts-check
// Regra que diz quando duas faixas sao a mesma musica. E a unica do projeto: o navegador usa no
// palpite e o servidor (src/calendar.ts) na busca e no calendario. Nao pode depender de tela
// nem de Node. Mudar a regra muda os proximos sorteios do calendario.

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
