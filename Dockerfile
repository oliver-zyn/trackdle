# Imagem de producao do Trackdle. O tracks.json e o calendar.json ficam fora da
# imagem, no volume /data: sem o tracks.json, a subida roda o seed (precisa do
# Deezer) e grava o arquivo la. O servidor cria e completa o calendar.json, entao
# o /data precisa aceitar escrita.
FROM node:24-alpine

ENV NODE_ENV=production \
    TRACKS_FILE=/data/tracks.json

WORKDIR /app

COPY package.json package-lock.json ./
# --ignore-scripts: nenhum script de instalacao de dependencia roda no build.
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# O Node 24 roda os .ts direto (sem build): o src/ entra como esta no repo.
COPY src ./src
COPY public ./public

# O codigo fica do root (so leitura para o app); o /data e do usuario node (uid
# 1000), o mesmo dono que a pasta do volume precisa ter no servidor.
RUN mkdir /data && chown node:node /data
USER node

EXPOSE 3000

# Com o tracks.json valido, o seed sai na hora, sem rede e sem gravar nada. O
# exec deixa o node como PID 1, para ele receber o SIGTERM do docker stop.
CMD ["sh", "-c", "node src/seed.ts --if-missing && exec node src/server.ts"]
