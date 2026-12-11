// 'Refs #N' en el cuerpo ancla la peticion aunque la rama no lleve el numero (#51).
//
// Caso real: la regla de un equipo es 'Refs #N' (no cerrar la issue antes de tiempo). Un agente que
// trabajaba en una rama sin numero ('fix/ajuste-aws') puso 'Refs #12' en el cuerpo y `pr crear` lo
// rechazo por "no anclada": solo contaba 'Closes #N' o el numero de la rama. Las dos reglas chocaban.
//
// Regla: una peticion esta anclada si CIERRA alguna tarea (rama o palabra de cierre) o si REFERENCIA
// alguna ('Refs/Ref/Parte de/Part of/Relates to #N'). Referenciar no cierra: la tarea sigue abierta.
import { test } from 'node:test';
import assert from 'node:assert';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const require = createRequire(import.meta.url);
const { anclaDePeticion, referenciasDePr } = require(path.join(HOOKS, 'lib', 'tarea.js'));

const sorted = (s) => [...s].sort((a, b) => a - b);

test('referenciasDePr: los numeros citados con Refs/Parte de, sin los que se cierran', () => {
  assert.deepStrictEqual(sorted(referenciasDePr({ body: 'Refs #12' })), [12]);
  assert.deepStrictEqual(sorted(referenciasDePr({ body: 'refs #12, #13 y #14' })), [12, 13, 14]);
  assert.deepStrictEqual(sorted(referenciasDePr({ body: 'Parte de #7\nCloses #7' })), [], 'el cierre explicito gana');
  assert.deepStrictEqual(sorted(referenciasDePr({ body: 'ver #5' })), [], 'una mencion suelta no referencia');
  assert.deepStrictEqual(sorted(referenciasDePr({})), []);
});

test('anclaDePeticion: Refs #N en el cuerpo ancla una rama SIN numero y no cierra nada', () => {
  const a = anclaDePeticion({ head: 'fix/ajuste-aws', titulo: 'fix: ajuste', cuerpo: 'Refs #12' });
  assert.strictEqual(a.anclada, true);
  assert.deepStrictEqual(sorted(a.cierra), []);
  assert.deepStrictEqual(sorted(a.referidas), [12]);
});

test('anclaDePeticion: rama sin numero ni referencias no esta anclada', () => {
  const a = anclaDePeticion({ head: 'fix/ajuste-aws', titulo: 'fix: ajuste', cuerpo: 'ver #12' });
  assert.strictEqual(a.anclada, false);
});

test('anclaDePeticion: lo de siempre sigue igual (rama con numero, Closes, Refs de su rama)', () => {
  assert.deepStrictEqual(sorted(anclaDePeticion({ head: 'fix/12-x', titulo: 't', cuerpo: '' }).cierra), [12]);
  assert.deepStrictEqual(sorted(anclaDePeticion({ head: 'fix/x', titulo: 't', cuerpo: 'Closes #3' }).cierra), [3]);
  const r = anclaDePeticion({ head: 'fix/12-x', titulo: 't', cuerpo: 'Refs #12' });
  assert.strictEqual(r.anclada, true);
  assert.deepStrictEqual(sorted(r.cierra), [], 'Refs de su rama no cierra (#91)');
  assert.deepStrictEqual(sorted(r.referidas), [12]);
});
