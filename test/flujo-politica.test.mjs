// lib/flujo.js — la politica del flujo directo a main (FARO 3.0), en tests atomicos (sin git ni red).
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const f = require('../plugins/faro/hooks/lib/flujo.js');

test('config: por defecto main, auto-merge y squash', () => {
  assert.deepStrictEqual({ ...f.config({ env: {}, cfgRepo: {} }) }, { rama_principal: 'main', auto_merge: true, metodo_merge: 'squash', borrador: false });
});

test('config: el repo manda sobre el defecto y el entorno sobre el repo', () => {
  const repo = { rama_principal: 'master', auto_merge: false, metodo_merge: 'merge' };
  assert.deepStrictEqual({ ...f.config({ env: {}, cfgRepo: repo }) }, { rama_principal: 'master', auto_merge: false, metodo_merge: 'merge', borrador: false });
  const env = { FARO_RAMA_PRINCIPAL: 'trunk', FARO_AUTO_MERGE: '1', FARO_METODO_MERGE: 'rebase' };
  assert.deepStrictEqual({ ...f.config({ env, cfgRepo: repo }) }, { rama_principal: 'trunk', auto_merge: true, metodo_merge: 'rebase', borrador: false });
});

test('una rama principal que git leeria como opcion o no es un nombre valido cae al defecto', () => {
  for (const mala of ['--upload-pack=x', '-main', 'a..b', 'ma in', 'x.lock', 'rama/', 'a;b']) {
    assert.strictEqual(f.config({ env: { FARO_RAMA_PRINCIPAL: mala }, cfgRepo: {} }).rama_principal, 'main', mala);
  }
  assert.strictEqual(f.config({ env: { FARO_RAMA_PRINCIPAL: 'release/v3' }, cfgRepo: {} }).rama_principal, 'release/v3');
});

test('config: un metodo de merge desconocido cae al defecto', () => {
  assert.strictEqual(f.config({ env: { FARO_METODO_MERGE: 'pulpo' }, cfgRepo: {} }).metodo_merge, 'squash');
});

test('config: lee "flujo" de .faro.json del repo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-flujo-'));
  fs.writeFileSync(path.join(dir, '.faro.json'), JSON.stringify({ flujo: { auto_merge: false } }));
  assert.strictEqual(f.config({ root: dir, env: {} }).auto_merge, false);
});

test('tipoDeRama: Conventional, alias heredados y ramas que no son de trabajo', () => {
  assert.strictEqual(f.tipoDeRama('feat/12-algo'), 'feat');
  assert.strictEqual(f.tipoDeRama('hotfix/3-x'), 'fix');
  assert.strictEqual(f.tipoDeRama('feature/x'), 'feat');
  assert.strictEqual(f.tipoDeRama('spike/x'), 'chore');
  assert.strictEqual(f.tipoDeRama('main'), null);
  assert.strictEqual(f.tipoDeRama('develop'), null);
});

test('analizarTitulo: tipo, alcance y ruptura', () => {
  assert.deepStrictEqual(f.analizarTitulo('feat(flujo)!: directo a main'), { ok: true, tipo: 'feat', alcance: 'flujo', ruptura: true, descripcion: 'directo a main' });
  assert.strictEqual(f.analizarTitulo('fix: x').ok, true);
  assert.strictEqual(f.analizarTitulo('Arreglo cosas').ok, false);
  assert.strictEqual(f.analizarTitulo('magia: x').ok, false);
});

test('tituloConventional: respeta uno valido y construye desde la rama si no lo es', () => {
  assert.strictEqual(f.tituloConventional('fix/4-x', 'feat: ya vale'), 'feat: ya vale');
  assert.strictEqual(f.tituloConventional('hotfix/4-x', 'Login roto'), 'fix: login roto');
  assert.strictEqual(f.tituloConventional('feat/7-flujo-directo', ''), 'feat: flujo directo');
});

test('bumpDe: el mayor manda; docs/chore no publican', () => {
  assert.strictEqual(f.bumpDe(['docs: x', 'chore: y']), null);
  assert.strictEqual(f.bumpDe(['fix: x', 'docs: y']), 'patch');
  assert.strictEqual(f.bumpDe(['fix: x', 'feat: y']), 'minor');
  assert.strictEqual(f.bumpDe(['feat!: x', 'fix: y']), 'major');
  assert.strictEqual(f.bumpDe(['fix: x\n\nBREAKING CHANGE: se quita develop']), 'major');
  assert.strictEqual(f.bumpDe(['Merge branch x']), null);
});

