// Cambio 'ci-desde-tus-gates': `harness.js ci` traduce los gates que ya corre el harness en local
// (scripts de package.json / git config faro.gates) al fichero de CI de la forja del repo, para que
// se ejecuten de verdad en cada peticion de integracion y no solo cuando alguien los corre a mano.
// Es DETERMINISTA (tabla fija de runtimes + los comandos del propio repo) y NUNCA sobrescribe.
import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import url, { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const HARNESS = path.join(HOOKS, 'harness.js');
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `faro-${n}-`));
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', timeout: 120000 });
const run = (args, cwd) => spawnSync(process.execPath, args, { cwd, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: cwd }, timeout: 60000 });

// Instancia FARO con remoto y ficheros de stack a medida de cada escenario.
function repo(name, remote, extra = () => {}) {
  const dir = tmp(name);
  fs.writeFileSync(path.join(dir, 'ESTADO.md'), '---\niniciativa: T\nfases_total: 1\nfase_actual: 1\nowner: t\n---\n### Fase 1 · P — in_progress\n- [ ] t\n');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 'T');
  git(dir, 'config', 'commit.gpgsign', 'false');
  git(dir, 'config', 'tag.gpgsign', 'false');
  if (remote) git(dir, 'remote', 'add', 'origin', remote);
  extra(dir);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'base');
  return dir;
}
const pkg = (scripts, engines) => (d) => fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: 'x', ...(engines ? { engines } : {}), scripts }));

