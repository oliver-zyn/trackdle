import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize, songKey } from '../src/calendar.ts';
import { normalize as sharedNormalize } from '../public/js/normalize.js';
import { judgeGuess } from '../public/js/rules.js';
import { uniqueTracks } from '../src/search.ts';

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
  ['Canção [Remastered 2011]', 'canção'],
  ['Canção [feat. Outra]', 'canção'],
  ['Canção [Ao Vivo] [Remastered]', 'canção'],
  ['Canção (feat. Outra) [Ao Vivo]', 'canção'],
  ['Canção [Ao Vivo] - Remastered 2011', 'canção'],
  ['Canção (Ao Vivo) - Remastered 2011', 'canção'],
  ['Canção [Ao Vivo] Parte 2', 'canção parte 2'],
  ['Canção (Ao Vivo) (Remastered) Parte 2', 'canção parte 2'],
  ['Canção (Ao Vivo), Pt. 2', 'canção, pt. 2'],
  ['Canção [Ao Vivo], Pt. 2', 'canção, pt. 2'],
  ['Canção (Ao Vivo)!', 'canção!'],
  ['(Bônus) Canção', 'canção'],
  ['Canção[Ao Vivo]', 'canção'],
  ['Canção – Ao Vivo', 'canção'],
  ['Canção — Remastered 2011', 'canção'],
  ['1999–2000', '1999–2000'],
  ['[Intro]', '[intro]'],
  ['[Intro] - Ao Vivo', '[intro]'],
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

test('palpite: a versão com colchetes ou travessão acerta, e a busca mostra uma só', () => {
  const answer = { title: 'Canção', artist: 'Artista' };
  const versions = ['Canção (Remastered 2011)', 'Canção [Remastered 2011]', 'Canção [feat. Outra]', 'Canção – Ao Vivo', 'Canção — Ao Vivo'];
  for (const title of versions) assert.equal(judgeGuess({ title, artist: 'Artista' }, answer).correct, true, title);
  for (const title of ['Canção 2', 'Outra [Canção]', '[Canção]']) {
    assert.equal(judgeGuess({ title, artist: 'Artista' }, answer).correct, false, title);
  }
  const found = uniqueTracks(['Canção', ...versions].map(title => ({ title, artist: { name: 'Artista' } })), 5);
  assert.deepEqual(found, [answer]);
});

// Um normalize so: o servidor repassa o modulo que o navegador carrega.
test('normalize: servidor e navegador usam a mesma função', () => {
  assert.equal(normalize, sharedNormalize);
});
