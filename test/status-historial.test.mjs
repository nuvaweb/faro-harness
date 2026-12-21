// HISTORIAL DE ESTADO (#130, lib/status.js + lib/status-cli.js): eventos por rama en faro/status/events
// (versionado, append-only, sin conflictos entre PR), instantanea status.json fuera del arbol y bloque
// generado en STATUS.md. Proyectos en marcha: punto de partida ('baseline') sacado de su ESTADO.md.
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
const S = req(path.join(HOOKS, 'lib', 'status.js'));
const SC = req(path.join(HOOKS, 'lib', 'status-cli.js'));
const SUB = req(path.join(HOOKS, 'lib', 'subida.js'));

const ESTADO = [
  '# Estado', '', 'Prosa del agente: no se toca.', '',
  '### Fase 1 · Base — done', '- [x] #1 Algo — @ana', '- [x] #2 Otro — @ana',
  '### Fase 2 · Producto — wip', '- [x] #3 Pantalla — @luis', '- [ ] #4 Informe — @luis', '- [ ] #5 Pagos',
  '', '## Notas', 'texto',
].join('\n');

function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-status-'));
  const g = (...a) => spawnSync('git', a, { cwd: d, encoding: 'utf8', windowsHide: true });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(d, 'ESTADO.md'), ESTADO);
  g('add', '.'); g('commit', '-qm', 'init'); g('checkout', '-qb', 'feat/4-informe');
  const git = (...a) => { const r = g(...a); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
  const gitWrite = (...a) => { const r = g(...a); return { ok: r.status === 0, out: r.stdout, err: r.stderr }; };
  const salida = [];
  const ctx = { root: d, git, gitWrite, estadoFile: 'ESTADO.md', leerCacheTareas: () => null, subida: SUB, cfg: {}, out: (t) => salida.push(t) };
  return { d, g, git, ctx, salida };
}

test('fases y tareas de STATUS.md / ESTADO.md como datos', () => {
  const f = S.fasesDeTexto(ESTADO);
  assert.deepStrictEqual(f.map((x) => [x.number, x.state, x.tasks.length]), [[1, 'done', 2], [2, 'wip', 3]]);
  assert.deepStrictEqual(f[1].tasks[1], { id: 4, done: false, owner: 'luis' });
  assert.strictEqual(f[1].tasks[2].owner, null);
});

test('un fichero de eventos por rama: se reutiliza aunque cambie el dia, y el nombre es seguro', () => {
  const { d } = repo();
  const r1 = S.anotar(d, S.evento('note', { text: 'uno' }, { branch: 'feat/4-informe', at: '2026-12-01T10:00:00Z' }));
  const r2 = S.anotar(d, S.evento('note', { text: 'dos' }, { branch: 'feat/4-informe', at: '2026-12-05T10:00:00Z' }));
  assert.strictEqual(r1, 'faro/status/events/2026-12-01-feat-4-informe.jsonl');
  assert.strictEqual(r2, r1);
  assert.strictEqual(S.slugRama('../../x y/Z'), 'x-y-z');
  assert.strictEqual(S.leerEventos(d).length, 2);
});

test('tipos cerrados y texto saneado (va a un fichero versionado)', () => {
  assert.throws(() => S.evento('lo-que-sea', {}), /desconocido/);
  assert.strictEqual(S.textoSeguro('a\n\tb\u0000c   d'), 'a b c d');
  assert.ok(S.textoSeguro('x'.repeat(2000)).length <= 500);
});

test('lineas rotas (merge a mano, corte) no rompen la lectura', () => {
  const { d } = repo();
  fs.mkdirSync(path.join(d, S.DIR_EVENTOS), { recursive: true });
  fs.writeFileSync(path.join(d, S.DIR_EVENTOS, '2026-12-01-a.jsonl'), '{"type":"note","at":"2026-12-01T00:00:00Z","data":{"text":"ok"}}\n{roto\n<<<<<<< HEAD\n');
  assert.strictEqual(S.leerEventos(d).length, 1);
});

