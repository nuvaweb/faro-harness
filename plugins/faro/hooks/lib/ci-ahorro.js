'use strict';
// Ahorro de minutos en el CI generado (harness.js ci) y aviso en validate si un CI ya existente no
// lo cumple. Puro salvo avisos(), que solo LEE los ficheros de CI del repo.
//
// GitLab:
// - workflow: pipelines solo de MR y de la rama principal (nunca uno de rama ademas del de su MR);
//   un commit nuevo en el MR cancela el pipeline superado (interruptible), en la principal nunca.
// - default.interruptible: true, para que esa cancelacion alcance tambien a los jobs ya arrancados.
// - MR en borrador ($CI_MERGE_REQUEST_DRAFT, GitLab >= 17.10): los jobs quedan MANUALES. No se
//   saltan (when: never): un pipeline de borrador en verde con los jobs saltados dejaria fusionar sin
//   gates al quitar el borrador, porque quitarlo NO lanza pipeline nuevo. Manual y bloqueante
//   (allow_failure false, el valor por defecto en rules) deja el pipeline «bloqueado» hasta que
//   alguien los lanza o sube un commit ya fuera de borrador.
// GitHub ya lo hacia: concurrency con cancel-in-progress en PR y jobs con if: !draft (ready_for_review
// relanza al quitar el borrador).
const fs = require('fs');
const path = require('path');

const SI_BORRADOR = '$CI_MERGE_REQUEST_DRAFT == "true"';
// Tope por job: sin el, un test colgado gasta 60 min en GitLab y 360 en GitHub.
const TIMEOUT_MIN = 30;

// SOLO DOCUMENTACION: los gates salen en verde sin instalar nada. Se decide DENTRO del job y no con
// filtros de rutas: en GitHub un check saltado por 'paths' queda pendiente para siempre y bloquea la
// fusion; en GitLab un MR sin pipeline no se puede fusionar con «pipelines must succeed». Documentacion
// = *.md y docs/, salvo faro/ (lo valida faro-gates). Si git no puede calcular el diff (clon corto,
// base ausente) se ejecuta todo: ante la duda, nunca se salta un test.
const ES_CODIGO_AWK = "awk '/^faro\\//||!(/\\.md$/||/^docs\\//){f=1} END{exit !f}'";
const MSG_DOCS = 'Solo documentacion (*.md, docs/): gates omitidos.';
// GitLab clona el MR superficial (20 commits por defecto): si la rama es más larga, el commit base no
// está y sin él el salto de docs y los tests enfocados corren todo, y el trinquete hexagonal cuenta la
// deuda heredada como nueva. Se trae SOLO ese commit (sin GIT_DEPTH 0); si falla, se sigue como antes.
const traerBaseGitlab = () => 'if [ -n "$CI_MERGE_REQUEST_DIFF_BASE_SHA" ] && ! git cat-file -e "$CI_MERGE_REQUEST_DIFF_BASE_SHA^{commit}" 2>/dev/null; then git fetch -q --depth=1 origin "$CI_MERGE_REQUEST_DIFF_BASE_SHA" || true; fi';
const soloDocsGitlab = () => `if [ -n "$CI_MERGE_REQUEST_DIFF_BASE_SHA" ] && F=$(git diff --name-only "$CI_MERGE_REQUEST_DIFF_BASE_SHA" HEAD) && ! printf '%s\\n' "$F" | ${ES_CODIGO_AWK}; then echo "${MSG_DOCS}"; exit 0; fi`;
// GitHub: en pull_request el checkout es el commit de fusion, y HEAD^1 la punta de la rama destino.
const soloDocsGithub = () => `echo "FARO_BASE=$(git rev-parse HEAD^1)" >> "$GITHUB_ENV"; if F=$(git diff --name-only HEAD^1 HEAD) && ! printf '%s\\n' "$F" | ${ES_CODIGO_AWK}; then echo FARO_SOLO_DOCS=1 >> "$GITHUB_ENV"; echo "${MSG_DOCS}"; fi`;
const SI_HAY_CODIGO_GH = "env.FARO_SOLO_DOCS != '1'";

// --- En el MR, solo los tests afectados; en main, la suite completa --------------------------------
// El MR es donde mas pipelines se lanzan. Vitest (--changed) y Jest (--changedSince) calculan que tests
// dependen de los ficheros del diff. El filtro no ve dependencias indirectas: si el diff toca algo global
// (lockfile, package.json, config de tests o TS, migraciones, setup/helpers de test, el propio CI) se corre
// todo. Lo que se escape lo atrapa el pipeline de main, que siempre corre la suite completa.
const GLOBAL_TESTS = '(^|/)(package\\.json|package-lock\\.json|pnpm-lock\\.yaml|yarn\\.lock|bun\\.lockb?|tsconfig[^/]*\\.json|(vitest|vite|jest)\\.config\\.[^/]+|\\.gitlab-ci\\.yml)$|^\\.github/|(^|/)(migrations|prisma|drizzle)/|(^|/)(tests?|__tests__)/(setup|helpers?|fixtures|support)';
const BASE_MR = { gitlab: '$CI_MERGE_REQUEST_DIFF_BASE_SHA', github: '$FARO_BASE' };

