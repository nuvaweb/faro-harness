// lib/subida.js — subir sin gastar pipelines. Todo son AVISOS: nada de aqui bloquea una subida.
//   - registrar/validado: el SHA de HEAD que paso 'validate --gates' con el arbol limpio (fuera del arbol, en
//     .git/faro-head-validado; nunca se commitea). Lo que se sube sin validar puede costar un pipeline rojo.
//   - avisoPush: un 'git push' manual de una rama de trabajo con HEAD sin validar. La via es 'pr crear'.
//   - ciDebilitado: el agente que, ante un CI en rojo, lo «arregla» debilitandolo («CI gaming», GitHub 2026):
//     '|| true', allow_failure, tests saltados u .only, umbrales de cobertura bajados, pasos de CI quitados, tests
//     borrados. Se avisa para que una persona lo justifique en la peticion.
//   - tamano/avisoTamano: lineas del cambio sin lockfiles, generados ni binarios (revision eficaz: 200-400).
'use strict';
const fs = require('fs');
const path = require('path');

const FICHERO = 'faro-head-validado';
const gitPath = (root) => {
  const r = require('child_process').spawnSync('git', ['rev-parse', '--git-path', FICHERO], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000 });
  return r.status === 0 && r.stdout.trim() ? path.resolve(root, r.stdout.trim()) : null;
};

// detalle (opcional): {gates, alcance, completo} de esa validacion, para la constancia en la peticion (lib/constancia.js).
function registrar(root, sha, detalle = null) {
  const f = gitPath(root); if (!f || !sha) return false;
  try { fs.writeFileSync(f, JSON.stringify({ sha, fecha: new Date().toISOString(), ...(detalle || {}) })); return true; } catch { return false; }
}
function leerValidacion(root) {
  const f = gitPath(root); if (!f) return null;
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
}
function validado(root, sha) {
  const f = gitPath(root); if (!f || !sha) return false;
  try { return JSON.parse(fs.readFileSync(f, 'utf8')).sha === sha; } catch { return false; }
}

