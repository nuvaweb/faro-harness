// Changesets en FARO: parseo como Changesets, revision de la rama (lo que Changesets no controla), CLI e integracion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const CS = require('../plugins/faro/hooks/lib/changesets.js');
const CLI = require('../plugins/faro/hooks/lib/changesets-cli.js');
const FA = require('../plugins/faro/hooks/lib/forja-ajustes.js');
const HARNESS = path.resolve('plugins/faro/hooks/harness.js');

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `faro-cs-${p}-`));
const escribir = (root, rel, texto) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), texto); };
const json = (o) => `${JSON.stringify(o, null, 2)}\n`;

const PKGS = [
  { name: '@o/api', ruta: 'apps/api', version: '1.0.0', private: true },
  { name: '@o/ui', ruta: 'packages/ui', version: '2.0.0', private: false },
];
const CFG = { ignore: [], fixed: [], linked: [], privatePackages: { version: true, tag: false } };

test('parsear: el formato de Changesets (comillas, CRLF, vacio, mal formado)', () => {
  assert.deepEqual(CS.parsear('---\n"@o/ui": minor\n---\n\nAñade X.\n'), { releases: [{ name: '@o/ui', type: 'minor' }], summary: 'Añade X.', error: null });
  assert.deepEqual(CS.parsear("---\r\n'a': patch\r\nb: major\r\n---\r\n\r\nFrase\r\n").releases, [{ name: 'a', type: 'patch' }, { name: 'b', type: 'major' }]);
  assert.deepEqual(CS.parsear('---\n---\n').releases, []);
  assert.match(CS.parsear('sin frontmatter').error, /frontmatter/);
  assert.match(CS.parsear('---\nesto no vale\n---\nx').error, /linea no valida/);
});

test('sinRelease: docs, tests y .changeset no piden changeset; el codigo si', () => {
  for (const f of ['README.md', 'apps/api/docs/x.mdx', 'apps/api/test/a.js', 'packages/ui/src/b.test.tsx', 'e2e/flow.spec.ts', '.changeset/x.md', 'apps/api/__tests__/c.js']) assert.equal(CS.sinRelease(f), true, f);
  for (const f of ['apps/api/src/index.ts', 'packages/ui/package.json', 'scripts/x.js']) assert.equal(CS.sinRelease(f), false, f);
});

test('paqueteDe: la ruta mas larga gana y la raiz cubre lo demas', () => {
  const lista = [{ name: 'root', ruta: '.' }, { name: 'a', ruta: 'apps/a' }, { name: 'ab', ruta: 'apps/a/b' }];
  assert.equal(CS.paqueteDe('apps/a/b/x.js', lista).name, 'ab');
  assert.equal(CS.paqueteDe('apps/a/x.js', lista).name, 'a');
  assert.equal(CS.paqueteDe('apps/ab/x.js', lista).name, 'root');
  assert.equal(CS.paqueteDe('apps/ab/x.js', lista.slice(1)), null);
});

test('revisar: paquete tocado sin changeset -> aviso con la salida (add o --vacio)', () => {
  const r = CS.revisar({ paquetes: PKGS, config: CFG, cambiados: ['apps/api/src/a.ts', 'packages/ui/README.md'] });
  assert.deepEqual(r.faltan, ['@o/api']);
  assert.equal(r.errores.length, 0);
  assert.match(r.avisos.join('\n'), /sin changeset para: @o\/api .*changeset add/);
});

test('revisar: solo docs y tests no piden nada; un changeset vacio es un "no se publica" explicito', () => {
  assert.deepEqual(CS.revisar({ paquetes: PKGS, config: CFG, cambiados: ['apps/api/test/a.js', 'docs/x.md'] }).avisos, []);
  const vacio = CS.revisar({ paquetes: PKGS, config: CFG, cambiados: ['apps/api/src/a.ts'], changesets: [{ fichero: '.changeset/x.md', releases: [], summary: '', error: null }] });
  assert.deepEqual(vacio.faltan, []);
  assert.deepEqual(vacio.avisos, []);
});

test('revisar: errores que harian fallar el release (desconocido, ignorado, tipo, sin frase, mal formado, grupo)', () => {
  const r = CS.revisar({
    paquetes: PKGS,
    config: { ...CFG, ignore: ['@o/ui'], fixed: [['@o/api', '@o/nope']] },
    cambiados: ['apps/api/src/a.ts'],
    changesets: [
      { fichero: '.changeset/a.md', releases: [{ name: '@o/otro', type: 'patch' }], summary: 'x', error: null },
      { fichero: '.changeset/b.md', releases: [{ name: '@o/ui', type: 'patch' }], summary: 'x', error: null },
      { fichero: '.changeset/c.md', releases: [{ name: '@o/api', type: 'gordo' }], summary: 'x', error: null },
      { fichero: '.changeset/d.md', releases: [{ name: '@o/api', type: 'patch' }], summary: '', error: null },
      { fichero: '.changeset/e.md', releases: [], summary: '', error: 'falta el frontmatter' },
    ],
  });
  const t = r.errores.join('\n');
  assert.match(t, /'@o\/nope', que no es un paquete/);
  assert.match(t, /a\.md: '@o\/otro' no es un paquete/);
  assert.match(t, /b\.md: '@o\/ui' esta en ignore/);
  assert.match(t, /c\.md: '@o\/api: gordo' no es un tipo valido/);
  assert.match(t, /d\.md: no tiene frase/);
  assert.match(t, /e\.md: falta el frontmatter/);
});

