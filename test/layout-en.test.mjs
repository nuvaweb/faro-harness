// #42 — layout 'en': todo lo de FARO plano y en inglés bajo faro/ (specs/, changes/, tasks/, decisions/,
// governance/, learnings/, docs/, reports/, presentations/, sources/, flows/, scratch/, STATUS.md, config.json).
// paths.js traduce las rutas lógicas (las del layout antiguo) a este layout y logica() deshace la traducción;
// migrar-layout lleva a 'en' tanto los repos con FARO en la raíz como los de faro/gestion/; el CLI es su espejo.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOKS = path.join(RAIZ, 'plugins', 'faro', 'hooks');
const paths = require(path.join(HOOKS, 'lib', 'paths.js'));
const mig = require(path.join(HOOKS, 'lib', 'migrar-layout.js'));
const cli = await import(pathToFileURL(path.join(RAIZ, 'cli', 'bin', 'lib', 'layout.mjs')).href);

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const leer = (d, rel) => fs.readFileSync(path.join(d, rel), 'utf8');
const hay = (d, rel) => fs.existsSync(path.join(d, rel));

function repo(ficheros) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-en-'));
  git(d, 'init', '-q');
  git(d, 'config', 'user.email', 't@t');
  git(d, 'config', 'user.name', 't');
  git(d, 'config', 'core.autocrlf', 'false');
  for (const [rel, txt] of Object.entries(ficheros)) {
    fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
    fs.writeFileSync(path.join(d, rel), txt);
  }
  git(d, 'add', '-A');
  git(d, 'commit', '-qm', 'base');
  return d;
}

// Rutas lógicas de muestra y su sitio en el layout 'en'.
const TABLA = [
  ['gestion/cambios/specs/pagos/spec.md', 'faro/specs/pagos/spec.md'],
  ['gestion/cambios/changes/c1/proposal.md', 'faro/changes/c1/proposal.md'],
  ['gestion/tareas/12.json', 'faro/tasks/12.json'],
  ['gestion/decisions/2026-01-01-x.md', 'faro/decisions/2026-01-01-x.md'],
  ['gestion/aprendizajes/L-001.md', 'faro/learnings/L-001.md'],
  ['gestion/requisitos.md', 'faro/governance/requirements.md'],
  ['gestion/risks.md', 'faro/governance/risks.md'],
  ['gestion/compliance/iso.md', 'faro/governance/compliance/iso.md'],
  ['gestion/reporting/informes/i.md', 'faro/reports/i.md'],
  ['gestion/reporting/presentaciones/p.html', 'faro/presentations/p.html'],
  ['gestion/resumen.json', 'faro/summary.json'],
  ['gestion/monorepo-plan.json', 'faro/config/monorepo-plan.json'],
  ['gestion/otra/cosa.md', 'faro/governance/otra/cosa.md'],
  ['documentos/a/b.md', 'faro/docs/a/b.md'],
  ['fuentes/x.csv', 'faro/sources/x.csv'],
  ['flujos/n8n.json', 'faro/flows/n8n.json'],
  ['borrador/tmp/x', 'faro/scratch/tmp/x'],
  ['ESTADO.md', 'faro/STATUS.md'],
  ['.faro.json', 'faro/config.json'],
];

test('un repo sin nada de FARO nace con el layout en', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-en-vacio-'));
  assert.equal(paths.detectarLayout(d), 'en');
  assert.equal(cli.detectarLayout(d), 'en');
  assert.equal(paths(d).ESTADO, 'faro/STATUS.md');
});

test('detecta los tres layouts (faro/gestion manda sobre las marcas en inglés)', () => {
  assert.equal(paths.detectarLayout(repo({ 'faro/STATUS.md': '#' })), 'en');
  assert.equal(paths.detectarLayout(repo({ 'faro/config.json': '{}' })), 'en');
  assert.equal(paths.detectarLayout(repo({ 'faro/gestion/risks.md': '#', 'faro/specs/x.md': '#' })), 'faro');
  assert.equal(paths.detectarLayout(repo({ 'ESTADO.md': '#' })), 'legado');
});

test('ruta() lleva cada ruta lógica a su sitio en en, y logica() la deshace', () => {
  const P = paths(repo({ 'faro/STATUS.md': '#' }));
  for (const [logica, fisica] of TABLA) {
    assert.equal(P.ruta(logica), fisica, logica);
    assert.equal(P.logica(fisica), logica, fisica);
  }
  assert.equal(P.ruta('src/index.ts'), 'src/index.ts', 'lo que no es de FARO no se toca');
  assert.equal(P.ruta('faro/gestion/risks.md'), 'faro/governance/risks.md', 'acepta rutas del layout faro');
});

test('en el layout faro, ruta() y logica() siguen siendo inversas', () => {
  const P = paths(repo({ 'faro/ESTADO.md': '#' }));
  for (const [logica] of TABLA) assert.equal(P.logica(P.ruta(logica)), logica, logica);
});

test('GESTION_DIRS: en en son varias carpetas, sin anidadas; en faro, una sola', () => {
  const en = paths(repo({ 'faro/STATUS.md': '#' })).GESTION_DIRS;
  for (const d of ['faro/governance', 'faro/decisions', 'faro/reports', 'faro/presentations', 'faro/learnings', 'faro/specs', 'faro/changes']) assert.ok(en.includes(d), d);
  assert.ok(!en.some((d) => en.some((o) => o !== d && d.startsWith(`${o}/`))), 'ninguna dentro de otra');
  assert.deepEqual(paths(repo({ 'faro/ESTADO.md': '#' })).GESTION_DIRS, ['faro/gestion']);
});