// enfocarTests(root, gate, forge) -> el comando del gate de tests, enfocado en el MR; null si no aplica.
function enfocarTests(root, gate, forge) {
  if (!gate || gate.name !== 'test') return null;
  let script;
  try { script = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts || {}).test || ''; } catch { return null; }
  const b = BASE_MR[forge];
  const flag = /\bvitest\b/.test(script) ? `--changed "${b}"` : /\bjest\b/.test(script) ? `--changedSince="${b}"` : null;
  if (!flag || !b) return null;
  return `if [ -n "${b}" ] && git cat-file -e "${b}^{commit}" 2>/dev/null && ! git diff --name-only "${b}" HEAD | grep -qE '${GLOBAL_TESTS}'; then echo "Tests afectados por el MR (la suite completa corre en main)."; ${gate.run} -- ${flag}; else ${gate.run}; fi`;
}

// La caché de Turborepo/Nx de la rama principal no les llega a los MR mientras GitLab separe la de las
// ramas protegidas (lo hace por defecto). Compartirla es un compromiso de seguridad: un MR podría
// escribir en lo que luego reutiliza main. Por eso se avisa y lo decide el responsable del proyecto.
const AVISO_CACHE_PROTEGIDA = 'Caché de tareas en GitLab: por defecto los MR no leen la de la rama principal (Settings > CI/CD > General pipelines > «Use separate caches for protected branches»). Desactivarlo acelera los MR, pero cualquiera que abra un MR podría escribir en la caché que reutiliza main: decídelo el responsable del proyecto.';

function workflowGitlab(rama) {
  return [
    '# Ahorro de minutos: un commit nuevo en el MR cancela el pipeline superado; en la rama principal nunca.',
    'workflow:',
    '  rules:',
    '    - if: $CI_PIPELINE_SOURCE == "merge_request_event"',
    '      auto_cancel:',
    '        on_new_commit: interruptible',
    `    - if: $CI_COMMIT_BRANCH == "${rama}"`,
    '      auto_cancel:',
    '        on_new_commit: none',
    'default:',
    '  interruptible: true',
    `  timeout: ${TIMEOUT_MIN}m`,
  ];
}

// Reglas de cada job. En borrador, manual (ver arriba); conPrincipal=false para los jobs solo de MR.
function reglasGitlab(rama, conPrincipal = true) {
  return [
    '  rules:',
    `    - if: ${SI_BORRADOR}`,
    '      when: manual',
    '    - if: $CI_PIPELINE_SOURCE == "merge_request_event"',
    ...(conPrincipal ? [`    - if: $CI_COMMIT_BRANCH == "${rama}"`] : []),
  ];
}


