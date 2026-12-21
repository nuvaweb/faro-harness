// lib/changesets.js — VERSIONES CON CHANGESETS (estandar de la industria: pnpm, Astro, Svelte, Remix).
//
// Cada cambio deja un fichero corto en .changeset/ que dice que paquete cambia, si la subida es patch, minor o
// major, y la frase del CHANGELOG. La version se decide al hacer el cambio, no al publicar; dos PR en paralelo no
// chocan (cada una trae su fichero) y el PR de release ('changeset version') junta los ficheros, sube las versiones
// y escribe los CHANGELOG. Vale igual para un monorepo que para un repo de un solo paquete.
//
// FARO no sustituye a Changesets: lo VALIDA y cubre lo que Changesets no controla bien:
//   - 'changeset status' falla con CUALQUIER fichero tocado; aqui los docs y los tests no piden changeset.
//   - Un changeset con un paquete que no existe, ignorado o sin frase solo revienta al publicar: aqui, en validate.
//   - Changesets no mira los commits: si el titulo es 'feat' o lleva '!' y el changeset dice patch, se avisa.
//   - Un changeset que nombra un paquete que la rama no toca se avisa (puede ser a proposito).
//   - Subir la version o escribir el CHANGELOG a mano en una PR normal choca con el PR de release: se avisa.
//   - Paquetes privados (apps) que no subirian version por la config: se avisa.
// Errores = el release fallaria (validate no pasa). Avisos = decision de la persona (no bloquean).
'use strict';
const fs = require('fs');
const path = require('path');

const DIR = '.changeset';
const TIPOS = ['major', 'minor', 'patch', 'none'];
const ORDEN = { none: 0, patch: 1, minor: 2, major: 3 };
const RAMA_RELEASE = /^changeset-release\//;
const CONFIG_POR_DEFECTO = (baseBranch = 'main') => ({
  $schema: 'https://unpkg.com/@changesets/config@4.1.0/schema.json',
  baseBranch,
  access: 'restricted',
  ignore: [],
  fixed: [],
  linked: [],
  updateInternalDependencies: 'patch',
  commit: false,
  changelog: '@changesets/cli/changelog',
  // Las apps suelen ser privadas: sin esto Changesets no les sube la version ni les escribe CHANGELOG.
  privatePackages: { version: true, tag: false },
});

const posix = (p) => String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
const leer = (abs) => { try { return fs.readFileSync(abs, 'utf8'); } catch { return null; } };
const leerJson = (abs) => { const t = leer(abs); if (t == null) return null; try { return JSON.parse(t); } catch { return undefined; } };

function activo(root) { return fs.existsSync(path.join(root, DIR, 'config.json')); }

/** {ok, config, error}: la config de .changeset/config.json, con privatePackages normalizado como Changesets. */
function leerConfig(root) {
  const j = leerJson(path.join(root, DIR, 'config.json'));
  if (j === null) return { ok: false, error: `${DIR}/config.json no existe` };
  if (j === undefined || typeof j !== 'object' || Array.isArray(j)) return { ok: false, error: `${DIR}/config.json no es JSON valido` };
  const pp = j.privatePackages;
  const privatePackages = typeof pp === 'object' && pp ? { version: pp.version === true, tag: pp.tag === true } : { version: pp === true, tag: pp === true };
  return { ok: true, config: { ...j, ignore: Array.isArray(j.ignore) ? j.ignore : [], fixed: Array.isArray(j.fixed) ? j.fixed : [], linked: Array.isArray(j.linked) ? j.linked : [], baseBranch: j.baseBranch || 'main', privatePackages } };
}

/**
 * Paquetes que versiona Changesets: los del workspace (pnpm-workspace.yaml o package.json > workspaces) o, sin
 * workspace, el package.json de la raiz. -> [{name, ruta ('.' = raiz), version, private}]
 */
function paquetes(root) {
  const ap = require('./apps.js');
  const ws = ap.workspace(root);
  const out = [];
  const anadir = (ruta) => {
    const j = leerJson(path.join(root, ruta, 'package.json'));
    if (!j || typeof j !== 'object' || !j.name) return;
    if (out.some((p) => p.name === j.name)) return;
    out.push({ name: String(j.name), ruta: posix(ruta) || '.', version: j.version ? String(j.version) : null, private: j.private === true });
  };
  if (ws.globs.length) {
    for (const g of ws.globs) {
      const rutas = typeof ap.expandirGlob === 'function' ? ap.expandirGlob(root, g) : [];
      rutas.forEach(anadir);
    }
    return out;
  }
  anadir('.');
  return out;
}