const RE_PUSH = /(^|[\s;&|(])git\b[^;&|]*?\bpush\b([^;&|]*)/;
function avisoPush({ comando, rama, validado: ok }) {
  const m = RE_PUSH.exec(String(comando || ''));
  if (!m || ok || !rama) return null;
  const resto = m[2] || '';
  if (/(^|\s)(--tags|--delete|-d)\b/.test(resto)) return null;
  if (/\[(skip ci|ci skip)\]/i.test(comando)) return null;
  return `[subida] El HEAD de '${rama}' no esta validado en local (validate --gates). Si la rama tiene peticion abierta, este push lanza un pipeline que puede salir rojo. La via que no gasta: harness.js pr crear (valida, sube y abre o actualiza la peticion lista). No se bloquea: sigue si sabes lo que subes.`;
}

// ---- CI debilitado ----
const ES_CI = /(^|\/)(\.gitlab-ci\.ya?ml|\.gitlab\/.*\.ya?ml|\.github\/workflows\/.*\.ya?ml|Jenkinsfile|azure-pipelines\.ya?ml)$/i;
const ES_CONFIG_TEST = /(^|\/)(package\.json|(vitest|jest|playwright|karma)\.config\.[cm]?[jt]s|\.nycrc(\.json)?|codecov\.ya?ml|\.c8rc(\.json)?|pytest\.ini|setup\.cfg|pyproject\.toml|tox\.ini)$/i;
const ES_TEST = /(^|\/)(tests?|__tests__|spec)\/|\.(test|spec)\.[cm]?[jt]sx?$|_test\.(py|go)$|(^|\/)test_[^/]+\.py$/i;
const PASO_CLAVE = /\b(test|vitest|jest|pytest|lint|eslint|tsc|typecheck|semgrep|gitleaks|osv|audit|coverage)\b/i;
const UMBRAL = /\b(lines|branches|functions|statements|threshold|fail_under|--cov-fail-under|minimum)\b\s*[:=]?\s*(\d+(?:\.\d+)?)/i;

// La linea sin los literales de cadena ni de regex: un patron citado en un string (un fixture, un mensaje) no es codigo.
const codigo = (l) => String(l).replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\\n]|\\.)*`/g, "''")
  .replace(/(^|[(,=:[!&|?;{}]\s*)\/(?![/*])(?:[^/\\\n[]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*/g, "$1''");
function ciDebilitado(diffs, borrados = []) {
  const out = [];
  for (const { fichero: f, añadidas = [], quitadas = [] } of diffs || []) {
    const ci = ES_CI.test(f); const cfg = ES_CONFIG_TEST.test(f); const test = ES_TEST.test(f);
    const doc = /\.(md|mdx|txt|rst)$/i.test(f);
    for (const l of añadidas) {
      const c = codigo(l);
      if ((ci || cfg) && /\|\|\s*(true|:|exit 0)\b/.test(l)) out.push(`${f}: '|| true' oculta el fallo de un paso`);
      if (ci && /allow_failure:\s*true/.test(l)) out.push(`${f}: allow_failure: true (el job puede fallar sin parar el pipeline)`);
      if (ci && /continue-on-error:\s*true/.test(l)) out.push(`${f}: continue-on-error: true (el paso puede fallar sin parar el workflow)`);
      if (ci && /when:\s*manual\b/.test(l)) out.push(`${f}: un job pasa a manual (deja de correr solo)`);
      if ((ci || cfg) && /--passWithNoTests|--no-verify|--skip-tests|-DskipTests/.test(l)) out.push(`${f}: '${l.trim()}' permite pasar sin tests`);
      if (test && /\b(it|test|describe)\.skip\b|\bx(it|describe)\(|\b(it|test)\.todo\b|@pytest\.mark\.skip|t\.Skip\(/.test(c)) out.push(`${f}: test saltado (.skip) — '${l.trim().slice(0, 80)}'`);
      if (test && /\b(it|test|describe)\.only\b/.test(c)) out.push(`${f}: .only deja fuera el resto de tests`);
      if (!doc && /(\/\/|\/\*|#|<!--|--)\s*(eslint-disable|@ts-(ignore|nocheck)|noqa\b|nosemgrep|gitleaks:allow)/.test(c)) out.push(`${f}: supresion añadida — '${l.trim().slice(0, 80)}'`);
    }
    if (ci) for (const l of quitadas) {
      const cmd = l.replace(/^\s*-\s*/, '').trim();
      const k = (PASO_CLAVE.exec(cmd) || [])[1];
      if (/^\s*-\s+\S/.test(l) && k && !añadidas.some((a) => new RegExp(`\\b${k}\\b`, 'i').test(a))) out.push(`${f}: paso de CI quitado — '${cmd.slice(0, 80)}'`);
    }
    if (ci || cfg) {
      const antes = new Map(); for (const l of quitadas) { const m = UMBRAL.exec(l); if (m) antes.set(m[1].toLowerCase(), Number(m[2])); }
      for (const l of añadidas) { const m = UMBRAL.exec(l); const k = m && m[1].toLowerCase(); if (m && antes.has(k) && Number(m[2]) < antes.get(k)) out.push(`${f}: umbral '${m[1]}' bajado de ${antes.get(k)} a ${m[2]}`); }
    }
  }
  for (const f of borrados || []) if (ES_TEST.test(f)) out.push(`test borrado: ${f}`);
  return [...new Set(out)];
}

// 'git diff -U0' -> [{fichero, añadidas, quitadas}]
function parsearDiff(txt) {
  const out = []; let cur = null;
  for (const l of String(txt || '').split(/\r?\n/)) {
    const m = /^diff --git a\/(.+) b\/(.+)$/.exec(l);
    if (m) { cur = { fichero: m[2], añadidas: [], quitadas: [] }; out.push(cur); continue; }
    if (!cur || l.startsWith('+++') || l.startsWith('---')) continue;
    if (l.startsWith('+')) cur.añadidas.push(l.slice(1)); else if (l.startsWith('-')) cur.quitadas.push(l.slice(1));
  }
  return out;
}

// ---- Tamaño ----
const NO_CUENTA = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|composer\.lock|Gemfile\.lock|go\.sum)$|(^|\/)(dist|build|vendor|node_modules|coverage|\.next)\/|\.min\.(js|css)$|\.snap$|\.map$/i;
function tamano(numstat) {
  let lineas = 0; let ficheros = 0;
  for (const l of String(numstat || '').split(/\r?\n/)) {
    const [a, b, f] = l.split('\t'); if (!f || a === '-' || NO_CUENTA.test(f)) continue;
    lineas += Number(a) + Number(b); ficheros++;
  }
  return { lineas, ficheros };
}
function avisoTamano(t, umbral = 400) {
  if (!t || t.lineas <= umbral) return null;
  return `[tamaño] ${t.lineas} lineas en ${t.ficheros} fichero(s) (sin lockfiles ni generados). Por encima de ~${umbral} la revision pierde eficacia: si se puede, parte la peticion en piezas que entren solas.`;
}

module.exports = { registrar, validado, leerValidacion, avisoPush, ciDebilitado, parsearDiff, tamano, avisoTamano };