// --- Flujo trunk-based: todo entra en main por MR, sin develop -------------------------------------
// Un CI con reglas para develop es de un flujo antiguo: con FARO esa rama no existe (o no es de FARO).
const RE_DEVELOP = /^[^#\n]*\bdevelop\b/m;
const AVISO_DEVELOP = (f) => `${f} tiene reglas para develop: con FARO todo entra en main por MR (ramas cortas, sin develop). Si son de un flujo antiguo, quítalas.`;

// --- e2e: al integrarse en main y a mano; nunca en el MR (el MR ya corre lo afectado) ---------------
// Solo si el repo TIENE suite e2e: FARO no inventa un job. El despliegue a produccion es de devops: el CI
// generado no despliega nada.
const SCRIPTS_E2E = ['e2e:ci', 'test:e2e:ci', 'test:e2e', 'e2e'];
function e2e(root) {
  let pkg; try { pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { return null; }
  const s = pkg.scripts || {};
  const script = SCRIPTS_E2E.find((k) => s[k]);
  if (!script) return null;
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  return { script, playwright: !!deps['@playwright/test'] || /\bplaywright\b/.test(s[script]) };
}
// Comandos del job: navegadores de Playwright (si hace falta) y el script, con el gestor del repo.
function comandosE2e(e, install) {
  const pm = (String(install || 'npm').trim().split(/\s+/)[0]) || 'npm';
  const exec = pm === 'npm' ? 'npx' : `${pm} exec`;
  return [...(install ? [install] : []), ...(e.playwright ? [`${exec} playwright install --with-deps`] : []), `${pm} run ${e.script}`];
}
// Un push a la principal solo de documentacion no lanza e2e. En un pipeline manual (web) no hay commit
// anterior (ceros): corre siempre.
const soloDocsPushGitlab = () => `if [ -n "$CI_COMMIT_BEFORE_SHA" ] && [ "$CI_COMMIT_BEFORE_SHA" != "0000000000000000000000000000000000000000" ] && F=$(git diff --name-only "$CI_COMMIT_BEFORE_SHA" HEAD) && ! printf '%s\\n' "$F" | ${ES_CODIGO_AWK}; then echo "${MSG_DOCS}"; exit 0; fi`;
const soloDocsPushGithub = () => `if F=$(git diff --name-only HEAD^1 HEAD) && ! printf '%s\\n' "$F" | ${ES_CODIGO_AWK}; then echo FARO_SOLO_DOCS=1 >> "$GITHUB_ENV"; echo "${MSG_DOCS}"; fi`;
// Job de GitLab: hereda imagen, caché y before_script de gates; solo en la principal (push o manual) y
// tras pasar los gates.
function jobE2eGitlab(e, { rama, install, citar = (x) => x }) {
  return ['', 'e2e:', '  extends: gates', '  needs: [gates]', '  rules:', `    - if: $CI_COMMIT_BRANCH == "${rama}"`, '  script:',
    `    - ${citar(soloDocsPushGitlab())}`, ...comandosE2e(e, install).map((c) => `    - ${c}`)];
}

// Probar el MR contra la principal ACTUAL (no contra la de cuando se abrio): lo hace la forja, no el YAML.
const AVISO_MERGED_RESULTS = 'Commits desfasados: activa «Merged results pipelines» (Settings > Merge requests) para que el pipeline del MR pruebe el resultado de fusionarlo con la principal actual; con Premium, «Merge trains» encola las fusiones y prueba cada una sobre las anteriores. Es un ajuste del proyecto: lo decide quien lo administra.';

// La regla de borrador solo se exige si el repo trabaja en borrador (flujo.borrador: true): por defecto
// 'pr crear' abre la peticion lista tras validar en local, y el CI corre una vez sin esa regla.
function revisarGitlab(txt, { borrador = false } = {}) {
  const out = [];
  if (RE_DEVELOP.test(txt)) out.push(AVISO_DEVELOP('.gitlab-ci.yml'));
  if (!/auto_cancel/.test(txt) || !/interruptible:\s*true/.test(txt)) out.push('.gitlab-ci.yml no cancela el pipeline superado: añade workflow:rules:auto_cancel (on_new_commit: interruptible en los MR) y default:interruptible: true.');
  if (borrador && !/CI_MERGE_REQUEST_DRAFT/.test(txt)) out.push('.gitlab-ci.yml lanza toda la batería en los MR en borrador: con $CI_MERGE_REQUEST_DRAFT == "true", deja los jobs pesados en when: manual (no en never: el pipeline verde dejaría fusionar sin gates).');
  return out;
}

function revisarGithub(nombre, txt, { borrador = false } = {}) {
  if (!/pull_request\b/.test(txt)) return [];
  const out = [];
  if (!/cancel-in-progress/.test(txt)) out.push(`${nombre} no cancela el run superado de un PR: añade concurrency con cancel-in-progress en pull_request.`);
  if (borrador && !/\.draft\b/.test(txt)) out.push(`${nombre} corre los jobs en PR en borrador: añade if: !github.event.pull_request.draft y el evento ready_for_review.`);
  if (RE_DEVELOP.test(txt)) out.push(AVISO_DEVELOP(nombre));
  return out;
}

function avisos(root, { borrador = false } = {}) {
  const out = [];
  const leer = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
  const gl = leer(path.join(root, '.gitlab-ci.yml'));
  if (gl) out.push(...revisarGitlab(gl, { borrador }));
  const dir = path.join(root, '.github', 'workflows');
  let ficheros = [];
  try { ficheros = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)); } catch { /* sin workflows */ }
  for (const f of ficheros) {
    const txt = leer(path.join(dir, f));
    if (txt) out.push(...revisarGithub(`.github/workflows/${f}`, txt, { borrador }));
  }
  const e = e2e(root);
  const textos = textosCi(root).join('\n');
  if (e && (gl || ficheros.length) && !textos.includes(e.script)) out.push(`El repo tiene e2e (${e.script}) y el CI no los corre: deben correr al integrarse en main (y a mano), no en cada MR. \`harness.js ci\` genera ese job en un CI nuevo.`);
  out.push(...revisarEstandares(root));
  out.push(...revisarTestsDb(root));
  out.push(...revisarReparto(root));
  return out;
}

