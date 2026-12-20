// Subidas que no gastan pipelines (#subida): el HEAD validado en local, el aviso (sin bloquear) en un 'git push'
// manual de algo sin validar, el CI debilitado por el agente («CI gaming») y el tamaño de la peticion.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const require = createRequire(import.meta.url);
const S = require(path.join(HOOKS, 'lib', 'subida.js'));

function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-subida-'));
  const g = (...a) => spawnSync('git', a, { cwd: d, encoding: 'utf8' });
  g('init', '-q', '-b', 'main'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  fs.writeFileSync(path.join(d, 'a.txt'), 'a'); g('add', '.'); g('commit', '-qm', 'x');
  return { d, sha: g('rev-parse', 'HEAD').stdout.trim(), g };
}

test('registro: el HEAD validado se guarda fuera del arbol y solo vale para ese SHA', () => {
  const { d, sha, g } = repo();
  assert.strictEqual(S.validado(d, sha), false);
  assert.ok(S.registrar(d, sha));
  assert.strictEqual(S.validado(d, sha), true);
  assert.strictEqual(g('status', '--porcelain').stdout, '', 'no ensucia el arbol');
  fs.writeFileSync(path.join(d, 'a.txt'), 'b'); g('commit', '-qam', 'y');
  assert.strictEqual(S.validado(d, g('rev-parse', 'HEAD').stdout.trim()), false);
});

test('aviso de push: sin validar avisa (nunca bloquea); validado, rama principal o sin push: nada', () => {
  const av = S.avisoPush({ comando: 'git push origin feat/1-x', rama: 'feat/1-x', validado: false });
  assert.match(av, /no esta validado/); assert.match(av, /pr crear/);
  assert.strictEqual(S.avisoPush({ comando: 'git push', rama: 'feat/1-x', validado: true }), null);
  assert.strictEqual(S.avisoPush({ comando: 'git status', rama: 'feat/1-x', validado: false }), null);
  assert.strictEqual(S.avisoPush({ comando: 'git push --tags', rama: 'feat/1-x', validado: false }), null, 'subir tags no lanza el CI de la rama');
  assert.strictEqual(S.avisoPush({ comando: 'git push origin --delete feat/1-x', rama: 'feat/1-x', validado: false }), null);
  assert.strictEqual(S.avisoPush({ comando: 'git commit -m "[skip ci] x" && git push', rama: 'feat/1-x', validado: false }), null, '[skip ci] no gasta');
});

const D = (f, mas = [], menos = []) => ({ fichero: f, añadidas: mas, quitadas: menos });

test('CI debilitado: || true, allow_failure, continue-on-error, tests saltados, umbral bajado, paso quitado, test borrado', () => {
  const av = S.ciDebilitado([
    D('.gitlab-ci.yml', ['    - npm test || true', '  allow_failure: true'], ['    - npx semgrep ci']),
    D('.github/workflows/ci.yml', ['        continue-on-error: true']),
    D('src/a.test.ts', ["  it.skip('x', () => {})", "describe.only('y', () => {})"]),
    D('vitest.config.ts', ['      lines: 60,'], ['      lines: 80,']),
    D('package.json', ['    "test": "vitest run --passWithNoTests",']),
    D('src/b.ts', ['// eslint-disable-next-line no-explicit-any']),
  ], ['test/borrado.test.mjs', 'src/c.ts']);
  const t = av.join('\n');
  for (const re of [/\|\| true/, /allow_failure/, /continue-on-error/, /\.skip/, /\.only/, /umbral.*80.*60/, /paso de CI quitado.*semgrep/i, /passWithNoTests/, /eslint-disable/, /test borrado.*borrado\.test\.mjs/]) assert.match(t, re);
  assert.ok(!/src\/c\.ts/.test(t), 'borrar codigo no es borrar tests');
});

test('CI debilitado: un cambio normal no avisa; subir un umbral tampoco', () => {
  assert.deepStrictEqual(S.ciDebilitado([
    D('.gitlab-ci.yml', ['    - npm run lint'], ['    - npm run lint:old']),
    D('vitest.config.ts', ['      lines: 90,'], ['      lines: 80,']),
    D('src/a.ts', ['const x = a || true;']),
  ], []), []);
});

