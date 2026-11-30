// #37: los aprendizajes se citan ANTES de editar y sin depender del indice del grafo, una vez por sesion.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const HOOKS = path.join(RAIZ, 'plugins', 'faro', 'hooks');
const HARNESS = path.join(HOOKS, 'harness.js');
const LIB = path.join(HOOKS, 'lib', 'grafo');
const A = require(path.join(LIB, 'aprendizajes.js'));
const I = require(path.join(LIB, 'indice.js'));
const E = require(path.join(LIB, 'empuje.js'));

const escribir = (dir, rel, txt) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, txt); };
function repo(extra = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-aph-'));
  spawnSync('git', ['init', '-q'], { cwd: d, windowsHide: true });
  escribir(d, 'faro/ESTADO.md', '# estado\n');
  escribir(d, 'src/b.js', 'module.exports = 1;\n');
  escribir(d, 'src/a.js', "const b = require('./b.js');\nmodule.exports = b;\n");
  for (const [rel, txt] of Object.entries(extra)) escribir(d, rel, txt);
  return d;
}
// Estado de sesion aislado por test: el hook guarda ahi lo ya dicho.
function pre(d, rel, { sesion = 's1', datos, payload } = {}) {
  const dirDatos = datos || fs.mkdtempSync(path.join(os.tmpdir(), 'faro-datos-'));
  const input = payload !== undefined ? payload : JSON.stringify({
    session_id: sesion, cwd: d, hook_event_name: 'PreToolUse', tool_name: 'Edit',
    tool_input: { file_path: path.isAbsolute(rel) ? rel : path.join(d, rel) },
  });
  const r = spawnSync(process.execPath, [HARNESS, 'grafo-hook', 'pre'], {
    cwd: d, encoding: 'utf8', timeout: 60000, windowsHide: true, input,
    env: { ...process.env, CLAUDE_PROJECT_DIR: d, CLAUDE_PLUGIN_DATA: dirDatos },
  });
  const out = (r.stdout || '').trim();
  return { status: r.status, out, ctx: out ? JSON.parse(out).hookSpecificOutput.additionalContext : '', datos: dirDatos };
}

