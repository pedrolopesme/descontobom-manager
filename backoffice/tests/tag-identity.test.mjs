import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRelated, parseTagIdentity } from '../src/tag-identity.ts';

const form = (fields) => { const f = new FormData(); for (const [k, v] of Object.entries(fields)) f.set(k, v); return f; };

test('relacionadas: minúsculas, sem repetidos, sem vazios e sem a própria tag', () => {
  assert.deepEqual(parseRelated('achadinhos, Frete-Gratis ,,cupom, achadinhos, 50-porcento-off', '50-porcento-off'), ['achadinhos', 'frete-gratis', 'cupom']);
});

test('vitrine completa da tag', () => {
  const r = parseTagIdentity(form({ display_name: '50% OFF', principal: '1', theme_id: '1', featured_rank: '2', color: '#7732e3', emoji: '✂️', tagline: 'Metade do preço', about: 'a\r\nb', related: 'achadinhos,cupom' }), '50-porcento-off');
  assert.deepEqual(r, { ok: true, value: { displayName: '50% OFF', principal: 1, themeId: 1, featuredRank: 2, color: '#7732E3', emoji: '✂️', tagline: 'Metade do preço', about: 'a\nb', related: ['achadinhos', 'cupom'] } });
});

test('tema ou destaque tornam a tag principal; vazio volta ao padrão', () => {
  assert.equal(parseTagIdentity(form({ theme_id: '3' })).value.principal, 1);
  assert.equal(parseTagIdentity(form({ featured_rank: '1' })).value.principal, 1);
  assert.deepEqual(parseTagIdentity(form({})).value, { displayName: null, principal: 0, themeId: null, featuredRank: null, color: null, emoji: null, tagline: null, about: null, related: [] });
});

test('recusa valores inválidos', () => {
  assert.equal(parseTagIdentity(form({ color: 'roxo' })).ok, false);
  assert.equal(parseTagIdentity(form({ featured_rank: '7' })).ok, false);
  assert.equal(parseTagIdentity(form({ theme_id: '1;DROP' })).ok, false);
  assert.equal(parseTagIdentity(form({ tagline: 'x'.repeat(121) })).ok, false);
  assert.equal(parseTagIdentity(form({ display_name: 'x'.repeat(41) })).ok, false);
  assert.equal(parseTagIdentity(form({ related: 'a,b,c,d,e,f,g' })).ok, false);
  assert.equal(parseTagIdentity(form({ related: 'frete grátis' })).ok, false);
});
