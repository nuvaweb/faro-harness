// #42 — el asistente pregunta cómo se trabaja en el repo (rama principal, worktrees de los agentes en paralelo,
// comando del IDE). Con --yes toma los valores por defecto y deduce la rama de origin/HEAD si la hay.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

process.argv.push('--yes'); // core.mjs lee los flags al importarse: tiene que estar antes del import
const { preguntarTrabajo, ramaRemota, ramaValida, carpetaValida, DEFECTO } = await import('../bin/lib/trabajo.mjs');

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

test('ramaValida: acepta nombres de rama normales y rechaza los que git no admite', () => {
  for (const ok of ['main', 'trunk', 'release/2.x', 'dev-1']) assert.ok(ramaValida(ok), ok);
  for (const ko of ['', 'a..b', '/main', 'main/', 'a//b', '-x', 'x.lock', 'con espacio', 'a~1']) assert.ok(!ramaValida(ko), ko);
});

test('carpetaValida: solo rutas relativas dentro del repo', () => {
  for (const ok of ['.claude/worktrees', 'wt', '.worktrees/agentes']) assert.ok(carpetaValida(ok), ok);
  for (const ko of ['', '../fuera', 'a/../../b', '/abs', 'C:\\wt', '\\wt']) assert.ok(!carpetaValida(ko), ko);
});

test('con --yes: valores por defecto, y el primer IDE detectado', async () => {
  const r = await preguntarTrabajo({ detectar: (bin) => bin === 'cursor' });
  assert.deepEqual(r, {
    flujo: { rama_principal: DEFECTO.rama },
    worktrees: { herramienta: 'git', carpeta: '.claude/worktrees', max_agentes: 3, abrir_ide: 'cursor {ruta}' },
  });
  const sinIde = await preguntarTrabajo({ detectar: () => false });
  assert.equal(sinIde.worktrees.abrir_ide, null);
});

test('la rama principal se deduce de origin/HEAD (repo con remoto)', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-trabajo-'));
  git(d, 'init', '-q');
  git(d, 'config', 'user.email', 't@t');
  git(d, 'config', 'user.name', 't');
  git(d, 'commit', '-q', '--allow-empty', '-m', 'x');
  assert.equal(ramaRemota(d), null, 'sin remoto no se sabe');
  git(d, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD');
  git(d, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
  assert.equal(ramaRemota(d), 'trunk');
  const r = await preguntarTrabajo({ destino: d, detectar: () => false });
  assert.equal(r.flujo.rama_principal, 'trunk');
});
