// asignar-tarea sin asignado y con miembros heredados (#58).
//
// Caso real: en GitLab, asignar-tarea exigia un login y fallaba si el usuario solo heredaba el
// acceso del grupo. Un agente no podia abrir la tarea. Regla:
//   - '-' (o 'nadie') como login, o --sin-asignar, crea la tarea SIN asignado (en las dos forjas).
//   - En GitLab, un miembro HEREDADO del grupo se asigna (GitLab lo permite) con un aviso, en vez de rechazarlo.
import { test } from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const require = createRequire(import.meta.url);
const { extraerAsignado } = require(path.join(HOOKS, 'lib', 'asignado.js'));

test('extraerAsignado: un login normal se respeta', () => {
  const r = extraerAsignado(['Titulo', '@fer', 'slug', 'cuerpo']);
  assert.deepStrictEqual(r, { argv: ['Titulo', '@fer', 'slug', 'cuerpo'], quien: 'fer', sinAsignar: false });
});

test("extraerAsignado: '-' y 'nadie' significan sin asignado y conservan las posiciones", () => {
  for (const v of ['-', 'nadie', 'NADIE']) {
    const r = extraerAsignado(['Titulo', v, 'slug', 'cuerpo']);
    assert.strictEqual(r.sinAsignar, true, v);
    assert.strictEqual(r.quien, '');
    assert.deepStrictEqual(r.argv.slice(2), ['slug', 'cuerpo']);
  }
});

test('extraerAsignado: --sin-asignar quita el login de las posiciones (titulo, slug, cuerpo)', () => {
  const r = extraerAsignado(['Titulo', '--sin-asignar', 'slug', 'cuerpo']);
  assert.strictEqual(r.sinAsignar, true);
  assert.deepStrictEqual(r.argv, ['Titulo', '-', 'slug', 'cuerpo']);
});

test('extraerAsignado: sin login ni marca no es "sin asignar" (sigue pidiendo uso)', () => {
  const r = extraerAsignado(['Titulo']);
  assert.strictEqual(r.sinAsignar, false);
  assert.strictEqual(r.quien, '');
});
