// Cache de verdes por fichero de test (lib/cache-tests.js + test/run.js + test/traza-cargas.cjs): lo que no cambio no
// se repite; un cambio en lo que un test usa de verdad lo vuelve a ejecutar. Contra un repo git sintetico (FARO_TEST_DIR).
import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const TEST = path.dirname(fileURLToPath(import.meta.url));
const CT = createRequire(import.meta.url)(path.join(TEST, '..', 'plugins', 'faro', 'hooks', 'lib', 'cache-tests.js'));

// ───────── funciones puras ─────────

test('menciones: literales de ruta a codigo, normalizados', () => {
  const m = CT.menciones("require(path.join(__dirname, 'lib', 'x.js')); const M = ['./despliegue-cf.js']; run(`${H}/harness.js`); 'a.json'");
  assert.deepStrictEqual([...m].sort(), ['despliegue-cf.js', 'harness.js', 'x.js']);
});

test('cierres: imports + menciones transitivas; nunca otros tests', () => {
  const codigo = ['t/a.test.mjs', 't/b.test.mjs', 'lib/x.js', 'lib/y.js', 'lib/z.js', 'otro/y.js'];
  const aristas = new Map([['t/a.test.mjs', new Set(['lib/x.js'])]]);
  const textos = { 'lib/x.js': "require('./y.js'); // ver b.test.mjs", 'lib/y.js': '', 'otro/y.js': "'z.js'" };
  const c = CT.cierres({ tests: ['t/a.test.mjs'], codigo, aristas, texto: (f) => textos[f] || '' });
  // y.js es ambiguo: entran los dos candidatos (conservador), y por otro/y.js, z.js
  assert.deepStrictEqual([...c.get('t/a.test.mjs')].sort(), ['lib/x.js', 'lib/y.js', 'lib/z.js', 'otro/y.js', 't/a.test.mjs']);
});

test('esGlobal: lo que no es codigo y la infraestructura de test/; no faro/gestion ni ruido local', () => {
  assert.strictEqual(CT.esGlobal('package.json'), true);
  assert.strictEqual(CT.esGlobal('plugins/faro/templates/x.md'), true);
  assert.strictEqual(CT.esGlobal('test/lib-fixtures.mjs'), true);
  assert.strictEqual(CT.esGlobal('test/a.test.mjs'), false);
  assert.strictEqual(CT.esGlobal('plugins/faro/hooks/lib/x.js'), false);
  assert.strictEqual(CT.esGlobal('faro/gestion/ESTADO.md'), false);
  assert.strictEqual(CT.esGlobal('.claude/settings.json'), false);
});

test('apagada: CI y FARO_TEST_CACHE', () => {
  assert.strictEqual(CT.apagada({}), null);
  assert.strictEqual(CT.apagada({ CI: 'true' }), 'CI');
  assert.strictEqual(CT.apagada({ CI: 'false' }), null);
  assert.strictEqual(CT.apagada({ FARO_TEST_CACHE: 'off' }), 'FARO_TEST_CACHE');
});

// ───────── integracion con test/run.js ─────────

const sinContexto = (() => { const e = { ...process.env }; delete e.NODE_TEST_CONTEXT; delete e.CI; delete e.FARO_TEST_CACHE; return e; })();

function repo(ficheros) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-ct-'));
  const raiz = path.join(dir, 'repo');
  for (const [n, c] of Object.entries(ficheros)) { fs.mkdirSync(path.dirname(path.join(raiz, n)), { recursive: true }); fs.writeFileSync(path.join(raiz, n), c); }
  const g = spawnSync('git', ['init', '-q'], { cwd: raiz, encoding: 'utf8' });
  assert.strictEqual(g.status, 0, g.stderr);
  return { dir, raiz };
}
const run = (s, args = [], extra = {}) => {
  const r = spawnSync(process.execPath, [path.join(TEST, 'run.js'), ...args], {
    encoding: 'utf8', timeout: 120000,
    env: { ...sinContexto, FARO_TEST_DIR: path.join(s.raiz, 'tests'), FARO_CACHE_DIR: path.join(s.dir, 'cache'), FARO_BATERIA_CANDADO: path.join(s.dir, 'b.lock'), FARO_PROC_DIR: path.join(s.dir, 'reg'), FARO_TEST_MEM_MIN_MB: '0', ...extra },
  });
  return { ...r, out: r.stdout + r.stderr };
};
const cacheados = (out) => [...out.matchAll(/\] (\S+) · cacheado/g)].map((m) => m[1]).sort();
const usa = (lib) => `import {test} from 'node:test'; import a from 'node:assert'; import {createRequire} from 'node:module';\nconst r = createRequire(import.meta.url);\ntest('t',()=>a.strictEqual(r('../lib/${lib}').v, 1));\n`;

