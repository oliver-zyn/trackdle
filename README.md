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

Se o Deezer não responder, o jogo continua aberto e avisa no player e na busca; o botão "tentar de novo" recarrega o áudio.

## Deploy

Roda em qualquer hospedagem de Node com acesso à internet, como Render ou Railway:

- build: `npm ci && npm run seed`
- start: `npm start`
- variável: `TRUST_PROXY=1`

Rode o seed no build, e não só na subida: assim o `tracks.json` fica na imagem publicada e a lista não muda a cada reinício (o que trocaria a música do dia). Não há banco de dados nem disco persistente: o áudio do dia, os links de preview e as buscas ficam em cache na memória.

## Status

Jogável localmente. A demo online ainda não foi publicada.
