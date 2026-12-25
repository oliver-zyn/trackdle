// @ts-check
// Tipos das respostas da API e do que fica no localStorage, num lugar so.

/**
 * @typedef {object} Mode  item do GET /api/modes
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {number} count
 */

/**
 * @typedef {object} Today  resposta do GET /api/today
 * @property {string} title
 * @property {string} artist
 * @property {string} [album]
 * @property {string} cover
 * @property {string} mode
 * @property {string} day  dia do jogo, "YYYY-MM-DD"
 * @property {number} nextDayIn  segundos ate a proxima musica
 * @property {number} dayNumber
 * @property {string | null} [deezerUrl]  pagina da faixa; so aparece no resultado
 */

/** @typedef {Today & { loadedAt: number }} Daily */

/**
 * @typedef {object} PastDay  item do GET /api/days
 * @property {string} day
 * @property {number} dayNumber
 * @property {boolean} audio  false: o Deezer nao tem o audio da faixa
 */

/** @typedef {Omit<Today, 'nextDayIn'> & { audio: boolean }} PastSong  resposta do GET /api/days/song */

/**
 * @typedef {object} Suggestion  item do GET /api/search
 * @property {string} title
 * @property {string} artist
 */

/**
 * @typedef {object} Guess
 * @property {string} [title]
 * @property {string} [artist]
 * @property {boolean} correct
 * @property {boolean} [correctArtist]
 * @property {boolean} skipped
 */

/** @typedef {'playing' | 'won' | 'lost'} Phase */

/**
 * @typedef {object} SavedState  trackdle_state_<modo>
 * @property {string} day
 * @property {Guess[]} guesses
 * @property {Phase} phase
 */

/** @typedef {{ guesses: Guess[], phase: Phase }} PastRound */
/** @typedef {Record<string, PastRound>} PastRounds  trackdle_past_<modo>, por dia */

/**
 * @typedef {object} Stats  trackdle_stats_<modo>
 * @property {number} played
 * @property {number} won
 * @property {number} streak
 * @property {number} maxStreak
 * @property {number[]} dist
 * @property {string} [lastWinDay]
 * @property {string} [lastPlayedDay]
 */

export {};
