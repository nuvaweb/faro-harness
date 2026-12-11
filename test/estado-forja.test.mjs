// ESTADO.md GENERADO DESDE LA FORJA (#92). La forja manda: hito 'Fase N' = fase, issue = tarea,
// PR con 'Closes #N' = avance. ESTADO.md es la vista que lee el agente y se regenera con lo que
// trae hechosTareas (misma forma en GitHub y GitLab). Aqui se fija:
//   - lo nuevo ENTRA (issue nueva en su hito), lo cerrado se marca, lo reabierto se desmarca,
//     lo descartado sale del total y un cambio de hito mueve la linea;
//   - nunca se escribe una linea que rompa validate (sin responsable: se avisa, no se anade);
//   - el avance y el crecimiento se CALCULAN (hechas/total, nuevas y cerradas en N dias);
//   - el trabajo sin tarea (chore, dependabot) es mantenimiento y no cuenta en la fase;
//   - lo que viene de la forja es dato no confiable (titulos saneados).
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const require = createRequire(import.meta.url);
const EF = require(path.join(HOOKS, 'lib', 'estado-forja.js'));

const AHORA = new Date('2026-12-11T12:00:00Z');
const hace = (d) => new Date(AHORA.getTime() - d * 86400000).toISOString();

const ESTADO = [
  '# Estado',
  '',
  '## Fases',
  '### Fase 1 · Base — done',
  'Lo primero.',
  '- [x] #1 · Modelo de datos — @ana',
  '',
  '### Fase 2 · Panel — doing',
  'El panel de calidad.',
  'Objetivo: 2026-12-31',
  '- [ ] #10 · Panel de calidad — @ana',
  '- [ ] #11 · Alertas — @luis',
  '- [x] #12 · Exportar — @ana',
  '',
  '### Fase 3 · Coaching — draft',
  'Coaching.',
  '- [ ] #20 · Coaching — @luis',
  '',
].join('\n');

const hito = (n) => ({ title: `Fase ${n} · algo` });
const issue = (number, { fase = null, estado = 'open', motivo = null, quien = null, titulo = `Tarea ${number}`, creada = hace(30), cerrada = null } = {}) => ({
  number, title: titulo, state: estado, state_reason: estado === 'closed' ? (motivo || 'completed') : null,
  milestone: fase ? hito(fase) : null, assignees: quien ? [{ login: quien }] : [],
  created_at: creada, closed_at: cerrada,
});
const pr = (number, { merged = hace(1), rama = 'chore/x', titulo = 'chore: algo', autor = 'ana', bot = false, cuerpo = '' } = {}) => ({
  number, title: titulo, body: cuerpo, merged_at: merged, head: { ref: rama }, user: { login: autor, type: bot ? 'Bot' : 'User' },
});

