// lib/cache-tests.js — CACHE DE VERDES POR FICHERO DE TEST de la suite del motor (test/run.js).
//
// Lo que no cambio, no se repite: cada fichero de test tiene una HUELLA (sha256) y, si la ultima vez paso en verde con
// esa misma huella, la bateria lo da por bueno sin ejecutarlo. Modelo de Bazel/Nx (clave = contenido de las entradas;
// solo se guarda el verde: un rojo o un timeout se vuelven a ejecutar siempre) con la seleccion por TRAZA de testmon:
//
// DEPENDENCIAS de un test = lo que USO de verdad la ultima vez que paso en verde. test/traza-cargas.cjs (preload que
//   run.js mete en NODE_OPTIONS y heredan todos los procesos node del test) anota cada modulo cargado y cada fichero
//   leido. Si ninguno de esos ficheros cambia, el programa recorre el mismo camino y carga lo mismo; si alguno cambia,
//   cambia la huella y el test se vuelve a ejecutar (y se traza de nuevo).
//   Si la traza puede estar INCOMPLETA (un proceso se lanzo con un env que pierde el preload, node sin registerHooks,
//   sin logs) se usa el CIERRE ESTATICO: el grafo require/import mas todo fichero de codigo que se MENCIONE como
//   literal ('harness.js', './lib/tarea-sync.js', `${HOOKS}/x.js`), transitivamente. Es amplio a proposito: el harness
//   carga sus lib/ con require(path.join(__dirname, 'lib', 'x.js')), que ningun grafo de imports ve.
// HUELLA = sha256 de: version de esta cache, node/plataforma/arquitectura, version de git, flags de `node --test`,
//   variables FARO_* del usuario (sin las volatiles del lanzador), lo GLOBAL (todo fichero que no es codigo — json, md,
//   plantillas, yml… — salvo faro/gestion/, y la infraestructura de test/: lo que no es *.test.*), y el contenido de
//   cada dependencia. Contenido de git (cache-gates.instantanea): blob del indice; hash-object para lo modificado.
//
// Un test que depende de algo que la huella no ve (red, reloj, herramientas externas) lleva el comentario
// `faro:sin-cache` y se ejecuta siempre. El almacen de verdes es el de cache-gates (directorio privado por usuario,
// entradas firmadas con HMAC, caducan a los 14 dias); la lista de dependencias de cada test va al lado, sin firma: la
// huella firmada ya cubre la lista, asi que tocarla solo provoca un fallo de cache, nunca un verde falso.
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const CG = require('./cache-gates.js');
const P = require('./procesos.js');

const VERSION = 1;                                           // subirla invalida todas las huellas
const APP = 'suite-motor';
const RE_CODIGO = /\.(?:mjs|cjs|js|jsx|ts|tsx|mts|cts)$/;
const RE_TEST = /\.test\.(?:mjs|cjs|js)$/;
// literales con aspecto de ruta a un fichero de codigo, entre comillas o dentro de una plantilla (`${X}/lib/a.js`)
const RE_MENCION = /([\w@.\/-]*[\w@-]\.(?:mjs|cjs|js|jsx|ts|tsx|mts|cts))(?![\w$])/g;
// ruido local que cambia solo y no es entrada de ningun test (node_modules lo fijan los lockfiles, que son globales)
const RUIDO = ['.git/', 'node_modules/', '.claude/', '.superpowers/'];
const esRuido = (rel) => RUIDO.some((e) => rel.startsWith(e) || rel.includes('/' + e));
// fuera de lo global: lo reescriben los hooks mientras se trabaja. Si un test lo lee, la traza lo apunta como dependencia.
const NO_GLOBAL = ['faro/gestion/'];
// variables que pone el propio lanzador o que cambian en cada ejecucion: no son entrada
const ENV_VOLATIL = new Set(['FARO_PROC', 'FARO_EN_BATERIA', 'FARO_CONFIG_PATH', 'FARO_CACHE_DIR', 'FARO_BATERIA_FORZAR', 'FARO_BATERIA_CANDADO', 'FARO_PROC_DIR', 'FARO_TEST_CACHE', 'FARO_TRAZA_DIR', 'FARO_TEST_DIR']);
const MARCA_SIN_CACHE = /faro:sin-cache\b/;
const MAX_LEER = 2 * 1024 * 1024;
const MAX_REGISTRO = 512 * 1024;