test('ci: repo Node en GitLab genera .gitlab-ci.yml con SUS scripts y la imagen de node', () => {
  const dir = repo('ci-node-gitlab', 'git@gitlab.com:grupo/sub/proyecto.git', pkg({ lint: 'eslint .', test: 'vitest run', build: 'tsc' }, { node: '>=20' }));
  const r = run([HARNESS, 'ci'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  const yml = fs.readFileSync(path.join(dir, '.gitlab-ci.yml'), 'utf8');
  assert.match(yml, /image: node:20/, 'debe usar la version de node que declara el propio package.json');
  for (const cmd of ['npm ci', 'npm run lint', 'npm run test', 'npm run build']) assert.ok(yml.includes(cmd), `falta '${cmd}' en el YAML:\n${yml}`);
  assert.match(yml, /merge_request_event/, 'debe correr en cada peticion de integracion');
});

test('ci: repo Python en GitLab usa la imagen de python y el comando declarado en faro.gates', () => {
  const dir = repo('ci-python-gitlab', 'git@gitlab.com:grupo/api.git', (d) => {
    fs.writeFileSync(path.join(d, 'pyproject.toml'), '[project]\nname = "x"\n');
  });
  git(dir, 'config', 'faro.gates', 'pytest -q && ruff check .');
  const r = run([HARNESS, 'ci'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  const yml = fs.readFileSync(path.join(dir, '.gitlab-ci.yml'), 'utf8');
  assert.match(yml, /image: python:/, `stack python mal resuelto:\n${yml}`);
  assert.ok(yml.includes('pytest -q && ruff check .'), 'debe correr EXACTAMENTE el comando declarado');
  assert.ok(!/npm ci/.test(yml), 'un repo sin package.json no debe instalar con npm');
});

test('ci: repo Node en GitHub genera el workflow de Actions con la version ENTRECOMILLADA', () => {
  const dir = repo('ci-node-github', 'git@github.com:org/app.git', pkg({ test: 'vitest run' }, { node: '20.10' }));
  const r = run([HARNESS, 'ci'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  const yml = fs.readFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(yml, /actions\/setup-node@v7/);
  // Sin comillas, YAML lee 20.10 como numero y lo convierte en 20.1 (una version que no existe).
  assert.match(yml, /node-version: '20'/, `la version debe ir entrecomillada:\n${yml}`);
  assert.ok(yml.includes('npm run test'));
});

test('ci: NUNCA sobrescribe un fichero de CI que ya existe', () => {
  const dir = repo('ci-existente', 'git@gitlab.com:grupo/proyecto.git', pkg({ test: 'vitest run' }));
  const previo = '# CI escrito a mano por el equipo\nstages: [mio]\n';
  fs.writeFileSync(path.join(dir, '.gitlab-ci.yml'), previo);
  const r = run([HARNESS, 'ci'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(path.join(dir, '.gitlab-ci.yml'), 'utf8'), previo, 'piso un CI existente');
  assert.match(r.stdout, /Ya existe .*NO lo sobrescribe/s, r.stdout);
  assert.ok(r.stdout.includes('npm run test'), 'si no lo escribe, al menos dice que comandos mergear a mano');
});

test('ci: sin gates declarados no genera un CI vacio, explica que declarar primero', () => {
  const dir = repo('ci-sin-gates', 'git@gitlab.com:grupo/proyecto.git', (d) => {
    fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ name: 'x' })); // sin scripts
  });
  const r = run([HARNESS, 'ci'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(dir, '.gitlab-ci.yml')), 'no debe escribir un CI sin nada que correr');
  assert.match(r.stdout, /Sin gates declarados/i, r.stdout);
});

test('ci: repo documental (sin codigo) no genera CI', () => {
  const dir = repo('ci-documental', 'git@gitlab.com:grupo/docs.git');
  const r = run([HARNESS, 'ci'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(dir, '.gitlab-ci.yml')));
  assert.match(r.stdout, /repo documental/i, r.stdout);
});

test('ci: forja desconocida no escribe nada, imprime el YAML para pegarlo a mano', () => {
  const dir = repo('ci-sin-forja', null, pkg({ test: 'vitest run' }));
  const r = run([HARNESS, 'ci'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(dir, '.gitlab-ci.yml')), 'sin forja conocida no se elige fichero por el usuario');
  assert.match(r.stdout, /stages: \[gates\]/, r.stdout);
});

test('exigir-pipeline: en un repo SIN fichero de CI se NIEGA (exigirlo bloquearia toda fusion)', () => {
  const dir = repo('exigir-sin-ci', 'git@gitlab.com:grupo/doc.git');
  const r = run([HARNESS, 'exigir-pipeline'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /NO tiene \.gitlab-ci\.yml/, r.stdout);
  assert.match(r.stdout, /harness\.js ci/, 'debe encaminar a generar antes el pipeline');
});

test('ci: tras generar el pipeline en GitLab, encamina a exigirlo (el orden correcto)', () => {
  const dir = repo('ci-encadena', 'git@gitlab.com:grupo/app.git', pkg({ test: 'vitest run' }));
  const r = run([HARNESS, 'ci'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /exigir-pipeline/, `debe sugerir el paso siguiente:\n${r.stdout}`);
});

// ---- Task 9: CI optimizado (cancelar runs superados, borradores, base = rama principal) ----
test('ci: la plantilla de GitHub cancela runs superados solo en PR y no usa develop', () => {
  const dir = repo('ci-concurrency', 'git@github.com:org/app.git', pkg({ test: 'vitest run' }));
  const r = run([HARNESS, 'ci'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  const yml = fs.readFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(yml, /concurrency:/);
  assert.match(yml, /cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/, 'cancela solo en PR');
  assert.match(yml, /merge_group:/);
  assert.match(yml, /branches: \[main\]/);
  assert.ok(!/develop/.test(yml), `no debe aparecer develop:\n${yml}`);
});

test('ci: la plantilla de GitHub no gasta CI en borradores (ready_for_review + condicion)', () => {
  const dir = repo('ci-borrador', 'git@github.com:org/app.git', pkg({ test: 'vitest run' }));
  const r = run([HARNESS, 'ci'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  const yml = fs.readFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(yml, /types: \[opened, synchronize, reopened, ready_for_review\]/);
  assert.ok(yml.includes("if: github.event_name != 'pull_request' || !github.event.pull_request.draft"));
});

test('afectados: sin rama develop, la base es la principal (main) y no cae a «todas»', () => {
  const dir = repo('ci-base-main', null, pkg({ test: 'vitest run' }));
  assert.strictEqual(git(dir, 'branch', '--list', 'develop').stdout.trim(), '', 'el repo de prueba no tiene develop');
  const code = createRequire(import.meta.url)(path.join(HOOKS, 'lib', 'code.js'));
  const alc = code(dir).alcanceApps();
  assert.match(alc.resumen, /respecto a main/, `debe comparar contra main: ${alc.resumen}`);
  assert.ok(!/sin la rama/.test(alc.resumen), alc.resumen);
});

test('ci: las reglas de GitLab usan la rama principal configurada, no un main fijo', () => {
  const dir = repo('ci-gitlab-rama', 'git@gitlab.com:grupo/app.git', pkg({ test: 'vitest run' }));
  const r = spawnSync(process.execPath, [HARNESS, 'ci'], { cwd: dir, encoding: 'utf8', timeout: 60000, env: { ...process.env, CLAUDE_PROJECT_DIR: dir, FARO_RAMA_PRINCIPAL: 'trunk' } });
  assert.strictEqual(r.status, 0, r.stderr);
  const yml = fs.readFileSync(path.join(dir, '.gitlab-ci.yml'), 'utf8');
  assert.match(yml, /\$CI_COMMIT_BRANCH == "trunk"/);
  assert.ok(!/\$CI_COMMIT_BRANCH == "main"/.test(yml), `no debe quedar main fijo:\n${yml}`);
});

// Ahorro de minutos (lib/ci-ahorro.js): cancelar el pipeline superado y no gastar en borradores.
test('ci GitLab: cancela el pipeline superado del MR (nunca en main) y deja manuales los jobs en borrador', () => {
  const dir = repo('ci-ahorro-gitlab', 'git@gitlab.com:grupo/app.git', pkg({ lint: 'eslint .', test: 'vitest run' }));
  const r = run([HARNESS, 'ci'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  const yml = fs.readFileSync(path.join(dir, '.gitlab-ci.yml'), 'utf8');
  assert.match(yml, /^workflow:\n  rules:\n    - if: \$CI_PIPELINE_SOURCE == "merge_request_event"\n      auto_cancel:\n        on_new_commit: interruptible\n    - if: \$CI_COMMIT_BRANCH == "main"\n      auto_cancel:\n        on_new_commit: none\n/m, yml);
  assert.match(yml, /^default:\n  interruptible: true$/m, yml);
  // gates y calidad: manuales en borrador (bloqueantes), nunca saltados
  const borrador = yml.match(/- if: \$CI_MERGE_REQUEST_DRAFT == "true"\n      when: manual/g) || [];
  assert.strictEqual(borrador.length, 2, `gates y calidad deben quedar manuales en borrador:\n${yml}`);
  assert.ok(!/when: never/.test(yml), 'saltar los jobs en borrador dejaría fusionar sin gates');
});

test('ci GitLab con Turborepo: no comparte la caché protegida por su cuenta, avisa del compromiso', () => {
  const dir = repo('ci-ahorro-turbo', 'git@gitlab.com:grupo/app.git', (d) => {
    pkg({ test: 'turbo run test' })(d);
    fs.writeFileSync(path.join(d, 'turbo.json'), '{}');
  });
  const r = run([HARNESS, 'ci'], dir);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /separate caches for protected branches/);
  assert.ok(!/unprotect/.test(fs.readFileSync(path.join(dir, '.gitlab-ci.yml'), 'utf8')), 'unprotect deja a un MR envenenar la caché de main');
});

test('ci: un cambio solo de documentación sale en verde sin instalar (GitLab y GitHub), con tope de tiempo', () => {
  const gl = repo('ci-docs-gl', 'git@gitlab.com:grupo/app.git', pkg({ test: 'vitest run' }));
  run([HARNESS, 'ci'], gl);
  const y1 = fs.readFileSync(path.join(gl, '.gitlab-ci.yml'), 'utf8');
  assert.ok(y1.indexOf('CI_MERGE_REQUEST_DIFF_BASE_SHA') < y1.indexOf('npm ci'), 'el salto va antes de instalar');
  assert.match(y1, /timeout: 30m/);
  const gh = repo('ci-docs-gh', 'git@github.com:o/r.git', pkg({ test: 'vitest run' }));
  run([HARNESS, 'ci'], gh);
  const y2 = fs.readFileSync(path.join(gh, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(y2, /fetch-depth: 2/);
  assert.match(y2, /FARO_SOLO_DOCS=1/);
  assert.match(y2, /- run: .*npm run test(?: -- --changed "\$FARO_BASE"; else npm run test; fi')?\n        if: env.FARO_SOLO_DOCS != '1'/, y2);
  assert.match(y2, /^permissions:\n  contents: read$/m);
  assert.strictEqual((y2.match(/timeout-minutes: 30/g) || []).length, 2, 'gates y calidad');
  assert.ok(!/paths-ignore|paths:/.test(y2), 'filtros de rutas dejan checks obligatorios pendientes');
});

test('ci-ahorro: validate avisa de un CI que no cancela superados ni respeta borradores, y calla con el generado', () => {
  const A = createRequire(import.meta.url)(path.join(HOOKS, 'lib', 'ci-ahorro.js'));
  assert.strictEqual(A.revisarGitlab('stages: [gates]\ngates:\n  script: [x]\n', { borrador: true }).length, 2);
  assert.strictEqual(A.revisarGitlab('stages: [gates]\ngates:\n  script: [x]\n').length, 1, 'sin borrador (por defecto) la regla de borrador no se exige');
  const dir = repo('ci-ahorro-ok', 'git@gitlab.com:grupo/app.git', pkg({ test: 'vitest run' }));
  run([HARNESS, 'ci'], dir);
  assert.deepStrictEqual(A.avisos(dir), []);
  const gh = repo('ci-ahorro-gh', 'git@github.com:o/r.git', pkg({ test: 'vitest run' }));
  run([HARNESS, 'ci'], gh);
  assert.deepStrictEqual(A.avisos(gh), [], 'el workflow generado de GitHub ya cumple');
  assert.strictEqual(A.revisarGithub('ci.yml', 'on:\n  pull_request:\njobs: {}\n', { borrador: true }).length, 2);
  assert.strictEqual(A.revisarGithub('ci.yml', 'on:\n  pull_request:\njobs: {}\n').length, 1);
  assert.deepStrictEqual(A.revisarGithub('l.yml', 'on:\n  pull_request_target:\n'), [], 'solo cuenta pull_request');
});

test('base de datos: con migraciones, el CI cachea la plantilla y se deja el módulo que la migra una sola vez', async () => {
  const conDb = (d) => { pkg({ test: 'vitest run' })(d); fs.mkdirSync(path.join(d, 'db', 'migrations'), { recursive: true }); fs.writeFileSync(path.join(d, 'db', 'migrations', '001.sql'), 'create table t (id int);\n'); };
  const gl = repo('db-gl', 'git@gitlab.com:grupo/app.git', conDb);
  const r = run([HARNESS, 'ci'], gl);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(gl, '.gitlab-ci.yml'), 'utf8'), /key: db-\$CI_COMMIT_REF_SLUG\n +fallback_keys:\n +- db-\$CI_DEFAULT_BRANCH\n +paths:\n +- \.faro-cache\/db/);
  const gh = repo('db-gh', 'git@github.com:o/r.git', conDb);
  run([HARNESS, 'ci'], gh);
  assert.ok(fs.readFileSync(path.join(gh, '.github', 'workflows', 'ci.yml'), 'utf8').includes("key: db-${{ runner.os }}-${{ hashFiles('db/migrations/**') }}"));
  // El módulo: migra una vez por huella, reutiliza, y una migración nueva da plantilla nueva (y borra la vieja).
  const mod = path.join(gh, '.faro', 'db-plantilla.mjs');
  assert.ok(fs.existsSync(mod), r.stdout);
  const prev = process.cwd();
  process.chdir(gh);
  try {
    const { plantilla } = await import(url.pathToFileURL(mod).href + '?v=1');
    let creadas = 0;
    const crear = (ruta) => { creadas++; fs.writeFileSync(ruta, 'db'); };
    const a = await plantilla('.sqlite', crear);
    assert.strictEqual(await plantilla('.sqlite', crear), a);
    assert.strictEqual(creadas, 1, 'la segunda vez se reutiliza');
    fs.writeFileSync(path.join(gh, 'db', 'migrations', '002.sql'), 'alter table t add x int;\n');
    const b = await plantilla('.sqlite', crear);
    assert.notStrictEqual(b, a);
    assert.strictEqual(creadas, 2);
    assert.ok(!fs.existsSync(a), 'la plantilla vieja se borra');
  } finally { process.chdir(prev); }
  // Sin migraciones: ni caché ni módulo.
  const sin = repo('db-sin', 'git@github.com:o/r.git', pkg({ test: 'vitest run' }));
  run([HARNESS, 'ci'], sin);
  assert.ok(!fs.existsSync(path.join(sin, '.faro', 'db-plantilla.mjs')));
  assert.ok(!/faro-cache/.test(fs.readFileSync(path.join(sin, '.github', 'workflows', 'ci.yml'), 'utf8')));
});

test('ci-ahorro: validate avisa de los ficheros de test que migran desde cero y calla con los que usan la plantilla', () => {
  const A = createRequire(import.meta.url)(path.join(HOOKS, 'lib', 'ci-ahorro.js'));
  const migra = "import { migrate } from '../src/db.js';\nbeforeEach(async () => { await migrate(db); });\n";
  const usaPlantilla = "import { nuevoPgliteMigrado } from './helpers.js';\nbeforeEach(async () => { db = await nuevoPgliteMigrado(); });\n";
  const dir = repo('tests-db', 'git@gitlab.com:g/r.git', (d) => {
    fs.mkdirSync(path.join(d, 'test'));
    fs.writeFileSync(path.join(d, 'test', 'a.test.ts'), migra);
    fs.writeFileSync(path.join(d, 'test', 'b.test.ts'), migra);
    fs.writeFileSync(path.join(d, 'test', 'c.test.ts'), usaPlantilla);
  });
  const av = A.avisos(dir).join('\n');
  assert.match(av, /2 fichero\(s\) de test montan la base aplicando todas las migraciones \(p\. ej\. test\/a\.test\.ts, test\/b\.test\.ts\)/);
  assert.ok(!av.includes('c.test.ts'), 'el que usa la plantilla no cuenta');
  const uno = repo('tests-db-uno', 'git@gitlab.com:g/r.git', (d) => { fs.mkdirSync(path.join(d, 'test')); fs.writeFileSync(path.join(d, 'test', 'migraciones.test.ts'), migra); });
  assert.ok(!/montan la base/.test(A.avisos(uno).join('\n')), 'un solo fichero (el test de las propias migraciones) no es patrón');
});

test('ci-ahorro: en el MR solo los tests afectados (vitest/jest); con un cambio global o en main, la suite completa', () => {
  const A = createRequire(import.meta.url)(path.join(HOOKS, 'lib', 'ci-ahorro.js'));
  const dir = repo('tests-enfocados', 'git@gitlab.com:g/r.git', (d) => fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } })));
  const g = { name: 'test', run: 'npm run test' };
  const gl = A.enfocarTests(dir, g, 'gitlab');
  assert.match(gl, /npm run test -- --changed "\$CI_MERGE_REQUEST_DIFF_BASE_SHA"; else npm run test; fi$/);
  assert.match(A.enfocarTests(dir, g, 'github'), /--changed "\$FARO_BASE"/);
  assert.equal(A.enfocarTests(dir, { name: 'lint', run: 'npm run lint' }, 'gitlab'), null, 'solo el gate de tests');
  // Lo global fuerza la suite completa.
  const re = new RegExp(A.GLOBAL_TESTS);
  for (const f of ['package.json', 'pnpm-lock.yaml', 'vitest.config.ts', 'apps/api/tsconfig.json', 'prisma/schema.prisma', 'db/migrations/001.sql', 'test/setup.ts', 'test/helpers/db.ts', '.gitlab-ci.yml', '.github/workflows/ci.yml']) assert.ok(re.test(f), `global: ${f}`);
  for (const f of ['src/usuarios.ts', 'test/usuarios.test.ts', 'README.md']) assert.ok(!re.test(f), `no global: ${f}`);
  // El script real: rama enfocada con un cambio normal, completa con uno global, completa en main (sin base).
  const sh = (base, cambios) => {
    const r = spawnSync('sh', ['-c', `git() { [ "$1" = diff ] && printf '%s\\n' ${cambios}; return 0; }; npm() { echo "RUN $*"; }; ${gl}`], { encoding: 'utf8', env: { ...process.env, CI_MERGE_REQUEST_DIFF_BASE_SHA: base } });
    return r.stdout;
  };
  assert.match(sh('abc', 'src/a.ts'), /RUN run test -- --changed abc/);
  assert.match(sh('abc', 'pnpm-lock.yaml'), /RUN run test\n?$/);
  assert.match(sh('', 'src/a.ts'), /RUN run test\n?$/);
  const jest = repo('tests-jest', 'git@gitlab.com:g/r.git', (d) => fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'jest' } })));
  assert.match(A.enfocarTests(jest, g, 'gitlab'), /--changedSince="\$CI_MERGE_REQUEST_DIFF_BASE_SHA"/);
  const otro = repo('tests-otro', 'git@gitlab.com:g/r.git', (d) => fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } })));
  assert.equal(A.enfocarTests(otro, g, 'gitlab'), null, 'sin runner conocido: suite completa siempre');
});

// Estandar FARO (trunk-based): todo entra en main por MR; los e2e corren al integrarse en main y a mano,
// nunca en el MR. Produccion la despliega devops: el CI generado no despliega nada.
test('ci e2e: con suite e2e, corre en main (y a mano) tras los gates, nunca en el MR; sin ella, no hay job', () => {
  const conE2e = (d) => fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run', 'test:e2e': 'playwright test' }, devDependencies: { '@playwright/test': '1' } }));
  const gl = repo('ci-e2e-gl', 'git@gitlab.com:grupo/app.git', conE2e);
  assert.strictEqual(run([HARNESS, 'ci'], gl).status, 0);
  const y1 = fs.readFileSync(path.join(gl, '.gitlab-ci.yml'), 'utf8');
  const job = y1.slice(y1.indexOf('\ne2e:'));
  assert.ok(y1.includes('\ne2e:'), y1);
  assert.match(job, /extends: gates\n  needs: \[gates\]\n  rules:\n    - if: \$CI_COMMIT_BRANCH == "main"\n  script:/, job);
  assert.ok(!/merge_request_event/.test(job.split('\n\n')[0]), 'el e2e no corre en el MR');
  assert.match(job, /CI_COMMIT_BEFORE_SHA/, 'un push a main solo de documentacion no lanza e2e');
  assert.match(job, /npx playwright install --with-deps/);
  assert.match(job, /- npm run test:e2e/);
  const gh = repo('ci-e2e-gh', 'git@github.com:o/r.git', conE2e);
  run([HARNESS, 'ci'], gh);
  const y2 = fs.readFileSync(path.join(gh, '.github', 'workflows', 'ci.yml'), 'utf8');
  assert.match(y2, /^  workflow_dispatch:$/m, 'se puede lanzar a mano');
  assert.match(y2, /^  e2e:\n    needs: gates\n    if: github.event_name == 'push' \|\| github.event_name == 'workflow_dispatch'$/m, y2);
  assert.match(y2, /- run: npm run test:e2e/);
  const sin = repo('ci-sin-e2e', 'git@gitlab.com:grupo/app.git', pkg({ test: 'vitest run' }));
  run([HARNESS, 'ci'], sin);
  assert.ok(!/\ne2e:/.test(fs.readFileSync(path.join(sin, '.gitlab-ci.yml'), 'utf8')), 'sin suite e2e no se inventa un job');
  assert.ok(!/deploy|wrangler deploy|terraform apply/.test(y1 + y2), 'el CI generado no despliega: es cosa de devops');
});

test('ci-ahorro: validate avisa de un CI con develop y de e2e que el CI no corre; calla con el generado', () => {
  const A = createRequire(import.meta.url)(path.join(HOOKS, 'lib', 'ci-ahorro.js'));
  const base = 'workflow:\n  rules:\n    - if: $CI_PIPELINE_SOURCE == "merge_request_event"\n      auto_cancel:\n        on_new_commit: interruptible\ndefault:\n  interruptible: true\n# $CI_MERGE_REQUEST_DRAFT\n';
  assert.deepStrictEqual(A.revisarGitlab(base), []);
  assert.match(A.revisarGitlab(base + 'x:\n  rules:\n    - if: $CI_COMMIT_BRANCH == "develop"\n').join(' '), /develop/);
  assert.match(A.revisarGithub('ci.yml', 'on:\n  pull_request:\n    branches: [main, develop]\nconcurrency:\n  cancel-in-progress: true\n# .draft\n').join(' '), /develop/);
  const dir = repo('ci-e2e-aviso', 'git@gitlab.com:grupo/app.git', (d) => fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run', e2e: 'cypress run' } })));
  fs.writeFileSync(path.join(dir, '.gitlab-ci.yml'), base);
  assert.match(A.avisos(dir).join(' '), /e2e/);
  fs.rmSync(path.join(dir, '.gitlab-ci.yml'));
  run([HARNESS, 'ci'], dir);
  assert.deepStrictEqual(A.avisos(dir), [], 'el CI generado ya corre el e2e en main');
  assert.deepStrictEqual(A.e2e(dir), { script: 'e2e', playwright: false });
});

test('ci GitLab: recomienda probar el MR contra main actual (merged results / merge train) a quien configura el proyecto', () => {
  const dir = repo('ci-merged-results', 'git@gitlab.com:grupo/app.git', pkg({ test: 'vitest run' }));
  const r = run([HARNESS, 'ci'], dir);
  assert.match(r.stdout, /merged results/i);
  assert.match(r.stdout, /merge train/i);
});

// Trinquete hexagonal (3.19.0): GitLab clona el MR a 20 commits y el commit base puede no estar; sin él,
// la deuda heredada contaría como nueva (y el salto de docs y los tests enfocados correrían todo).
test('ci GitLab: trae el commit base del MR (un solo commit) antes de saltar docs y de los gates', () => {
  const gl = repo('ci-base-gl', 'git@gitlab.com:grupo/app.git', pkg({ test: 'vitest run' }));
  run([HARNESS, 'ci'], gl);
  const y = fs.readFileSync(path.join(gl, '.gitlab-ci.yml'), 'utf8');
  const i = y.indexOf('git fetch -q --depth=1 origin "$CI_MERGE_REQUEST_DIFF_BASE_SHA"');
  assert.ok(i > 0, y);
  assert.ok(i < y.indexOf('git diff --name-only'), 'antes del salto de documentación');
  assert.ok(!/GIT_DEPTH: "?0/.test(y.split('\ncalidad:')[0]), 'sin clonar toda la historia en gates');
});

test('ci GitLab: traer la base no falla si ya está, si no hay MR o si el fetch no puede', () => {
  const A = createRequire(import.meta.url)(path.join(HOOKS, 'lib', 'ci-ahorro.js'));
  const cmd = A.traerBaseGitlab();
  const correr = (base, tiene, fetchOk) => spawnSync('sh', ['-c', `git() { case "$1" in cat-file) ${tiene ? 'return 0' : 'return 1'};; fetch) echo "FETCH $*"; ${fetchOk ? 'return 0' : 'return 128'};; esac; }; ${cmd}; echo FIN`], { encoding: 'utf8', env: { ...process.env, CI_MERGE_REQUEST_DIFF_BASE_SHA: base } });
  let r = correr('abc', false, true);
  assert.match(r.stdout, /FETCH fetch -q --depth=1 origin abc/); assert.match(r.stdout, /FIN/);
  r = correr('abc', true, true);
  assert.ok(!/FETCH/.test(r.stdout)); assert.match(r.stdout, /FIN/);
  r = correr('', false, true);
  assert.ok(!/FETCH/.test(r.stdout)); assert.match(r.stdout, /FIN/);
  r = correr('abc', false, false);
  assert.strictEqual(r.status, 0); assert.match(r.stdout, /FIN/);
});
