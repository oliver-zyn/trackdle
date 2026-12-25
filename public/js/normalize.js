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
    // Fica um espaco no lugar: em "Cancao (Ao Vivo) - Remaster", o " - " ainda precisa dele.
    .replace(/(?:\s*\(.*?\))+\s*/g, ' ')
    .trim()
    // So depois de algum texto: um titulo inteiro entre colchetes ("[Intro]") ficaria vazio,
    // igual a qualquer outro. O (\S) faz o papel do lookbehind, que o Safari antigo nao le.
    .replace(/(\S)(?:\s*\[.*?\])+\s*/g, '$1 ')
    .replace(/\s+[-\u2013\u2014]\s+.*$/, '')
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
