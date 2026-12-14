import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTimings } from '../src/store-vision-timings.ts';

test('tempos opcionais herdam os globais e convertem segundos para milissegundos', () => {
  const form = new FormData();
  form.set('settleMinMs', '0');
  form.set('urlBarMs', '0.7');
  assert.deepEqual(parseTimings(form), { settleMinMs: 0, urlBarMs: 700 });
  assert.deepEqual(parseTimings(new FormData()), {});
});

test('rejeita tempos fora dos limites e não numéricos', () => {
  for (const value of ['0.1', '3.1', 'Infinity', 'texto']) {
    const form = new FormData();
    form.set('urlBarMs', value);
    assert.equal(typeof parseTimings(form), 'string');
  }
});

 test('espera mínima aceita até 60 segundos', () => {
  const form = new FormData();
  form.set('settleMinMs', '60');
  assert.deepEqual(parseTimings(form), { settleMinMs: 60000 });
  form.set('settleMinMs', '60.001');
  assert.equal(typeof parseTimings(form), 'string');
});