const posix = (p) => String(p).split(path.sep).join('/');
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const relValida = (r) => typeof r === 'string' && r.length > 0 && r.length <= 400 && !r.startsWith('/') && !/^[a-z]:/i.test(r) && !r.split('/').includes('..');

/** Motivo por el que la cache esta apagada en este entorno (CI, FARO_TEST_CACHE=0|off|no|false), o null. */
function apagada(env = process.env) {
  const ci = String(env.CI || '').toLowerCase();
  if (ci && ci !== 'false' && ci !== '0') return 'CI';
  if (/^(0|off|no|false)$/i.test(String(env.FARO_TEST_CACHE || ''))) return 'FARO_TEST_CACHE';
  return null;
}

/** Raiz del repo git que contiene `dir`, o null. */
function raizGit(dir) {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: dir, encoding: 'utf8', windowsHide: true, timeout: 20000 });
  return r.status === 0 && r.stdout.trim() ? path.resolve(r.stdout.trim()) : null;
}

function leer(abs) {
  try { const st = fs.statSync(abs); if (!st.isFile() || st.size > MAX_LEER) return null; return fs.readFileSync(abs, 'utf8'); } catch { return null; }
}

// ───────────────────────── cierre estatico (respaldo) ─────────────────────────

/** Literales de ruta a codigo dentro de un texto, normalizados (sin ./, ../ ni / iniciales). Puro. */
function menciones(txt) {
  const out = new Set();
  for (const m of String(txt || '').matchAll(RE_MENCION)) {
    const lit = m[1].replace(/^(?:\.{1,2}\/|\/)+/, '');
    if (lit && !lit.startsWith('.')) out.add(lit);
  }
  return out;
}

/** Ficheros a los que puede referirse un literal: igual, o acabado en '/<literal>' (todos: conservador). Puro. */
function resolverMencion(lit, porBase) {
  const cands = porBase.get(path.posix.basename(lit)) || [];
  return cands.filter((f) => f === lit || f.endsWith('/' + lit));
}

/**
 * Cierre estatico de cada test. Puro: recibe los ficheros de codigo, las aristas del grafo de imports y una funcion
 * que da el texto de un fichero. → Map<test, Set<fichero>> (el propio test incluido; otros tests nunca).
 */
function cierres({ tests, codigo, aristas, texto }) {
  const porBase = new Map();
  for (const f of codigo) { const b = path.posix.basename(f); if (!porBase.has(b)) porBase.set(b, []); porBase.get(b).push(f); }
  const memo = new Map();
  const vecinos = (f) => {
    if (memo.has(f)) return memo.get(f);
    const v = new Set([...(aristas.get(f) || [])].filter((d) => !RE_TEST.test(d)));
    for (const lit of menciones(texto(f))) for (const d of resolverMencion(lit, porBase)) if (d !== f && !RE_TEST.test(d)) v.add(d);
    memo.set(f, v);
    return v;
  };
  const out = new Map();
  for (const t of tests) {
    const vistos = new Set([t]);
    const pila = [t];
    while (pila.length) { const f = pila.pop(); for (const d of vecinos(f)) if (!vistos.has(d)) { vistos.add(d); pila.push(d); } }
    out.set(t, vistos);
  }
  return out;
}

/** Fichero GLOBAL (entra en la huella de todos): no es codigo, o es infraestructura de test/ (no *.test.*). Puro. */
function esGlobal(rel) {
  if (esRuido(rel) || NO_GLOBAL.some((e) => rel.startsWith(e))) return false;
  if (!RE_CODIGO.test(rel)) return true;
  return rel.startsWith('test/') && !RE_TEST.test(rel);
}

// ───────────────────────── contexto y huellas ─────────────────────────

function entorno(env, flags) {
  const g = spawnSync('git', ['--version'], { encoding: 'utf8', windowsHide: true, timeout: 20000 });
  const faro = Object.keys(env).filter((k) => k.startsWith('FARO_') && !ENV_VOLATIL.has(k)).sort().map((k) => [k, String(env[k])]);
  return { node: process.version, plataforma: process.platform, arch: process.arch, git: g.status === 0 ? g.stdout.trim() : '?', flags: [...flags].map(String), faro, nodeOptions: String(env.NODE_OPTIONS || '') };
}

