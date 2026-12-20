// Estandares de CI que validate revisa en un CI hecho a mano (el generado ya los cumple): un pipeline por
// cambio (sin duplicar rama + MR / push + pull_request), cache que solo sube quien la produce, escaneo de
// secretos en cada MR y lectura de los includes locales y de los generadores de pipelines hijo.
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
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-estandar-'));
  dirs.push(d);
  for (const [f, c] of Object.entries(ficheros)) {
    fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
    fs.writeFileSync(path.join(d, f), typeof c === 'string' ? c : JSON.stringify(c));
  }
  return d;
}
const de = (avisos, re) => avisos.filter((a) => re.test(a));
const BIEN = `workflow:
  rules:
    - if: $CI_PIPELINE_SOURCE == "merge_request_event"
      auto_cancel:
        on_new_commit: interruptible
    - if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS
      when: never
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
default:
  interruptible: true
secretos:
  image: ghcr.io/gitleaks/gitleaks:v8
  script: [gitleaks git .]
`;

test('GitLab: pipeline de rama y de MR a la vez -> aviso; con workflow que lo evita, silencio', () => {
  const dup = 'test:\n  rules:\n    - if: $CI_PIPELINE_SOURCE == "merge_request_event"\n    - if: $CI_COMMIT_BRANCH\n  script: [npm test]\n';
  assert.strictEqual(de(CA.avisos(repo({ '.gitlab-ci.yml': dup })), /duplicad/i).length, 1);
  assert.deepStrictEqual(de(CA.avisos(repo({ '.gitlab-ci.yml': BIEN })), /duplicad/i), []);
  const soloMain = BIEN.replace('    - if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS\n      when: never\n', '');
  assert.deepStrictEqual(de(CA.avisos(repo({ '.gitlab-ci.yml': soloMain })), /duplicad/i), [], 'ramas solo la principal: sin duplicados');
});

test('GitHub: push sin filtrar ramas + pull_request -> aviso; push solo a main, silencio', () => {
  const mal = 'on: [push, pull_request]\nconcurrency:\n  group: x\n  cancel-in-progress: true\njobs: {}\n';
  assert.strictEqual(de(CA.avisos(repo({ '.github/workflows/ci.yml': mal })), /duplicad/i).length, 1);
  const bien = 'on:\n  push:\n    branches: [main]\n  pull_request:\nconcurrency:\n  group: x\n  cancel-in-progress: true\njobs: {}\n';
  assert.deepStrictEqual(de(CA.avisos(repo({ '.github/workflows/ci.yml': bien })), /duplicad/i), []);
});

test('GitLab: cache sin policy (pull-push en cada job) -> aviso; con policy: pull en los consumidores, silencio', () => {
  const mal = BIEN + 'a:\n  cache:\n    key: x\n    paths: [.pnpm-store]\n  script: [x]\nb:\n  cache:\n    key: x\n    paths: [.pnpm-store]\n  script: [y]\n';
  assert.strictEqual(de(CA.avisos(repo({ '.gitlab-ci.yml': mal })), /policy: pull/).length, 1);
  const bien = mal.replace('  script: [y]', '  script: [y]').replace(/(b:\n  cache:\n    key: x\n    paths: \[\.pnpm-store\]\n)/, '$1    policy: pull\n');
  assert.deepStrictEqual(de(CA.avisos(repo({ '.gitlab-ci.yml': bien })), /policy: pull/), []);
});

test('sin escaneo de secretos en el CI -> aviso; gitleaks, trufflehog o la plantilla de GitLab, silencio', () => {
  const sin = BIEN.replace(/secretos:[\s\S]*$/, 'test:\n  script: [npm test]\n');
  assert.strictEqual(de(CA.avisos(repo({ '.gitlab-ci.yml': sin })), /secretos/i).length, 1);
  assert.deepStrictEqual(de(CA.avisos(repo({ '.gitlab-ci.yml': BIEN })), /secretos/i), []);
  assert.deepStrictEqual(de(CA.avisos(repo({ '.gitlab-ci.yml': sin + 'include:\n  - template: Jobs/Secret-Detection.gitlab-ci.yml\n' })), /secretos/i), []);
  assert.deepStrictEqual(de(CA.avisos(repo({ '.github/workflows/ci.yml': 'on:\n  pull_request:\nconcurrency:\n  cancel-in-progress: true\njobs:\n  s:\n    steps:\n      - uses: trufflesecurity/trufflehog@v3\n' })), /secretos/i), []);
});

test('los avisos leen los include local y los generadores de pipelines hijo (.gitlab/)', () => {
  const raiz = BIEN.replace(/secretos:[\s\S]*$/, 'include:\n  - local: ci/seguridad.gitlab-ci.yml\n');
  const d = repo({ '.gitlab-ci.yml': raiz, 'ci/seguridad.gitlab-ci.yml': 'secretos:\n  script: [gitleaks git .]\n' });
  assert.deepStrictEqual(de(CA.avisos(d), /secretos/i), [], 'gitleaks esta en el include');
  // El generador del pipeline hijo lanza turbo sin --affected en un monorepo: se ve.
  const mono = repo({
    '.gitlab-ci.yml': BIEN, 'turbo.json': '{}', 'package.json': { name: 'r' },
    'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n",
    'packages/a/package.json': { name: 'a', scripts: { test: 'vitest run' } },
    'packages/b/package.json': { name: 'b', scripts: { test: 'vitest run' } },
    '.gitlab/hijo.mjs': 'console.log(`t:\\n  script:\\n    - pnpm exec turbo run test --concurrency=2\\n`)',
  });
  assert.strictEqual(de(CA.avisos(mono), /afectados/i).length, 1);
});

// Falso positivo visto en el propio repo: pull_request con types y push filtrado a main, con comentarios.
test('GitHub: push filtrado a main tras un pull_request con types y comentarios no es duplicado', () => {
  const wf = 'name: ci\r\non:\r\n  pull_request:\r\n    # comentario\r\n    types: [opened, synchronize]\r\n  merge_group:\r\n  push:\r\n    branches: [main]\r\n  workflow_dispatch:\r\njobs:\r\n  t:\r\n    runs-on: ubuntu-latest\r\n    steps:\r\n      - run: gitleaks git .\r\n';
  assert.deepStrictEqual(CA.avisos(repo({ '.github/workflows/ci.yml': wf })).filter((a) => /duplicad/i.test(a)), []);
});

// Cadena de suministro: el job de secretos no ejecuta nada sin fijar por contenido y no tiene credenciales.
test('job secretos: imagen por digest, tarball con SHA256 comprobado, solo lectura y sin credenciales', () => {
  const gl = CA.jobSecretosGitlab([]).join('\n');
  assert.match(gl, /gitleaks:v[\d.]+@sha256:[0-9a-f]{64}/);
  const gh = CA.jobSecretosGithub('actions/checkout@v7').join('\n');
  assert.match(gh, /echo '[0-9a-f]{64}  \/tmp\/gitleaks\.tgz' \| sha256sum -c -/);
  assert.ok(gh.indexOf('sha256sum -c') < gh.indexOf('tar -xzf'), 'se comprueba ANTES de extraer');
  assert.match(gh, /permissions:\n      contents: read/);
  assert.match(gh, /persist-credentials: false/);
  assert.ok(!/\| tar/.test(gh), 'nada de curl | tar');
});
