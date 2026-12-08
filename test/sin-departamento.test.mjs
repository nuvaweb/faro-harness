// #43 — FARO ya no pide ni valida el departamento ('domain') del repo. Un repo que lo conserve
// (incluso con un valor fuera del antiguo catalogo) no recibe avisos ni errores: se ignora en silencio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HOOKS = path.resolve('plugins/faro/hooks');
const factoria = require(path.join(HOOKS, 'lib/tipos.js'));

function repo(config) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-sin-dep-'));
  fs.mkdirSync(path.join(root, 'faro'), { recursive: true });
  fs.writeFileSync(path.join(root, 'faro', 'config.json'), JSON.stringify(config));
  return root;
}

function tipos(root, fm = { clave: 'PRUEBA' }) {
  return factoria({
    fs, path, ROOT: root, ESTADO_FILE: 'faro/ESTADO.md', TIPOS: {}, NO_INSTANCIA: false,
    parseEstado: () => ({ fm }), faroSchema: () => ({}), docsControlados: () => [],
  });
}

test('un domain heredado (aunque no exista en ningun catalogo) no genera avisos ni errores', () => {
  const t = tipos(repo({ domain: 'departamento-inventado' }));
  assert.equal(t.clasificacion().domain, undefined);
  assert.deepEqual(t.tipoLines(), []);
  assert.equal(t.clasificacionIssues, undefined);
});

test('sin domain tampoco se pide: ni "Clasificacion SIN declarar" ni nada parecido', () => {
  const lineas = tipos(repo({})).tipoLines();
  assert.ok(!lineas.some((l) => /clasificaci|departamento|domain/i.test(l)), lineas.join('\n'));
});

test('el concepto, si se declara, se sigue mostrando', () => {
  const lineas = tipos(repo({ concept: 'gratia', domain: 'producto' })).tipoLines();
  assert.equal(lineas.length, 1);
  assert.match(lineas[0], /^CLASIFICACION: concepto gratia/);
  assert.doesNotMatch(lineas[0], /departamento|producto/);
});

test('el esquema ya no tiene catalogo de departamentos', () => {
  const s = JSON.parse(fs.readFileSync(path.join(HOOKS, 'faro-schema.json'), 'utf8'));
  assert.equal(s.enums.dominios, undefined);
  const m = JSON.parse(fs.readFileSync(path.join(HOOKS, 'harness-manifest.json'), 'utf8'));
  assert.ok(!m.metadata_requerida.includes('domain'));
});