test('pre: sin indice del grafo cita el cuidado del fichero antes de editar, sin decidir permisos', () => {
  const d = repo();
  A.guardar(d, { tipo: 'cuidado', titulo: 'B se lee en caliente', toca: ['src/b.js'], cuerpo: 'detalle largo que no se inyecta' });
  assert.ok(!fs.existsSync(I.rutaIndice(d)), 'no hay indice');
  const r = pre(d, 'src/b.js');
  assert.strictEqual(r.status, 0);
  const j = JSON.parse(r.out);
  assert.strictEqual(j.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.ok(!r.out.includes('permissionDecision'));
  assert.match(r.ctx, /ojo AP-001 \[cuidado\] B se lee en caliente/);
  assert.match(r.ctx, /faro\/gestion\/aprendizajes\/AP-001-b-se-lee-en-caliente\.md/);
  assert.doesNotMatch(r.ctx, /detalle largo/, 'el cuerpo se lee a demanda, no se inyecta');
});

test('pre: cada AP se cita una vez por sesion; otra sesion lo vuelve a ver', () => {
  const d = repo();
  A.guardar(d, { tipo: 'cuidado', titulo: 'Carpeta delicada', toca: ['src/'], cuerpo: 'x' });
  const r1 = pre(d, 'src/b.js');
  assert.match(r1.ctx, /AP-001/);
  assert.strictEqual(pre(d, 'src/b.js', { datos: r1.datos }).out, '', 'mismo fichero, misma sesion');
  assert.strictEqual(pre(d, 'src/a.js', { datos: r1.datos }).out, '', 'otro fichero bajo el mismo AP, misma sesion');
  assert.match(pre(d, 'src/b.js', { datos: r1.datos, sesion: 's2' }).ctx, /AP-001/);
});

test('pre: silencio y salida 0 sin aprendizajes, sin AP del fichero, fuera del repo o con basura', () => {
  const d = repo();
  assert.deepStrictEqual([pre(d, 'src/b.js').status, pre(d, 'src/b.js').out], [0, '']);
  A.guardar(d, { tipo: 'cuidado', titulo: 'Solo B', toca: ['src/b.js'], cuerpo: 'x' });
  assert.strictEqual(pre(d, 'src/a.js').out, '');
  assert.strictEqual(pre(d, path.join(os.tmpdir(), 'fuera.js')).out, '');
  const basura = pre(d, 'src/b.js', { payload: 'basura' });
  assert.deepStrictEqual([basura.status, basura.out], [0, '']);
  assert.strictEqual(pre(d, 'src/b.js', { payload: JSON.stringify({ session_id: 's1', tool_input: {} }) }).out, '');
});

test('pre: como mucho 3 AP, cuidados primero, y el resto contado', () => {
  const d = repo();
  A.guardar(d, { tipo: 'decidido', titulo: 'Decidido uno', toca: ['src/b.js'], cuerpo: 'x' });
  A.guardar(d, { tipo: 'descartado', titulo: 'Descartado uno', toca: ['src/b.js'], cuerpo: 'x' });
  A.guardar(d, { tipo: 'decidido', titulo: 'Decidido dos', toca: ['src/b.js'], cuerpo: 'x' });
  A.guardar(d, { tipo: 'cuidado', titulo: 'Cuidado uno', toca: ['src/b.js'], cuerpo: 'x' });
  A.guardar(d, { tipo: 'decidido', titulo: 'Decidido tres', toca: ['src/b.js'], cuerpo: 'x' });
  const lineas = pre(d, 'src/b.js').ctx.split('\n');
  const aps = lineas.filter((l) => /AP-\d{3}/.test(l) && !l.startsWith('aprender:'));
  assert.strictEqual(aps.length, 3, lineas.join('\n'));
  assert.match(aps[0], /AP-004 \[cuidado\]/);
  assert.match(aps[1], /AP-002 \[descartado\]/);
  assert.ok(lineas.some((l) => /\+2 más/.test(l)), lineas.join('\n'));
});

test('pre: grafo.aprendizajes:false lo apaga; grafo.empuje:false no', () => {
  const d = repo();
  A.guardar(d, { tipo: 'cuidado', titulo: 'B delicado', toca: ['src/b.js'], cuerpo: 'x' });
  escribir(d, 'faro/config.json', JSON.stringify({ grafo: { empuje: false } }));
  assert.match(pre(d, 'src/b.js').ctx, /AP-001/);
  escribir(d, 'faro/config.json', JSON.stringify({ grafo: { aprendizajes: false } }));
  assert.strictEqual(pre(d, 'src/b.js').out, '');
});

test('pre: un AP sustituido no se cita', () => {
  const d = repo();
  A.guardar(d, { tipo: 'cuidado', titulo: 'Viejo', toca: ['src/b.js'], cuerpo: 'x' });
  A.guardar(d, { tipo: 'cuidado', titulo: 'Nuevo', toca: ['src/b.js'], sustituye: 'AP-001', cuerpo: 'x' });
  const ctx = pre(d, 'src/b.js').ctx;
  assert.match(ctx, /AP-002/);
  assert.doesNotMatch(ctx, /AP-001/);
});

test('post: ya no repite los AP (se dijeron antes de editar)', () => {
  const d = repo();
  A.guardar(d, { tipo: 'cuidado', titulo: 'B delicado', toca: ['src/b.js'], cuerpo: 'x' });
  assert.ok(I.guardar(d, I.construir(d, {})));
  const r = spawnSync(process.execPath, [HARNESS, 'grafo-hook', 'post'], {
    cwd: d, encoding: 'utf8', timeout: 60000, windowsHide: true,
    input: JSON.stringify({ session_id: 's1', cwd: d, tool_input: { file_path: path.join(d, 'src/b.js') } }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: d },
  });
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /lo importan 1/);
  assert.doesNotMatch(r.stdout, /AP-/);
});

test('lineasAntesDeEditar: sin root o sin AP devuelve []', () => {
  const d = repo();
  assert.deepStrictEqual(E.lineasAntesDeEditar(null, 'src/b.js').lineas, []);
  assert.deepStrictEqual(E.lineasAntesDeEditar(d, 'src/b.js').lineas, []);
  A.guardar(d, { tipo: 'cuidado', titulo: 'B', toca: ['src/b.js'], cuerpo: 'x' });
  const r = E.lineasAntesDeEditar(d, 'src/b.js', { nuevo: () => false });
  assert.deepStrictEqual([r.lineas, r.citados], [[], []], 'todo ya dicho: nada');
});

test('hooks.json cablea grafo-hook pre antes de editar', () => {
  const h = JSON.parse(fs.readFileSync(path.join(HOOKS, 'hooks.json'), 'utf8')).hooks;
  const cmds = h.PreToolUse.filter((e) => e.matcher === 'Write|Edit|MultiEdit').flatMap((e) => e.hooks.map((x) => x.command));
  assert.ok(cmds.some((c) => c.endsWith('harness.js" grafo-hook pre')), cmds.join('\n'));
});
