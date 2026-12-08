// LIMPIEZA SEGURA DE WORKTREES (#49). `git worktree remove` sin --force borra en silencio los ficheros
// IGNORADOS (un .env, un .dev.vars, datos locales): no los cuenta como "sin guardar". FARO no borra un
// worktree con ignorados que no se regeneran y dice cuales son; los regenerables (node_modules, dist...) no
// frenan. Al quitar uno integrado borra tambien su rama local, y el motivo de un pendiente dice que falta.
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

let TMP, MAIN, REMOTO;
const git = (cwd, ...a) => execFileSync('git', a, { cwd, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const dir = (n) => path.join(MAIN, '.claude', 'worktrees', n);
const OPTS = { edadMinimaMs: 0, actual: null };
const ramaExiste = (r) => { try { git(MAIN, 'rev-parse', '--verify', '--quiet', `refs/heads/${r}`); return true; } catch { return false; } };
const motivo = (n) => (WT.clasificar(MAIN, OPTS).find((w) => w.nombre === n) || {}).motivo;

function nuevo(nombre, rama) { git(MAIN, 'worktree', 'add', '-q', '-b', rama, dir(nombre)); return dir(nombre); }
function commit(wt, fichero) { fs.writeFileSync(path.join(wt, fichero), `${fichero}\n`); git(wt, 'add', '.'); git(wt, 'commit', '-q', '-m', fichero); }

before(() => {
  TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'faro-wts-')));
  REMOTO = path.join(TMP, 'remoto.git');
  MAIN = path.join(TMP, 'repo');
  git(TMP, 'init', '-q', '--bare', REMOTO);
  fs.mkdirSync(MAIN);
  git(MAIN, 'init', '-q', '-b', 'main');
  git(MAIN, 'config', 'user.email', 't@example.com');
  git(MAIN, 'config', 'user.name', 'Prueba');
  fs.writeFileSync(path.join(MAIN, '.gitignore'), '.env\n.dev.vars\nnode_modules/\ndist/\n*.log\n');
  git(MAIN, 'add', '.');
  git(MAIN, 'commit', '-q', '-m', 'inicial');
  git(MAIN, 'remote', 'add', 'origin', REMOTO);
  git(MAIN, 'push', '-q', '-u', 'origin', 'main');
});
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });

test('un .env ignorado impide borrar el worktree y el motivo lo nombra', () => {
  const wt = nuevo('con-env', 'fix/1-con-env');
  fs.writeFileSync(path.join(wt, '.env'), 'SECRETO=1\n');
  fs.writeFileSync(path.join(wt, '.dev.vars'), 'X=1\n');
  assert.match(motivo('con-env'), /ignorados que se perder/);
  assert.match(motivo('con-env'), /\.env/);
  assert.match(motivo('con-env'), /\.dev\.vars/);
  WT.barrer(MAIN, OPTS);
  assert.ok(fs.existsSync(path.join(wt, '.env')), 'el .env sigue en disco');
});

test('los ignorados regenerables (node_modules, dist, logs) no frenan la limpieza', () => {
  const wt = nuevo('regenerable', 'fix/2-regenerable');
  fs.mkdirSync(path.join(wt, 'node_modules', 'x'), { recursive: true });
  fs.writeFileSync(path.join(wt, 'node_modules', 'x', 'i.js'), '');
  fs.mkdirSync(path.join(wt, 'dist'));
  fs.writeFileSync(path.join(wt, 'dist', 'a.js'), '');
  fs.writeFileSync(path.join(wt, 'npm-debug.log'), '');
  assert.equal(motivo('regenerable'), null);
  const r = WT.barrer(MAIN, OPTS);
  assert.ok(r.borrados.includes('regenerable'));
  assert.ok(!fs.existsSync(wt));
});

test('al quitar un worktree integrado se borra su rama local (también tras squash)', () => {
  const wt = nuevo('squash', 'feat/3-squash');
  commit(wt, 'sq.txt');
  git(MAIN, 'merge', '-q', '--squash', 'feat/3-squash');
  git(MAIN, 'commit', '-q', '-m', 'squash');
  assert.ok(ramaExiste('feat/3-squash'));
  const r = WT.barrer(MAIN, OPTS);
  assert.ok(r.borrados.includes('squash'));
  assert.equal(ramaExiste('feat/3-squash'), false, 'la rama integrada se borra');
  assert.ok(ramaExiste('main'));
});

test('una rama sin integrar se queda, con su worktree, y el motivo dice que no está publicada', () => {
  const wt = nuevo('sin-push', 'feat/4-sin-push');
  commit(wt, 'nuevo.txt');
  assert.match(motivo('sin-push'), /sin integrar en main/);
  assert.match(motivo('sin-push'), /sin publicar/);
  WT.barrer(MAIN, OPTS);
  assert.ok(fs.existsSync(wt));
  assert.ok(ramaExiste('feat/4-sin-push'));
});

test('con commits por delante de su upstream, el motivo dice cuántos faltan por publicar', () => {
  const wt = nuevo('por-delante', 'feat/5-por-delante');
  commit(wt, 'a.txt');
  git(wt, 'push', '-q', '-u', 'origin', 'feat/5-por-delante');
  assert.doesNotMatch(motivo('por-delante'), /sin publicar|por publicar/);
  commit(wt, 'b.txt');
  commit(wt, 'c.txt');
  assert.match(motivo('por-delante'), /2 commits por publicar/);
});

test('el aviso de arranque incluye el motivo de cada pendiente', () => {
  const aviso = WT.avisoCorto(MAIN, OPTS);
  assert.match(aviso, /con-env \(.*\.env/);
  assert.match(aviso, /sin-push \(.*sin publicar/);
});