test('filtrar por tarea, fecha, tipo y rama', () => {
  const ev = [
    S.evento('note', { text: 'a', task: 4 }, { branch: 'r1', at: '2026-12-01T00:00:00Z' }),
    S.evento('pr.opened', { title: 't', closes: [5] }, { branch: 'r2', at: '2026-12-03T00:00:00Z' }),
    S.evento('validation', { gates: [] }, { branch: 'r2', at: '2026-12-04T00:00:00Z' }),
  ];
  assert.strictEqual(S.filtrar(ev, { task: '#5' }).length, 1);
  assert.strictEqual(S.filtrar(ev, { since: '2026-12-02' }).length, 2);
  assert.strictEqual(S.filtrar(ev, { type: 'pr' }).length, 1);
  assert.strictEqual(S.filtrar(ev, { branch: 'r1' }).length, 1);
});

test('instantanea: la forja manda en el avance; sin ella, las casillas; ultima validacion por rama', () => {
  const ev = [
    S.evento('validation', { gates: [{ gate: 'tests', status: 'pass', cached: true }] }, { branch: 'r', sha: 'a'.repeat(40), at: '2026-12-01T00:00:00Z' }),
    S.evento('validation', { gates: [] }, { branch: 'r', sha: 'b'.repeat(40), at: '2026-12-02T00:00:00Z' }),
    S.evento('blocked', { text: 'falta la API', task: 4 }, { branch: 'r', at: '2026-12-02T01:00:00Z' }),
  ];
  const sin = S.instantanea({ eventos: ev, texto: ESTADO, now: '2026-12-03T00:00:00Z' });
  assert.strictEqual(sin.phases[1].done, 1); assert.strictEqual(sin.phases[1].total, 3); assert.strictEqual(sin.phases[1].progressFrom, 'file');
  assert.strictEqual(sin.validation.r.sha, 'b'.repeat(40));
  assert.strictEqual(sin.blocked[0].task, 4);
  const con = S.instantanea({ eventos: ev, texto: ESTADO, forja: { ts: Date.parse('2026-12-02T00:00:00Z'), estado: { fases: [{ num: 2, hechas: 2, total: 4, descartadas: 1 }] } } });
  assert.deepStrictEqual([con.phases[1].done, con.phases[1].total, con.phases[1].progressFrom], [2, 4, 'forge']);
  assert.match(S.resumenEvento(ev[0]), /tests ✓ \(cache\)/);
});

test('bloque generado: se pone al final la primera vez y se sustituye despues; la prosa no se toca; CRLF se respeta', () => {
  const s = S.instantanea({ texto: ESTADO });
  const t1 = S.conBloque(ESTADO, S.bloqueAuto(s));
  assert.ok(t1.startsWith(ESTADO));
  assert.strictEqual(t1.split(S.INI).length, 2);
  const t2 = S.conBloque(t1.replace('Prosa del agente', 'Prosa NUEVA'), S.bloqueAuto({ ...s, events: 9 }));
  assert.match(t2, /Prosa NUEVA/); assert.match(t2, /9 evento\(s\)/); assert.strictEqual(t2.split(S.INI).length, 2);
  const crlf = S.conBloque(ESTADO.replace(/\n/g, '\r\n'), S.bloqueAuto(s));
  assert.ok(!/[^\r]\n/.test(crlf));
});

test('proyecto en marcha: el primer volcado empieza con un baseline de su ESTADO.md; apuntar no ensucia el arbol', () => {
  const { d, g, ctx } = repo();
  assert.ok(SC.anotarValidacion(ctx, { sha: ctx.git('rev-parse', 'HEAD'), gates: [{ gate: 'tests', estado: 'pass', reutilizado: false }], alcance: 'tocado' }));
  assert.strictEqual(g('status', '--porcelain').stdout.trim(), '', 'lo apuntado va al directorio de git');
  assert.strictEqual(SC.cli(['note', 'decidimos', 'PDF', '--task', '4'], ctx), 0);
  const r = SC.volcarEnRama(ctx, [S.evento('pr.opened', { title: 'feat: informe', closes: [4] })]);
  assert.strictEqual(r.n, 3);
  const evs = S.leerEventos(d);
  assert.deepStrictEqual(evs.map((e) => e.type), ['baseline', 'validation', 'note', 'pr.opened']);
  assert.strictEqual(evs[0].data.source, 'ESTADO.md');
  assert.strictEqual(evs[0].data.phases[1].total, 3);
  assert.strictEqual(evs[2].data.task, 4);
  assert.strictEqual(g('status', '--porcelain').stdout.trim(), '', 'el volcado va en su propio commit');
  assert.match(g('log', '-1', '--format=%s').stdout, /^chore\(status\): historial de feat\/4-informe/);
  assert.deepStrictEqual(g('show', '--name-only', '--format=', 'HEAD').stdout.trim().split('\n'), [r.fichero]);
  assert.strictEqual(S.leerPendientes(d, 'feat/4-informe').length, 0);
  assert.strictEqual(SC.yaAbierta(ctx, 'feat/4-informe'), true);
});

