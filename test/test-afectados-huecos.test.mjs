// #77 — `npm run test:afectados` corre el meta-test de dominios cuando el cambio trae ficheros SIN dominio.
// Antes: un test nuevo no declarado ni se ejecutaba y un modulo nuevo sin dominio solo generaba una pregunta;
// el CI (tests-motor-dominios) era el primero en verlo (#68, #70).
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { extraPorHuecos, META } = require('../scripts/test-afectados.js');

const conDominio = new Set(['test/viejo.test.mjs', 'plugins/faro/hooks/lib/viejo.js']);
const dominiosDe = (f) => (conDominio.has(f) ? ['x'] : []);
const existe = () => true;

test('huecos: un test nuevo sin dominio entra el, y entra el meta-test', () => {
  const r = extraPorHuecos({ cambiados: ['test/nuevo-x.test.mjs'], sinDominio: [], dominiosDe, existe });
  assert.deepStrictEqual(r, [META, 'test/nuevo-x.test.mjs']);
});

test('huecos: un modulo nuevo sin dominio (sinDominio del resolver) trae el meta-test', () => {
  const r = extraPorHuecos({ cambiados: ['plugins/faro/hooks/lib/nuevo-x.js'], sinDominio: ['plugins/faro/hooks/lib/nuevo-x.js'], dominiosDe, existe });
  assert.deepStrictEqual(r, [META]);
});

test('huecos: tocar .faro.json o faro/config.json trae el meta-test (cambia la declaracion de dominios)', () => {
  assert.deepStrictEqual(extraPorHuecos({ cambiados: ['.faro.json'], sinDominio: [], dominiosDe, existe }), [META]);
  assert.deepStrictEqual(extraPorHuecos({ cambiados: ['faro/config.json'], sinDominio: [], dominiosDe, existe }), [META]);
});

test('huecos: todo declarado -> nada extra', () => {
  const r = extraPorHuecos({ cambiados: ['test/viejo.test.mjs', 'plugins/faro/hooks/lib/viejo.js', 'docs/x.md'], sinDominio: [], dominiosDe, existe });
  assert.deepStrictEqual(r, []);
});

test('huecos: un test borrado no se intenta ejecutar, pero el meta-test si', () => {
  const r = extraPorHuecos({ cambiados: ['test/borrado.test.mjs'], sinDominio: [], dominiosDe, existe: () => false });
  assert.deepStrictEqual(r, [META]);
});