// Job de SECRETOS del CI generado: gitleaks (version fijada) sobre los commits del MR/PR o del push, sin
// instalar el proyecto. Complementa el escaneo local previo al commit, que se salta con --no-verify.
const GITLEAKS = '8.30.1';
// Fijados por contenido, no por etiqueta (una etiqueta o un asset se pueden mover): digest de la imagen y SHA256
// del tarball de la release, comprobados contra gitleaks_8.30.1_checksums.txt.
const GITLEAKS_IMAGEN = 'ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f';
const GITLEAKS_SHA256 = '551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb';
const ZEROS = '0000000000000000000000000000000000000000';
function jobSecretosGitlab(reglas) {
  const rango = `if [ -n "$CI_MERGE_REQUEST_DIFF_BASE_SHA" ]; then R="$CI_MERGE_REQUEST_DIFF_BASE_SHA..HEAD"; elif [ -n "$CI_COMMIT_BEFORE_SHA" ] && [ "$CI_COMMIT_BEFORE_SHA" != "${ZEROS}" ]; then R="$CI_COMMIT_BEFORE_SHA..HEAD"; else R=""; fi; gitleaks git . --redact --no-banner \${R:+--log-opts="$R"}`;
  return ['', 'secretos:', '  stage: gates', '  image:', `    name: ${GITLEAKS_IMAGEN}`, '    entrypoint: [""]',
    '  variables:', '    GIT_DEPTH: "0"', '  timeout: 10m', '  script:', `    - '${rango.replace(/'/g, "''")}'`, ...reglas];
}
function jobSecretosGithub(checkout) {
  const rango = "${{ github.event_name == 'pull_request' && format('{0}..{1}', github.event.pull_request.base.sha, github.event.pull_request.head.sha) || github.event.before && github.event.before != '" + ZEROS + "' && format('{0}..{1}', github.event.before, github.sha) || '' }}";
  return ['  secretos:', '    runs-on: ubuntu-latest', '    timeout-minutes: 10', '    permissions:', '      contents: read', '    steps:', `      - uses: ${checkout}`, '        with:', '          fetch-depth: 0', '          persist-credentials: false',
    '      - env:', `          RANGO: "${rango}"`, '        run: |',
    `          curl -sSfL -o /tmp/gitleaks.tgz https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS}/gitleaks_${GITLEAKS}_linux_x64.tar.gz`,
    `          echo '${GITLEAKS_SHA256}  /tmp/gitleaks.tgz' | sha256sum -c -`,
    '          tar -xzf /tmp/gitleaks.tgz gitleaks',
    '          ./gitleaks git . --redact --no-banner ${RANGO:+--log-opts="$RANGO"}'];
}

