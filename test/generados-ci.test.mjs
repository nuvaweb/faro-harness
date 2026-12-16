// Generados que no rompen pipelines: un generado commiteado que un test compara entero falla en todos
// los MR abiertos cada vez que otro entra en main. validate lo señala, el CI lo regenera solo en main y
// los ficheros que toca cada commit (inventarios centrales) salen como [conflictos].
import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOKS = path.join(RAIZ, 'plugins', 'faro', 'hooks');
const HARNESS = path.join(HOOKS, 'harness.js');
const G = createRequire(import.meta.url)(path.join(HOOKS, 'lib', 'generados-ci.js'));

const run = (args, cwd) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: cwd }, timeout: 60000 });
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });

function repo(ficheros, remote = 'git@gitlab.com:g/r.git') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-gen-ci-'));
  git(dir, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.email', 't@t'], ['user.name', 'T'], ['commit.gpgsign', 'false'], ['tag.gpgsign', 'false']]) git(dir, 'config', k, v);
  git(dir, 'remote', 'add', 'origin', remote);
  for (const [rel, txt] of Object.entries(ficheros)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), txt);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}

const TEST_EXACTO = "import fs from 'node:fs';\nimport assert from 'node:assert';\nimport { inventario } from '../scripts/inventario.js';\nassert.strictEqual(fs.readFileSync('docs/puertos.md', 'utf8'), inventario());\n";
const TEST_INVARIANTE = "import assert from 'node:assert';\nimport { puertos, adaptadores } from '../src/registro.js';\nfor (const p of puertos) assert.ok(adaptadores[p], p);\n";

test('validate: [generados] cuando un test compara entero un generado versionado (por cabecera o por nombre)', () => {
  const dir = repo({
    'docs/puertos.md': '<!-- Generado por scripts/inventario.js: no editar a mano -->\n| puerto | adaptador |\n',
    'src/routeTree.gen.ts': 'export const routeTree = {};\n',
    'test/inventario.test.mjs': TEST_EXACTO,
    'test/rutas.test.mjs': "import fs from 'node:fs';\nimport { expect } from 'vitest';\nexpect(fs.readFileSync('src/routeTree.gen.ts', 'utf8')).toEqual(gen());\n",
  });
  const pares = G.comparados(dir).map((c) => `${c.generado}<-${c.test}`).sort();
  assert.deepStrictEqual(pares, ['docs/puertos.md<-test/inventario.test.mjs', 'src/routeTree.gen.ts<-test/rutas.test.mjs']);
  const out = run([HARNESS, 'validate'], dir);
  assert.match(out.stdout + out.stderr, /\[generados\] docs\/puertos\.md esta versionado y test\/inventario\.test\.mjs/);
});

test('validate: calla si el test valida invariantes o si el generado ya no esta en git', () => {
  const inv = repo({ 'docs/puertos.md': '<!-- Generado por scripts/inventario.js -->\n', 'test/registro.test.mjs': TEST_INVARIANTE });
  assert.deepStrictEqual(G.comparados(inv), []);
  const ign = repo({ '.gitignore': 'docs/puertos.md\n', 'docs/puertos.md': '<!-- Generado por x -->\n', 'test/inventario.test.mjs': TEST_EXACTO });
  assert.deepStrictEqual(G.comparados(ign), [], 'lo ignorado no esta versionado: no rompe ningun MR');
  // un fichero escrito a mano con el mismo test no es un generado
  assert.deepStrictEqual(G.comparados(repo({ 'docs/puertos.md': '# Puertos\n', 'test/inventario.test.mjs': TEST_EXACTO })), []);
});

test('ci GitLab: job «generados» solo en main o programado, nunca en MR, y publica el artefacto', () => {
  const dir = repo({ 'package.json': JSON.stringify({ name: 'x', scripts: { test: 'vitest run', 'gen:inventario': 'node scripts/inventario.js' } }) });
  assert.strictEqual(run([HARNESS, 'ci'], dir).status, 0);
  const yml = fs.readFileSync(path.join(dir, '.gitlab-ci.yml'), 'utf8');
  const job = yml.slice(yml.indexOf('\ngenerados:'), yml.indexOf('\ncalidad:'));
  assert.ok(job.includes("    - 'npm run gen:inventario'"), job);
  assert.match(job, /artifacts:\n {4}paths: \[generados\.tgz, generados\.txt\]/);
  assert.match(job, /rules:\n {4}- if: \$CI_COMMIT_BRANCH == "main"\n {4}- if: \$CI_PIPELINE_SOURCE == "schedule"\n?$/);
  assert.ok(!/merge_request/.test(job), 'nunca en un MR');
});

