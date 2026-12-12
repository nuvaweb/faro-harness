// lib/worktrees.js — LIMPIEZA DE WORKTREES DE AGENTES (#251): que los worktrees que crean los agentes
// aislados (.claude/worktrees/<x>) no queden olvidados en disco, sin perder nunca trabajo.
//
// REGLA. Solo se borra un worktree que cumple TODAS: (1) no esta BLOQUEADO (`git worktree lock`: el registro de
// ocupacion, nativo de git y visible para cualquier herramienta), (2) lleva un rato sin actividad (por defecto
// 60 min; FARO_WORKTREES_EDAD_MIN) — con varias sesiones en paralelo, uno recien creado por OTRA esta limpio y con
// el HEAD en la base, y sin esta regla parecia "integrado" —, (3) no tiene cambios sin guardar (ni ficheros sin
// seguimiento) y (4) su HEAD ya esta integrado en la base (la rama principal, por defecto main), por merge normal
// o por squash/rebase. Cualquier otro se CITA por nombre y se deja. Nunca se borra el worktree en uso.
//
// FARO RECONOCE, NO POSEE (#41). Los de <repo>/.claude/worktrees/ son de agentes: el barrido automatico (arranque
// de sesion, SubagentStop) los limpia. Los de cualquier otra ruta (Orca, Herdr, VS Code, git a mano) se reconocen
// por su rama (<tipo>/<N>-<slug>): se listan siempre y solo se borran con `worktrees --limpiar` explicito, con las
// mismas reglas. Un worktree fuera de .claude/worktrees/ que no sigue la convencion no se toca nunca.
//
// IGNORADOS (#49): `git worktree remove` sin --force borra en silencio los ficheros IGNORADOS (no cuentan como
// "sin guardar"). Un .env, un .dev.vars o datos locales se perderian: si el worktree tiene ignorados que NO se
// regeneran, no se borra y el motivo los nombra. Los regenerables (dependencias, builds, caches, logs) no frenan.
// Al quitar uno integrado se borra tambien su rama local (ya esta en la base) y el motivo de un pendiente dice
// que le falta: integrar, publicar (sin upstream o con commits por delante) o rescatar sus ignorados.
//
// SEGURIDAD: git con argumentos fijos (execFile, sin shell); `git worktree remove` SIN --force, asi que git
// mismo se niega si hubiera algo sin guardar; los mensajes llevan solo el nombre de la carpeta del worktree.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const CARPETA = path.join('.claude', 'worktrees');
const LINEA_IGNORE = '.claude/worktrees/';

const git = (cwd, args) => execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 20000 }).trim();
const ok = (cwd, args) => { try { git(cwd, args); return true; } catch { return false; } };
// realpath NATIVO: git da rutas largas y el llamante puede pasar nombres 8.3 (TEMP de los runners de
// Windows: C:\Users\RUNNER~1\...); el realpath JS no los expande y el worktree 'en uso' no se reconocia.
const real = (p) => { try { return (fs.realpathSync.native || fs.realpathSync)(p); } catch { return path.resolve(p); } };
const igual = (a, b) => (process.platform === 'win32' ? real(a).toLowerCase() === real(b).toLowerCase() : real(a) === real(b));