test('siguienteVersion', () => {
  assert.strictEqual(f.siguienteVersion('2.4.0', 'major'), '3.0.0');
  assert.strictEqual(f.siguienteVersion('v2.4.1', 'minor'), '2.5.0');
  assert.strictEqual(f.siguienteVersion('2.4.1', 'patch'), '2.4.2');
  assert.strictEqual(f.siguienteVersion('2.4.1', null), '2.4.1');
  assert.strictEqual(f.siguienteVersion('nada', 'patch'), null);
});

test('avisoRetirado: dice que se retiro y por donde se va ahora', () => {
  const t = f.avisoRetirado('consolidar');
  assert.match(t, /3\.0/);
  assert.match(t, /PR a main/);
});

// UNA RAMA -> UN PR -> UNA ISSUE (regla firme): 'pr crear' no abre una segunda peticion para la misma
// rama ni una que cierre varias issues.
test('validarPeticion: rama sin peticion y una sola issue -> se puede abrir', () => {
  assert.deepStrictEqual(f.validarPeticion({ rama: 'feat/7-x', prAbierto: null, cierra: new Set([7]) }), { ok: true });
  assert.deepStrictEqual(f.validarPeticion({ rama: 'chore/docs', cierra: [] }), { ok: true });
});

test('validarPeticion: la rama ya tiene peticion -> no se abre otra; se dice que basta con push', () => {
  const v = f.validarPeticion({ rama: 'feat/7-x', prAbierto: 'https://forja/pr/3', cierra: new Set([7]) });
  assert.strictEqual(v.ok, false);
  assert.match(v.motivo, /https:\/\/forja\/pr\/3/);
  assert.match(v.motivo, /git push/);
});

test('validarPeticion: una peticion que cerraria varias issues -> un PR por issue', () => {
  const v = f.validarPeticion({ rama: 'feat/7-x', cierra: new Set([9, 7, 7]) });
  assert.strictEqual(v.ok, false);
  assert.match(v.motivo, /2 issues \(#7, #9\)/);
  assert.match(v.motivo, /Un PR por issue/);
});

test('etiquetasDePeticion: hereda las de la issue, sin repetir', () => {
  assert.deepEqual(f.etiquetasDePeticion({ titulo: 'feat: x', etiquetasIssue: ['bug', 'app:web', 'bug'] }), { etiquetas: ['bug', 'app:web'], tipo: 'requerimiento' });
});
test('etiquetasDePeticion: suma las pedidas (config y --etiqueta) sin repetir por mayusculas', () => {
  assert.deepEqual(f.etiquetasDePeticion({ titulo: 'fix: x', etiquetasIssue: ['app:web'], extra: ['App:Web', 'prioridad:alta'] }), { etiquetas: ['app:web', 'prioridad:alta'], tipo: 'bug' });
});
test('esEtiquetaDeTipo: reconoce el tipo del catalogo en sus formas de cada forja', () => {
  const cat = [{ slug: 'bug', github: 'bug' }, { slug: 'requerimiento', github: null }, { slug: 'urgente', transversal: true }];
  for (const n of ['bug', 'faro:bug', 'tipo::Requerimiento', 'faro:requerimiento']) assert.equal(f.esEtiquetaDeTipo(n, cat), true, n);
  for (const n of ['app:web', 'faro:urgente', 'enhancement']) assert.equal(f.esEtiquetaDeTipo(n, cat), false, n);
});
test('etiquetasDePeticion: sin issue, el SLUG de tipo del catalogo segun el titulo (la forja lo resuelve)', () => {
  assert.deepEqual(f.etiquetasDePeticion({ titulo: 'fix(guardas): algo' }), { etiquetas: [], tipo: 'bug' });
  assert.deepEqual(f.etiquetasDePeticion({ titulo: 'feat!: algo' }), { etiquetas: [], tipo: 'requerimiento' });
  assert.deepEqual(f.etiquetasDePeticion({ titulo: 'ci: algo' }), { etiquetas: [], tipo: 'infra' });
  assert.deepEqual(f.etiquetasDePeticion({ titulo: 'titulo libre' }), { etiquetas: [], tipo: 'tarea' });
});
test('validarPeticion: peticion ya abierta -> marca la existente para que pr crear solo suba commits', () => {
  assert.strictEqual(f.validarPeticion({ rama: 'feat/7-x', prAbierto: 'u', cierra: [7] }).existente, 'u');
});