test('revisar: avisos de lo que Changesets no mira (tipo bajo, paquete no tocado, privado sin versionar)', () => {
  const r = CS.revisar({
    paquetes: PKGS,
    config: { ...CFG, privatePackages: { version: false, tag: false } },
    cambiados: ['apps/api/src/a.ts'],
    bumpCommits: 'minor',
    changesets: [{ fichero: '.changeset/a.md', releases: [{ name: '@o/api', type: 'patch' }, { name: '@o/ui', type: 'patch' }], summary: 'x', error: null }],
  });
  const t = r.avisos.join('\n');
  assert.match(t, /commits piden minor .* dice patch/);
  assert.match(t, /sube '@o\/ui' \(patch\) pero la rama no toca/);
  assert.match(t, /'@o\/api' es privado .* no subira version/);
  assert.deepEqual(r.faltan, []);
});

test('revisar: version o CHANGELOG a mano -> aviso; la rama de release no se revisa', () => {
  const lista = [{ name: 'faro', ruta: '.', version: '3.27.0', private: true }];
  const r = CS.revisar({ paquetes: lista, config: CFG, cambiados: ['package.json', 'CHANGELOG.md'], versionesBase: { faro: '3.26.0' },
    changesets: [{ fichero: '.changeset/a.md', releases: [{ name: 'faro', type: 'minor' }], summary: 'x', error: null }] });
  assert.match(r.avisos.join('\n'), /cambia su version a mano \(3\.26\.0 -> 3\.27\.0\)/);
  assert.match(r.avisos.join('\n'), /CHANGELOG\.md editado a mano/);
  const rel = CS.revisar({ paquetes: lista, config: CFG, cambiados: ['package.json', 'CHANGELOG.md'], versionesBase: { faro: '3.26.0' }, rama: 'changeset-release/main' });
  assert.deepEqual(rel.avisos, []);
});

test('propuesta: frase desde el titulo Conventional, contenido parseable y ruta libre', () => {
  assert.equal(CS.fraseDe('feat(cli)!: añade el comando x'), 'Añade el comando x');
  const t = CS.contenido([{ name: '@o/ui', type: 'minor' }], 'Frase.');
  assert.deepEqual(CS.parsear(t).releases, [{ name: '@o/ui', type: 'minor' }]);
  assert.deepEqual(CS.parsear(CS.contenido([], 'Nada que publicar.')).releases, []);
  const root = tmp('ruta');
  assert.equal(CS.rutaNueva(root, 'feat/Añadir-Cosa'), '.changeset/anadir-cosa.md');
  escribir(root, '.changeset/anadir-cosa.md', 'x');
  assert.equal(CS.rutaNueva(root, 'feat/Añadir-Cosa'), '.changeset/anadir-cosa-2.md');
});

test('paquetes: workspace pnpm (con privados) y repo de un solo paquete', () => {
  const ws = tmp('ws');
  escribir(ws, 'package.json', json({ name: 'raiz', private: true }));
  escribir(ws, 'pnpm-workspace.yaml', "packages:\n  - 'apps/*'\n  - 'packages/*'\n");
  escribir(ws, 'apps/api/package.json', json({ name: '@o/api', version: '1.0.0', private: true }));
  escribir(ws, 'packages/ui/package.json', json({ name: '@o/ui', version: '2.0.0' }));
  assert.deepEqual(CS.paquetes(ws).map((p) => [p.name, p.ruta, p.private]).sort(), [['@o/api', 'apps/api', true], ['@o/ui', 'packages/ui', false]]);
  const uno = tmp('uno');
  escribir(uno, 'package.json', json({ name: 'solo', version: '0.1.0' }));
  assert.deepEqual(CS.paquetes(uno), [{ name: 'solo', ruta: '.', version: '0.1.0', private: false }]);
});

test('leerConfig: privatePackages booleano o objeto, JSON roto', () => {
  const r = tmp('cfg');
  escribir(r, '.changeset/config.json', json({ privatePackages: false }));
  assert.deepEqual(CS.leerConfig(r).config.privatePackages, { version: false, tag: false });
  escribir(r, '.changeset/config.json', '{roto');
  assert.match(CS.leerConfig(r).error, /no es JSON valido/);
});

