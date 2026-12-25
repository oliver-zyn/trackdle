const DEEZER_TIMEOUT_MS = 5000;

// O que o app usa do fetch (os testes passam um falso).
export type FetchFn = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

// Resposta JSON do Deezer: cada rota tem o seu formato, e quem usa confere.
export type DeezerData = Record<string, any>;

export type Deezer = (pathAndQuery: string) => Promise<DeezerData>;

// O Deezer respondeu com um erro dele ({"error": {...}}), e nao a rede.
export class DeezerError extends Error {
  code: unknown;
  constructor(message: string, code: unknown) {
    super(message);
    this.code = code;
  }
}

// Codigo do Deezer para "no data": a faixa nao existe (mais).
export const DEEZER_NO_DATA = 800;

// Cliente da API publica do Deezer. Recebe o fetch para os testes trocarem por
// um falso. O Deezer responde erro com HTTP 200 ({"error": {...}}).
export function createDeezer(fetchFn: FetchFn, timeoutMs: number = DEEZER_TIMEOUT_MS): Deezer {
  return async function deezer(pathAndQuery) {
    const res = await fetchFn(`https://api.deezer.com${pathAndQuery}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.error) throw new DeezerError(data.error.message || 'erro do Deezer', data.error.code);
    return data;
  };
}