/**
 * Foto del repo para calcular huellas: contenido de cada fichero + lo global ya resumido. null si no se puede (no es
 * un repo git, git falla). El cierre estatico se calcula solo si hace falta.
 */
function contexto(root, { env = process.env, flags = [] } = {}) {
  root = path.resolve(root);
  const snap = CG.instantanea(root);
  if (!snap) return null;
  const globales = [...snap.keys()].filter(esGlobal).sort().map((f) => [f, snap.get(f)]);
  const base = sha(JSON.stringify({ v: VERSION, entorno: entorno(env, flags), globales }));
  let estaticos = null;
  const estatico = (rel) => {
    if (!estaticos) {
      const codigo = [...snap.keys()].filter((f) => RE_CODIGO.test(f) && !esRuido(f));
      let aristas = new Map();
      try { aristas = require('./dominios.js').grafo(root, codigo, { universo: false }).aristas; } catch { /* solo menciones */ }
      const textos = new Map();
      const texto = (f) => { if (!textos.has(f)) textos.set(f, leer(path.join(root, f))); return textos.get(f); };
      estaticos = { codigo, aristas, texto, memo: new Map() };
    }
    if (!estaticos.memo.has(rel)) estaticos.memo.set(rel, cierres({ tests: [rel], ...estaticos }).get(rel));
    return estaticos.memo.get(rel);
  };
  return { root, rootReal: real(root), snap, base, estatico };
}

// Ruta canonica: en Windows el temporal puede venir con nombre corto 8.3 (C:\\Users\\RUNNER~1\\...) y git devuelve el
// largo; sin canonizar, path.relative da '..' y el test parece fuera del repo (asi fallaba en el CI de Windows).
function real(p) { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } }

/** Ruta relativa POSIX de `abs` dentro del repo del contexto, o null si cae fuera. */
function relDe(ctx, abs) {
  const rel = posix(path.relative(ctx.root, path.resolve(abs)));
  if (relValida(rel)) return rel;
  const r2 = posix(path.relative(ctx.rootReal || real(ctx.root), real(abs)));
  return relValida(r2) ? r2 : null;
}

function contenido(ctx, rel) {
  if (ctx.snap.has(rel)) return ctx.snap.get(rel);
  try { const st = fs.lstatSync(path.join(ctx.root, rel)); if (!st.isFile()) return 'no-fichero'; return 'h:' + sha(fs.readFileSync(path.join(ctx.root, rel))); } catch { return 'ausente'; }
}

/** Huella de un test (ruta relativa) con una lista de dependencias. */
function huella(ctx, rel, deps) {
  const lista = [...new Set([rel, ...deps])].filter((f) => relValida(f) && !esRuido(f)).sort();
  return sha(JSON.stringify({ base: ctx.base, test: rel, deps: lista.map((f) => [f, contenido(ctx, f)]) }));
}

const marcadoSinCache = (abs) => MARCA_SIN_CACHE.test(leer(abs) || '');

// ───────────────────────── traza ─────────────────────────

/** NODE_OPTIONS y FARO_TRAZA_DIR para ejecutar un fichero de test trazado con el preload `preload` (test/traza-cargas.cjs). */
function envTraza(env, dir, preload) {
  // NODE_OPTIONS interpreta '\' dentro de comillas: ruta con '/', que Windows acepta
  const req = `--require "${posix(path.resolve(preload))}"`;
  return { ...env, FARO_TRAZA_DIR: dir, NODE_OPTIONS: `${env.NODE_OPTIONS ? env.NODE_OPTIONS + ' ' : ''}${req}` };
}

/**
 * Lee la traza de un fichero de test. → { completa, deps: Set<rel> } (deps: solo lo de dentro del repo, sin ruido).
 * Incompleta si no hay ningun log o algun proceso avisa ('!').
 */
