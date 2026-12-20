import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, songKey } from '../src/calendar.ts';
import { normalize as sharedNormalize } from '../public/js/normalize.js';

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

// Um normalize so: o servidor repassa o modulo que o navegador carrega.
test('normalize: servidor e navegador usam a mesma função', () => {
  assert.equal(normalize, sharedNormalize);
});
