// @ts-check
// Estado da tela, compartilhado pelos modulos.

/** @typedef {import('./types.js').Daily} Daily */
/** @typedef {import('./types.js').Guess} Guess */
/** @typedef {import('./types.js').Mode} Mode */
/** @typedef {import('./types.js').PastSong} PastSong */
/** @typedef {import('./types.js').Phase} Phase */

export const game = {
  /** @type {Daily | null} Musica de hoje do modo; continua aqui durante um dia anterior. */
  daily: null,
  /** @type {PastSong | null} Musica do dia anterior que esta na tela. */
  past: null,
  /** @type {Guess[]} */
  guesses: [],
  /** @type {Phase} */
  phase: 'playing',
  /** @type {Mode[]} */
  modes: [],
  currentMode: 'popular',
};

/** Musica da rodada que esta na tela; so chamar depois que ela carregou. */
export function song() {
  return /** @type {Daily | PastSong} */ (game.past ?? game.daily);
}
