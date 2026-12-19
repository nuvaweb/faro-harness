// scripts/release-ci.js — la publicacion automatica desde el CI (FARO 3.0), en tests atomicos.
import { test } from 'node:test';
import assert from 'node:assert';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const r = require('../scripts/release-ci.js');

const CL = '# Changelog\n\n## [Unreleased]\n\n## 3.0.0 — 2026-11-16\n\n### Cambiado\n- Directo a main.\n\n## 2.4.0 — 2026-11-13\n\n- Antes.\n';

test('seccionChangelog: saca solo la seccion de esa version', () => {
  assert.strictEqual(r.seccionChangelog(CL, '3.0.0'), '### Cambiado\n- Directo a main.');
  assert.strictEqual(r.seccionChangelog(CL, '2.4.0'), '- Antes.');
  assert.strictEqual(r.seccionChangelog(CL, '9.9.9'), null);
});

test('planPublicar: version nueva -> tag y notas del CHANGELOG', () => {
  assert.deepStrictEqual(r.planPublicar({ version: '3.0.0', tags: ['v2.4.0'], changelog: CL }), { publicar: true, tag: 'v3.0.0', notas: '### Cambiado\n- Directo a main.' });
});

test('planPublicar: tag ya existente -> no publica (merge de docs/chore)', () => {
  const p = r.planPublicar({ version: '3.0.0', tags: ['v3.0.0'], changelog: CL });
  assert.strictEqual(p.publicar, false);
  assert.match(p.motivo, /ya existe/);
});

test('planPublicar: version invalida no publica', () => {
  assert.strictEqual(r.planPublicar({ version: 'x', tags: [], changelog: CL }).publicar, false);
});


// ---- #75: CHANGELOG y version por FRAGMENTOS (cada PR su fichero; el CI los junta en un PR de release) ----

test('parsearFragmento: secciones ### del fragmento, en orden', () => {
  const f = r.parsearFragmento('### Corregido\n\n- **Uno.** a\n  sigue\n\n### Añadido\n- Dos.\n');
  assert.deepStrictEqual(f, { Corregido: ['- **Uno.** a\n  sigue'], 'Añadido': ['- Dos.'] });
  assert.deepStrictEqual(r.parsearFragmento('- sin seccion\n'), { Cambiado: ['- sin seccion'] }, 'sin ### va a Cambiado');
});

test('juntarFragmentos: agrupa por seccion con el orden de Keep a Changelog', () => {
  const md = r.juntarFragmentos([
    { nombre: '2-b.md', texto: '### Corregido\n- B.\n' },
    { nombre: '1-a.md', texto: '### Añadido\n- A.\n\n### Corregido\n- A2.\n' },
  ]);
  assert.strictEqual(md, '### Añadido\n\n- A.\n\n### Corregido\n\n- A2.\n- B.');
});

test('insertarVersion: la seccion nueva va justo debajo de [Unreleased]', () => {
  const out = r.insertarVersion(CL, '3.1.0', '2026-12-19', '### Añadido\n\n- A.');
  assert.match(out, /## \[Unreleased\]\n\n## 3\.1\.0 — 2026-12-19\n\n### Añadido\n\n- A\.\n\n## 3\.0\.0/);
  assert.strictEqual(r.insertarVersion(CL.replace(/\n/g, '\r\n'), '3.1.0', 'f', 'x').includes('\r\n## 3.1.0 — f\r\n'), true, 'respeta CRLF');
});

test('planRelease: version segun los commits desde el ultimo tag; sin fragmentos o sin bump no prepara', () => {
  const frag = [{ nombre: '1-a.md', texto: '### Corregido\n- A.\n' }];
  assert.deepStrictEqual(r.planRelease({ version: '3.19.1', mensajes: ['fix(x): a', 'docs: b'], fragmentos: frag }),
    { preparar: true, version: '3.19.2', bump: 'patch', notas: '### Corregido\n\n- A.' });
  assert.strictEqual(r.planRelease({ version: '3.19.1', mensajes: ['feat: a'], fragmentos: frag }).version, '3.20.0');
  assert.strictEqual(r.planRelease({ version: '3.19.1', mensajes: ['feat: a'], fragmentos: [] }).preparar, false);
  const docs = r.planRelease({ version: '3.19.1', mensajes: ['docs: a'], fragmentos: frag });
  assert.strictEqual(docs.preparar, false);
  assert.match(docs.motivo, /ningun commit publica/);
});

test('comprobarFragmentos: un PR que publica necesita fragmento y no toca la version a mano', () => {
  const base = { mensajes: ['fix: a'], rama: 'fix/9-a', versionBase: '3.19.1', versionPr: '3.19.1' };
  assert.match(r.comprobarFragmentos({ ...base, fragmentosNuevos: [] }).join('\n'), /changes\/unreleased/);
  assert.deepStrictEqual(r.comprobarFragmentos({ ...base, fragmentosNuevos: ['changes/unreleased/9-a.md'] }), []);
  assert.match(r.comprobarFragmentos({ ...base, versionPr: '3.19.2', fragmentosNuevos: ['changes/unreleased/9-a.md'] }).join('\n'), /la sube el PR de release/);
  assert.deepStrictEqual(r.comprobarFragmentos({ ...base, mensajes: ['docs: a'], fragmentosNuevos: [] }), [], 'docs no publica');
  assert.deepStrictEqual(r.comprobarFragmentos({ ...base, rama: 'release/siguiente', versionPr: '3.19.2', fragmentosNuevos: [] }), [], 'el PR de release si sube la version');
});

test('soloRelease: un cambio que solo toca CHANGELOG, plugin.json y fragmentos no necesita la suite', () => {
  assert.strictEqual(r.soloRelease(['CHANGELOG.md', 'plugins/faro/.claude-plugin/plugin.json', 'changes/unreleased/9-a.md']), true);
  assert.strictEqual(r.soloRelease(['CHANGELOG.md', 'plugins/faro/hooks/harness.js']), false);
  assert.strictEqual(r.soloRelease([]), false, 'sin diff fiable, la suite corre');
});
