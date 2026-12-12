// #100: preparar cada worktree igual, lo cree quien lo cree. Copia los ignorados declarados en
// .worktreeinclude e instala con el gestor del lockfile; FARO deja el script en el repo y lo engancha a Orca.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const P = require('../plugins/faro/hooks/lib/preparar-worktree.js');
const WP = require('../plugins/faro/hooks/lib/worktrees-preparar.js');

const git = (cwd, ...a) => execFileSync('git', a, { cwd, stdio: 'ignore' });
function repo() {
  const t = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'faro-prep-')));
  git(t, 'init', '-q', '-b', 'main'); git(t, 'config', 'user.email', 't@e.com'); git(t, 'config', 'user.name', 't');
  fs.writeFileSync(path.join(t, '.gitignore'), '.env\n.dev.vars\nnode_modules/\nsecretos/\n');
  fs.writeFileSync(path.join(t, '.worktreeinclude'), '.env\n.dev.vars\nnode_modules/\nsecretos/\n');
  fs.writeFileSync(path.join(t, 'package.json'), '{}');
  git(t, 'add', '.'); git(t, 'commit', '-q', '-m', 'i');
  fs.writeFileSync(path.join(t, '.env'), 'A=1');
  fs.writeFileSync(path.join(t, '.dev.vars'), 'B=2');
  fs.mkdirSync(path.join(t, 'secretos')); fs.writeFileSync(path.join(t, 'secretos', 'k.pem'), 'k');
  fs.mkdirSync(path.join(t, 'node_modules', 'x'), { recursive: true }); fs.writeFileSync(path.join(t, 'node_modules', 'x', 'i.js'), 'x');
  return t;
}

test('gestorDe y ordenInstalar: el gestor sale del lockfile y se instala con el lockfile congelado', () => {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-gestor-'));
  assert.equal(P.gestorDe(t), null, 'sin package.json no hay nada que instalar');
  fs.writeFileSync(path.join(t, 'package.json'), '{}');
  assert.equal(P.gestorDe(t), 'npm');
  assert.deepEqual(P.ordenInstalar('npm', t), ['npm', 'install'], 'npm sin lockfile: install');
  fs.writeFileSync(path.join(t, 'package-lock.json'), '{}');
  assert.deepEqual(P.ordenInstalar('npm', t), ['npm', 'ci']);
  fs.writeFileSync(path.join(t, 'yarn.lock'), ''); assert.equal(P.gestorDe(t), 'yarn');
  fs.writeFileSync(path.join(t, 'bun.lock'), ''); assert.equal(P.gestorDe(t), 'bun');
  fs.writeFileSync(path.join(t, 'pnpm-lock.yaml'), ''); assert.equal(P.gestorDe(t), 'pnpm');
  assert.deepEqual(P.ordenInstalar('pnpm'), ['pnpm', 'install', '--frozen-lockfile']);
});

test('crear: worktree nuevo con los ignorados declarados copiados (nunca node_modules) e instalado', () => {
  const t = repo();
  const ordenes = [];
  const r = WP.crear(t, 'feat/1-algo', { base: 'main', ejecutar: (orden, cwd) => { ordenes.push([orden, cwd]); return true; } });
  assert.equal(r.ruta, path.join(t, '.claude', 'worktrees', 'feat-1-algo'));
  assert.equal(fs.readFileSync(path.join(r.ruta, '.env'), 'utf8'), 'A=1');
  assert.equal(fs.readFileSync(path.join(r.ruta, '.dev.vars'), 'utf8'), 'B=2');
  assert.ok(fs.existsSync(path.join(r.ruta, 'secretos', 'k.pem')), 'las carpetas declaradas, enteras');
  assert.equal(fs.existsSync(path.join(r.ruta, 'node_modules')), false, 'lo regenerable no se copia: se instala');
  assert.deepEqual(ordenes, [[['npm', 'install'], r.ruta]]);
  assert.ok(r.avisos.some((a) => /pnpm/.test(a)), 'con npm recomienda pnpm');
});

test('preparar no pisa lo que ya hay, no instala si ya hay node_modules y respeta worktrees.instalar', () => {
  const t = repo();
  const r = WP.crear(t, 'fix/2-otro', { base: 'main', ejecutar: () => true });
  fs.writeFileSync(path.join(r.ruta, '.env'), 'PROPIO');
  fs.mkdirSync(path.join(r.ruta, 'node_modules'));
  const ordenes = [];
  const r2 = P.preparar(r.ruta, { ejecutar: (o) => { ordenes.push(o); return true; } });
  assert.equal(fs.readFileSync(path.join(r.ruta, '.env'), 'utf8'), 'PROPIO');
  assert.deepEqual(r2.copiados, []);
  assert.deepEqual(ordenes, [], 'con node_modules no reinstala');
  fs.writeFileSync(path.join(r.ruta, '.faro.json'), JSON.stringify({ worktrees: { instalar: 'make deps' } }));
  P.preparar(r.ruta, { ejecutar: (o) => { ordenes.push(o); return true; } });
  assert.deepEqual(ordenes, ['make deps'], 'la orden del repo manda');
  fs.writeFileSync(path.join(r.ruta, '.faro.json'), JSON.stringify({ worktrees: { instalar: false } }));
  fs.rmSync(path.join(r.ruta, 'node_modules'), { recursive: true });
  assert.equal(P.preparar(r.ruta, { ejecutar: () => assert.fail('no debe instalar') }).orden, null);
});

test('configurarOrca: deja el script en el repo y engancha scripts.setup sin pisar uno existente', () => {
  const t = repo();
  const l = WP.configurarOrca(t).join('\n');
  assert.match(l, /Creado scripts\/preparar-worktree\.cjs/);
  assert.equal(fs.readFileSync(path.join(t, 'orca.yaml'), 'utf8'), 'scripts:\n  setup: node scripts/preparar-worktree.cjs\n');
  assert.match(WP.configurarOrca(t).join('\n'), /ya estaba al día[\s\S]*ya prepara/);
  // El script copiado funciona solo, sin FARO: prepara un worktree hecho a mano.
  const wt = path.join(t, 'a-mano'); git(t, 'worktree', 'add', '-q', '-b', 'x', wt, 'main');
  fs.writeFileSync(path.join(t, '.faro.json'), '{}');
  fs.writeFileSync(path.join(wt, '.faro.json'), JSON.stringify({ worktrees: { instalar: false } }));
  execFileSync(process.execPath, [path.join(t, 'scripts', 'preparar-worktree.cjs'), wt], { stdio: 'ignore' });
  assert.equal(fs.readFileSync(path.join(wt, '.env'), 'utf8'), 'A=1');
  const t2 = repo();
  fs.writeFileSync(path.join(t2, 'orca.yaml'), 'scripts:\n  setup: pnpm i\n');
  assert.match(WP.configurarOrca(t2).join('\n'), /no lo toco/);
  assert.equal(fs.readFileSync(path.join(t2, 'orca.yaml'), 'utf8'), 'scripts:\n  setup: pnpm i\n');
});
