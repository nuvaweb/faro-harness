// Contexto del arranque mas corto y mas rapido (#81). Medido en el repo motor: ~1.600 tokens y 10,5 s.
// - La ruta del harness salia entera ~8 veces: se da UNA vez y despues 'harness.js'.
// - ATOMICIDAD y CICLOS salian en cada sesion aunque no cambiaran: solo cuando EMPEORAN.
// - ~5 s eran 'git merge-tree' por cada rama de trabajo, dos veces cada una: cache por sha.
import { test } from 'node:test';
import assert from 'node:assert';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const require = createRequire(import.meta.url);
const { compactarRutasHarness, senalesQueEmpeoran } = require(path.join(HOOKS, 'lib', 'contexto.js'));
const { integradasConCache } = require(path.join(HOOKS, 'lib', 'integradas-cache.js'));

test('compactarRutasHarness: la ruta se da una vez y el resto queda en harness.js', () => {
  const t = 'A: node .claude/hooks/harness.js estado\nB: usa node .claude/hooks/harness.js rama\nC: node .claude/hooks/harness.js pr crear';
  const r = compactarRutasHarness(t);
  assert.strictEqual((r.match(/\.claude\/hooks\/harness\.js/g) || []).length, 1, r);
  assert.match(r.split('\n')[0], /^HARNESS: node \.claude\/hooks\/harness\.js/);
  assert.match(r, /A: harness\.js estado/);
  assert.match(r, /C: harness\.js pr crear/);
});

test('compactarRutasHarness: con una sola mencion no toca nada', () => {
  const t = 'A: node .claude/hooks/harness.js estado';
  assert.strictEqual(compactarRutasHarness(t), t);
});

test('senalesQueEmpeoran: la primera vez se muestra; igual o mejor se calla; peor vuelve a salir', () => {
  let r = senalesQueEmpeoran({}, { atomicidad: 26, ciclos: 5 });
  assert.deepStrictEqual(r.mostrar.sort(), ['atomicidad', 'ciclos']);
  r = senalesQueEmpeoran(r.guardar, { atomicidad: 26, ciclos: 4 });
  assert.deepStrictEqual(r.mostrar, []);
  r = senalesQueEmpeoran(r.guardar, { atomicidad: 27, ciclos: 4 });
  assert.deepStrictEqual(r.mostrar, ['atomicidad']);
  assert.deepStrictEqual(r.guardar, { atomicidad: 27, ciclos: 4 });
});

test('integradasConCache: solo comprueba lo que no esta en cache y no repite', () => {
  const llamadas = [];
  const comprobar = (n) => { llamadas.push(n); return n === 'fix/1-a'; };
  const ramas = [{ nombre: 'fix/1-a', sha: 'a1' }, { nombre: 'fix/2-b', sha: 'b1' }];
  let r = integradasConCache({ ramas, baseSha: 'm1', previo: null, comprobar });
  assert.deepStrictEqual([...r.integradas], ['fix/1-a']);
  assert.deepStrictEqual(llamadas, ['fix/1-a', 'fix/2-b'], 'una comprobacion por rama, no dos');
  llamadas.length = 0;
  r = integradasConCache({ ramas, baseSha: 'm1', previo: r.cache, comprobar });
  assert.deepStrictEqual(llamadas, [], 'con la base igual, todo sale de cache');
  r = integradasConCache({ ramas, baseSha: 'm2', previo: r.cache, comprobar });
  assert.deepStrictEqual(llamadas, ['fix/2-b'], 'si la base avanza, solo se repite la NO integrada');
  r = integradasConCache({ ramas: [{ nombre: 'fix/1-a', sha: 'a2' }], baseSha: 'm2', previo: r.cache, comprobar });
  assert.deepStrictEqual(llamadas, ['fix/2-b', 'fix/1-a'], 'si la rama tiene commits nuevos, se repite');
  assert.deepStrictEqual(Object.keys(r.cache.integradas), ['a2'], 'la cache solo guarda las ramas que existen');
});