/** Entradas de `git worktree list --porcelain`: [{ ruta, head, rama|null, prunable, bloqueo|null }]. La primera es el checkout principal. */
function entradas(root) {
  let txt;
  try { txt = git(root, ['worktree', 'list', '--porcelain']); } catch { return []; }
  return txt.split(/\r?\n\r?\n/).map((bloque) => {
    const e = { ruta: null, head: null, rama: null, prunable: false, bloqueo: null };
    for (const l of bloque.split(/\r?\n/)) {
      if (l.startsWith('worktree ')) e.ruta = l.slice(9).trim();
      else if (l.startsWith('HEAD ')) e.head = l.slice(5).trim();
      else if (l.startsWith('branch ')) e.rama = l.slice(7).trim().replace(/^refs\/heads\//, '');
      else if (l.startsWith('prunable')) e.prunable = true;
      else if (l === 'locked' || l.startsWith('locked ')) e.bloqueo = l.slice(7).trim() || 'sin motivo';
    }
    return e;
  }).filter((e) => e.ruta);
}

function baseDe(cwd) {
  return require('./flujo.js').basesCandidatas(cwd).find((b) => ok(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${b}`])) || null;
}

/** ¿El HEAD ya esta en la base? Merge normal (ancestro) o squash/rebase (fusionar no cambiaria el arbol de la base). */
function integrado(cwd, base, head) {
  if (ok(cwd, ['merge-base', '--is-ancestor', head, base])) return true;
  try {
    const arbolBase = git(cwd, ['rev-parse', `${base}^{tree}`]);
    return git(cwd, ['merge-tree', '--write-tree', base, head]).split(/\r?\n/)[0].trim() === arbolBase;
  } catch { return false; }          // conflicto o git antiguo: ante la duda, NO esta integrado
}

// Rama con la convencion de FARO: <tipo>/<N>-<slug> (tipo Conventional o alias). Asi se reconoce un worktree
// creado por otra herramienta sin registrarlo en ningun sitio: git es la fuente de verdad.
function ramaDeFaro(rama) {
  const m = /^([^/]+)\/\d+-[^/]+$/.exec(String(rama || ''));
  return !!m && !!require('./flujo.js').tipoDeRama(rama);
}

const EDAD_DEFECTO_MIN = 60;
function edadMinimaMs(o) {
  if (o && Number.isFinite(o.edadMinimaMs)) return o.edadMinimaMs;
  const env = Number(process.env.FARO_WORKTREES_EDAD_MIN);
  return (process.env.FARO_WORKTREES_EDAD_MIN !== undefined && Number.isFinite(env) && env >= 0 ? env : EDAD_DEFECTO_MIN) * 60000;
}

// Ultima actividad: lo mas reciente entre la carpeta del worktree y su carpeta de administracion en .git
// (index y HEAD cambian con cada add, commit, checkout o status). Sin datos -> ahora (ante la duda, reciente).
function ultimaActividad(ruta) {
  const mt = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
  let t = mt(ruta);
  try {
    const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(path.join(ruta, '.git'), 'utf8'));
    if (m) { const adm = path.resolve(ruta, m[1].trim()); t = Math.max(t, mt(adm), mt(path.join(adm, 'index')), mt(path.join(adm, 'HEAD'))); }
  } catch { /* sin fichero .git: solo la carpeta */ }
  return t || Date.now();
}

// Ignorados que se REGENERAN solos (instalar, compilar, volver a ejecutar): perderlos no cuesta trabajo.
const REGENERABLES = new Set(['node_modules', 'bower_components', 'jspm_packages', 'vendor', 'dist', 'build', 'out', 'target',
  '.cache', '.parcel-cache', '.turbo', '.next', '.nuxt', '.output', '.svelte-kit', '.astro', '.wrangler', '.vercel', '.netlify',
  '.angular', '.expo', '.gradle', '.terraform', 'coverage', '.nyc_output', '__pycache__', '.pytest_cache', '.mypy_cache',
  '.ruff_cache', '.tox', '.venv', 'venv', '.eggs', '.ipynb_checkpoints', '.DS_Store', 'Thumbs.db', 'desktop.ini']);
const EXT_REGENERABLE = /\.(log|pyc|pyo|tsbuildinfo|class|o|obj)$/i;
function regenerable(rel) {
  const partes = rel.replace(/\\/g, '/').replace(/\/$/, '').split('/');
  return partes.some((p) => REGENERABLES.has(p) || /\.egg-info$/.test(p)) || EXT_REGENERABLE.test(partes[partes.length - 1]);
}
/** Ignorados del worktree que se perderian al borrarlo (rutas relativas). null si git no pudo decirlo (ante la duda, no borrar). */
function ignoradosValiosos(ruta) {
  let txt;
  try { txt = git(ruta, ['status', '--ignored', '--porcelain', '--untracked-files=normal']); } catch { return null; }
  return txt.split(/\r?\n/).filter((l) => l.startsWith('!! ')).map((l) => l.slice(3).trim().replace(/^"|"$/g, '')).filter((r) => r && !regenerable(r));
}
// Que le falta a una rama para no depender de este disco: sin upstream o con commits por delante.
function publicacion(cwd, rama) {
  if (!rama) return '';
  let up;
  try { up = git(cwd, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', `${rama}@{upstream}`]); } catch { return 'sin publicar'; }
  try {
    const n = Number(git(cwd, ['rev-list', '--count', `${up}..refs/heads/${rama}`]));
    return n > 0 ? `${n} commit${n === 1 ? '' : 's'} por publicar` : '';
  } catch { return ''; }
}

function dentroDe(carpeta, ruta) {
  const rel = path.relative(real(carpeta), real(ruta));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/**
 * Los worktrees de FARO del repo con el motivo por el que NO se pueden borrar (null = se pueden).
 * Solo lee: no modifica nada.
 * @param {string} root cualquier ruta dentro del repo (checkout principal o un worktree)
 * @param {{actual?: string, edadMinimaMs?: number, ahora?: number}} [o] worktree en uso (por defecto, el del
 *   proceso); edad minima sin actividad para poder borrar (por defecto FARO_WORKTREES_EDAD_MIN o 60 min)
 * @returns {{nombre: string, ruta: string, rama: string|null, externo: boolean, motivo: string|null}[]}
 */
function clasificar(root, o = {}) {
  const { actual } = o;
  const edadMin = edadMinimaMs(o);
  const ahora = Number.isFinite(o.ahora) ? o.ahora : Date.now();
  const todas = entradas(root);
  if (!todas.length) return [];
  const principal = todas[0].ruta;
  const carpeta = path.join(principal, CARPETA);
  const base = baseDe(principal);
  let enUso = actual;
  if (enUso === undefined) { try { enUso = git(process.cwd(), ['rev-parse', '--show-toplevel']); } catch { enUso = null; } }
  return todas.slice(1).filter((e) => !e.prunable && (dentroDe(carpeta, e.ruta) || ramaDeFaro(e.rama))).map((e) => {
    const nombre = path.basename(e.ruta);
    const externo = !dentroDe(carpeta, e.ruta);
    let motivo = null;
    if (enUso && igual(enUso, e.ruta)) motivo = 'en uso (es el worktree de esta sesion)';
    else if (e.bloqueo) motivo = `bloqueado (${e.bloqueo})`;
    else if (!fs.existsSync(e.ruta)) motivo = 'carpeta ausente';
    else if (edadMin > 0 && ahora - ultimaActividad(e.ruta) < edadMin) motivo = `actividad reciente (menos de ${Math.round(edadMin / 60000)} min)`;
    else {
      let sucio = true;
      try { sucio = git(e.ruta, ['status', '--porcelain']) !== ''; } catch {}
      if (sucio) motivo = 'cambios sin guardar';
      else if (!base || !e.head || !integrado(principal, base, e.head)) {
        const pub = base ? publicacion(principal, e.rama) : '';
        motivo = base ? `rama sin integrar en ${base}${pub ? `, ${pub}` : ''}` : 'sin rama base con la que comparar';
      } else {
        const ign = ignoradosValiosos(e.ruta);
        if (ign === null) motivo = 'no pude comprobar sus ficheros ignorados';
        else if (ign.length) motivo = `ficheros ignorados que se perderian: ${ign.slice(0, 3).join(', ')}${ign.length > 3 ? ` y ${ign.length - 3} mas` : ''} (rescatalos o borralos a mano)`;
      }
    }
    return { nombre, ruta: e.ruta, rama: e.rama, externo, motivo };
  });
}

/**
 * Borra los worktrees que se pueden borrar y limpia registros huerfanos. Devuelve lo hecho y lo que queda.
 * Los externos (fuera de .claude/worktrees/) solo con opts.externos (el --limpiar explicito): el barrido
 * automatico nunca toca lo que creo otra herramienta.
 */
function barrer(root, opts = {}) {
  const principal = (entradas(root)[0] || {}).ruta;
  if (!principal) return { borrados: [], pendientes: [] };
  ok(principal, ['worktree', 'prune']);                              // registros de carpetas ya borradas a mano
  const borrados = []; const pendientes = [];
  for (const w of clasificar(principal, opts)) {
    if (w.externo && !opts.externos) continue;
    if (w.motivo) { pendientes.push(w); continue; }
    try { git(principal, ['worktree', 'remove', w.ruta]); borrados.push(w.nombre); }   // sin --force: git se niega si hubiera algo
    catch { pendientes.push({ ...w, motivo: 'git no pudo borrarlo (en uso por otro proceso?)' }); continue; }
    borrarRamaIntegrada(principal, w.rama);
  }
  ok(principal, ['worktree', 'prune']);
  return { borrados, pendientes };
}

// La rama de un worktree recien quitado, si su contenido ya esta en la base. `-d` basta tras un merge normal; tras
// squash/rebase git no lo ve fusionado y se vuelve a comprobar con integrado() antes de `-D`. Nunca la base, ni
// una rama que siga abierta en otro worktree (git se negaria igualmente).
function borrarRamaIntegrada(principal, rama) {
  if (!rama) return;
  const base = baseDe(principal);
  if (!base || rama === base || require('./flujo.js').basesCandidatas(principal).includes(rama)) return;
  if (ok(principal, ['branch', '-d', rama])) return;
  let head; try { head = git(principal, ['rev-parse', '--verify', '--quiet', `refs/heads/${rama}`]); } catch { return; }
  if (integrado(principal, base, head)) ok(principal, ['branch', '-D', rama]);
}

/** Barrido de arranque de sesion: borra lo seguro y devuelve el aviso de lo que queda ('' si nada). Nunca lanza. */
function avisoCorto(root, opts) {
  try {
    const { borrados, pendientes } = barrer(root, opts);
    const partes = [];
    if (borrados.length) partes.push(`FARO: ${borrados.length === 1 ? 'borrado 1 worktree de agente' : `borrados ${borrados.length} worktrees de agentes`} ya integrado${borrados.length === 1 ? '' : 's'} (${borrados.join(', ')}).`);
    if (pendientes.length) partes.push(`FARO: ${pendientes.length === 1 ? '1 worktree de agente sin limpiar' : `${pendientes.length} worktrees de agentes sin limpiar`}: ${pendientes.map((p) => `${p.nombre} (${p.motivo})`).join(', ')}. Revisalos con: node harness.js worktrees.`);
    return partes.join(' ');
  } catch { return ''; }
}

// ───────────────────────── .gitignore versionado ─────────────────────────
const RE_IGNORE = /^\/?\.claude\/(worktrees\/?(\*+)?)?$/;
function gitignoreFalta(root) {
  try { return !fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split(/\r?\n/).some((l) => RE_IGNORE.test(l.trim())); }
  catch { return true; }
}
/** Anade `.claude/worktrees/` al .gitignore si falta. true = lo anadio. */
function asegurarGitignore(root) {
  if (!gitignoreFalta(root)) return false;
  const f = path.join(root, '.gitignore');
  let txt = ''; try { txt = fs.readFileSync(f, 'utf8'); } catch {}
  fs.writeFileSync(f, `${txt}${txt && !txt.endsWith('\n') ? '\n' : ''}${LINEA_IGNORE}\n`);
  return true;
}

// ───────────────────────── comando `harness.js worktrees` ─────────────────────────
function cli(argv, { root, out = (t) => console.log(t) } = {}) {
  // Crear y preparar worktrees (#100): --preparar [ruta] | --crear <rama> [--base <ref>] | --orca.
  const prep = require('./worktrees-preparar.js').cli(argv, { root, out });
  if (prep !== null) return prep;
  if (argv.includes('--al-terminar')) { barrer(root); return 0; }     // hook SubagentStop: en silencio, nunca estorba
  if (argv.includes('--ignorar')) {
    out(asegurarGitignore(root) ? `Añadido ${LINEA_IGNORE} al .gitignore.` : `${LINEA_IGNORE} ya estaba en el .gitignore.`);
    return 0;
  }
  const limpiar = argv.includes('--limpiar');
  const lineas = [];
  if (limpiar) {
    const r = barrer(root, { externos: true });
    lineas.push(r.borrados.length ? `Borrados ${r.borrados.length}: ${r.borrados.join(', ')}.` : 'Nada que borrar: ningún worktree limpio e integrado.');
  }
  const ws = clasificar(root);
  lineas.push(`Worktrees de FARO: ${ws.length} (de agentes en .claude/worktrees y, por su rama, los de otras herramientas)`);
  for (const w of ws) lineas.push(`  ${w.nombre}${w.rama ? ` · ${w.rama}` : ''}${w.externo ? ` · ${w.ruta}` : ''} · ${w.motivo ? `se queda: ${w.motivo}` : 'borrable (limpio e integrado)'}`);
  if (!limpiar && ws.some((w) => !w.motivo)) lineas.push('Borra los marcados como borrables con: node harness.js worktrees --limpiar');
  if (gitignoreFalta(root)) lineas.push(`Falta ${LINEA_IGNORE} en el .gitignore: node harness.js worktrees --ignorar`);
  out(lineas.join('\n'));
  return 0;
}

module.exports = { CARPETA, LINEA_IGNORE, entradas, clasificar, barrer, regenerable, ignoradosValiosos, avisoCorto, gitignoreFalta, asegurarGitignore, cli };