test('ci GitHub: job «generados» con if de push/schedule y upload-artifact; sin script, sin job', () => {
  const dir = repo({ 'package.json': JSON.stringify({ name: 'x', scripts: { test: 'vitest run', generate: 'tsr generate' } }) }, 'git@github.com:o/r.git');
  run([HARNESS, 'ci'], dir);
  const yml = fs.readFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(yml, /\n {2}generados:\n {4}if: github\.event_name == 'push' \|\| github\.event_name == 'schedule'\n/);
  assert.ok(yml.includes('npm run generate') && yml.includes(`uses: ${G.ACCION_ARTEFACTO}`), yml);
  const sin = repo({ 'package.json': JSON.stringify({ name: 'x', scripts: { test: 'vitest run' } }) }, 'git@github.com:o/r.git');
  run([HARNESS, 'ci'], sin);
  assert.ok(!/generados:/.test(fs.readFileSync(path.join(sin, '.github', 'workflows', 'ci.yml'), 'utf8')));
});

test('el empaquetado regenera y recoge lo cambiado, aunque este en .gitignore, sin lo que ya habia', () => {
  const dir = repo({ '.gitignore': 'salida/\nnode_modules/\n', 'node_modules/x.js': '1', 'inventario.md': 'viejo\n' });
  fs.mkdirSync(path.join(dir, 'node_modules'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', 'x.js'), '1');
  const job = G.jobGitlab(dir, { runtime: {} }, 'main');
  assert.deepStrictEqual(job, [], 'sin script de generacion no hay job');
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { gen: 'x' } }));
  const pasos = G.jobGitlab(dir, { runtime: {} }, 'main').filter((l) => l.startsWith("    - '")).map((l) => l.slice(7, -1).replace(/''/g, "'"));
  // ruta relativa: el tar de Windows lee «C:» como un host remoto (en el CI es /tmp, en Linux)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-gen-tmp-'));
  const guion = pasos.map((p) => p.replaceAll('/tmp', path.relative(dir, tmp).replace(/\\/g, '/')).replace('npm run gen', 'mkdir -p salida/.cache && echo nuevo > salida/a.md && echo nuevo > inventario.md && echo S=1 > .env.local && echo S=1 > salida/.env && echo k > salida/.cache/t && echo k > salida/server.pem && echo k > salida/id_rsa && echo {} > credentials.json')).join('\n');
  const r = spawnSync('sh', ['-c', guion], { cwd: dir, encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stderr);
  const lista = fs.readFileSync(path.join(dir, 'generados.txt'), 'utf8').split('\n').filter(Boolean).sort();
  // fichero a fichero (nunca un directorio entero) y sin ocultos ni credenciales: el artefacto lo descarga cualquiera con lectura
  assert.deepStrictEqual(lista, ['inventario.md', 'salida/a.md']);
  const tar = spawnSync('tar', ['-tzf', 'generados.tgz'], { cwd: dir, encoding: 'utf8' }).stdout.split(/\r?\n/).filter(Boolean).sort(); // el tar de Windows acaba en \r\n
  assert.deepStrictEqual(tar, ['inventario.md', 'salida/a.md']);
});

test('[conflictos]: el fichero que toca casi cada commit de main, sin contar lockfiles', () => {
  const dir = repo({ 'src/registro.ts': '0\n', 'package-lock.json': '{}', 'src/a.ts': '' });
  for (let i = 1; i <= 12; i++) {
    fs.writeFileSync(path.join(dir, 'src', 'registro.ts'), `${i}\n`);
    fs.writeFileSync(path.join(dir, 'package-lock.json'), `{"v":${i}}`);
    fs.writeFileSync(path.join(dir, 'src', `f${i}.ts`), '');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-q', '-m', `c${i}`);
  }
  const cal = G.calientes(dir, 'main');
  assert.deepStrictEqual(cal.map((c) => c.fichero), ['src/registro.ts']);
  assert.match(G.avisos(dir, 'main').join('\n'), /\[conflictos\] src\/registro\.ts \(13\/13\)/);
  assert.deepStrictEqual(G.calientes(repo({ 'a.txt': '' }), 'main'), [], 'con pocos commits no hay señal');
});