test('el espejo del CLI traduce igual que el motor', () => {
  const d = repo({ 'faro/STATUS.md': '#' });
  for (const [logica, fisica] of TABLA) assert.equal(cli.rutaFaro(d, logica), fisica, logica);
  assert.deepEqual(cli.EN, paths.EN);
});

const ANTIGUO = (pre) => ({
  [`${pre}ESTADO.md`]: `# Estado\nVer [riesgos](gestion/risks.md) y \`${pre}gestion/cambios/\`.\n`,
  [`${pre}gestion/risks.md`]: '# R\n',
  [`${pre}gestion/requisitos.md`]: '# Q\nVer [spec](cambios/specs/a/spec.md)\n',
  [`${pre}gestion/decisions/2026-01-01-x.md`]: '# D\n',
  [`${pre}gestion/cambios/specs/a/spec.md`]: '# S\nVer [req](../../../requisitos.md)\n',
  [`${pre}gestion/cambios/changes/c1/proposal.md`]: '# P\n',
  [`${pre}gestion/reporting/informes/i1.md`]: '# I\n',
  [`${pre}gestion/reporting/presentaciones/p1.html`]: '<p>',
  [`${pre}gestion/reporting/otra.md`]: '# O\n',
  [`${pre}gestion/tareas/1.json`]: '{}',
  [`${pre}gestion/aprendizajes/a.md`]: '# A\n',
  [`${pre}documentos/d/x.md`]: '# X\n',
  'README.md': `Mira \`${pre}gestion/risks.md\`.\n`,
});

for (const [nombre, pre, config] of [['faro/gestion', 'faro/', 'faro/config.json'], ['la raíz', '', '.faro.json']]) {
  test(`migrar-layout lleva a en un repo con FARO en ${nombre}`, () => {
    const d = repo({ ...ANTIGUO(pre), [config]: '{}' });
    const r = mig.aplicar(d);
    assert.equal(r.ok, true, r.motivo);
    assert.equal(paths.detectarLayout(d), 'en');
    for (const f of ['faro/STATUS.md', 'faro/config.json', 'faro/governance/risks.md', 'faro/governance/requirements.md',
      'faro/decisions/2026-01-01-x.md', 'faro/specs/a/spec.md', 'faro/changes/c1/proposal.md', 'faro/reports/i1.md',
      'faro/reports/otra.md', 'faro/presentations/p1.html', 'faro/tasks/1.json', 'faro/learnings/a.md', 'faro/docs/d/x.md']) {
      assert.ok(hay(d, f), f);
    }
    assert.ok(!hay(d, `${pre}gestion`), 'la carpeta partida no queda vacía detrás');
    // enlaces relativos recalculados y rutas citadas traducidas (también la de una carpeta partida)
    assert.match(leer(d, 'faro/STATUS.md'), /\[riesgos\]\(governance\/risks\.md\)/);
    assert.match(leer(d, 'faro/STATUS.md'), /`faro\/`/);
    assert.match(leer(d, 'faro/governance/requirements.md'), /\(\.\.\/specs\/a\/spec\.md\)/);
    assert.match(leer(d, 'faro/specs/a/spec.md'), /\(\.\.\/\.\.\/governance\/requirements\.md\)/);
    assert.match(leer(d, 'README.md'), /`faro\/governance\/risks\.md`/);
    // con git mv: lo movido queda preparado y con su historial
    assert.match(git(d, 'status', '--porcelain'), /^R /m);
    assert.match(mig.plan(d).motivo, /estructura vigente/);
  });
}

test('migrar-layout no mueve nada si un destino ya existe', () => {
  const d = repo({ 'faro/gestion/risks.md': '# R\n', 'faro/governance/risks.md': '# otro\n' });
  const r = mig.aplicar(d);
  assert.equal(r.ok, false);
  assert.match(r.motivo, /ya existe faro\/governance\/risks\.md/);
  assert.ok(hay(d, 'faro/gestion/risks.md'));
});

test('en el layout en, documentosSinTarea ve los ADR de faro/decisions y las propuestas de faro/changes', () => {
  const EF = require(path.join(HOOKS, 'lib', 'estado-forja.js'));
  const d = repo({
    'faro/STATUS.md': '# Estado\n',
    'faro/decisions/2026-12-10-sin-tarea.md': '# ADR sin referencia\n',
    'faro/changes/cambio-x/proposal.md': '# Propuesta sin referencia\n',
  });
  const docs = EF.documentosSinTarea(d, { ahora: new Date('2026-12-16T00:00:00Z'), dias: 30 });
  assert.deepStrictEqual(docs.map((x) => `${x.tipo}:${x.nombre}`).sort(), ['adr:2026-12-10-sin-tarea', 'propuesta:cambio-x']);
});

test('en el layout en, buscarDocs encuentra un doc_id fuera de governance (faro/decisions)', () => {
  const nav = require(path.join(HOOKS, 'lib', 'navegacion.js'));
  const d = repo({
    'faro/STATUS.md': '# Estado\n',
    'faro/decisions/ADR-007-carpetas.md': '---\ndoc_id: ADR-007\n---\n# Carpetas\n',
  });
  assert.deepStrictEqual(nav.buscarDocs(d, 'ADR-007'), ['faro/decisions/ADR-007-carpetas.md']);
});
