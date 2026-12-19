# Trackdle

Jogo diário para quem gosta de música: ouça um trecho e descubra a música do dia em até 5 tentativas.

![Demo](docs/demo.png)

## Como jogar

- Escolha um modo: Mais Populares, Brasil, Rock, Hip-Hop ou Pop. Cada modo tem a sua música do dia, a mesma para todos os jogadores.
- Aperte play para ouvir o trecho e digite o nome da música ou do artista. As sugestões vêm da busca do Deezer.
- A cada erro ou pulo, o trecho fica mais longo (1, 2, 5, 10 e 16 segundos) e a capa do álbum fica menos borrada.
- Cores das tentativas: verde é acerto, amarelo é artista certo com a música errada, vermelho é erro e cinza é pulo.
- No fim, compartilhe o resultado em emojis e acompanhe as estatísticas (vitórias, sequência e distribuição de tentativas).
- A música muda à meia-noite UTC (21h no horário de Brasília).

## Stack

- Node.js 18+ e Express 4 (servidor e API)
- HTML, CSS e JavaScript puro no front (`public/`)
- API pública do Deezer: músicas das playlists, capas, previews de 30 segundos e busca

Projeto pessoal, sem vínculo com o Deezer.

## Como rodar

Pré-requisito: Node.js 18 ou mais novo.

```bash
npm install
npm start
```

Abra http://localhost:3000. Na primeira vez, o `npm start` roda o seed (`seed.js`), que busca as músicas nas playlists do Deezer e grava o `tracks.json` (leva uns 10 segundos). Para atualizar a lista depois, rode `npm run seed`. A música do dia sai da posição na lista, então um seed novo pode trocar a música no meio do dia.

Variáveis de ambiente (todas opcionais):

| Variável | Para quê |
|---|---|
| `PORT` | Porta do servidor (padrão `3000`). |
| `TRUST_PROXY` | Quantos proxies ficam na frente do app. Use `1` em hospedagens como Render e Railway, para o limite de buscas valer por jogador. |
| `RELOAD_SECRET` | Libera o `POST /api/reload` (header `x-reload-secret`), que relê o `tracks.json` sem reiniciar o servidor. |
| `TRACKS_FILE` | Caminho do `tracks.json`, lido pelo servidor e gravado pelo seed (padrão `tracks.json` na raiz do projeto). Na imagem Docker, `/data/tracks.json`. |

Se o Deezer não responder, o jogo continua aberto e avisa no player e na busca; o botão "tentar de novo" recarrega o áudio.

## Deploy

Não há banco de dados: as músicas ficam no `tracks.json`, e o áudio do dia, os links de preview e as buscas ficam em cache na memória. Guarde o `tracks.json` de produção: um arquivo novo pode trocar a música do dia.

### Docker

O `Dockerfile` usa o Node 24 (Alpine), instala só as dependências de produção e roda sem root, com o usuário `node` (uid 1000). O `tracks.json` não entra na imagem: fica no volume `/data`.

```bash
docker build -t trackdle .
mkdir -p data && sudo chown 1000:1000 data   # se tiver, copie o tracks.json para data/
docker run -p 3000:3000 -v "$PWD/data:/data" -e TRUST_PROXY=1 trackdle
```

- **Volume:** monte uma pasta em `/data`, e não o arquivo, com dono uid 1000. O seed grava num temporário na mesma pasta e depois renomeia.
- **Subida:** com o `tracks.json` na pasta, o servidor sobe direto, sem internet e sem rodar o seed (a pasta pode ser só de leitura). Sem o arquivo, o seed gera o `tracks.json` (precisa do Deezer) e depois o servidor sobe. Se faltar o arquivo e a pasta não aceitar escrita, o container sai com erro.
- **Variáveis:** as da tabela acima. A imagem já define `NODE_ENV=production` e `TRACKS_FILE=/data/tracks.json`. Atrás de um proxy reverso, use `TRUST_PROXY=1`.
- **Saúde:** `GET /api/modes` responde 200 quando o app está pronto.

O workflow `.github/workflows/deploy.yml` publica a imagem no GitHub Container Registry (`ghcr.io/oliver-zyn/trackdle`, tags `sha-<commit>` e `latest`) e faz o deploy na VPS a cada push na `master`.

### Outras hospedagens de Node

Também roda em qualquer hospedagem de Node com acesso à internet, como Render ou Railway:

- build: `npm ci && npm run seed`
- start: `npm start`
- variável: `TRUST_PROXY=1`

Sem disco persistente, rode o seed no build, e não só na subida: assim o `tracks.json` fica na imagem publicada e a lista não muda a cada reinício (o que trocaria a música do dia).

## Status

Jogável localmente. A demo online ainda não foi publicada.
