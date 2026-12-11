// Cierre fiable (#71). Caso real (orbital, GitLab): los 40 ultimos MR decian solo 'Refs #N' y
// ninguna issue se cerraba al integrar; 8 citaban issues que no existen en el proyecto y algunas
// ramas llevaban un numero distinto del que citaban ('fix/139-x' con 'Refs #138').
//
// Regla: 'pr crear' CIERRA por defecto la issue de la rama ('Closes #N'); 'Refs' solo con --parcial.
// Una peticion que solo cita con Refs y no pide --parcial se para: hay que elegir. Si el numero de la
// rama no es el que cita el cuerpo, se avisa. Y cada issue citada tiene que existir (se comprueba fuera).
import { test } from 'node:test';
import assert from 'node:assert';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const require = createRequire(import.meta.url);
const { cuerpoDePeticion, evaluarTarea } = require(path.join(HOOKS, 'lib', 'tarea.js'));

const sorted = (s) => [...s].sort((a, b) => a - b);

test('rama con numero y sin --parcial: anade Closes #N aunque el cuerpo diga Refs #N', () => {
  const r = cuerpoDePeticion({ head: 'fix/12-x', cuerpo: 'Refs #12', parcial: false });
  assert.match(r.cuerpo, /Closes #12/);
  assert.strictEqual(r.bloqueo, null);
  assert.deepStrictEqual(sorted(r.cierra), [12]);
  assert.ok(r.avisos.some((a) => /--parcial/.test(a)), 'explica que Refs ya no deja la tarea abierta');
});

test('rama con numero y --parcial: Refs #N y nada se cierra', () => {
  const r = cuerpoDePeticion({ head: 'fix/12-x', cuerpo: 'Avanza el flujo.', parcial: true });
  assert.match(r.cuerpo, /Refs #12/);
  assert.doesNotMatch(r.cuerpo, /Closes #12/);
  assert.deepStrictEqual(sorted(r.cierra), []);
  assert.deepStrictEqual(sorted(r.referidas), [12]);
});

test('rama con numero y Closes ya escrito: no se duplica', () => {
  const r = cuerpoDePeticion({ head: 'fix/12-x', cuerpo: 'Closes #12', parcial: false });
  assert.strictEqual((r.cuerpo.match(/Closes #12/g) || []).length, 1);
});

test('rama sin numero que solo dice Refs y sin --parcial: se para y pide elegir', () => {
  const r = cuerpoDePeticion({ head: 'feat/coste-fiable', cuerpo: 'Refs #138', parcial: false });
  assert.ok(r.bloqueo && /Closes #138/.test(r.bloqueo) && /--parcial/.test(r.bloqueo), r.bloqueo);
});

test('rama sin numero con Refs y --parcial: sale tal cual', () => {
  const r = cuerpoDePeticion({ head: 'feat/coste-fiable', cuerpo: 'Refs #138', parcial: true });
  assert.strictEqual(r.bloqueo, null);
  assert.deepStrictEqual(sorted(r.referidas), [138]);
});

test('el numero de la rama no es el que cita el cuerpo: aviso', () => {
  const r = cuerpoDePeticion({ head: 'fix/139-x', cuerpo: 'Refs #138', parcial: false });
  assert.ok(r.avisos.some((a) => /#139/.test(a) && /#138/.test(a)), r.avisos.join(' | '));
});

test('citadas: todas las issues que hay que comprobar que existen', () => {
  const r = cuerpoDePeticion({ head: 'fix/12-x', cuerpo: 'Closes #3\nRefs #4', parcial: false });
  assert.deepStrictEqual(sorted(r.citadas), [3, 4, 12]);
});

test('evaluarTarea: un PR abierto con Refs la deja en revision, no lista para cerrar', () => {
  const issue = { number: 7, state: 'open', labels: [], milestone: { title: 'Fase 1' } };
  const integrado = { number: 1, title: 't', body: 'Refs #7', head: { ref: 'feat/a' }, base: { ref: 'main' }, state: 'closed', merged_at: '2026-12-01T00:00:00Z' };
  const abierto = { number: 2, title: 't', body: 'Refs #7', head: { ref: 'feat/b' }, base: { ref: 'main' }, state: 'open' };
  assert.strictEqual(evaluarTarea(issue, [integrado]).estado, 'mencionada');
  assert.strictEqual(evaluarTarea(issue, [integrado, abierto]).estado, 'en-revision');
});
