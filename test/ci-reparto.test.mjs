// validate revisa el reparto de tests de un CI hecho a mano (#112): --shard en un monorepo, opciones
// que el CI añade al test y que el script ya trae (Vitest aborta con opciones duplicadas) y jobs
// repartidos por --filter que dejan paquetes fuera (sus tests dejan de correr sin que nadie lo note).
import { test, after } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CA = createRequire(import.meta.url)(path.join(RAIZ, 'plugins', 'faro', 'hooks', 'lib', 'ci-ahorro.js'));

const dirs = [];
after(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
function repo(ficheros) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-reparto-'));
  dirs.push(d);
  for (const [f, c] of Object.entries(ficheros)) {
    fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
    fs.writeFileSync(path.join(d, f), typeof c === 'string' ? c : JSON.stringify(c));
  }
  return d;
}
const pkg = (name, test) => ({ name, scripts: test ? { test } : {} });
const MONO = {
  'package.json': { name: 'raiz', private: true },
  'pnpm-workspace.yaml': "packages:\n  - 'apps/*'\n  - 'packages/*'\n  - '!packages/ignorado'\n",
  'apps/web/package.json': pkg('@o/web', 'vitest run'),
  'apps/api/package.json': pkg('@o/api', 'vitest run --passWithNoTests'),
  'packages/ui/package.json': pkg('@o/ui', 'vitest run'),
  'packages/db/package.json': pkg('@o/db', 'vitest run'),
  'packages/ignorado/package.json': pkg('@o/ignorado', 'vitest run'),
};
const reparto = (avisos) => avisos.filter((a) => /shard|duplicad|fuera de todos/i.test(a));

test('--shard en un monorepo: aviso de repartir por paquetes', () => {
  const d = repo({ ...MONO, '.gitlab-ci.yml': 'tests:\n  parallel: 4\n  script:\n    - pnpm turbo run test -- --shard=$CI_NODE_INDEX/$CI_NODE_TOTAL\n' });
  const a = reparto(CA.revisarReparto(d));
  assert.strictEqual(a.length, 1, a.join('\n'));
  assert.match(a[0], /--shard/);
  assert.match(a[0], /paquetes/);
});

test('--shard en un repo normal (un solo paquete) es legitimo: sin aviso', () => {
  const d = repo({ 'package.json': pkg('x', 'vitest run'), '.gitlab-ci.yml': 'tests:\n  script:\n    - npx vitest run --shard=$CI_NODE_INDEX/$CI_NODE_TOTAL\n' });
  assert.deepStrictEqual(reparto(CA.revisarReparto(d)), []);
});

test('opcion que el CI añade al test y el script ya trae: aviso con los paquetes', () => {
  const d = repo({ ...MONO, '.gitlab-ci.yml': 'tests:\n  script:\n    - pnpm -r run test -- --passWithNoTests\n' });
  const a = reparto(CA.revisarReparto(d));
  assert.strictEqual(a.length, 1, a.join('\n'));
  assert.match(a[0], /--passWithNoTests/);
  assert.match(a[0], /@o\/api/);
  assert.ok(!/@o\/web/.test(a[0]), 'solo los que la repiten');
});

test('repo normal: npm test -- --bail con el script ya con --bail', () => {
  const d = repo({ 'package.json': pkg('x', 'jest --bail'), '.github/workflows/ci.yml': 'on: push\njobs:\n  t:\n    steps:\n      - run: npm test -- --bail --ci\n' });
  const a = reparto(CA.revisarReparto(d));
  assert.strictEqual(a.length, 1, a.join('\n'));
  assert.match(a[0], /--bail/);
});

test('jobs repartidos por --filter: los paquetes que no cubre ninguno, con su nombre', () => {
  const ci = [
    'tests-apps:', '  script:', '    - pnpm --filter "./apps/**" run test',
    'tests-ui:', '  script:', '    - pnpm --filter=@o/ui run test', '',
  ].join('\n');
  const a = reparto(CA.revisarReparto(repo({ ...MONO, '.gitlab-ci.yml': ci })));
  assert.strictEqual(a.length, 1, a.join('\n'));
  assert.match(a[0], /@o\/db/);
  assert.ok(!/@o\/ignorado|@o\/web|@o\/api|@o\/ui/.test(a[0]), a[0]);
});

test('reparto completo, filtros de cambios o un job sin filtro: sin aviso de cobertura', () => {
  const completo = 'a:\n  script:\n    - pnpm --filter "./apps/*" run test\nb:\n  script:\n    - pnpm --filter "./packages/**" run test\n';
  assert.deepStrictEqual(reparto(CA.revisarReparto(repo({ ...MONO, '.gitlab-ci.yml': completo }))), []);
  const cambios = 'a:\n  script:\n    - pnpm -r --filter "...[origin/main]" run test\nb:\n  script:\n    - pnpm --filter @o/web run build\n';
  assert.deepStrictEqual(reparto(CA.revisarReparto(repo({ ...MONO, '.gitlab-ci.yml': cambios }))), []);
  const resto = 'a:\n  script:\n    - pnpm --filter @o/web run test\nresto:\n  script:\n    - pnpm --filter "!@o/web" run test\n';
  assert.deepStrictEqual(reparto(CA.revisarReparto(repo({ ...MONO, '.gitlab-ci.yml': resto }))), []);
});

