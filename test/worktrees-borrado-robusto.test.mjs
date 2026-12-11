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
  TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'faro-wtb-')));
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
  const r = WT.barrer(MAIN, OPTS);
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