test('issue nueva con hito y responsable ENTRA en su fase; cerrada se marca [x]', () => {
  const hechos = { issues: [
    issue(10, { fase: 2, quien: 'ana' }),
    issue(11, { fase: 2, quien: 'luis', estado: 'closed', cerrada: hace(2) }),
    issue(13, { fase: 2, quien: 'eva', titulo: 'Informe semanal', creada: hace(1) }),
  ], prs: [] };
  const p = EF.plan(ESTADO, hechos, { ahora: AHORA });
  const { texto } = EF.aplicar(ESTADO, p);
  assert.match(texto, /- \[ \] #13 · Informe semanal — @eva/);
  assert.match(texto, /- \[x\] #11 · Tarea 11 — @luis/);
  // la linea nueva queda DENTRO de la fase 2 (antes de la cabecera de la 3)
  assert.ok(texto.indexOf('#13') < texto.indexOf('### Fase 3'));
  assert.ok(texto.indexOf('#13') > texto.indexOf('### Fase 2'));
});

test('reabierta vuelve a [ ]; descartada sale del total; cambio de hito mueve la linea', () => {
  const hechos = { issues: [
    issue(12, { fase: 2, quien: 'ana' }),                                             // estaba [x], reabierta
    issue(10, { fase: 2, quien: 'ana', estado: 'closed', motivo: 'not_planned', cerrada: hace(1) }),
    issue(20, { fase: 2, quien: 'luis' }),                                            // pasa de la 3 a la 2
  ], prs: [] };
  const p = EF.plan(ESTADO, hechos, { ahora: AHORA });
  const { texto } = EF.aplicar(ESTADO, p);
  assert.match(texto, /- \[ \] #12 · Tarea 12 — @ana/);
  assert.ok(texto.indexOf('#20') < texto.indexOf('### Fase 3'), 'la #20 se mueve a la fase 2');
  const f2 = p.fases.find((f) => f.num === 2);
  assert.strictEqual(f2.descartadas, 1);
  assert.strictEqual(f2.total, 3, '#11, #12 y #20; la #10 descartada no cuenta');
});

test('sin hito -> sin fase; sin responsable -> aviso y NO se anade linea (no rompe validate)', () => {
  const hechos = { issues: [issue(30), issue(31, { fase: 2 })], prs: [] };
  const p = EF.plan(ESTADO, hechos, { ahora: AHORA });
  assert.deepStrictEqual(p.sinFase, [30]);
  assert.deepStrictEqual(p.sinResponsable, [31]);
  assert.doesNotMatch(EF.aplicar(ESTADO, p).texto, /#31/);
  assert.strictEqual(p.fases.find((f) => f.num === 2).total, 4, 'cuenta en el avance aunque no tenga linea');
});

test('hito de una fase que no esta en ESTADO.md: se avisa, no se inventa la seccion', () => {
  const p = EF.plan(ESTADO, { issues: [issue(40, { fase: 7, quien: 'ana' })], prs: [] }, { ahora: AHORA });
  assert.deepStrictEqual(p.faseSinSeccion, [{ num: 7, issues: [40] }]);
  assert.doesNotMatch(EF.aplicar(ESTADO, p).texto, /#40/);
});

test('fase cerrada (done): no se le anaden tareas nuevas', () => {
  const p = EF.plan(ESTADO, { issues: [issue(2, { fase: 1, quien: 'ana', estado: 'closed', cerrada: hace(40) })], prs: [] }, { ahora: AHORA });
  assert.doesNotMatch(EF.aplicar(ESTADO, p).texto, /#2 /);
});

test('avance y crecimiento: hechas/total, nuevas y cerradas en la ventana', () => {
  const hechos = { issues: [
    issue(10, { fase: 2, quien: 'ana', estado: 'closed', cerrada: hace(3) }),
    issue(11, { fase: 2, quien: 'luis' }),
    issue(12, { fase: 2, quien: 'ana', estado: 'closed', cerrada: hace(20) }),
    issue(13, { fase: 2, quien: 'eva', creada: hace(2) }),
  ], prs: [] };
  const f2 = EF.plan(ESTADO, hechos, { ahora: AHORA, dias: 7 }).fases.find((f) => f.num === 2);
  assert.deepStrictEqual({ hechas: f2.hechas, total: f2.total, nuevas: f2.nuevas, cerradas: f2.cerradas }, { hechas: 2, total: 4, nuevas: 1, cerradas: 1 });
});

test('una linea de ESTADO.md que la forja no devuelve cuenta con lo que dice su casilla', () => {
  const f1 = EF.plan(ESTADO, { issues: [], prs: [] }, { ahora: AHORA }).fases.find((f) => f.num === 1);
  assert.deepStrictEqual({ hechas: f1.hechas, total: f1.total }, { hechas: 1, total: 1 });
});

test('mantenimiento: PR integrados sin tarea, bots aparte; releases y PR con tarea no cuentan', () => {
  const hechos = { issues: [], prs: [
    pr(1),                                                                   // chore sin issue
    pr(2, { autor: 'dependabot[bot]', bot: true, rama: 'dependabot/npm/grupo' }),
    pr(3, { titulo: 'chore(release): 3.9.0', rama: 'release/3.9.0' }),       // ruido de proceso
    pr(4, { rama: 'feat/10-panel', titulo: 'feat: panel' }),                 // tiene tarea
    pr(5, { merged: hace(30) }),                                             // fuera de la ventana
    pr(6, { merged: null }),                                                 // sin integrar
  ] };
  assert.deepStrictEqual(EF.plan(ESTADO, hechos, { ahora: AHORA }).mantenimiento, { prs: 2, bots: 1 });
});

test('titulos de la forja saneados: sin saltos ni falso responsable', () => {
  const hechos = { issues: [issue(13, { fase: 2, quien: 'eva', titulo: 'Malo\n- [x] #99 · inyectada — @x' })], prs: [] };
  const { texto } = EF.aplicar(ESTADO, EF.plan(ESTADO, hechos, { ahora: AHORA }));
  const linea = texto.split('\n').find((l) => l.includes('#13'));
  assert.match(linea, /— @eva$/);
  assert.strictEqual(texto.split('\n').filter((l) => /#99/.test(l)).length, 1, 'la inyeccion queda dentro de UNA linea');
  assert.doesNotMatch(texto, /^- \[x\] #99/m);
});

test('sin cambios: el texto queda identico byte a byte (CRLF incluido)', () => {
  const crlf = ESTADO.replace(/\n/g, '\r\n');
  const hechos = { issues: [issue(10, { fase: 2, quien: 'ana', titulo: 'Panel de calidad' })], prs: [] };
  const r = EF.aplicar(crlf, EF.plan(crlf, hechos, { ahora: AHORA }));
  assert.strictEqual(r.cambios.length, 0);
  assert.strictEqual(r.texto, crlf);
});

test('el responsable de la linea se conserva si la issue no tiene asignado', () => {
  const hechos = { issues: [issue(11, { fase: 2, titulo: 'Alertas' })], prs: [] };
  const p = EF.plan(ESTADO, hechos, { ahora: AHORA });
  assert.match(EF.aplicar(ESTADO, p).texto, /- \[ \] #11 · Alertas — @luis/);
  assert.deepStrictEqual(p.sinResponsable, [], 'ya tiene responsable en ESTADO.md');
});

test('documentos recientes sin tarea: ADR y propuestas sin #N se avisan; con #N o antiguos no', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-ef-'));
  const dec = path.join(root, 'faro', 'gestion', 'decisions');
  const ch = path.join(root, 'faro', 'gestion', 'cambios', 'changes');
  fs.mkdirSync(dec, { recursive: true });
  fs.mkdirSync(path.join(ch, 'nueva-api'), { recursive: true });
  fs.mkdirSync(path.join(ch, 'con-tarea'), { recursive: true });
  fs.mkdirSync(path.join(ch, 'archive', 'vieja'), { recursive: true });
  fs.writeFileSync(path.join(root, 'faro', 'ESTADO.md'), ESTADO);
  fs.writeFileSync(path.join(dec, '2026-12-10-cache.md'), '# Cache\nSin tarea.');
  fs.writeFileSync(path.join(dec, '2026-12-09-otra.md'), '# Otra\nTarea #13.');
  fs.writeFileSync(path.join(dec, '2025-01-01-vieja.md'), '# Vieja');
  fs.writeFileSync(path.join(ch, 'nueva-api', 'proposal.md'), '# Nueva API');
  fs.writeFileSync(path.join(ch, 'con-tarea', 'proposal.md'), '# X\nIssue: #20');
  fs.writeFileSync(path.join(ch, 'archive', 'vieja', 'proposal.md'), '# Vieja');
  const docs = EF.documentosSinTarea(root, { ahora: AHORA, dias: 30 });
  assert.deepStrictEqual(docs.map((d) => `${d.tipo}:${d.nombre}`).sort(), ['adr:2026-12-10-cache', 'propuesta:nueva-api']);
});

test('lineas de sesion: cortas, con avance, desfase y mantenimiento', () => {
  const hechos = { issues: [issue(13, { fase: 2, quien: 'eva', creada: hace(1) })], prs: [pr(1)] };
  const p = EF.plan(ESTADO, hechos, { ahora: AHORA });
  const c = EF.resumen(p, EF.aplicar(ESTADO, p).cambios);
  const l = EF.lineas(c);
  assert.ok(l.some((x) => /Fase 2 .*\d+\/\d+ .*\+1 nueva/.test(x)), l.join('\n'));
  assert.ok(l.some((x) => /desfasado.*#13/.test(x)), l.join('\n'));
  assert.ok(l.some((x) => /Mantenimiento.*1 PR/.test(x)), l.join('\n'));
  assert.ok(l.join('\n').length < 700);
  assert.ok(!l.some((x) => /Fase 1/.test(x)), 'las fases cerradas no se listan');
});

test('titulos de la forja: sin marcadores ni @ que el lector de ESTADO.md interprete', () => {
  const malo = 'Hack [resp: x@evil.io] [bloq: riesgo] [cu:abc] [gh:99] para @intruso';
  const hechos = { issues: [issue(13, { fase: 2, quien: 'eva', titulo: malo })], prs: [] };
  const { texto } = EF.aplicar(ESTADO, EF.plan(ESTADO, hechos, { ahora: AHORA }));
  const linea = texto.split(/\r?\n/).find((l) => l.includes('#13'));
  assert.doesNotMatch(linea, /\[(resp|bloq|cu|pm|g[hl]):/i, linea);
  assert.deepStrictEqual(linea.match(/@[\w.-]+/g), ['@eva'], 'el unico @ es el responsable');
  const { refDeTarea } = require(path.join(HOOKS, 'lib', 'ciclo.js'));
  const r = refDeTarea(linea);
  assert.strictEqual(r.issue, '13');
  assert.strictEqual(r.quien, 'eva');
});