// --- Estandares de un CI de MR (lo que el generado ya cumple) -------------------------------------------
// Un pipeline por cambio: GitLab corre el de rama Y el de MR si las reglas admiten los dos (dobles minutos en
// cada push); GitHub igual con push sin filtrar ramas + pull_request. La cache de GitLab es pull-push por
// defecto: cada job vuelve a subirla al terminar; solo debe subirla el job que la produce. Y el escaneo de
// secretos en cada MR (un hook local se salta con --no-verify; publicado un secreto, hay que rotarlo).
const ESCANEO_SECRETOS = /gitleaks|trufflehog|Secret-Detection|secret_detection|detect-secrets|ggshield|secretlint/i;
const RAMA_PRINCIPAL_RE = /CI_COMMIT_BRANCH\s*==\s*(\$CI_DEFAULT_BRANCH|["']?(main|master)["']?)\b/;
function duplicaGitlab(txt) {
  if (!/merge_request_event/.test(txt) || /CI_OPEN_MERGE_REQUESTS/.test(txt)) return false;
  const conRama = txt.split(/\r?\n/).filter((l) => /^\s*-?\s*if:/.test(l) && /\$CI_COMMIT_BRANCH\b/.test(l));
  return conRama.some((l) => !RAMA_PRINCIPAL_RE.test(l));
}
function duplicaGithub(txt) {
  if (!/\bpull_request\b/.test(txt)) return false;
  if (/^on:\s*\[[^\]]*\bpush\b/m.test(txt) || /^on:\s*push\s*$/m.test(txt)) return true;
  const m = /^([ \t]*)push:[ \t]*\r?\n((?:\1[ \t]+\S.*\r?\n?)*)/m.exec(txt);
  if (!m) return /^[ \t]*push:[ \t]*$/m.test(txt);
  return !/\b(branches|tags)\s*:/.test(m[2]);
}
function revisarEstandares(root) {
  const out = [];
  const gl = textosGitlab(root);
  const gh = workflowsGithub(root);
  if (!gl.length && !gh.length) return out;
  const glTxt = gl.join('\n');
  if (gl.length && duplicaGitlab(glTxt)) out.push('El CI de GitLab lanza pipelines DUPLICADOS: con un MR abierto, cada push corre el de rama y el de MR. En workflow:rules, tras el de MR: - if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS / when: never (o ramas solo la principal).');
  for (const w of gh) if (duplicaGithub(w.txt)) out.push(`${w.nombre} lanza runs DUPLICADOS: push sin filtrar ramas + pull_request corre dos veces cada push de un PR. Limita push a la principal (push: branches: [main]).`);
  if (gl.length) {
    const caches = (glTxt.match(/^\s*cache:\s*$/gm) || []).length;
    if (caches >= 2 && !/^\s*policy:\s*pull\s*$/m.test(glTxt)) out.push('La caché de GitLab es pull-push en todos los jobs (el valor por defecto): cada job la vuelve a subir al terminar. Déjala en policy: pull en los que solo la leen y pull-push solo en el que la produce (instalación, o la rama principal).');
  }
  if (!ESCANEO_SECRETOS.test(glTxt + '\n' + gh.map((w) => w.txt).join('\n'))) out.push('El CI no busca secretos en los MR: añade un job de gitleaks sobre los commits del MR (o la plantilla Jobs/Secret-Detection de GitLab / la protección de push de GitHub). El hook local se salta con --no-verify y un secreto publicado hay que rotarlo. `harness.js ci` lo genera en un CI nuevo.');
  return out;
}

// --- Reparto de tests de un CI hecho a mano (#112) ------------------------------------------------------
// El generado corre un job con el filtro de cambios de pnpm; uno hecho a mano suele repartir por su
// cuenta. Tres fallos caros y silenciosos, vistos en un monorepo real:
//   - --shard en un monorepo: reparte FICHEROS, asi que cada trozo instala y transforma de todo y la
//     cache por paquete (turbo/nx) no sirve. Repartir por paquetes (--filter) la aprovecha.
//   - opciones que el CI añade al test (`-- --passWithNoTests`) y que el script ya trae: Vitest aborta
//     con una opcion repetida y caen TODOS los jobs.
//   - jobs repartidos por --filter que dejan paquetes fuera: sus tests dejan de correr sin aviso.
const globRe = (g) => new RegExp(`^${g.replace(/[.+^$()|\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*').replace(/\?/g, '[^/]')}$`);
function leerJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function patronesWorkspace(root) {
  let txt = null;
  try { txt = fs.readFileSync(path.join(root, 'pnpm-workspace.yaml'), 'utf8'); } catch { /* sin pnpm */ }
  if (txt) {
    const out = []; let dentro = false;
    for (const l of txt.split(/\r?\n/)) {
      if (/^packages\s*:/.test(l)) { dentro = true; continue; }
      if (dentro && /^\S/.test(l)) break;
      const m = dentro && l.match(/^\s*-\s*['"]?([^'"#]+?)['"]?\s*(#.*)?$/);
      if (m) out.push(m[1].trim());
    }
    return out;
  }
  const p = leerJson(path.join(root, 'package.json'));
  const ws = p && (Array.isArray(p.workspaces) ? p.workspaces : p.workspaces && p.workspaces.packages);
  return Array.isArray(ws) ? ws : [];
}
// Paquetes del workspace {nombre, dir, test}; sin workspace, el de la raiz (dir '.').
function paquetes(root) {
  const pats = patronesWorkspace(root).map((p) => p.replace(/^\.\//, '').replace(/\/$/, ''));
  if (!pats.length) {
    const p = leerJson(path.join(root, 'package.json'));
    return p ? [{ nombre: p.name || '.', dir: '.', test: (p.scripts && p.scripts.test) || '' }] : [];
  }
  const si = pats.filter((p) => !p.startsWith('!')).map(globRe);
  const no = pats.filter((p) => p.startsWith('!')).map((p) => globRe(p.slice(1)));
  const out = [];
  const visitar = (rel, prof) => {
    if (prof > 4) return;
    let ents = [];
    try { ents = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (!e.isDirectory() || e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (si.some((x) => x.test(r)) && !no.some((x) => x.test(r))) {
        const p = leerJson(path.join(root, r, 'package.json'));
        if (p) out.push({ nombre: p.name || r, dir: r, test: (p.scripts && p.scripts.test) || '' });
      }
      visitar(r, prof + 1);
    }
  };
  visitar('', 0);
  return out;
}
// Todo el texto del CI: .gitlab-ci.yml, sus include local (uno de primer nivel, sin comodines), lo que hay en
// .gitlab/ (generadores de pipelines hijo: .mjs/.js que imprimen el YAML) y los workflows de GitHub.
function textosGitlab(root) {
  const leer = (r) => { try { return fs.readFileSync(path.join(root, r), 'utf8'); } catch { return null; } };
  const raiz = leer('.gitlab-ci.yml');
  if (raiz == null) return [];
  const out = [raiz];
  const vistos = new Set(['.gitlab-ci.yml']);
  for (const m of raiz.matchAll(/^\s*-?\s*local:\s*['"]?\/?([^\s'"#*]+)['"]?/gm)) {
    if (vistos.has(m[1])) continue;
    vistos.add(m[1]);
    const t = leer(m[1]);
    if (t != null) out.push(t);
  }
  const recorrer = (rel, prof) => {
    let es = [];
    try { es = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) { if (prof < 2 && !/^(issue_templates|merge_request_templates|node_modules)$/.test(e.name)) recorrer(r, prof + 1); continue; }
      if (!vistos.has(r) && /\.(ya?ml|[cm]?js)$/.test(e.name)) { vistos.add(r); const t = leer(r); if (t != null) out.push(t); }
    }
  };
  recorrer('.gitlab', 0);
  return out;
}
function workflowsGithub(root) {
  const dir = path.join(root, '.github', 'workflows');
  let fs_ = [];
  try { fs_ = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)); } catch { /* sin workflows */ }
  const out = [];
  for (const f of fs_) { try { out.push({ nombre: `.github/workflows/${f}`, txt: fs.readFileSync(path.join(dir, f), 'utf8') }); } catch { /* ilegible */ } }
  return out;
}
function textosCi(root) {
  return [...textosGitlab(root), ...workflowsGithub(root).map((w) => w.txt)];
}
// Lineas de CI que lanzan tests (pnpm/npm/yarn/turbo/nx run test, vitest, jest).
const LANZA_TEST = /\b(vitest|jest)\b|\b(pnpm|npm|yarn|bun|turbo|nx)\b[^\n#]*\btest\b/;
const FILTRO = /(?:--filter(?:=|\s+)|-F\s+)("[^"]*"|'[^']*'|[^\s;&|]+)/g;
function cubre(valor, p) {
  let v = valor.replace(/^\.\.\.\^?/, '').replace(/\^?\.\.\.$/, '').replace(/^\{(.*)\}$/, '$1');
  if (/^\.{1,2}\//.test(v) || v === '.') {
    v = v.replace(/^\.\//, '').replace(/\/$/, '');
    return globRe(v).test(p.dir) || p.dir.startsWith(`${v.replace(/\/\*\*?$/, '')}/`) && /\*\*$/.test(v) || p.dir === v;
  }
  return globRe(v).test(p.nombre);
}
function revisarReparto(root) {
  const textos = textosCi(root);
  if (!textos.length) return [];
  const pkgs = paquetes(root);
  const mono = pkgs.length > 1 || (pkgs.length === 1 && pkgs[0].dir !== '.');
  const lineas = textos.join('\n').split(/\r?\n/).filter((l) => !/^\s*#/.test(l) && LANZA_TEST.test(l));
  const out = [];
  if (mono && lineas.some((l) => /--shard\b/.test(l))) {
    out.push('El CI reparte los tests con --shard en un monorepo: cada trozo instala y transforma de todo y la caché por paquete (turbo/nx) no sirve. Reparte por paquetes, un job por grupo con --filter, y uno de «resto» que coja lo que no esté en ningún grupo.');
  }
  // Opciones que el CI añade tras '--' y que el script test de algun paquete ya trae.
  const dup = new Map();
  for (const l of lineas) {
    const tras = l.split(/\s--\s/).slice(1).join(' ');
    for (const t of tras.split(/\s+/).filter((x) => /^--?[A-Za-z]/.test(x))) {
      const op = t.replace(/['"]/g, '').split('=')[0];
      if (op === '--shard') continue;
      for (const p of pkgs) {
        if (p.test.split(/\s+/).some((x) => x.split('=')[0] === op)) {
          if (!dup.has(op)) dup.set(op, new Set());
          dup.get(op).add(p.nombre);
        }
      }
    }
  }
  if (dup.size) {
    const det = [...dup].map(([op, s]) => `${op} (ya en el script test de ${[...s].slice(0, 6).join(', ')}${s.size > 6 ? '…' : ''})`).join('; ');
    out.push(`El CI añade a los tests opciones que el script ya trae (duplicadas): ${det}. Vitest aborta con una opción repetida y caen todos los jobs: déjala en un solo sitio (mejor en la config de cada paquete, p. ej. passWithNoTests en vitest.config).`);
  }
  // Cobertura del reparto por --filter: solo si hay jobs de test con filtro y ninguno los coge todos.
  if (mono) {
    const conTest = pkgs.filter((p) => p.test);
    let todos = false;
    const cubiertos = new Set();
    for (const l of lineas) {
      const vals = [...l.matchAll(FILTRO)].map((m) => m[1].replace(/^['"]|['"]$/g, ''));
      if (!vals.length || vals.some((v) => v.includes('['))) { todos = true; break; }
      const neg = vals.filter((v) => v.startsWith('!')).map((v) => v.slice(1));
      const pos = vals.filter((v) => !v.startsWith('!'));
      for (const p of conTest) {
        const dentro = pos.length ? pos.some((v) => cubre(v, p)) : true;
        if (dentro && !neg.some((v) => cubre(v, p))) cubiertos.add(p.nombre);
      }
    }
    const fuera = todos ? [] : conTest.filter((p) => !cubiertos.has(p.nombre)).map((p) => p.nombre);
    if (lineas.length && fuera.length) {
      out.push(`Hay paquetes con tests fuera de todos los jobs del CI: ${fuera.slice(0, 8).join(', ')}${fuera.length > 8 ? ` y ${fuera.length - 8} más` : ''}. Sus tests no corren en ningún pipeline: añádelos a un grupo o crea un job de «resto» (--filter "!<grupo>"...).`);
    }
  }
  out.push(...menosTrabajo(root, pkgs, mono, lineas));
  return out;
}

// Que los tests hagan MENOS trabajo (lo que mas ahorra, y es gratis):
//  - monorepo con turbo: solo los paquetes afectados por el cambio (--affected o --filter=...[base]);
//  - vitest en CI con los workers limitados: turbo lanza varios paquetes a la vez y cada vitest abre
//    nucleos-1 hilos; sobresuscrito, el runner tarda mas (y en GitLab compartido se queda sin memoria).
const AFECTADOS = /--affected\b|--filter(?:=|\s+)["']?\.\.\.\[|--since\b/;
const LIMITA_WORKERS = /\bmaxWorkers\b|--max-workers\b|\bmaxThreads\b|\bmaxForks\b|--poolOptions\.\w+\.max|\bsingleThread\b|\bsingleFork\b|--no-file-parallelism|fileParallelism\s*:\s*false|\bturbo\b[^\n#]*--concurrency(?:=|\s+)['"]?[1-4]\b/;
function configsVitest(root, pkgs) {
  const out = [];
  for (const dir of ['.', ...pkgs.map((p) => p.dir)]) {
    let fs_ = [];
    try { fs_ = fs.readdirSync(path.join(root, dir)).filter((f) => /^(vitest|vite)\.(config|workspace)\.[cm]?[jt]s$|^vitest\.workspace\.[cm]?[jt]s$/.test(f)); } catch { /* sin carpeta */ }
    for (const f of fs_) { try { out.push(fs.readFileSync(path.join(root, dir, f), 'utf8')); } catch { /* ilegible */ } }
  }
  return out;
}
function menosTrabajo(root, pkgs, mono, lineas) {
  const out = [];
  if (!lineas.length) return out;
  const turbo = fs.existsSync(path.join(root, 'turbo.json'));
  const lTurbo = lineas.filter((l) => /\bturbo\b/.test(l));
  if (mono && turbo && lTurbo.length && !lTurbo.some((l) => AFECTADOS.test(l))) {
    out.push('Los tests del CI corren en TODOS los paquetes del monorepo: con turbo, corre solo los afectados por el cambio (turbo run test --affected; en GitLab exporta TURBO_SCM_BASE=$CI_MERGE_REQUEST_DIFF_BASE_SHA y TURBO_SCM_HEAD=$CI_COMMIT_SHA y trae la historia hasta la base: con un clon superficial turbo da por cambiados TODOS los paquetes, p. ej. GIT_DEPTH: 0 o git fetch de la base). En main, la suite completa.');
  }
  const vitest = pkgs.some((p) => /\bvitest\b/.test(p.test)) || lineas.some((l) => /\bvitest\b/.test(l));
  if (mono && vitest && !lineas.some((l) => LIMITA_WORKERS.test(l)) && !configsVitest(root, pkgs).some((t) => LIMITA_WORKERS.test(t))) {
    out.push('Vitest corre en CI sin limite de workers: cada proceso abre nucleos-1 hilos y, con turbo en paralelo, el runner se sobresuscribe (mas lento y sin memoria). Limitalo en CI: maxWorkers: process.env.CI ? 2 : undefined en vitest.config (o -- --maxWorkers=2 en el job, o baja la concurrencia de turbo con --concurrency).');
  }
  return out;
}

// Ficheros de test que montan la base aplicando TODAS las migraciones desde cero, en vez de copiar una
// plantilla migrada una vez. Caso real: ~900 tests de db, 20 de 23 ficheros migraban cada uno (decenas de
// segundos por fichero) teniendo ya el helper de plantilla. El tiempo se iba en montar bases, no en probar.
const TEST_FICHERO = /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.(py|go)$/i;
const MIGRA = /\b(migrate|migrar|aplicarMigraciones|runMigrations|migrateLatest|migrateToLatest|migrateUp)\s*\(|\bmigrator\.|prisma migrate (deploy|reset|dev)|drizzle-kit (push|migrate)|alembic upgrade/;
const PLANTILLA = /plantilla|template|Migrad[oa]\s*\(|copyFileSync\([^)]*\.(sqlite|db)\b|\bclone\w*\(/i;
function revisarTestsDb(root) {
  const { spawnSync } = require('child_process');
  const r = spawnSync('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', timeout: 20000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (!r || r.status !== 0) return [];
  const desdeCero = [];
  for (const rel of r.stdout.split('\0').filter((x) => TEST_FICHERO.test(x)).slice(0, 3000)) {
    let txt;
    try { txt = fs.readFileSync(path.join(root, rel), 'utf8'); } catch { continue; }
    if (MIGRA.test(txt) && !PLANTILLA.test(txt)) desdeCero.push(rel);
  }
  if (desdeCero.length < 2) return [];
  return [`${desdeCero.length} fichero(s) de test montan la base aplicando todas las migraciones (p. ej. ${desdeCero.slice(0, 3).join(', ')}): migra UNA vez en el setup global y que cada test copie la plantilla (${PLANTILLA_DB}, que crea harness.js ci, o el helper del repo si ya existe). El tiempo se va en montar bases, no en probar.`];
}

// --- Base de datos de tests: migrar UNA vez por version de las migraciones ----------------------------
// Recrear el esquema en cada test (o en cada job) es lo que mas tarda. La plantilla se crea una vez por
// huella de las migraciones, se guarda en CACHE_DB (cacheada en el CI) y cada test parte de una copia
// barata. Cambia una migracion → cambia la huella → se regenera sola; nada que invalidar a mano.
const CACHE_DB = '.faro-cache/db';
const PLANTILLA_DB = '.faro/db-plantilla.mjs';
const DIRS_MIGRACIONES = ['prisma/migrations', 'supabase/migrations', 'db/migrations', 'src/db/migrations', 'database/migrations', 'drizzle', 'migrations', 'alembic/versions'];

// baseDeDatos(root) -> { migraciones } si el repo tiene un directorio de migraciones con ficheros.
function baseDeDatos(root) {
  const fs = require('fs');
  const path = require('path');
  for (const d of DIRS_MIGRACIONES) {
    try { if (fs.readdirSync(path.join(root, d)).length) return { migraciones: d }; } catch { /* no existe */ }
  }
  return null;
}

// Modulo que se deja en el repo (si no existe): sin dependencias, vale para SQLite y Postgres.
const plantillaDbJs = (migraciones) => `// ${PLANTILLA_DB} — generado por FARO (harness.js ci); es tuyo, ajustalo. No se regenera si existe.
// Base de datos de tests: se migra UNA vez por version de las migraciones y se reutiliza (local y CI,
// donde ${CACHE_DB} va en cache). Cambia una migracion → cambia la huella → plantilla nueva sola.
//
// Uso en el setup global de los tests (una vez por ejecucion, nunca por test):
//   SQLite:   const base = await plantilla('.sqlite', (ruta) => migrar(ruta));   // migra + seed en ruta
//             // por test: fs.copyFileSync(base, rutaDelTest)  (copia del fichero: milisegundos)
//   Postgres: const dump = await plantilla('.sql', async (ruta) => { await migrar(urlTemporal); pgDump(urlTemporal, ruta); });
//             // una vez por job: createdb plantilla && psql plantilla -f dump
//             // por test: CREATE DATABASE test_n TEMPLATE plantilla   (o transaccion con rollback)
// Añade ${CACHE_DB.split('/')[0]}/ al .gitignore.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MIGRACIONES = '${migraciones}';
export const DIR = '${CACHE_DB}';

// Huella del contenido de las migraciones (nombres y bytes, en orden estable).
export function huella(dir = MIGRACIONES) {
  const h = createHash('sha256');
  const rec = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) rec(p);
      else { h.update(path.relative(dir, p).split(path.sep).join('/')); h.update(fs.readFileSync(p)); }
    }
  };
  rec(dir);
  return h.digest('hex').slice(0, 16);
}

// plantilla(ext, crear) -> ruta de la plantilla vigente; crear(ruta) solo corre si no existe.
export async function plantilla(ext, crear) {
  fs.mkdirSync(DIR, { recursive: true });
  const id = huella();
  const ruta = path.join(DIR, id + ext);
  if (!fs.existsSync(ruta)) {
    const tmp = ruta + '.tmp';
    await crear(tmp);
    fs.renameSync(tmp, ruta); // atomico: un test nunca ve una plantilla a medias
    for (const f of fs.readdirSync(DIR)) if (!f.startsWith(id)) fs.rmSync(path.join(DIR, f), { recursive: true, force: true });
  }
  return ruta;
}
`;

module.exports = { jobSecretosGitlab, jobSecretosGithub, GITLEAKS, revisarEstandares, revisarReparto, e2e, comandosE2e, jobE2eGitlab, soloDocsPushGithub, AVISO_MERGED_RESULTS, enfocarTests, GLOBAL_TESTS, SI_BORRADOR, TIMEOUT_MIN, AVISO_CACHE_PROTEGIDA, CACHE_DB, PLANTILLA_DB, baseDeDatos, plantillaDbJs, workflowGitlab, reglasGitlab, soloDocsGitlab, traerBaseGitlab, soloDocsGithub, SI_HAY_CODIGO_GH, revisarGitlab, revisarGithub, avisos };
