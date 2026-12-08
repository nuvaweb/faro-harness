// TRABAJO EN PARALELO SEGURO (#41, fase 0 de la decision 2026-12-08-trabajo-en-paralelo-con-worktrees).
// Con varias sesiones o agentes a la vez, el barrido de una NO puede borrar el worktree recien creado de
// otra (limpio y con el HEAD en la base parece "integrado"). Reglas nuevas:
//   · un worktree BLOQUEADO (`git worktree lock`) nunca se borra: es el registro de ocupacion, nativo de git
//     y visible para cualquier herramienta (Orca, Herdr, VS Code...);
//   · un worktree con actividad reciente (por defecto < 60 min) se queda;
//   · FARO RECONOCE los worktrees de cualquier herramienta por su rama (<tipo>/<N>-<slug>), esten donde esten:
//     los lista siempre y los limpia solo con --limpiar explicito (el barrido automatico sigue limitado a
//     .claude/worktrees/). Un worktree que no sigue la convencion no se toca nunca.
import { test, before, after } from 'node:test';
import assert from 'node:assert';
import { spawnSync, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HARNESS = path.join(RAIZ, 'plugins', 'faro', 'hooks', 'harness.js');
const WT = require(path.join(RAIZ, 'plugins', 'faro', 'hooks', 'lib', 'worktrees.js'));

let TMP, MAIN;
const git = (cwd, ...a) => execFileSync('git', a, { cwd, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const agente = (n) => path.join(MAIN, '.claude', 'worktrees', n);
const fuera = (n) => path.join(TMP, 'fuera', n);
const motivos = (o) => Object.fromEntries(WT.clasificar(MAIN, o).map((w) => [w.nombre, w.motivo]));

before(() => {
  TMP = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'faro-wtp-')));
  MAIN = path.join(TMP, 'repo');
  fs.mkdirSync(MAIN);
  git(MAIN, 'init', '-q', '-b', 'main');
  git(MAIN, 'config', 'user.email', 't@example.com');
  git(MAIN, 'config', 'user.name', 'Prueba');
  fs.writeFileSync(path.join(MAIN, 'README.md'), '# prueba\n');
  git(MAIN, 'add', '.');
  git(MAIN, 'commit', '-q', '-m', 'inicial');
  git(MAIN, 'worktree', 'add', '-q', '-b', 'worktree-recien', agente('recien'));          // otro agente acaba de arrancar
  git(MAIN, 'worktree', 'add', '-q', '-b', 'worktree-ocupado', agente('ocupado'));
  git(MAIN, 'worktree', 'lock', '--reason', 'faro #12 sesion-a', agente('ocupado'));     // registro de ocupacion
  git(MAIN, 'worktree', 'add', '-q', '-b', 'feat/12-modelo', fuera('12-modelo'));        // creado por Orca/Herdr/VS Code
  git(MAIN, 'worktree', 'add', '-q', '-b', 'feat/ajeno', fuera('ajeno'));                // no sigue la convencion
});

after(() => {
  try { git(MAIN, 'worktree', 'unlock', agente('ocupado')); } catch {}
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch {}
});

test('un worktree recien creado (limpio, HEAD en la base) se queda por defecto', () => {
  assert.match(motivos().recien, /reciente/);
  assert.strictEqual(motivos({ edadMinimaMs: 0 }).recien, null, 'pasada la edad minima, es borrable como antes');
});

