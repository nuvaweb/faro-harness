// BORRADO ROBUSTO DE WORKTREES (#97). En Windows `git worktree remove` fallaba con node_modules dentro
// (rutas largas, ficheros de solo lectura, ficheros abiertos por un proceso vivo) y el aviso solo decia
// "en uso por otro proceso?". Ahora FARO borra antes lo regenerable y, si aun asi no puede, nombra el
// proceso que lo bloquea (PID y nombre) y como pararlo. No para nada solo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const WT = require(path.join(RAIZ, 'plugins', 'faro', 'hooks', 'lib', 'worktrees.js'));

let TMP, MAIN;
const git = (cwd, ...a) => execFileSync('git', a, { cwd, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const dir = (n) => path.join(MAIN, '.claude', 'worktrees', n);
const OPTS = { edadMinimaMs: 0, actual: null };

before(() => {
  TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'faro-wtb-')));
  const remoto = path.join(TMP, 'remoto.git');
  MAIN = path.join(TMP, 'repo');
  git(TMP, 'init', '-q', '--bare', remoto);
  fs.mkdirSync(MAIN);
  git(MAIN, 'init', '-q', '-b', 'main');
  git(MAIN, 'config', 'user.email', 't@example.com');
  git(MAIN, 'config', 'user.name', 'Prueba');
  fs.writeFileSync(path.join(MAIN, '.gitignore'), 'node_modules/\n.wrangler/\n');
  git(MAIN, 'add', '.');
  git(MAIN, 'commit', '-q', '-m', 'inicial');
  git(MAIN, 'remote', 'add', 'origin', remoto);
  git(MAIN, 'push', '-q', '-u', 'origin', 'main');
});
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });

test('un worktree con node_modules profundo y ficheros de solo lectura se borra entero a la primera', () => {
  const wt = dir('deps'); git(MAIN, 'worktree', 'add', '-q', '-b', 'fix/1-deps', wt);
  let hondo = path.join(wt, 'node_modules');
  for (let i = 0; i < 12; i++) hondo = path.join(hondo, `paquete-con-nombre-largo-${i}`, 'node_modules');
  fs.mkdirSync(hondo, { recursive: true });
  const ro = path.join(hondo, 'esbuild.exe'); fs.writeFileSync(ro, 'x'); fs.chmodSync(ro, 0o444);
  fs.mkdirSync(path.join(wt, '.wrangler', 'state'), { recursive: true });
  fs.writeFileSync(path.join(wt, '.wrangler', 'state', 'db.sqlite'), 'x');
  const r = WT.barrer(MAIN, { ...OPTS, vaciar: (p) => WT.vaciarPapelera(p, { esperar: true }) });
  assert.ok(r.borrados.includes('deps'), JSON.stringify(r.pendientes));
  assert.equal(fs.existsSync(wt), false, 'no queda ni la carpeta');
});

test('bloqueadores: los procesos cuya carpeta de trabajo, ejecutable o linea de ordenes esta dentro del worktree', () => {
  const ruta = path.join(TMP, 'repo', '.claude', 'worktrees', 'x');
  const procesos = [
    { pid: 10, nombre: 'esbuild.exe', ejecutable: path.join(ruta, 'node_modules', '@esbuild', 'esbuild.exe') },
    { pid: 11, nombre: 'node.exe', linea: `node "${path.join(ruta, 'node_modules', 'wrangler', 'bin.js')}" dev` },
    { pid: 12, nombre: 'bash', cwd: path.join(ruta, 'src') },
    { pid: 13, nombre: 'node.exe', linea: `node ${path.join(TMP, 'repo', '.claude', 'worktrees', 'x-otro', 'a.js')}` },
    { pid: 14, nombre: 'code.exe', linea: 'code .' },
  ];
  assert.deepEqual(WT.bloqueadores(ruta, procesos).map((p) => p.pid), [10, 11, 12]);
});

test('motivoBloqueo: nombra el proceso (PID y nombre) y como pararlo; sin proceso, dice que buscar', () => {
  const m = WT.motivoBloqueo([{ pid: 10, nombre: 'esbuild.exe' }, { pid: 11, nombre: 'node.exe' }], 'Permission denied', 'win32');
  assert.match(m, /esbuild\.exe \(PID 10\)/);
  assert.match(m, /node\.exe \(PID 11\)/);
  assert.match(m, /Stop-Process -Id 10,11/);
  assert.match(m, /Permission denied/);
  assert.match(WT.motivoBloqueo([{ pid: 7, nombre: 'node' }], '', 'linux'), /kill 7/);
  const sin = WT.motivoBloqueo([], 'Directory not empty', 'win32');
  assert.match(sin, /editor|terminal|antivirus/);
  assert.doesNotMatch(sin, /PID/);
});

// #97 (lo que de verdad cuesta): borrar miles de ficheros de node_modules TARDA. El barrido no lo espera:
// lo regenerable se MUEVE a la papelera (.claude/worktrees/.papelera, mismo disco: un renombrado instantaneo)
// y se vacia en un proceso aparte. El worktree desaparece al momento.
test('lo regenerable va a la papelera (instantaneo) y se vacia aparte, sin esperar', () => {
  const wt = dir('lento'); git(MAIN, 'worktree', 'add', '-q', '-b', 'fix/2-lento', wt);
  for (let i = 0; i < 300; i++) { const d = path.join(wt, 'node_modules', `p${i}`); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'index.js'), 'x'); }
  const vaciados = [];
  const r = WT.barrer(MAIN, { ...OPTS, vaciar: (p) => vaciados.push(p) });
  assert.ok(r.borrados.includes('lento'), JSON.stringify(r.pendientes));
  assert.equal(fs.existsSync(wt), false);
  const pap = path.join(MAIN, '.claude', 'worktrees', '.papelera');
  assert.deepEqual(vaciados, [pap], 'se pide vaciar la papelera, una vez y sin esperar');
  const dentro = fs.readdirSync(pap);
  assert.equal(dentro.length, 1);
  assert.ok(fs.existsSync(path.join(pap, dentro[0], 'node_modules', 'p299', 'index.js')), 'node_modules entero, movido');
  assert.ok(!WT.clasificar(MAIN, OPTS).some((w) => w.nombre === '.papelera'), 'la papelera no es un worktree');
});

test('vaciarPapelera: en segundo plano no bloquea; en primer plano la deja vacia', () => {
  const pap = path.join(TMP, 'pap-prueba'); fs.mkdirSync(path.join(pap, 'a', 'b'), { recursive: true });
  fs.writeFileSync(path.join(pap, 'a', 'b', 'c.js'), 'x');
  assert.equal(WT.vaciarPapelera(path.join(TMP, 'no-existe')), false, 'sin papelera no lanza nada');
  WT.vaciarPapelera(pap, { esperar: true });
  assert.equal(fs.existsSync(pap), false);
});
