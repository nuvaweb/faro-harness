// QUITAR UN WORKTREE ES INSTANTANEO (#102). `git worktree remove` borra fichero a fichero: en Windows con un
// disco lento tardaba de 90 s a 7 min incluso SIN node_modules. Un worktree ya decidido (limpio, integrado,
// dentro de .claude/worktrees/) se MUEVE entero a la papelera (mismo disco, un renombrado) y `git worktree
// prune` olvida su registro. Si no se puede mover, el camino de antes.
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
const PAP = () => path.join(MAIN, '.claude', 'worktrees', '.papelera');
const OPTS = { edadMinimaMs: 0, actual: null, vaciar: () => {} };
const registrado = (ruta) => git(MAIN, 'worktree', 'list', '--porcelain').split(/\r?\n/).some((l) => l === `worktree ${ruta.replace(/\\/g, '/')}`);

before(() => {
  TMP = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'faro-wtq-')));
  MAIN = path.join(TMP, 'repo');
  fs.mkdirSync(MAIN);
  git(MAIN, 'init', '-q', '-b', 'main');
  git(MAIN, 'config', 'user.email', 't@example.com');
  git(MAIN, 'config', 'user.name', 'Prueba');
  for (let i = 0; i < 50; i++) fs.writeFileSync(path.join(MAIN, `f${i}.txt`), String(i));
  git(MAIN, 'add', '.');
  git(MAIN, 'commit', '-q', '-m', 'inicial');
});
after(() => { try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {} });

test('un worktree decidido se mueve ENTERO a la papelera y git lo olvida', () => {
  const wt = dir('rapido'); git(MAIN, 'worktree', 'add', '-q', '-b', 'fix/1-rapido', wt);
  const r = WT.barrer(MAIN, OPTS);
  assert.ok(r.borrados.includes('rapido'), JSON.stringify(r.pendientes));
  assert.equal(fs.existsSync(wt), false);
  assert.equal(registrado(wt), false, 'git worktree list ya no lo tiene');
  const lotes = fs.readdirSync(PAP()).filter((n) => n.startsWith('rapido-'));
  assert.equal(lotes.length, 1);
  assert.ok(fs.existsSync(path.join(PAP(), lotes[0], 'f49.txt')), 'la carpeta entera, con lo versionado, en la papelera');
  assert.equal(git(MAIN, 'branch', '--list', 'fix/1-rapido'), '', 'la rama integrada se borra');
});

test('si no se puede mover, se quita con git como antes', () => {
  const wt = dir('fijo'); git(MAIN, 'worktree', 'add', '-q', '-b', 'fix/2-fijo', wt);
  const r = WT.barrer(MAIN, { ...OPTS, mover: () => { throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); } });
  assert.ok(r.borrados.includes('fijo'), JSON.stringify(r.pendientes));
  assert.equal(fs.existsSync(wt), false);
  assert.equal(registrado(wt), false);
  assert.ok(!(fs.existsSync(PAP()) && fs.readdirSync(PAP()).some((n) => n.startsWith('fijo-'))), 'no se movio');
});
