# Trackdle

Jogo diário para quem gosta de música: ouça um trecho e descubra a música do dia em até 5 tentativas.

**Jogue em [trackdle.com.br](https://trackdle.com.br)**

![Uma partida na terceira tentativa: capa borrada, player com os degraus do trecho e dois palpites](docs/demo.png)

A música, a capa e os palpites da imagem são inventados.

## Como jogar

- Escolha um modo: Mais Populares, Brasil, Rock, Hip-Hop ou Pop. Cada modo tem a sua música do dia, a mesma para todos os jogadores.
- Aperte play para ouvir o trecho e digite o nome da música ou do artista. As sugestões vêm da busca do Deezer.
- A cada erro ou pulo, o trecho fica mais longo (1, 2, 5, 10 e 16 segundos) e a capa do álbum fica menos borrada.
- Cores das tentativas: verde é acerto, amarelo é artista certo com a música errada, vermelho é erro e cinza é pulo.
- No fim, compartilhe o resultado em emojis e acompanhe as estatísticas (vitórias, sequência e distribuição de tentativas). O link compartilhado abre o mesmo modo (`/?mode=rock`, por exemplo), e o botão "ouvir no deezer" leva à música inteira.
- Perdeu um dia? O botão "dias anteriores", no fim da página do jogo, abre a música de qualquer um dos últimos 30 dias, em cada modo. Esses jogos não contam para a sequência nem para as estatísticas, e a lista mostra os dias já jogados e o resultado.
- A música muda à meia-noite no horário de Brasília. Antes de 12/01/2027 (a data de virada do calendário), mudava à meia-noite UTC, 21h em Brasília.
- O mesmo artista não volta antes de 7 dias (vale também para o convidado do título, como em "feat."), e uma música só repete depois de passar por todas as outras do modo.

## Stack

- Node.js 24.12+ e Express 5 (servidor e API), em TypeScript rodado direto pelo Node, sem passo de build
- HTML, CSS e JavaScript puro no front, em módulos ES (`public/js/`), sem build
- API pública do Deezer: músicas das playlists, capas, previews de 30 segundos e busca

Projeto pessoal, sem vínculo com o Deezer.

## Como rodar

Pré-requisito: Node.js 24.12 ou mais novo (a partir dela, rodar `.ts` direto no Node é recurso estável).

```bash
npm install
npm start
```

Abra http://localhost:3000. Na primeira vez, o `npm start` roda o seed (`src/seed.ts`), que busca as músicas nas playlists do Deezer e grava o `tracks.json` (leva uns 10 segundos). Para atualizar a lista depois, rode `npm run seed`. Se uma playlist não vier inteira, mesmo depois de três tentativas por página, o modo dela fica com a lista anterior e o comando sai com erro; sem lista anterior, nada é gravado.

Os modos ficam em `src/categories.ts`: o seed usa as playlists, e o servidor mostra o nome e a descrição de lá. Mudar o texto de um modo não exige rodar o seed de novo. O `id` é a chave do modo no `tracks.json`, no `calendar.json` e no navegador dos jogadores: não mude.

A música de cada dia fica no `calendar.json`, que o servidor cria e completa na mesma pasta do `tracks.json` (`src/calendar.ts`). A partir da data de virada, o servidor sorteia blocos de 7 dias e mantém sempre de 7 a 13 dias sorteados à frente. Cada volta pelo catálogo de um modo passa por todas as músicas, sem repetir artista em 7 dias. Um seed novo, um reload ou um restart não mudam os dias já sorteados. O seed novo vale a partir do próximo bloco: a música nova entra na volta em andamento, e a que saiu da lista não é mais sorteada, mas continua nos dias já gravados com os dados dela. Se não der para respeitar os 7 dias (um artista com músicas demais no modo, ou poucas músicas sobrando no fim de uma volta depois de um seed novo), o servidor usa a ordem menos ruim e avisa no log. Para trocar a música de um dia já sorteado, pare o servidor, edite o `calendar.json` e suba de novo: o reload relê o `tracks.json`, não o calendário. Para conferir as regras contra um `tracks.json`, simulando dois anos de jogo:

```bash
npm run conferir -- --tracks tracks.json
```

Variáveis de ambiente (todas opcionais):

| Variável | Para quê |
|---|---|
| `PORT` | Porta do servidor (padrão `3000`). |
| `TRUST_PROXY` | Quantos proxies ficam na frente do app. Use `1` em hospedagens como Render e Railway, para os limites valerem por jogador: por minuto, 60 buscas novas, 20 downloads do áudio de hoje e 20 dos dias anteriores. O que já está em cache não conta, e no IPv6 vale a rede `/64`. |
| `RELOAD_SECRET` | Libera o `POST /api/reload` (header `x-reload-secret`), que relê o `tracks.json` sem reiniciar o servidor. |
| `TRACKS_FILE` | Caminho do `tracks.json`, lido pelo servidor e gravado pelo seed (padrão `tracks.json` na raiz do projeto). Na imagem Docker, `/data/tracks.json`. |
| `CALENDAR_FILE` | Caminho do `calendar.json` (padrão: na mesma pasta do `tracks.json`). |
| `CALENDAR_START` | Data em que começam o calendário embaralhado e a virada à meia-noite de Brasília (padrão `2027-01-12`). Só vale quando o `calendar.json` é criado; depois, vale a data gravada nele. No primeiro deploy depois dessa data, use uma data futura, senão a música do dia em andamento muda. |
| `ARCHIVE_START` | Primeiro dia que aparece nos dias anteriores (padrão `2026-12-20`, a data em que o `calendar.json` de produção foi criado). Se o calendário for criado de novo com o site já no ar, use o dia seguinte ao da criação: até ela, os dias são refeitos com a lista daquele momento e podem não ter a música que foi jogada. |

Se o Deezer não responder, o jogo continua aberto e avisa no player e na busca; o botão "tentar de novo" recarrega o áudio.

## Como testar

```bash
npm test        # testes automáticos (node:test, sem dependência nova)
npm run check   # tipos do servidor e do front (tsc, sem gerar arquivos)
```

Os testes ficam em `tests/` e levam poucos segundos (testado no Node 24). Não usam a internet nem os arquivos de produção: rodam com uma lista de músicas inventada, um calendário numa pasta temporária e um Deezer falso, e qualquer outro endereço falha na hora. Cobrem:

- a normalização dos títulos ("ao vivo", remaster, "feat.", entre parênteses, colchetes ou depois de hífen ou travessão), num módulo só para o servidor e o navegador (`public/js/normalize.js`);
- o relógio do jogo e a virada à meia-noite de Brasília, com o último dia antigo de 27 h;
- as regras do calendário em 2 anos simulados (o mesmo `npm run conferir`);
- os dias anteriores: a mesma música e o mesmo "#número" de quando o dia era o de hoje, a janela de 30 dias na virada, a recusa igual para hoje, futuro e data inválida, os limites, o teto do cache e, na tela falsa, a sequência e a rodada de hoje sem mudança;
- as rotas da API: preview de hoje e de ontem, um download só por dia e modo, `Range` (206 e 416), modo inválido (como `__proto__`), busca sem repetidos, limites por IP e reload;
- o seed, com uma página do Deezer que falha;
- a página aberta de um dia para o outro, o player e o jogo sem `localStorage`, numa tela falsa, sem navegador (`tests/tela.js`);
- o front: sequência, palpite, texto de compartilhar e modo do link, contraste e área de toque lidos do CSS, a imagem da prévia do link, o HTML sem atributos `on*` e os módulos servidos pelo app.

O código do servidor fica em `src/`, em TypeScript, e o Node roda os `.ts` direto: o TypeScript só remove as anotações de tipo, então o `tsconfig.json` aceita apenas a sintaxe que some sem tradução (nada de `enum` ou `namespace`). O `typescript` e os `@types` são só de desenvolvimento, para o `npm run check`. Os módulos:

- `src/server.ts`: ponto de entrada (`npm start`). Lê o ambiente (`src/config.ts`), carrega o `tracks.json` (`src/tracks.ts`), cria o calendário e chama o `listen`;
- `src/app.ts`: cria o app Express sem abrir porta nem ler arquivos, com as rotas, os caches e a manutenção de hora em hora. Por isso os testes conseguem usá-lo direto;
- `src/calendar.ts`: relógio do jogo, calendário da música do dia e dias anteriores;
- `src/deezer.ts`, `src/search.ts`, `src/audio.ts`, `src/limits.ts` e `src/modes.ts`: cliente do Deezer, busca sem repetidos, áudio com `Range` e cache com teto, limites por IP e validação do modo;
- `src/seed.ts` e `src/categories.ts`: o seed e os modos do jogo.

## Deploy

Não há banco de dados: as músicas ficam no `tracks.json`, a música de cada dia no `calendar.json`, e o áudio do dia, até 24 MB de áudio dos dias anteriores, os links de preview e as buscas ficam em cache na memória. Guarde os dois arquivos de produção no backup: sem o `calendar.json`, os próximos dias seriam sorteados de novo. Se voltar para uma versão sem calendário antes da data de virada, renomeie o `calendar.json` antes de subir esta versão de novo: ele guarda os dias antigos com a lista da época e a data de virada gravada.

### Docker

O `Dockerfile` usa o Node 24 (Alpine), instala só as dependências de produção e roda sem root, com o usuário `node` (uid 1000). O `tracks.json` e o `calendar.json` não entram na imagem: ficam no volume `/data`.

```bash
docker build -t trackdle .
mkdir -p data && sudo chown 1000:1000 data   # se tiver, copie o tracks.json para data/
docker run -p 3000:3000 -v "$PWD/data:/data" -e TRUST_PROXY=1 trackdle
```

- **Volume:** monte uma pasta em `/data`, e não o arquivo, com dono uid 1000 e com escrita. O seed e o servidor gravam num temporário na mesma pasta e depois renomeiam.
- **Subida:** com o `tracks.json` na pasta, o servidor sobe direto, sem internet e sem rodar o seed. Sem o arquivo, o seed gera o `tracks.json` (precisa do Deezer) e depois o servidor sobe. Em seguida, o servidor cria ou completa o `calendar.json`; se a pasta não aceitar escrita, o container sai com erro.
- **Variáveis:** as da tabela acima. A imagem já define `NODE_ENV=production` e `TRACKS_FILE=/data/tracks.json`. Atrás de um proxy reverso, use `TRUST_PROXY=1`.
- **Saúde:** `GET /api/modes` responde 200 quando o app está pronto.

O workflow `.github/workflows/deploy.yml` publica a imagem no GitHub Container Registry (`ghcr.io/oliver-zyn/trackdle`, tags `sha-<commit>` e `latest`) e faz o deploy na VPS a cada push na `master`.

### Outras hospedagens de Node

Também roda em qualquer hospedagem de Node com acesso à internet, como Render ou Railway:

- build: `npm ci && npm run seed`
- start: `npm start`
- variável: `TRUST_PROXY=1`

Use um disco persistente para o `tracks.json` e o `calendar.json` (`TRACKS_FILE` e `CALENDAR_FILE`). Sem ele, o calendário seria criado de novo a cada reinício, e a música dos próximos dias poderia mudar. Se não houver disco, rode pelo menos o seed no build, e não só na subida, para a lista não mudar a cada reinício.

## Status

No ar em https://trackdle.com.br.
