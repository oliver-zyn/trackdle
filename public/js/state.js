// @ts-check
// Estado da tela, compartilhado pelos modulos.

/** @typedef {import('./types.js').Daily} Daily */
/** @typedef {import('./types.js').Guess} Guess */
/** @typedef {import('./types.js').Mode} Mode */
/** @typedef {import('./types.js').Phase} Phase */

export const game = {
  /** @type {Daily | null} */
  daily: null,
  /** @type {Guess[]} */
  guesses: [],
  /** @type {Phase} */
  phase: 'playing',
  /** @type {Mode[]} */
  modes: [],
  currentMode: 'popular',
};

/** Musica do dia; so chamar depois que ela carregou. */
export function today() {
  return /** @type {Daily} */ (game.daily);
}
