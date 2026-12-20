// #107 — En local, el gate de tests corre solo los tests RELACIONADOS con el cambio (vitest --changed,
// jest --changedSince), los que fallaron la vez anterior primero (caché de resultados del runner) y para al
// primer rojo. --completo, --todas y --app corren el conjunto completo. Un verde de «solo relacionados» nunca
// vale como verde completo en la caché de gates.
import { test, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOKS = path.join(RAIZ, 'plugins', 'faro', 'hooks');
const { comandoGate, formaEstable } = createRequire(import.meta.url)(path.join(HOOKS, 'lib', 'gates-comandos.js'));

const dirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-rel-')); dirs.push(d); return d; };
after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const SHA = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2';
const op = (nombre, script, extra = {}) => ({ pm: 'pnpm', nombre, script, cwd: tmp(), env: { ...process.env, FARO_PROC_DIR: tmp() }, ...extra });
const linea = (r) => [r.cmd, ...r.args].join(' ');

test('vitest con relacionados: --changed <base>, para al primer rojo y no falla si no hay tests afectados', () => {
  const r = comandoGate(op('test', 'vitest', { relacionados: SHA }));
  assert.strictEqual(linea(r), `pnpm exec vitest run --pool=forks --maxWorkers=2 --changed ${SHA} --bail=1 --passWithNoTests`);
  assert.strictEqual(r.relacionados, SHA);
  assert.match(r.nota, /relacionados/);
});

test('si el script ya trae --passWithNoTests o --bail no se repiten (vitest aborta con una opcion duplicada)', () => {
  const v = comandoGate(op('test', 'vitest run --passWithNoTests --bail=3', { relacionados: SHA }));
  assert.strictEqual(linea(v), `pnpm exec vitest run --passWithNoTests --bail=3 --pool=forks --maxWorkers=2 --changed ${SHA}`);
  const j = comandoGate(op('test', 'jest --passWithNoTests --bail', { relacionados: SHA }));
  assert.strictEqual(linea(j), `pnpm exec jest --passWithNoTests --bail --ci --maxWorkers=2 --changedSince=${SHA}`);
});

test('jest con relacionados: --changedSince=<base> --bail --passWithNoTests', () => {
  const r = comandoGate(op('test', 'jest', { relacionados: SHA }));
  assert.strictEqual(linea(r), `pnpm exec jest --ci --maxWorkers=2 --changedSince=${SHA} --bail --passWithNoTests`);
  assert.strictEqual(r.relacionados, SHA);
});

test('sin relacionados (pr listo, --todas, --app) el comando es el completo de siempre', () => {
  assert.strictEqual(linea(comandoGate(op('test', 'vitest'))), 'pnpm exec vitest run --pool=forks --maxWorkers=2');
  assert.strictEqual(linea(comandoGate(op('test', 'jest'))), 'pnpm exec jest --ci --maxWorkers=2');
  assert.ok(!comandoGate(op('test', 'vitest')).relacionados);
});

test('lo que el script ya decide se respeta: no se duplica --changed ni --changedSince', () => {
  assert.ok(!comandoGate(op('test', 'vitest --changed', { relacionados: SHA })).relacionados);
  assert.ok(!comandoGate(op('test', 'jest --onlyChanged', { relacionados: SHA })).relacionados);
  assert.ok(!comandoGate(op('test', 'jest --findRelatedTests src/a.ts', { relacionados: SHA })).relacionados);
});

test('script no reconocido, otro gate o base no valida: sin atajos', () => {
  assert.strictEqual(linea(comandoGate(op('test', 'node --test', { relacionados: SHA }))), 'pnpm run test');
  assert.ok(!comandoGate(op('lint', 'eslint .', { relacionados: SHA })).relacionados);
  for (const malo of ['main; rm -rf /', '--exec', 'HEAD', '']) {
    assert.strictEqual(linea(comandoGate(op('test', 'vitest', { relacionados: malo }))), 'pnpm exec vitest run --pool=forks --maxWorkers=2', malo);
  }
});

test('caché: un verde de «solo relacionados» no vale como verde completo, y cambia con la base', () => {
  const completo = op('test', 'vitest');
  const rel = op('test', 'vitest', { relacionados: SHA });
  const otra = op('test', 'vitest', { relacionados: SHA.replace(/^a/, 'b') });
  const f = (o) => JSON.stringify(formaEstable(o, comandoGate(o)));
  assert.notStrictEqual(f(completo), f(rel));
  assert.notStrictEqual(f(rel), f(otra));
});

test('validate --gates por defecto usa relacionados; --completo, --todas y --app no; antes del CI se valida lo tocado y --completo lo amplia', () => {
  const h = fs.readFileSync(path.join(HOOKS, 'harness.js'), 'utf8');
  assert.match(h, /completo: a\.includes\('--completo'\)/, 'opcionesGates entiende --completo');
  assert.match(h, /\[__filename, 'validate', '--gates', \.\.\.\(completo \? \['--completo'\] : \[\]\)\]/, 'antes del CI: validate --gates, y --completo solo si se pide');
  const c = fs.readFileSync(path.join(HOOKS, 'lib', 'code.js'), 'utf8');
  assert.match(c, /relacionados: baseRelacionados\(\)/, 'el gate de tests recibe la base de relacionados');
  assert.match(c, /op\.completo \|\| op\.todas \|\| \(op\.apps && op\.apps\.length\)/, 'sin atajos con --completo, --todas o --app');
});