function leerTraza(ctx, dir) {
  const deps = new Set();
  let completa = true;
  let logs = 0;
  let ents = [];
  try { ents = fs.readdirSync(dir).filter((f) => f.endsWith('.log')); } catch { /* sin carpeta */ }
  for (const f of ents) {
    logs++;
    let txt = '';
    try { txt = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { completa = false; continue; }
    for (const linea of txt.split('\n')) {
      if (linea.startsWith('! ')) completa = false;
      else if (linea.startsWith('c ')) { const rel = relDe(ctx, linea.slice(2).trim()); if (rel && !esRuido(rel)) deps.add(rel); }
    }
  }
  if (!logs) completa = false;
  return { completa, deps };
}

// ───────────────────────── almacen ─────────────────────────

const gateDe = (rel) => `test:${path.posix.basename(rel)}`.slice(0, 80);
const dirRegistros = (env) => path.join(CG.dirCache(env), 'tests');
const rutaRegistro = (env, root, rel) => path.join(dirRegistros(env), `${crypto.createHash('sha1').update(`${path.resolve(root)}\0${rel}`).digest('hex').slice(0, 24)}.json`);

function leerRegistro(env, root, rel) {
  try {
    if (!P.dirSeguro(dirRegistros(env))) return null;
    const ruta = rutaRegistro(env, root, rel);
    const st = fs.lstatSync(ruta);
    if (!st.isFile() || st.isSymbolicLink() || st.size > MAX_REGISTRO) return null;
    const r = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    if (!r || r.v !== VERSION || r.test !== rel || !Array.isArray(r.deps) || !r.deps.every(relValida)) return null;
    return r;
  } catch { return null; }
}

function escribirRegistro(env, root, rel, deps, modo) {
  const dir = dirRegistros(env);
  if (!P.dirSeguro(path.dirname(dir)) || !P.dirSeguro(dir, { crear: true })) return false;
  const ruta = rutaRegistro(env, root, rel);
  const tmp = `${ruta}.${process.pid}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try { fs.writeSync(fd, JSON.stringify({ v: VERSION, test: rel, modo, deps: [...deps].sort() })); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, ruta);
    return true;
  } catch { try { fs.unlinkSync(tmp); } catch { /* nada */ } return false; }
}

/**
 * ¿Hay un verde para este fichero de test con el contenido de ahora? → { cuando, ms, modo } o null.
 * Nunca para un test fuera del repo o marcado `faro:sin-cache`.
 */
function consultar(env, ctx, abs) {
  if (!ctx) return null;
  const rel = relDe(ctx, abs);
  if (!rel || marcadoSinCache(abs)) return null;
  const r = leerRegistro(env, ctx.root, rel);
  if (!r) return null;
  const v = CG.leer(env, ctx.root, APP, gateDe(rel), huella(ctx, rel, r.deps));
  return v ? { ...v, modo: r.modo } : null;
}

/**
 * Dependencias de un fichero de test que acaba de pasar: las de su traza, o el cierre estatico si la traza no es fiable.
 * → { rel, deps, modo } o null (fuera del repo, marcado sin-cache).
 */
function dependencias(ctx, abs, dirTraza) {
  if (!ctx) return null;
  const rel = relDe(ctx, abs);
  if (!rel || marcadoSinCache(abs)) return null;
  const t = dirTraza ? leerTraza(ctx, dirTraza) : { completa: false, deps: new Set() };
  if (t.completa) return { rel, deps: [...t.deps, rel], modo: 'traza' };
  return { rel, deps: [...ctx.estatico(rel)], modo: 'estatico' };
}

/**
 * Guarda el verde de un test SOLO si sus entradas no cambiaron durante la bateria (misma huella con la foto del
 * principio y con la del final): un fichero editado a medias no queda validado. → true si quedo guardado.
 */
function guardar(env, ctxInicio, ctxFin, d, { ms = 0 } = {}) {
  if (!ctxInicio || !ctxFin || !d) return false;
  const h = huella(ctxInicio, d.rel, d.deps);
  if (h !== huella(ctxFin, d.rel, d.deps)) return false;
  // primero el verde firmado (crea el directorio de la cache); sin registro de dependencias no se usa nunca
  if (!CG.escribir(env, ctxInicio.root, APP, gateDe(d.rel), h, { ms })) return false;
  return escribirRegistro(env, ctxInicio.root, d.rel, d.deps, d.modo);
}

module.exports = {
  VERSION, APP, apagada, raizGit, menciones, resolverMencion, cierres, esGlobal,
  contexto, huella, envTraza, leerTraza, consultar, dependencias, guardar, MARCA_SIN_CACHE,
};