test('un worktree bloqueado nunca se borra, aunque sea antiguo, limpio e integrado', () => {
  assert.match(motivos({ edadMinimaMs: 0 }).ocupado, /bloqueado.*faro #12/);
  const r = WT.barrer(MAIN, { edadMinimaMs: 0 });
  assert.ok(fs.existsSync(agente('ocupado')));
  assert.ok(r.pendientes.some((p) => p.nombre === 'ocupado'));
});

test('reconoce worktrees de otra herramienta por su rama; ignora los que no siguen la convencion', () => {
  const ws = WT.clasificar(MAIN, { edadMinimaMs: 0 });
  const ext = ws.find((w) => w.rama === 'feat/12-modelo');
  assert.ok(ext, 'el worktree de feat/12-modelo aparece aunque este fuera de .claude/worktrees');
  assert.strictEqual(ext.externo, true);
  assert.ok(!ws.some((w) => w.rama === 'feat/ajeno'), 'feat/ajeno no es de FARO: ni se lista');
});

test('el barrido automatico no toca los externos; --limpiar explicito si (con las mismas reglas)', () => {
  WT.barrer(MAIN, { edadMinimaMs: 0 });
  assert.ok(fs.existsSync(fuera('12-modelo')), 'el barrido de arranque/SubagentStop no borra fuera de .claude/worktrees');
  const env = { ...process.env, CLAUDE_PROJECT_DIR: MAIN, FARO_WORKTREES_EDAD_MIN: '0' };
  const r = spawnSync(process.execPath, [HARNESS, 'worktrees', '--limpiar'], { cwd: MAIN, env, encoding: 'utf8', windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(fuera('12-modelo')), '--limpiar borra el externo limpio e integrado');
  assert.ok(fs.existsSync(fuera('ajeno')), 'el que no sigue la convencion sigue intacto');
  assert.ok(fs.existsSync(agente('ocupado')), 'el bloqueado sigue intacto');
});

test('FARO_WORKTREES_EDAD_MIN fija la edad minima en minutos', () => {
  git(MAIN, 'worktree', 'add', '-q', '-b', 'worktree-env', agente('env'));
  const prev = process.env.FARO_WORKTREES_EDAD_MIN;
  try {
    assert.match(motivos().env, /reciente/);
    process.env.FARO_WORKTREES_EDAD_MIN = '0';
    assert.strictEqual(motivos().env, null);
  } finally { if (prev === undefined) delete process.env.FARO_WORKTREES_EDAD_MIN; else process.env.FARO_WORKTREES_EDAD_MIN = prev; }
});

// pre-bash decide con la rama del ARBOL donde corre el comando (payload.cwd), no con la del checkout principal:
// un agente en su worktree (rama de trabajo) no debe ver vetado su commit porque el principal este en main,
// y un commit en el principal (main) se sigue vetando aunque haya worktrees.
test('pre-bash usa la rama del worktree donde corre el comando (payload.cwd)', () => {
  const R = path.join(TMP, 'gobernado');
  fs.mkdirSync(path.join(R, 'faro'), { recursive: true });
  git(R, 'init', '-q', '-b', 'main');
  git(R, 'config', 'user.email', 't@example.com');
  git(R, 'config', 'user.name', 'Prueba');
  fs.writeFileSync(path.join(R, 'faro', 'config.json'), '{}\n');
  git(R, 'add', '.');
  git(R, 'commit', '-q', '-m', 'inicial');
  const WTR = path.join(TMP, 'gobernado-wt');
  git(R, 'worktree', 'add', '-q', '-b', 'fix/7-algo', WTR);
  const pre = (cwd, command = 'git commit -m "x"') => {
    const r = spawnSync(process.execPath, [HARNESS, 'pre-bash'], {
      cwd: R, encoding: 'utf8', windowsHide: true,
      input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: R, FARO_GUARDAS: 'on' },   // las guardas van apagadas por defecto (#22)
    });
    try { return JSON.parse(r.stdout).hookSpecificOutput || {}; } catch { return {}; }
  };
  const enPrincipal = pre(R);
  assert.strictEqual(enPrincipal.permissionDecision, 'deny', 'commit en main del principal: vetado');
  const enWorktree = pre(WTR);
  assert.notStrictEqual(enWorktree.permissionDecision, 'deny', `commit en fix/7-algo del worktree: ${JSON.stringify(enWorktree)}`);
  // Un destino EXPLICITO manda: desde el worktree, 'git -C <principal> commit' cae en main y se veta.
  const haciaPrincipal = pre(WTR, `git -C "${R.replace(/\\/g, '/')}" commit -m "x"`);
  assert.strictEqual(haciaPrincipal.permissionDecision, 'deny', `git -C al principal desde el worktree: ${JSON.stringify(haciaPrincipal)}`);
  // Y un 'cd' a una subcarpeta del propio worktree sigue siendo el worktree.
  fs.mkdirSync(path.join(WTR, 'sub'), { recursive: true });
  const enSub = pre(WTR, 'cd sub && git commit -m "x"');
  assert.notStrictEqual(enSub.permissionDecision, 'deny', `cd a subcarpeta del worktree: ${JSON.stringify(enSub)}`);
});

// Una rama solo puede estar abierta en un arbol de trabajo. 'rama' sobre una rama que ya tiene otro
// worktree no debe afirmar "cambiado a ella": dice donde esta y sale con error, sin tocar el checkout.
test('rama: si la rama ya esta abierta en otro worktree, lo dice y no finge el cambio', () => {
  const R = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'faro-rama-wt-')));
  const g = (...a) => execFileSync('git', a, { cwd: R, encoding: 'utf8', windowsHide: true });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 'T');
  g('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(R, 'a.txt'), '1'); g('add', '-A'); g('commit', '-qm', 'base');
  const WT = path.join(R, '..', `${path.basename(R)}-wt`);
  g('worktree', 'add', '-q', '-b', 'feat/42-algo', WT);
  try {
    const r = spawnSync(process.execPath, [path.join(RAIZ, 'plugins', 'faro', 'hooks', 'harness.js'), 'rama', 'feat', 'algo', '--issue', '42'],
      { cwd: R, encoding: 'utf8', timeout: 60000, env: { ...process.env, CLAUDE_PROJECT_DIR: R } });
    assert.notStrictEqual(r.status, 0, `debe fallar:\n${r.stdout}${r.stderr}`);
    assert.match(r.stdout, /ya esta abierta en otro arbol de trabajo/);
    assert.doesNotMatch(r.stdout, /cambiado a ella/);
    assert.strictEqual(g('rev-parse', '--abbrev-ref', 'HEAD').trim(), 'main', 'el principal sigue en main');
  } finally {
    try { g('worktree', 'remove', '--force', WT); } catch {}
    fs.rmSync(R, { recursive: true, force: true });
  }
});
