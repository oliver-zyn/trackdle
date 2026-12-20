const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { normalize, songKey } = require('../src/calendar');

// Casos do CONTEXT.md: "ao vivo", remaster, "feat" e " - " contam como a mesma musica.
const CASES = [
  ['Dona', 'dona'],
  ['Dona (Ao Vivo)', 'dona'],
  ['Dona - Ao Vivo', 'dona'],
  ['Song (Remastered 2011)', 'song'],
  ['Song - Remastered 2009', 'song'],
  ['Song - 2011 Remaster', 'song'],
  ['Song feat. Someone', 'song'],
  ['Song (feat. Someone)', 'song'],
  ['Song ft. Someone', 'song'],
  ['Song Feat Someone', 'song'],
  ['  Hello  ', 'hello'],
  ['Ob-La-Di, Ob-La-Da', 'ob-la-di, ob-la-da'],
  ['Left Behind', 'left behind'],
  ['Soft Rock', 'soft rock'],
  ['Até o Fim', 'até o fim'],
  ['', ''],
  [null, ''],
  [undefined, ''],
];

test('normalize: versões, remaster, convidado e " - " viram o mesmo título', () => {
  for (const [input, expected] of CASES) {
    assert.equal(normalize(input), expected, `normalize(${JSON.stringify(input)})`);
  }
});

test('songKey: a versão ao vivo é a mesma música; outro artista não', () => {
  const original = { title: 'Dona', artist: 'Roupa Nova' };
  assert.equal(songKey({ title: 'Dona (Ao Vivo)', artist: 'Roupa Nova' }), songKey(original));
  assert.equal(songKey({ title: 'DONA - Remastered', artist: 'roupa nova' }), songKey(original));
  assert.notEqual(songKey({ title: 'Dona', artist: 'Outra Banda' }), songKey(original));
});

// A mesma regra existe no front (public/app.js), usada no palpite e na busca.
// Mudou um, mude o outro: este teste falha se os dois divergirem em algum dos
// casos acima (textos, null e undefined; titulos e artistas sao sempre texto).
test('normalize do front (public/app.js) igual ao do servidor', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf-8');
  const startAt = source.indexOf('function normalize(');
  assert.ok(startAt >= 0, 'public/app.js sem function normalize(');
  let depth = 0;
  let endAt = -1;
  for (let i = source.indexOf('{', startAt); i < source.length; i++) {
    if (source[i] === '{') depth++;
    if (source[i] === '}' && --depth === 0) {
      endAt = i + 1;
      break;
    }
  }
  assert.ok(endAt > startAt, 'function normalize( sem fim no public/app.js');
  const front = vm.runInNewContext(`(${source.slice(startAt, endAt)})`);
  for (const [input] of CASES) {
    assert.equal(front(input), normalize(input), `front x servidor com ${JSON.stringify(input)}`);
  }
});