test('tamaño: cuenta lineas sin lockfiles, generados ni binarios; avisa por encima del umbral', () => {
  const numstat = ['300\t50\tsrc/a.ts', '5000\t4000\tpackage-lock.json', '900\t0\tpnpm-lock.yaml', '100\t0\tdist/x.js', '-\t-\timg.png', '80\t20\tsrc/b.ts'].join('\n');
  const t = S.tamano(numstat);
  assert.deepStrictEqual([t.lineas, t.ficheros], [450, 2]);
  assert.match(S.avisoTamano(t, 400), /450 lineas/);
  assert.strictEqual(S.avisoTamano(S.tamano('10\t2\tsrc/a.ts'), 400), null);
});

test('parsearDiff: reparte las lineas añadidas y quitadas por fichero (diff -U0)', () => {
  const diff = [
    'diff --git a/.gitlab-ci.yml b/.gitlab-ci.yml', '--- a/.gitlab-ci.yml', '+++ b/.gitlab-ci.yml', '@@ -1 +1 @@', '-  - npm test', '+  - npm test || true',
    'diff --git a/x.ts b/x.ts', '--- a/x.ts', '+++ b/x.ts', '@@ -0,0 +1 @@', '+let a',
  ].join('\n');
  assert.deepStrictEqual(S.parsearDiff(diff), [D('.gitlab-ci.yml', ['  - npm test || true'], ['  - npm test']), D('x.ts', ['let a'])]);
});

test('harness: validate --gates en verde registra el HEAD; pre-bash avisa del push sin validar; pr crear/listo avisan de CI debilitado y tamaño', () => {
  const src = fs.readFileSync(path.join(HOOKS, 'harness.js'), 'utf8');
  assert.match(src, /subidaMod\(\)\.registrar\(ROOT, /);
  const pre = src.slice(src.indexOf('function cmdPreBash'), src.indexOf('function cmdDocCheck'));
  assert.match(pre, /subidaMod\(\)\.avisoPush\(/);
  const crear = src.slice(src.indexOf('async function cmdPrCrear'), src.indexOf('function exigirArbolLimpioYAlDia'));
  const listo = src.slice(src.indexOf('async function cmdPrListo'), src.indexOf('// pr estado'));
  for (const s of [crear, listo]) assert.match(s, /avisosDeSubida\(/);
});

test('GitLab: marcarListo no relanza si el push ya creo un pipeline vivo para el HEAD', async () => {
  const mod = await import(`file://${path.join(HOOKS, 'lib', 'forge-gitlab.js').replace(/\\/g, '/')}`);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-home-'));
  process.env.HOME = home; process.env.USERPROFILE = home; process.env.FARO_CONFIG_PATH = path.join(home, '.faro.json');
  const a = mod.default({
    ROOT: home, git: () => '', specBase: 'gestion/cambios',
    forge: () => ({ forge: 'gitlab', host: 'gitlab.com', owner: 'g', project: 'p', path: 'g/p' }),
    tokenPara: () => 'tok', guardarToken: () => {}, faroSchema: () => ({ enums: { labels: [] } }),
    fases: () => [], isDone: (e) => e === 'done', isActive: (e) => e === 'in_progress',
  });
  let mr = { iid: 6, web_url: 'u', title: 'Draft: fix: q', draft: true };
  let pipe = { id: 1, sha: 'abc', status: 'running', web_url: 'p1' };
  const llamadas = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url).replace('https://gitlab.com/api/v4/', ''); const m = (opts.method || 'GET').toUpperCase();
    llamadas.push(`${m} ${u}`);
    const r = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body), json: async () => body });
    if (/merge_requests\?state=opened/.test(u)) return r(200, [mr]);
    if (/merge_requests\/6$/.test(u) && m === 'PUT') { mr = { ...mr, title: 'fix: q', draft: false }; return r(200, mr); }
    if (/merge_requests\/6\/pipelines\?per_page=1$/.test(u)) return r(200, [pipe]);
    if (/merge_requests\/6\/pipelines$/.test(u) && m === 'POST') return r(201, { id: 2, web_url: 'p2' });
    return r(404, {});
  };
  const x = await a.marcarListo('fix/6-q', { sha: 'abc' });
  assert.ok(x.ok && !x.pipeline && x.pipelineVivo === 'p1', JSON.stringify(x));
  assert.ok(!llamadas.some((l) => l.startsWith('POST')), 'sin pipeline duplicado');
  // Con los jobs en manual (regla de borrador en el CI), si se relanza.
  mr = { ...mr, title: 'Draft: fix: q', draft: true }; pipe = { ...pipe, status: 'manual' };
  const y = await a.marcarListo('fix/6-q', { sha: 'abc' });
  assert.strictEqual(y.pipeline, 'p2');
  // Pipeline de otro SHA: tambien se relanza.
  mr = { ...mr, title: 'Draft: fix: q', draft: true }; pipe = { ...pipe, status: 'success', sha: 'viejo' };
  const z = await a.marcarListo('fix/6-q', { sha: 'abc' });
  assert.strictEqual(z.pipeline, 'p2');
});

