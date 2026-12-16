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
const soloDocsGitlab = () => `if [ -n "$CI_MERGE_REQUEST_DIFF_BASE_SHA" ] && F=$(git diff --name-only "$CI_MERGE_REQUEST_DIFF_BASE_SHA" HEAD) && ! printf '%s\\n' "$F" | ${ES_CODIGO_AWK}; then echo "${MSG_DOCS}"; exit 0; fi`;
// GitHub: en pull_request el checkout es el commit de fusion, y HEAD^1 la punta de la rama destino.
const soloDocsGithub = () => `if F=$(git diff --name-only HEAD^1 HEAD) && ! printf '%s\\n' "$F" | ${ES_CODIGO_AWK}; then echo FARO_SOLO_DOCS=1 >> "$GITHUB_ENV"; echo "${MSG_DOCS}"; fi`;
const SI_HAY_CODIGO_GH = "env.FARO_SOLO_DOCS != '1'";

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


function revisarGitlab(txt) {
  const out = [];
  if (!/auto_cancel/.test(txt) || !/interruptible:\s*true/.test(txt)) out.push('.gitlab-ci.yml no cancela el pipeline superado: añade workflow:rules:auto_cancel (on_new_commit: interruptible en los MR) y default:interruptible: true.');
  if (!/CI_MERGE_REQUEST_DRAFT/.test(txt)) out.push('.gitlab-ci.yml lanza toda la batería en los MR en borrador: con $CI_MERGE_REQUEST_DRAFT == "true", deja los jobs pesados en when: manual (no en never: el pipeline verde dejaría fusionar sin gates).');
  return out;
}

function revisarGithub(nombre, txt) {
  if (!/pull_request\b/.test(txt)) return [];
  const out = [];
  if (!/cancel-in-progress/.test(txt)) out.push(`${nombre} no cancela el run superado de un PR: añade concurrency con cancel-in-progress en pull_request.`);
  if (!/\.draft\b/.test(txt)) out.push(`${nombre} corre los jobs en PR en borrador: añade if: !github.event.pull_request.draft y el evento ready_for_review.`);
  return out;
}

function avisos(root) {
  const out = [];
  const leer = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
  const gl = leer(path.join(root, '.gitlab-ci.yml'));
  if (gl) out.push(...revisarGitlab(gl));
  const dir = path.join(root, '.github', 'workflows');
  let ficheros = [];
  try { ficheros = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)); } catch { /* sin workflows */ }
  for (const f of ficheros) {
    const txt = leer(path.join(dir, f));
    if (txt) out.push(...revisarGithub(`.github/workflows/${f}`, txt));
  }
  return out;
}

module.exports = { SI_BORRADOR, TIMEOUT_MIN, AVISO_CACHE_PROTEGIDA, workflowGitlab, reglasGitlab, soloDocsGitlab, soloDocsGithub, SI_HAY_CODIGO_GH, revisarGitlab, revisarGithub, avisos };