test('el commit del historial no invalida la validacion local (solo toca faro/status/events)', () => {
  const { ctx } = repo();
  const antes = ctx.git('rev-parse', 'HEAD');
  SUB.registrar(ctx.root, antes, { gates: [], alcance: 'x' });
  SC.cli(['blocked', 'esperando', 'acceso'], ctx);
  SC.volcarEnRama(ctx);
  const ahora = ctx.git('rev-parse', 'HEAD');
  assert.notStrictEqual(ahora, antes);
  assert.strictEqual(SUB.validado(ctx.root, ahora), true);
  assert.strictEqual(SUB.leerValidacion(ctx.root).alcance, 'x');
});

test('sin nada apuntado no hay commit; desactivado con status_historial: false', () => {
  const { ctx, g } = repo();
  const antes = ctx.git('rev-parse', 'HEAD');
  assert.strictEqual(SC.volcarEnRama(ctx), null);
  assert.strictEqual(ctx.git('rev-parse', 'HEAD'), antes);
  const off = { ...ctx, cfg: { status_historial: false } };
  assert.strictEqual(SC.anotarValidacion(off, { sha: antes }), false);
  assert.strictEqual(SC.volcarEnRama(off, [S.evento('pr.ready', {})]), null);
  assert.strictEqual(g('status', '--porcelain').stdout.trim(), '');
});

test('status: resumen, --json (y status.json fuera del arbol), --history y write', () => {
  const { d, ctx, salida, g } = repo();
  SC.cli(['decision', 'usar', 'colas'], ctx);
  assert.strictEqual(SC.cli(['--json'], ctx), 0);
  const s = JSON.parse(salida.pop());
  assert.strictEqual(s.version, 1); assert.strictEqual(s.phases.length, 2); assert.strictEqual(s.events, 1);
  const f = S.rutaInstantanea(d);
  assert.ok(fs.existsSync(f)); assert.ok(!path.relative(d, f).startsWith('faro'));
  salida.length = 0; SC.cli(['--history'], ctx);
  assert.match(salida.join('\n'), /decision.*usar colas.*\(sin volcar\)/);
  salida.length = 0; SC.cli([], ctx);
  assert.match(salida.join('\n'), /Fase 2 · Producto — wip: 1\/3 \(segun casillas\)/);
  assert.match(salida.join('\n'), /Aun sin historial/);
  assert.strictEqual(SC.cli(['write'], ctx), 0);
  const txt = fs.readFileSync(path.join(d, 'ESTADO.md'), 'utf8');
  assert.ok(txt.startsWith(ESTADO)); assert.match(txt, /<!-- faro:auto -->[\s\S]*\| 2 · Producto \| wip \| 1\/3 \(casillas\) \|[\s\S]*<!-- \/faro:auto -->/);
  salida.length = 0; SC.cli(['write'], ctx);
  assert.match(salida.join('\n'), /ya estaba al dia/);
  assert.match(g('status', '--porcelain').stdout, /ESTADO\.md/);
  assert.strictEqual(SC.cli(['nada'], ctx), 1);
});

test('harness: comando status, validacion apuntada y volcado en pr crear / pr listo', () => {
  const h = fs.readFileSync(path.join(HOOKS, 'harness.js'), 'utf8');
  assert.match(h, /cmd === 'status'\) process\.exitCode = statusCli\(\)\.cli/);
  assert.match(h, /statusCli\(\)\.anotarValidacion\(ctxStatus\(\)/);
  assert.match(h, /validarAntesDelCi\('No abro la peticion', a\);\s*try \{\s*const sc = statusCli\(\);[\s\S]{0,300}evento\('pr\.opened'/);
  assert.match(h, /validarAntesDelCi\('No la marco lista', a\);\s*try \{ statusCli\(\)\.volcarEnRama\(ctxStatus\(\), \[require\('\.\/lib\/status\.js'\)\.evento\('pr\.ready'/);
});