test('pre-bash (guardas encendidas): git push de una rama de trabajo sin validar AVISA y no decide; validado, calla', () => {
  const { d, g } = repo();
  fs.writeFileSync(path.join(d, 'ESTADO.md'), '---\nnombre: p\nclave: PRU\nobjetivo: x\nestado: in_progress\nfases_total: 1\nfase_actual: 1\nowner: t\n---\n### Fase 1 · F — in_progress\n- [ ] #1 · algo — @t\n');
  g('add', '-A'); g('commit', '-qm', 'estado'); g('switch', '-qc', 'feat/1-x');
  const pre = () => spawnSync(process.execPath, [path.join(HOOKS, 'harness.js'), 'pre-bash'], { cwd: d, encoding: 'utf8', timeout: 60000, input: JSON.stringify({ tool_input: { command: 'git push origin feat/1-x' } }), env: { ...process.env, CLAUDE_PROJECT_DIR: d, FARO_GUARDAS: 'on' } });
  const r = pre();
  const o = JSON.parse(r.stdout.trim().split('\n').pop());
  assert.match(o.hookSpecificOutput.additionalContext, /no esta validado/);
  assert.strictEqual(o.hookSpecificOutput.permissionDecision, undefined, 'avisa, no decide');
  S.registrar(d, g('rev-parse', 'HEAD').stdout.trim());
  assert.strictEqual(pre().stdout.trim(), '');
});

// Los gates locales reparten la CPU entre los pesados simultaneos en vez de un 2 fijo: con 12 nucleos y 2
// pesados, 5 workers cada uno (antes 4 de 12 nucleos en uso). Minimo 2, maximo 8; FARO_WORKERS lo fija.
test('workers de los gates: (nucleos-1)/pesados, entre 2 y 8, y FARO_WORKERS manda', () => {
  const G = require(path.join(HOOKS, 'lib', 'gobernador.js'));
  assert.strictEqual(G.workersPorPesado({ nucleos: 12, maxPesados: 2 }), 5);
  assert.strictEqual(G.workersPorPesado({ nucleos: 4, maxPesados: 2 }), 2, 'runner pequeño: minimo 2');
  assert.strictEqual(G.workersPorPesado({ nucleos: 32, maxPesados: 1 }), 8, 'tope 8');
  assert.strictEqual(G.workersPorPesado({ nucleos: 12, maxPesados: 2, env: { FARO_WORKERS: '3' } }), 3);
  assert.strictEqual(G.workersPorPesado({ nucleos: 12, maxPesados: 2, env: { FARO_WORKERS: 'x' } }), 5, 'valor invalido: se ignora');
  assert.match(fs.readFileSync(path.join(HOOKS, 'lib', 'code.js'), 'utf8'), /maxWorkers: workersGates\(\)/, 'code.js usa el reparto, no un 2 fijo');
});

// Falsos positivos vistos en el propio repo: un patron CITADO en un string (fixture, mensaje), en una regex
// o en la documentacion no debilita nada; solo cuenta el codigo y las supresiones en comentario.
test('ciDebilitado: lo citado en strings, regex o .md no cuenta; el comentario real si', () => {
  assert.deepStrictEqual(S.ciDebilitado([
    D('CHANGELOG.md', ['- supresiones (`eslint-disable`, `# noqa`, `gitleaks:allow`)']),
    D('lib/det.js', ["if (/eslint-disable|@ts-(ignore|nocheck)|# noqa|nosemgrep/.test(l)) out.push('x');"]),
    D('test/a.test.mjs', ["D('src/a.test.ts', [\"  it.skip('x', () => {})\", \"describe.only('y', () => {})\"]),", "  D('src/b.ts', ['// eslint-disable-next-line no-explicit-any']),"]),
  ]), []);
  const av = S.ciDebilitado([D('src/b.ts', ['  foo(); // eslint-disable-line']), D('src/c.test.ts', ["  it.only('x', () => {})"])]);
  assert.strictEqual(av.length, 2, av.join('\n'));
});