test('forja ajustes: con Changesets recomienda que Actions abra PR, y el adaptador usa el endpoint de workflow', async () => {
  assert.ok(!FA.comparar('github', {}, {}).some((f) => f.key === 'can_approve_pull_request_reviews'));
  assert.ok(FA.comparar('github', {}, { changesets: true }).some((f) => f.key === 'can_approve_pull_request_reviews'));
  const llamadas = [];
  const ghApi = async (p, o = {}) => { llamadas.push([o.method || 'GET', p, o.body]); return { ok: true, status: 200, body: p.endsWith('/workflow') ? { can_approve_pull_request_reviews: false } : { allow_auto_merge: true } }; };
  const ad = FA.adaptadorGithub({ ghApi, ghRepo: () => ({ org: 'o', repo: 'r' }) });
  assert.deepEqual((await ad.leer()).body, { allow_auto_merge: true, can_approve_pull_request_reviews: false });
  // Amplia permisos (Actions tambien puede aprobar PR): se informa, pero --aplicar no lo cambia sin la opcion.
  const sinOpt = FA.comparar('github', { can_approve_pull_request_reviews: false }, { changesets: true });
  assert.deepEqual(FA.cambiosDe(sinOpt), {});
  assert.deepEqual(FA.cambiosDe(FA.comparar('github', { can_approve_pull_request_reviews: false }, { changesets: true, optIn: ['--permitir-pr-de-actions'] })), { can_approve_pull_request_reviews: true });
  const r = await FA.ejecutar({ forja: 'github', repo: 'o/r', leer: async () => ({ ok: true, body: { allow_auto_merge: true, allow_update_branch: true, delete_branch_on_merge: true, allow_squash_merge: true, can_approve_pull_request_reviews: false } }), cambiar: async () => { throw new Error('no debe cambiar'); } }, { aplicar: true, ctx: { changesets: true } });
  assert.equal(r.codigo, 0);
  assert.match(r.lineas.join('\n'), /amplia permisos[^]*--permitir-pr-de-actions/);
  await ad.cambiar({ allow_auto_merge: true, can_approve_pull_request_reviews: true });
  assert.deepEqual(llamadas.slice(2), [['PATCH', 'repos/o/r', { allow_auto_merge: true }], ['PUT', 'repos/o/r/actions/permissions/workflow', { can_approve_pull_request_reviews: true }]]);
});

// ---------- integracion con git real ----------

function repo() {
  const root = tmp('git');
  const g = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't'); g('config', 'core.autocrlf', 'false');
  escribir(root, 'package.json', json({ name: 'raiz', private: true }));
  escribir(root, 'pnpm-workspace.yaml', "packages:\n  - 'apps/*'\n");
  escribir(root, 'apps/api/package.json', json({ name: '@o/api', version: '1.0.0', private: true }));
  escribir(root, 'apps/api/src/a.js', 'x\n');
  escribir(root, '.changeset/config.json', json(CS.CONFIG_POR_DEFECTO('main')));
  g('add', '-A'); g('commit', '-qm', 'chore: base');
  g('checkout', '-qb', 'feat/exportar-csv');
  escribir(root, 'apps/api/src/a.js', 'y\n');
  g('add', '-A'); g('commit', '-qm', 'feat(api): exporta a CSV');
  const git = (...a) => { try { return g(...a); } catch { return ''; } };
  return { root, git };
}

test('CLI: status avisa del que falta, add lo crea con el tipo de los commits y luego todo cubierto', () => {
  const { root, git } = repo();
  const salida = []; const out = (...l) => salida.push(...l);
  const ctx = { root, git, ramaPrincipal: 'main', out };
  assert.equal(CLI.cli([], ctx), 0);
  assert.match(salida.join('\n'), /sin changeset para: @o\/api/);
  assert.match(salida.join('\n'), /Los commits piden: minor/);
  salida.length = 0;
  assert.equal(CLI.cli(['add'], ctx), 0);
  const f = path.join(root, '.changeset', 'exportar-csv.md');
  assert.equal(fs.readFileSync(f, 'utf8'), '---\n"@o/api": minor\n---\n\nExporta a CSV\n');
  salida.length = 0;
  CLI.cli([], ctx);
  assert.match(salida.join('\n'), /Todo cubierto/);
  assert.equal(CLI.cli(['add', '--tipo', 'gordo'], ctx), 1);
});

