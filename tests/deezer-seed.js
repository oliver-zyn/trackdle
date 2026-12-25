// Deezer falso do seed, carregado com --import no processo dele. Cada playlist tem 3 paginas
// de 100 musicas. SEED_FALHA="<id da playlist>:<pagina>:<vezes>" faz a pagina falhar.
const [failId, failPage, failTimes] = (process.env.SEED_FALHA || '').split(':').map(Number);
let failures = 0;
const json = data => new Response(JSON.stringify(data), { headers: { 'content-type': 'application/json' } });

globalThis.fetch = async url => {
  const u = new URL(String(url));
  if (u.hostname !== 'api.deezer.com') throw new Error(`rede bloqueada nos testes: ${u.hostname}`);
  const id = Number(u.pathname.split('/')[2]);
  const page = Number(u.searchParams.get('index') || 0) / 100;
  if (id === failId && page === failPage && failures < failTimes) {
    failures++;
    // Os jeitos de o Deezer falhar: HTTP, erro com HTTP 200, resposta sem lista e rede.
    if (failures === 1) return new Response('fora', { status: 503 });
    if (failures === 2) return json({ error: { code: 4, message: 'Quota limit exceeded' } });
    if (failures === 3) return json({});
    throw new Error('falha simulada');
  }
  const data = Array.from({ length: 100 }, (_, i) => ({
    id: id + page * 100 + i, title: `Nova ${id} ${page * 100 + i}`, preview: 'p', artist: { name: `Artista ${i}` }, album: {},
  }));
  return json({ data, next: page < 2 ? `https://api.deezer.com/playlist/${id}/tracks?limit=100&index=${(page + 1) * 100}` : undefined });
};

// As esperas entre tentativas saem no log e passam na hora.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms) => {
  console.log(`espera de ${ms} ms`);
  return realSetTimeout(fn, 0);
};
