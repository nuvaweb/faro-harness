// CONSTANCIA DE LA VALIDACION LOCAL (lib/constancia.js): cada MR/PR lleva un comentario con lo que paso en
// local (SHA, cada gate y su resultado, avisos de subida), para que quien aprueba no tenga que fiarse ni repetir.
import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const req = createRequire(import.meta.url);
const C = req(path.join(HOOKS, 'lib', 'constancia.js'));
// Tokens FALSOS montados por partes: escritos enteros, el escaneo de secretos del CI los toma por reales.
const FALSO_GH = 'ghp' + '_' + 'abcdefghijklmnopqrstuvwxyz123456';
const FALSO_GL = 'glpat' + '-' + 'abcdefghijklmnopqrst';
const S = req(path.join(HOOKS, 'lib', 'subida.js'));
const leer = (...p) => fs.readFileSync(path.join(HOOKS, ...p), 'utf8');

test('resumenGates: estado, reutilizado y la linea de recuento de tests como detalle', () => {
  const g = C.resumenGates([
    ['typecheck', { status: 'pass', out: 'sin errores' }],
    ['test', { status: 'pass', out: 'compilando\n\u001b[32mℹ tests 42\u001b[0m\nℹ pass 42\nℹ duration_ms 10' }],
    ['lint', { status: 'pass', out: 'gate lint reutilizado', reutilizado: true }],
    ['build', { status: 'fail', out: 'conectando https://user:secreto@host\nfallo con ' + FALSO_GH }],
  ]);
  assert.deepStrictEqual(g.map((x) => [x.gate, x.estado, x.reutilizado]), [['typecheck', 'pass', false], ['test', 'pass', false], ['lint', 'pass', true], ['build', 'fail', false]]);
  assert.strictEqual(g[1].detalle, 'ℹ tests 42 · ℹ pass 42', 'recuento sin colores ANSI');
  assert.strictEqual(g[3].detalle, '', 'una linea libre (puede llevar secretos) nunca se publica: solo el recuento');
});

test('detalle publico: tacha credenciales y neutraliza @, HTML y barras aunque vengan en el recuento', () => {
  const d = C.lineaResumen('ℹ pass 3 | @equipo <b>x</b> ' + FALSO_GL);
  assert.doesNotMatch(d, /glpat-|<b>|@equipo/);
  assert.match(d, /\[oculto\]/);
  assert.match(d, /\\\|/);
});

test('comentario: tabla de gates con el SHA validado, resumen honesto y avisos', () => {
  const v = { sha: 'abcdef1234', fecha: '2026-12-21T10:11:12Z', alcance: 'Gates por app: api', gates: C.resumenGates([['test', { status: 'pass', out: 'ℹ pass 3' }], ['build', { status: 'skip', out: 'no hay' }]]) };
  const t = C.comentario(v, { sha: 'abcdef1234', avisos: ['Cambio grande: 620 lineas'] });
  assert.ok(t.startsWith(C.MARCA));
  assert.match(t, /`abcdef12`/);
  assert.match(t, /1 en verde, 1 sin evaluar o sin aplicar/, 'un gate que no aplica no cuenta como verde');
  assert.match(t, /\| test \| ✅ pasa \| ℹ pass 3 \|/);
  assert.match(t, /> Gates por app: api/);
  assert.match(t, /Avisos de la subida[\s\S]*Cambio grande/);
  assert.match(C.comentario({ ...v, gates: C.resumenGates([['test', { status: 'fail', out: 'x' }]]) }, { sha: 'abcdef1234' }), /❌[^\n]*1 en rojo/);
});

test('comentario: sin validar o con otro commit validado, lo dice y no inventa resultados', () => {
  assert.match(C.comentario(null, { sha: 'ab12', sinValidar: true }), /no se validó en local/);
  const otro = C.comentario({ sha: 'zz99', gates: [{ gate: 'test', estado: 'pass' }] }, { sha: 'ab12' });
  assert.match(otro, /No hay validación local registrada para `ab12`/);
  assert.doesNotMatch(otro, /\| test \|/);
});

test('subida: registrar guarda el detalle de los gates y leerValidacion lo devuelve', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-constancia-'));
  spawnSync('git', ['init', '-q'], { cwd: dir });
  assert.ok(S.registrar(dir, 'abc', { gates: [{ gate: 'test', estado: 'pass' }], alcance: 'todo' }));
  const v = S.leerValidacion(dir);
  assert.strictEqual(v.sha, 'abc');
  assert.deepStrictEqual(v.gates, [{ gate: 'test', estado: 'pass' }]);
  assert.ok(S.validado(dir, 'abc'), 'el aviso de push sigue funcionando');
});

test('sinSesion: quita la linea Claude-Session del cuerpo de la peticion y deja el resto', () => {
  const t = C.sinSesion('## Qué cambia\n\n- algo\n\nClaude-Session: https://claude.ai/code/abc\n');
  assert.strictEqual(t, '## Qué cambia\n\n- algo');
  assert.match(leer('harness.js'), /let cuerpoBase = constanciaMod\(\)\.sinSesion\(cuerpo\)/);
});

test('cableado: validate registra el detalle; pr crear y pr listo dejan la constancia; ambas forjas comentan la peticion', () => {
  const h = leer('harness.js');
  assert.match(h, /gatesConstancia = constanciaMod\(\)\.resumenGates\(_gr\)/);
  assert.match(h, /const _d = \{ gates: gatesConstancia[^}]*\}; const _sha = git\('rev-parse', 'HEAD'\); subidaMod\(\)\.registrar\(ROOT, _sha, _d\)/);
  assert.match(h, /if \(!borrador\) await dejarConstancia\(m, r\.numero \|\| r\.iid, a, avisos\)/);
  assert.match(h, /if \(!r\.yaListo \|\| p\.publicada\) await dejarConstancia\(m, numeroDePeticion\(r\), a, avisos\)/);
  assert.match(h, /constancia_validacion === false/, 'se puede apagar por configuracion');
  assert.match(leer('lib', 'forge-gitlab-tareas.js'), /merge_requests\/\$\{iid\}\/notes/, 'GitLab comenta en la MR, no en la issue del mismo numero');
  assert.match(leer('lib', 'github.js'), /comentarPeticion: comentarIssue/, 'en GitHub un PR comenta como issue');
  assert.ok(req(path.join(HOOKS, 'lib', 'forge-contrato.js')).OPERACIONES.includes('comentarPeticion'));
});