test('CLI init: crea config y README solo con --aplicar; sin Changesets sugiere init', () => {
  const root = tmp('init');
  escribir(root, 'package.json', json({ name: 'solo', version: '1.0.0' }));
  assert.match(CLI.sugerencia(root), /changeset init/);
  const salida = []; const ctx = { root, git: () => '', ramaPrincipal: 'develop', forja: 'github', out: (...l) => salida.push(...l) };
  CLI.cli(['init'], ctx);
  assert.equal(fs.existsSync(path.join(root, '.changeset/config.json')), false);
  assert.match(salida.join('\n'), /npm i -D @changesets\/cli[^]*Allow GitHub Actions/);
  CLI.cli(['init', '--aplicar'], ctx);
  const cfg = JSON.parse(fs.readFileSync(path.join(root, '.changeset/config.json'), 'utf8'));
  assert.equal(cfg.baseBranch, 'develop');
  assert.deepEqual(cfg.privatePackages, { version: true, tag: false });
  assert.ok(fs.existsSync(path.join(root, '.changeset/README.md')));
  assert.equal(CLI.sugerencia(root), null);
});

test('harness: changeset cableado (comando, validate y avisos de subida)', () => {
  const src = fs.readFileSync(HARNESS, 'utf8');
  assert.match(src, /cmd === 'changeset' \|\| cmd === 'changesets'\) process\.exitCode = require\('\.\/lib\/changesets-cli\.js'\)\.cli/);
  assert.match(src, /_cs\.errores\.forEach\(\(e\) => errs\.push\(`\[changeset\] \$\{e\}`\)\)/);
  assert.match(src, /lineas\.push\(`Changeset: \$\{x\}`\)/);
  const { root } = repo();
  const r = spawnSync(process.execPath, [HARNESS, 'changeset', '--json'], { cwd: root, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  const j = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
  assert.deepEqual(j.faltan, ['@o/api']);
  assert.equal(j.bumpCommits, 'minor');
  // Sin ctx.out, cada linea se imprime (antes solo salia la primera de cada llamada).
  const init = spawnSync(process.execPath, [HARNESS, 'changeset', 'init'], { cwd: root, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: root } });
  assert.match(init.stdout, /Pasos:\n  1\. Instala la herramienta: pnpm add -Dw @changesets\/cli/);
});

test('release-ci y sync-version: plugin.json a mano avisa fuera del PR de release; la version se copia sin reformatear', () => {
  const RC = require('../scripts/release-ci.js');
  assert.match(RC.avisoPluginAMano({ rama: 'feat/x', versionBase: '3.26.0', versionPr: '3.27.0' }), /a mano \(3\.26\.0 -> 3\.27\.0\)/);
  assert.equal(RC.avisoPluginAMano({ rama: 'changeset-release/main', versionBase: '3.26.0', versionPr: '3.27.0' }), null);
  assert.equal(RC.avisoPluginAMano({ rama: 'feat/x', versionBase: '3.26.0', versionPr: '3.26.0' }), null);
  assert.deepEqual(RC.changesetsPendientes(['README.md', 'config.json', 'a.md', 'B.MD']), ['a.md', 'B.MD']);
  assert.match(RC.cuerpoPrRelease('3.27.0', '### Minor Changes\n\n- x'), /version a \*\*3\.27\.0\*\*[^]*### Minor Changes/);
  const SV = require('../scripts/sync-version.js');
  assert.equal(SV.conVersion('{\r\n  "name": "faro",\r\n  "version": "3.26.0",\r\n  "x": {"version": "1"}\r\n}\r\n', '3.27.0'), '{\r\n  "name": "faro",\r\n  "version": "3.27.0",\r\n  "x": {"version": "1"}\r\n}\r\n');
});

test('faro-harness publica con Changesets: config valida, package.json y plugin.json en la misma version', () => {
  const raiz = path.resolve('.');
  assert.ok(CS.activo(raiz));
  assert.ok(CS.leerConfig(raiz).ok);
  const pkg = JSON.parse(fs.readFileSync(path.join(raiz, 'package.json'), 'utf8'));
  const plugin = JSON.parse(fs.readFileSync(path.join(raiz, 'plugins/faro/.claude-plugin/plugin.json'), 'utf8'));
  assert.equal(pkg.name, 'faro');
  assert.equal(pkg.version, plugin.version, 'package.json y plugin.json deben ir en la misma version (scripts/sync-version.js)');
  assert.match(pkg.scripts['version-packages'], /changeset version && node scripts\/sync-version\.js/);
  const ci = fs.readFileSync(path.join(raiz, '.github/workflows/ci.yml'), 'utf8');
  // La politica del repo no admite acciones de terceros: el PR de release lo abre scripts/release-ci.js.
  assert.doesNotMatch(ci, /changesets\/action/);
  assert.match(ci, /node scripts\/release-ci\.js pr-release/);
  const rc = fs.readFileSync(path.join(raiz, 'scripts/release-ci.js'), 'utf8');
  assert.match(rc, /'workflow', 'run', 'ci\.yml', '--ref', RAMA_RELEASE/);
});
