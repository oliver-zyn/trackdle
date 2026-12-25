// @ts-check
// Chamadas da carga do jogo. A busca fica no search.js, que cancela pedidos antigos.

/** @typedef {import('./types.js').Mode} Mode */
/** @typedef {import('./types.js').PastDay} PastDay */
/** @typedef {import('./types.js').PastSong} PastSong */
/** @typedef {import('./types.js').Today} Today */

export const LOAD_ERRORS = {
  offline: 'erro ao conectar com o servidor.',
  generic: 'não foi possível carregar a música do dia.',
  past: 'não foi possível carregar os dias anteriores.',
};

// Erro com texto para o jogador. O detalhe tecnico (em ingles, do navegador) vai so para o console.
export class LoadError extends Error {
  /**
   * @param {string} message
   * @param {unknown} detail
   */
  constructor(message, detail) {
    super(message);
    this.detail = detail;
  }
}

/**
 * @param {string} url
 * @param {string} [generic]  texto para uma resposta sem explicacao
 */
async function getJson(url, generic = LOAD_ERRORS.generic) {
  let res;
  try {
    res = await fetch(url);
  } catch (err) {
    throw new LoadError(LOAD_ERRORS.offline, err);
  }
  let data;
  try {
    data = await res.json();
  } catch (err) {
    // A conexao caiu no meio da resposta (TypeError); o resto e corpo que nao e JSON.
    if (err instanceof TypeError) throw new LoadError(LOAD_ERRORS.offline, err);
  }
  if (!res.ok) {
    // As mensagens de erro da API ja vem em portugues; outra resposta (ex.: do proxy) nao.
    const msg = typeof data?.error === 'string' && data.error ? data.error : generic;
    throw new LoadError(msg, `${url}: HTTP ${res.status}`);
  }
  if (data === undefined) throw new LoadError(generic, `${url}: resposta sem JSON`);
  return data;
}

/** @returns {Promise<Mode[]>} */
export async function fetchModes() {
  const data = await getJson('/api/modes');
  if (!Array.isArray(data)) throw new LoadError(LOAD_ERRORS.generic, '/api/modes: resposta sem lista');
  return data;
}

/**
 * @param {string} mode
 * @returns {Promise<Today>}
 */
export async function fetchToday(mode) {
  const data = await getJson(`/api/today?mode=${encodeURIComponent(mode)}`);
  // Sem dia ou sem musica, o jogo abriria quebrado: melhor a tela de erro.
  if (typeof data?.day !== 'string' || !data.title) {
    throw new LoadError(LOAD_ERRORS.generic, '/api/today: resposta sem musica');
  }
  return data;
}

/**
 * Dias anteriores que da para jogar, do mais novo ao mais antigo.
 * @param {string} mode
 * @returns {Promise<PastDay[]>}
 */
export async function fetchPastDays(mode) {
  const data = await getJson(`/api/days?mode=${encodeURIComponent(mode)}`, LOAD_ERRORS.past);
  if (!Array.isArray(data)) throw new LoadError(LOAD_ERRORS.past, '/api/days: resposta sem lista');
  return data;
}

/**
 * @param {string} mode
 * @param {string} day
 * @returns {Promise<PastSong>}
 */
export async function fetchPastSong(mode, day) {
  const data = await getJson(`/api/days/song?${new URLSearchParams({ mode, day })}`, LOAD_ERRORS.past);
  if (data?.day !== day || !data.title) throw new LoadError(LOAD_ERRORS.past, '/api/days/song: resposta sem musica');
  return data;
}