test('avisos() incluye la revision del reparto (sale en validate como [ci])', () => {
  const d = repo({ ...MONO, '.gitlab-ci.yml': 'tests:\n  script:\n    - pnpm turbo run test -- --shard=1/2\n' });
  assert.ok(CA.avisos(d).some((a) => /--shard/.test(a)));
});

// Que los tests hagan menos trabajo: en un monorepo con turbo, solo los paquetes afectados; y vitest
// con los workers limitados en CI (turbo corre varios paquetes a la vez y cada vitest abre nucleos-1).
const afect = (avisos) => avisos.filter((a) => /afectados/i.test(a));
const workers = (avisos) => avisos.filter((a) => /maxWorkers/.test(a));
const TURBO = { ...MONO, 'turbo.json': '{"tasks":{"test":{}}}' };

test('turbo corriendo los tests de todos los paquetes: sugiere --affected', () => {
  const d = repo({ ...TURBO, '.gitlab-ci.yml': 'tests:\n  script:\n    - pnpm turbo run test\n' });
  const a = afect(CA.revisarReparto(d));
  assert.strictEqual(a.length, 1, a.join('\n'));
  assert.match(a[0], /--affected/);
  assert.match(a[0], /TURBO_SCM_BASE/, 'en GitLab hay que decirle a turbo la base del MR');
  assert.match(a[0], /GIT_DEPTH/, 'con clon superficial turbo da todo por cambiado');
});

test('turbo ya filtrado por afectados: sin aviso', () => {
  for (const ci of ['pnpm turbo run test --affected', 'pnpm turbo run test --filter="...[origin/main]"', 'npx turbo test --filter=...[$CI_MERGE_REQUEST_DIFF_BASE_SHA]']) {
    const d = repo({ ...TURBO, '.gitlab-ci.yml': `tests:\n  script:\n    - ${ci}\n` });
    assert.deepStrictEqual(afect(CA.revisarReparto(d)), [], ci);
  }
});

test('sin turbo o sin monorepo: no se sugiere --affected', () => {
  const d = repo({ ...MONO, '.gitlab-ci.yml': 'tests:\n  script:\n    - pnpm -r test\n' });
  assert.deepStrictEqual(afect(CA.revisarReparto(d)), []);
});

test('vitest sin limite de workers en CI: aviso; con maxWorkers en CI o en la config, silencio', () => {
  const ci = { '.github/workflows/ci.yml': 'jobs:\n  t:\n    steps:\n      - run: pnpm turbo run test --affected\n' };
  const a = workers(CA.revisarReparto(repo({ ...TURBO, ...ci })));
  assert.strictEqual(a.length, 1, a.join('\n'));
  assert.deepStrictEqual(workers(CA.revisarReparto(repo({ ...TURBO, '.github/workflows/ci.yml': 'jobs:\n  t:\n    steps:\n      - run: pnpm turbo run test --affected -- --maxWorkers=2\n' }))), []);
  assert.deepStrictEqual(workers(CA.revisarReparto(repo({ ...TURBO, ...ci, 'vitest.workspace.ts': 'export default { test: { maxWorkers: process.env.CI ? 2 : undefined } }' }))), []);
  assert.deepStrictEqual(workers(CA.revisarReparto(repo({ ...TURBO, ...ci, 'packages/ui/vitest.config.ts': 'poolOptions: { threads: { maxThreads: 2 } }' }))), [], 'basta con que alguna config lo limite');
  assert.deepStrictEqual(workers(CA.revisarReparto(repo({ ...TURBO, '.github/workflows/ci.yml': 'jobs:\n  t:\n    steps:\n      - run: pnpm turbo run test --affected --concurrency=2\n' }))), [], 'o turbo con poca concurrencia');
});

test('sin vitest (jest) o un solo paquete: no se habla de maxWorkers', () => {
  const d = repo({ 'package.json': pkg('x', 'jest'), '.gitlab-ci.yml': 'tests:\n  script:\n    - npm test\n' });
  assert.deepStrictEqual(workers(CA.revisarReparto(d)), []);
  const uno = repo({ 'package.json': pkg('x', 'vitest run'), '.gitlab-ci.yml': 'tests:\n  script:\n    - npm test\n' });
  assert.deepStrictEqual(workers(CA.revisarReparto(uno)), [], 'un solo vitest en su runner: nucleos-1 es lo correcto');
});