test('segunda vuelta: todo cacheado; editar una dependencia reejecuta SOLO a quien la usa', () => {
  const s = repo({ 'lib/a.js': 'module.exports={v:1};\n', 'lib/b.js': 'module.exports={v:1};\n', 'tests/a.test.mjs': usa('a.js'), 'tests/b.test.mjs': usa('b.js') });
  const r1 = run(s);
  assert.strictEqual(r1.status, 0, r1.out);
  assert.deepStrictEqual(cacheados(r1.out), []);
  assert.match(r1.out, /2 verde\(s\) nuevo\(s\) guardado/);
  const r2 = run(s);
  assert.strictEqual(r2.status, 0, r2.out);
  assert.deepStrictEqual(cacheados(r2.out), ['a.test.mjs', 'b.test.mjs']);
  assert.match(r2.out, /2 ok \(2 cacheados\)/);
  fs.writeFileSync(path.join(s.raiz, 'lib/a.js'), 'module.exports={v:1}; // cambio\n');
  const r3 = run(s);
  assert.strictEqual(r3.status, 0, r3.out);
  assert.deepStrictEqual(cacheados(r3.out), ['b.test.mjs']);
  // lo global (no codigo) invalida todo
  fs.writeFileSync(path.join(s.raiz, 'datos.json'), '{}');
  assert.deepStrictEqual(cacheados(run(s).out), []);
});

test('un rojo nunca se cachea; el arreglo se guarda', () => {
  const s = repo({ 'lib/a.js': 'module.exports={v:2};\n', 'tests/a.test.mjs': usa('a.js') });
  assert.notStrictEqual(run(s).status, 0);
  const r2 = run(s);
  assert.notStrictEqual(r2.status, 0, 'el rojo se volvio a ejecutar y sigue rojo');
  assert.deepStrictEqual(cacheados(r2.out), []);
  fs.writeFileSync(path.join(s.raiz, 'lib/a.js'), 'module.exports={v:1};\n');
  assert.strictEqual(run(s).status, 0);
  assert.deepStrictEqual(cacheados(run(s).out), ['a.test.mjs']);
});

test('faro:sin-cache, --sin-cache, ficheros sueltos y CI: se ejecuta', () => {
  const s = repo({ 'lib/a.js': 'module.exports={v:1};\n', 'tests/a.test.mjs': usa('a.js'), 'tests/s.test.mjs': `// faro:sin-cache (usa el reloj)\n${usa('a.js')}` });
  run(s);
  assert.deepStrictEqual(cacheados(run(s).out), ['a.test.mjs']);
  assert.deepStrictEqual(cacheados(run(s, ['--sin-cache']).out), []);
  assert.deepStrictEqual(cacheados(run(s, [], { CI: 'true' }).out), []);
  assert.deepStrictEqual(cacheados(run(s, [], { FARO_TEST_CACHE: '0' }).out), []);
  const r = run(s, [path.join(s.raiz, 'tests', 'a.test.mjs')]);
  assert.strictEqual(r.status, 0, r.out);
  assert.deepStrictEqual(cacheados(r.out), []);
});

test('traza incompleta (hijo sin el preload): huella por cierre estatico, que ve el literal', () => {
  // el hijo se lanza con un env propio, sin NODE_OPTIONS: lo que carga no queda trazado
  const t = `import {test} from 'node:test'; import a from 'node:assert'; import {spawnSync} from 'node:child_process';
import path from 'node:path'; import {fileURLToPath} from 'node:url';
const D = path.dirname(fileURLToPath(import.meta.url));
test('t',()=>{ const r = spawnSync(process.execPath, [path.join(D, '..', 'lib', 'hijo.js')], {env: {PATH: process.env.PATH}}); a.strictEqual(r.status, 0); });\n`;
  const s = repo({ 'lib/hijo.js': 'process.exit(0);\n', 'lib/ajeno.js': '\n', 'tests/h.test.mjs': t });
  assert.strictEqual(run(s).status, 0);
  assert.deepStrictEqual(cacheados(run(s).out), ['h.test.mjs']);
  fs.writeFileSync(path.join(s.raiz, 'lib/ajeno.js'), '// otro\n');
  assert.deepStrictEqual(cacheados(run(s).out), ['h.test.mjs'], 'un fichero que nadie menciona no invalida');
  fs.writeFileSync(path.join(s.raiz, 'lib/hijo.js'), 'process.exit(0); // cambio\n');
  assert.deepStrictEqual(cacheados(run(s).out), [], 'el literal hijo.js entra en el cierre estatico');
});

test('un fichero editado durante la bateria no deja su verde guardado', () => {
  const t = `import {test} from 'node:test'; import fs from 'node:fs'; import {createRequire} from 'node:module';
const r = createRequire(import.meta.url); const ruta = r.resolve('../lib/a.js');
test('t',()=>{ r('../lib/a.js'); fs.appendFileSync(ruta, '//x\\n'); });\n`;
  const s = repo({ 'lib/a.js': 'module.exports={v:1};\n', 'tests/e.test.mjs': t });
  const r1 = run(s);
  assert.strictEqual(r1.status, 0, r1.out);
  assert.match(r1.out, /0 verde\(s\) nuevo\(s\) guardado\(s\); 1 no/);
  assert.deepStrictEqual(cacheados(run(s).out), []);
});
