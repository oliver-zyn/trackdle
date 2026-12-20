// Modos do jogo. O seed.js usa as playlists para gerar o tracks.json; o server.js
// usa o nome e a descricao no /api/modes, para que mudar um texto aqui valha sem
// gerar o tracks.json de novo (o que mudaria as musicas dos proximos dias).
// O id e a chave do modo no tracks.json, no calendar.json e no localStorage: nao mude.
const CATEGORIES = [
  {
    id: 'popular',
    name: 'Mais Populares',
    description: 'As músicas mais icônicas de todos os tempos',
    playlists: [1257015791, 1036183001],
  },
  {
    id: 'br',
    name: 'Brasil',
    description: 'O melhor da música brasileira',
    playlists: [9544955922, 1505221293, 12994646443, 556502217],
  },
  {
    id: 'rock',
    name: 'Rock',
    description: 'Clássicos do rock em todas as eras',
    playlists: [1914493102, 1306931615],
  },
  {
    id: 'hiphop',
    name: 'Hip-Hop',
    description: 'Os essenciais do rap e hip-hop',
    playlists: [2341704526, 790589061, 6139657744],
  },
  {
    id: 'pop',
    name: 'Pop',
    description: 'Os maiores hits pop',
    playlists: [8291876982, 4888783264],
  },
];

module.exports = { CATEGORIES };