/** Ficheros que NO piden changeset: documentacion, tests y los propios changesets. */
function sinRelease(f) {
  const p = posix(f);
  if (p.startsWith(`${DIR}/`)) return true;
  if (/\.(md|mdx|txt)$/i.test(p)) return true;
  if (/(^|\/)(__tests__|__mocks__|tests?|e2e|fixtures)\//i.test(p)) return true;
  if (/\.(test|spec)\.[cm]?[jt]sx?$/i.test(p)) return true;
  return false;
}

/** Paquete al que pertenece un fichero (la ruta mas larga que lo contiene). Raiz '.' = todo. null si ninguno. */
function paqueteDe(fichero, lista) {
  const f = posix(fichero);
  let mejor = null;
  for (const p of lista) {
    if (p.ruta === '.') { if (!mejor) mejor = p; continue; }
    if (f === p.ruta || f.startsWith(`${p.ruta}/`)) { if (!mejor || mejor.ruta === '.' || p.ruta.length > mejor.ruta.length) mejor = p; }
  }
  return mejor;
}

/**
 * Lee un changeset con el mismo formato que Changesets: frontmatter '---' con "paquete": tipo y la frase debajo.
 * -> {releases:[{name,type}], summary, error}. YAML minimo: una clave por linea, comillas opcionales.
 */
function parsear(texto) {
  const t = String(texto || '');
  if (!t.trim()) return { releases: [], summary: '', error: 'el fichero esta vacio' };
  const m = /\s*---([^]*?)\r?\n\s*---(\s*(?:\n|$)[^]*)/.exec(t);
  if (!m) return { releases: [], summary: '', error: "falta el frontmatter entre '---' (ejemplo: ---\\n\"paquete\": patch\\n---)" };
  const releases = [];
  for (const raw of m[1].split(/\r?\n/)) {
    const l = raw.replace(/\s+#.*$/, '').trim();
    if (!l) continue;
    const kv = l.match(/^(["']?)(.+?)\1\s*:\s*(["']?)([A-Za-z]*)\3$/);
    if (!kv) return { releases, summary: m[2].trim(), error: `linea no valida en el frontmatter: '${l}'` };
    if (kv[2] === '_') continue;   // metadatos de Changesets
    releases.push({ name: kv[2], type: kv[4] });
  }
  return { releases, summary: m[2].trim(), error: null };
}

/** Changesets presentes en el arbol entre los ficheros dados (rutas relativas). -> [{fichero, releases, summary, error}] */
function changesetsDe(root, ficheros) {
  const out = [];
  for (const f of ficheros || []) {
    const p = posix(f);
    if (!p.startsWith(`${DIR}/`) || !p.endsWith('.md') || /\/README\.md$/i.test(p) || p.split('/').length !== 2) continue;
    const texto = leer(path.join(root, p));
    if (texto == null) continue;   // borrado en la rama
    out.push({ fichero: p, ...parsear(texto) });
  }
  return out;
}

/**
 * La comprobacion. entrada = {paquetes, config, cambiados, changesets, bumpCommits, rama, versionesBase}
 * versionesBase: {name: version en la base} para detectar subidas a mano. -> {errores, avisos, faltan, cubre}
 */
function revisar({ paquetes: lista = [], config = {}, cambiados = [], changesets = [], bumpCommits = null, rama = '', versionesBase = {} } = {}) {
  const errores = []; const avisos = [];
  const porNombre = new Map(lista.map((p) => [p.name, p]));
  const ignorados = new Set(config.ignore || []);
  const pp = config.privatePackages || { version: false };

  for (const grupo of [...(config.fixed || []), ...(config.linked || [])]) {
    for (const n of [].concat(grupo || [])) if (!String(n).includes('*') && !porNombre.has(n)) errores.push(`${DIR}/config.json: el grupo fixed/linked nombra '${n}', que no es un paquete del repo.`);
  }
  for (const n of ignorados) if (!String(n).includes('*') && !porNombre.has(n)) avisos.push(`${DIR}/config.json ignora '${n}', que no es un paquete del repo.`);

  if (RAMA_RELEASE.test(rama)) return { errores, avisos, faltan: [], cubre: [] };   // el PR de release: lo escribe Changesets

  // Paquetes tocados de verdad (sin docs ni tests).
  const tocados = new Map();
  for (const f of cambiados) {
    if (sinRelease(f)) continue;
    const p = paqueteDe(f, lista);
    if (!p || ignorados.has(p.name)) continue;
    if (!tocados.has(p.name)) tocados.set(p.name, []);
    tocados.get(p.name).push(posix(f));
  }

  // Cada changeset: bien formado, paquetes que existen, no ignorados, con frase.
  const cubre = new Map();   // name -> tipo maximo
  let vacio = false;
  for (const c of changesets) {
    if (c.error) { errores.push(`${c.fichero}: ${c.error}. 'changeset version' fallara.`); continue; }
    if (!c.releases.length) { vacio = true; continue; }   // 'changeset add --empty': decision explicita de no publicar
    if (!c.summary) errores.push(`${c.fichero}: no tiene frase debajo del frontmatter; el CHANGELOG quedaria con una linea vacia.`);
    for (const r of c.releases) {
      if (!TIPOS.includes(r.type)) { errores.push(`${c.fichero}: '${r.name}: ${r.type}' no es un tipo valido (${TIPOS.join(', ')}).`); continue; }
      if (!porNombre.has(r.name)) { errores.push(`${c.fichero}: '${r.name}' no es un paquete del repo (${[...porNombre.keys()].slice(0, 8).join(', ') || 'ninguno'}). Revisa el nombre de su package.json.`); continue; }
      if (ignorados.has(r.name)) { errores.push(`${c.fichero}: '${r.name}' esta en ignore de ${DIR}/config.json; Changesets no deja mezclarlo.`); continue; }
      const p = porNombre.get(r.name);
      if (p.private && !pp.version && r.type !== 'none') avisos.push(`${c.fichero}: '${r.name}' es privado y la config no versiona privados (privatePackages.version): no subira version.`);
      if (!tocados.has(r.name) && r.type !== 'none') avisos.push(`${c.fichero}: sube '${r.name}' (${r.type}) pero la rama no toca su codigo. Si es a proposito (dependencias, release forzada), ignoralo.`);
      if (!cubre.has(r.name) || ORDEN[r.type] > ORDEN[cubre.get(r.name)]) cubre.set(r.name, r.type);
    }
  }

  const faltan = vacio ? [] : [...tocados.keys()].filter((n) => !cubre.has(n));
  if (faltan.length) {
    const det = faltan.map((n) => `${n} (${tocados.get(n).slice(0, 2).join(', ')}${tocados.get(n).length > 2 ? '…' : ''})`).join('; ');
    avisos.push(`sin changeset para: ${det}. Crealo con 'harness.js changeset add' (propone tipo y frase) o, si no se publica, 'harness.js changeset add --vacio'.`);
  }

  // Los commits piden mas de lo que dice el changeset (Changesets no lo mira).
  if (bumpCommits && !vacio) {
    const maximo = [...cubre.entries()].filter(([n]) => tocados.has(n)).reduce((a, [, t]) => (ORDEN[t] > ORDEN[a] ? t : a), 'none');
    if (cubre.size && ORDEN[maximo] < ORDEN[bumpCommits]) avisos.push(`los commits piden ${bumpCommits} (feat = minor, '!' o BREAKING CHANGE = major) y el changeset dice ${maximo}. Sube el tipo o revisa el titulo de los commits.`);
  }

  // Versiones o CHANGELOG tocados a mano: los escribe el PR de release.
  for (const p of lista) {
    const base = versionesBase[p.name];
    if (base && p.version && base !== p.version) avisos.push(`'${p.name}' cambia su version a mano (${base} -> ${p.version}). Con Changesets la sube el PR de release: deja la version como esta y deja un changeset.`);
    const cl = p.ruta === '.' ? 'CHANGELOG.md' : `${p.ruta}/CHANGELOG.md`;
    if (cambiados.map(posix).includes(cl)) avisos.push(`${cl} editado a mano: con Changesets lo escribe 'changeset version' a partir de los changesets.`);
  }
  return { errores, avisos, faltan, cubre: [...cubre.entries()].map(([name, type]) => ({ name, type })) };
}

// ---------- propuesta de changeset ----------

const slug = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'cambio';

/** Frase del CHANGELOG a partir del titulo Conventional ('feat(x): algo' -> 'Algo'). */
function fraseDe(titulo) {
  const t = String(titulo || '').split('\n')[0].replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, '').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}

/** Texto del fichero. releases = [{name, type}] (vacio = changeset vacio). */
function contenido(releases, frase) {
  const fm = (releases || []).map((r) => `"${r.name}": ${r.type}`).join('\n');
  return `---\n${fm ? `${fm}\n` : ''}---\n\n${String(frase || '').trim()}\n`;
}

/** Ruta libre para el changeset de la rama: .changeset/<rama>.md, -2, -3... */
function rutaNueva(root, rama) {
  const base = slug(String(rama || '').replace(/^[a-z]+\//, ''));
  for (let i = 1; i < 100; i++) {
    const rel = `${DIR}/${base}${i > 1 ? `-${i}` : ''}.md`;
    if (!fs.existsSync(path.join(root, rel))) return rel;
  }
  return `${DIR}/${base}-${Date.now().toString(36)}.md`;
}

const README = `# Changesets

Cada cambio que se publica deja aqui un fichero corto: que paquete cambia, si la subida es patch, minor o major,
y la frase del CHANGELOG. Lo crea \`node .claude/hooks/harness.js changeset add\` (propone tipo y frase a partir de
los commits) o \`pnpm changeset\`. Un cambio que no se publica (docs, tests, CI) no lo necesita.

\`\`\`md
---
"mi-paquete": minor
---

Añade la exportacion a CSV.
\`\`\`

El PR de release (\`changeset version\`) junta estos ficheros, sube las versiones y escribe los CHANGELOG.
FARO los valida en \`validate\` y antes de abrir la peticion. Mas: https://github.com/changesets/changesets
`;

/** Plan de 'changeset init': ficheros a crear y pasos. No instala nada: lo dice. */
function planInit(root, { ramaPrincipal = 'main', gestor = 'npm', forja = null } = {}) {
  const lista = paquetes(root);
  const crear = [];
  if (!fs.existsSync(path.join(root, DIR, 'config.json'))) crear.push({ rel: `${DIR}/config.json`, texto: `${JSON.stringify(CONFIG_POR_DEFECTO(ramaPrincipal), null, 2)}\n` });
  if (!fs.existsSync(path.join(root, DIR, 'README.md'))) crear.push({ rel: `${DIR}/README.md`, texto: README });
  const instalar = gestor === 'pnpm' ? 'pnpm add -Dw @changesets/cli' : gestor === 'yarn' ? 'yarn add -D -W @changesets/cli' : 'npm i -D @changesets/cli';
  const pasos = [`Instala la herramienta: ${instalar}`];
  if (forja === 'github') pasos.push("CI: en main, changesets/action abre el PR de release ('changeset version'); si la politica de Actions no admite acciones de terceros, un paso con git + gh (como scripts/release-ci.js pr-release de faro-harness). Necesita 'Allow GitHub Actions to create and approve pull requests' (harness.js forja ajustes --aplicar --permitir-pr-de-actions; tambien deja a Actions aprobar PR) o un token de GitHub App como secreto.");
  else if (forja === 'gitlab') pasos.push("CI: en main, un job ejecuta 'changeset version' y abre la MR de release con un token de proyecto (rol Developer, scope write_repository + api) guardado como variable protegida.");
  const sinNombre = lista.length ? [] : ['No encuentro paquetes con nombre (package.json > name): Changesets los necesita.'];
  return { crear, pasos, paquetes: lista, avisos: sinNombre };
}

module.exports = { DIR, TIPOS, ORDEN, RAMA_RELEASE, CONFIG_POR_DEFECTO, activo, leerConfig, paquetes, sinRelease, paqueteDe, parsear, changesetsDe, revisar, fraseDe, contenido, rutaNueva, slug, planInit, README };
