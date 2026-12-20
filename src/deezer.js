const DEEZER_TIMEOUT_MS = 5000;

// Cliente da API publica do Deezer. Recebe o fetch para os testes trocarem por
// um falso. O Deezer responde erro com HTTP 200 ({"error": {...}}).
function createDeezer(fetchFn, timeoutMs = DEEZER_TIMEOUT_MS) {
  return async function deezer(pathAndQuery) {
    const res = await fetchFn(`https://api.deezer.com${pathAndQuery}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data.error) throw new Error(data.error.message || 'erro do Deezer');
    return data;
  };
}

module.exports = { createDeezer };
