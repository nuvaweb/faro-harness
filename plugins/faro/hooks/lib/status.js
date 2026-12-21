// lib/status.js — ESTADO DEL PROYECTO COMO DATOS (#130): historial de eventos versionado + instantanea JSON.
//
// Por que: con squash, el ESTADO.md que se editaba en cada rama se quedaba desfasado o chocaba entre PR.
// El reparto (el de la industria: registro de eventos + vista derivada):
//
//   faro/status/events/<fecha>-<rama>.jsonl   VERSIONADO. Un fichero POR RAMA, solo se añaden lineas
//                                             (append-only): dos PR nunca tocan el mismo fichero, asi que
//                                             no hay conflictos (como los fragmentos del CHANGELOG). Quien
//                                             clona el repo ve todo lo que se ha hecho, sin red.
//   <git-dir>/faro/status.json                FUERA del arbol: instantanea DERIVADA (eventos + fases de
//                                             STATUS.md + cache de la forja). Se rehace cuando se quiera;
//                                             versionarla seria volver a los conflictos.
//   faro/STATUS.md                            La vista para personas. La prosa la escribe el agente; el
//                                             bloque entre <!-- faro:auto --> y <!-- /faro:auto --> se
//                                             regenera desde los datos ('status write').
//
// Sin ensuciar el arbol: lo que pasa mientras se trabaja (validaciones, notas, decisiones, bloqueos) se
// apunta primero en <git-dir>/faro/pending-<rama>.jsonl, y 'pr crear' / 'pr listo' lo vuelcan al fichero de
// la rama en un commit propio que SOLO toca faro/status/events (la validacion sigue valiendo: no cambia codigo).
//
// Proyectos en marcha: el primer evento de un repo sin historial va precedido de un evento 'baseline' con
// las fases y tareas que ya dice su ESTADO.md (o STATUS.md). Nada se borra ni se renombra: pasar ESTADO.md a
// faro/STATUS.md es 'migrar-layout', aparte y con su propio PR.
//
// Claves del JSON en ingles (nomenclatura FARO); los textos para personas, en español.
'use strict';
const fs = require('fs');
const path = require('path');

const VERSION = 1;
const DIR_EVENTOS = 'faro/status/events';
const TIPOS = new Set(['baseline', 'validation', 'pr.opened', 'pr.ready', 'note', 'decision', 'blocked', 'task.started']);
const INI = '<!-- faro:auto -->';
const FIN = '<!-- /faro:auto -->';
const MAX_TEXTO = 500;

const RE_CAB = /^###\s+Fase\s+(\d+)\s*[·:]\s*(.+?)\s*(?:—|--|-)\s*(\w+)\s*$/;
const RE_TITULO_NIVEL = /^#{1,3}\s/;
const RE_TAREA = /^[ \t]*-\s\[( |x|X)\]\s+#(\d+)\b(.*)$/;
const RE_QUIEN = /\s—\s@([\w.-]+)/;

// Nombre de fichero seguro para una rama: 'feat/130-status' -> 'feat-130-status'.
const slugRama = (rama) => String(rama || 'sin-rama').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'sin-rama';
const dia = (iso) => String(iso || new Date().toISOString()).slice(0, 10);
// Texto libre de una persona o del agente: una linea, sin controles, recortado. Va a un fichero versionado.
const textoSeguro = (s) => String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXTO);

/** Evento normalizado. type tiene que ser uno de TIPOS; data, un objeto plano serializable. */
function evento(type, data = {}, { at = new Date().toISOString(), branch = null, sha = null, by = null } = {}) {
  if (!TIPOS.has(type)) throw new Error(`tipo de evento desconocido: ${type}`);
  const ev = { v: VERSION, type, at, branch: branch || null, sha: sha ? String(sha).slice(0, 40) : null };
  if (by) ev.by = textoSeguro(by).slice(0, 60);
  ev.data = JSON.parse(JSON.stringify(data || {}));
  return ev;
}

/** Fichero de eventos de la rama: el que ya exista para ella (sea cual sea su fecha) o uno nuevo con la de hoy. */
function ficheroDeRama(root, rama, at) {
  const dir = path.join(root, DIR_EVENTOS);
  const slug = slugRama(rama);
  let previos = [];
  try { previos = fs.readdirSync(dir).filter((f) => f.endsWith(`-${slug}.jsonl`) && /^\d{4}-\d{2}-\d{2}-/.test(f)).sort(); } catch { previos = []; }
  return path.join(dir, previos[0] || `${dia(at)}-${slug}.jsonl`);
}

function hayHistorial(root) {
  try { return fs.readdirSync(path.join(root, DIR_EVENTOS)).some((f) => f.endsWith('.jsonl')); } catch { return false; }
}

/**
 * Añade un evento al fichero de su rama. Si el repo aun no tiene historial y se pasa baseline() (proyecto
 * ya en marcha), escribe antes el evento 'baseline' con lo que ya habia. Devuelve la ruta relativa o null.
 */
function anotar(root, ev, { baseline = null } = {}) {
  try {
    const previo = hayHistorial(root);
    const f = ficheroDeRama(root, ev.branch, ev.at);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    let lineas = '';
    if (!previo && typeof baseline === 'function' && ev.type !== 'baseline') {
      const b = baseline();
      if (b) lineas += `${JSON.stringify(evento('baseline', b, { at: ev.at, branch: ev.branch, sha: ev.sha }))}\n`;
    }
    lineas += `${JSON.stringify(ev)}\n`;
    fs.appendFileSync(f, lineas, 'utf8');
    return path.relative(root, f).split(path.sep).join('/');
  } catch { return null; }
}

/** Todos los eventos del repo, en orden de fecha. Las lineas rotas (merge a mano, corte) se saltan. */
function leerEventos(root) {
  const dir = path.join(root, DIR_EVENTOS);
  let fichs = [];
  try { fichs = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort(); } catch { return []; }
  const out = [];
  for (const f of fichs) {
    let txt = '';
    try { txt = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; }
    for (const l of txt.split(/\r?\n/)) {
      if (!l.trim()) continue;
      try { const e = JSON.parse(l); if (e && typeof e.type === 'string' && e.at) out.push({ ...e, file: f }); } catch { /* linea rota */ }
    }
  }
  return out.sort((a, b) => String(a.at).localeCompare(String(b.at)));
}

/** Filtro del historial: task (#N en data.task/data.closes/data.tasks), since (fecha), type, branch. */
function filtrar(eventos, { task = null, since = null, type = null, branch = null } = {}) {
  const n = task == null ? null : Number(String(task).replace('#', ''));
  return eventos.filter((e) => {
    if (since && String(e.at) < String(since)) return false;
    if (type && e.type !== type && !String(e.type).startsWith(`${type}.`)) return false;
    if (branch && e.branch !== branch) return false;
    if (n != null) {
      const d = e.data || {};
      const ids = [d.task, ...(d.closes || []), ...(d.tasks || [])].map(Number);
      if (!ids.includes(n)) return false;
    }
    return true;
  });
}

/** Fases y tareas de STATUS.md / ESTADO.md (mismo formato que lee estado-forja). */
function fasesDeTexto(texto) {
  const phases = []; let actual = null;
  for (const t of String(texto || '').split(/\r?\n/)) {
    const c = RE_CAB.exec(t);
    if (c) { actual = { number: Number(c[1]), name: c[2], state: c[3], tasks: [] }; phases.push(actual); continue; }
    if (RE_TITULO_NIVEL.test(t)) { actual = null; continue; }
    const m = actual && RE_TAREA.exec(t);
    if (m && !actual.tasks.some((x) => x.id === Number(m[2]))) {
      const q = RE_QUIEN.exec(m[3]);
      actual.tasks.push({ id: Number(m[2]), done: m[1] !== ' ', owner: q ? q[1] : null });
    }
  }
  return phases;
}

// Ruta dentro del directorio de git (fuera del arbol, una por clon y por worktree).
function rutaGit(root, rel) {
  const r = require('child_process').spawnSync('git', ['rev-parse', '--git-path', rel], { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000 });
  const p = r.status === 0 ? String(r.stdout || '').trim() : '';
  return p ? path.resolve(root, p) : null;
}
const rutaPendientes = (root, rama) => rutaGit(root, `faro/pending-${slugRama(rama)}.jsonl`);
const rutaInstantanea = (root) => rutaGit(root, 'faro/status.json');

/** Apunta un evento sin tocar el arbol (lo vuelca 'pr crear'/'pr listo'). Devuelve true si quedo apuntado. */
function pendiente(root, ev) {
  const f = rutaPendientes(root, ev.branch); if (!f) return false;
  try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, `${JSON.stringify(ev)}\n`, 'utf8'); return true; } catch { return false; }
}
function leerPendientes(root, rama) {
  const f = rutaPendientes(root, rama); if (!f) return [];
  let txt = ''; try { txt = fs.readFileSync(f, 'utf8'); } catch { return []; }
  return txt.split(/\r?\n/).filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((e) => e && TIPOS.has(e.type));
}

/**
 * Pasa los eventos apuntados de la rama (y los extra) a su fichero versionado. baseline: como en anotar().
 * Devuelve {fichero, n}: fichero relativo (null si no habia nada). El commit lo hace quien llama.
 */
function volcar(root, rama, extra = [], { baseline = null } = {}) {
  const evs = [...leerPendientes(root, rama), ...extra].sort((a, b) => String(a.at).localeCompare(String(b.at)));
  if (!evs.length) return { fichero: null, n: 0 };
  let fichero = null;
  for (let i = 0; i < evs.length; i++) {
    const r = anotar(root, evs[i], { baseline: i === 0 ? baseline : null });
    if (!r) return { fichero: null, n: 0, error: true };
    fichero = r;
  }
  try { fs.rmSync(rutaPendientes(root, rama), { force: true }); } catch { /* se reintentara */ }
  return { fichero, n: evs.length };
}

/** Escribe la instantanea fuera del arbol (atomica). Devuelve la ruta o null. */
function guardarInstantanea(root, s) {
  const f = rutaInstantanea(root); if (!f) return null;
  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = `${f}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s, null, 2));
    fs.renameSync(tmp, f);
    return f;
  } catch { return null; }
}

/** Datos del evento 'baseline' de un proyecto que ya estaba en marcha: lo que dice su fichero de estado. */
function baselineDe(texto, fuente) {
  const phases = fasesDeTexto(texto);
  if (!phases.length) return null;
  return {
    source: fuente,
    phases: phases.map((f) => ({ number: f.number, name: f.name, state: f.state, done: f.tasks.filter((t) => t.done).length, total: f.tasks.length, tasks: f.tasks })),
  };
}

/**
 * Instantanea (status.json). eventos: leerEventos(); texto: STATUS.md; forja: cache de tareas de la forja
 * ({ts, estado:{fases:[{num,hechas,total,descartadas}]}}) o null. La forja manda en el avance; sin ella,
 * vale lo que dicen las casillas. now: para los tests.
 */
function instantanea({ eventos = [], texto = '', forja = null, fuente = null, now = new Date().toISOString() } = {}) {
  const phases = fasesDeTexto(texto).map((f) => ({
    number: f.number, name: f.name, state: f.state,
    done: f.tasks.filter((t) => t.done).length, total: f.tasks.length, tasks: f.tasks, progressFrom: 'file',
  }));
  const fasesForja = (forja && forja.estado && forja.estado.fases) || [];
  for (const ff of fasesForja) {
    const p = phases.find((x) => x.number === ff.num);
    if (p && ff.total) Object.assign(p, { done: ff.hechas, total: ff.total, discarded: ff.descartadas || 0, progressFrom: 'forge' });
  }
  const validation = {}; const prs = {}; const branches = {};
  for (const e of eventos) {
    const b = e.branch || 'sin-rama';
    branches[b] = branches[b] || { firstAt: e.at, lastAt: e.at, events: 0 };
    branches[b].lastAt = e.at; branches[b].events += 1;
    if (e.type === 'validation') validation[b] = { at: e.at, sha: e.sha, gates: (e.data && e.data.gates) || [], scope: (e.data && e.data.scope) || '', full: Boolean(e.data && e.data.full) };
    if (e.type === 'pr.opened' || e.type === 'pr.ready') {
      const k = String((e.data && (e.data.number || e.data.url)) || b);
      prs[k] = { ...(prs[k] || {}), ...e.data, branch: b, state: e.type === 'pr.ready' ? 'ready' : (prs[k] && prs[k].state) || 'open', updatedAt: e.at };
    }
  }
  const abiertos = eventos.filter((e) => e.type === 'blocked');
  return {
    version: VERSION,
    generatedAt: now,
    source: fuente,
    forgeSyncedAt: forja && forja.ts ? new Date(forja.ts).toISOString() : null,
    phases,
    validation,
    prs: Object.values(prs),
    branches,
    blocked: abiertos.slice(-10).map((e) => ({ at: e.at, branch: e.branch, text: (e.data && e.data.text) || '', task: (e.data && e.data.task) || null })),
    recent: eventos.slice(-15).reverse().map((e) => ({ at: e.at, type: e.type, branch: e.branch, sha: e.sha, summary: resumenEvento(e) })),
    events: eventos.length,
  };
}

function resumenEvento(e) {
  const d = e.data || {};
  switch (e.type) {
    case 'validation': return `validacion local${d.full ? ' completa' : ''}: ${(d.gates || []).map((g) => `${g.gate || '?'} ${g.status === 'fail' ? '✖' : g.status === 'skip' ? '–' : '✓'}${g.cached ? ' (cache)' : ''}`).join(', ') || (d.scope || 'gates')}`;
    case 'pr.opened': return `peticion abierta${d.number ? ` !${d.number}` : ''}: ${textoSeguro(d.title).slice(0, 90)}`;
    case 'pr.ready': return `peticion lista${d.number ? ` !${d.number}` : ''}`;
    case 'baseline': return `punto de partida desde ${d.source || 'el estado previo'} (${(d.phases || []).length} fase(s))`;
    case 'task.started': return `empieza #${d.task}`;
    default: return textoSeguro(d.text).slice(0, 120);
  }
}

/** Bloque generado para STATUS.md (entre marcadores). Solo datos: la prosa es del agente. */
function bloqueAuto(s) {
  const l = [INI, '<!-- Generado por FARO desde faro/status/events (harness.js status write). No lo edites a mano: se reescribe. -->', ''];
  if (s.phases.length) {
    l.push('| Fase | Estado | Avance |', '| --- | --- | --- |');
    for (const f of s.phases) l.push(`| ${f.number} · ${textoSeguro(f.name)} | ${f.state} | ${f.done}/${f.total}${f.progressFrom === 'forge' ? '' : ' (casillas)'} |`);
    l.push('');
  }
  const vals = Object.entries(s.validation).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))).slice(0, 5);
  if (vals.length) {
    l.push('**Ultimas validaciones locales**', '');
    for (const [b, v] of vals) l.push(`- \`${b}\` @ \`${String(v.sha || '').slice(0, 8)}\` · ${dia(v.at)}${v.full ? ' · completa' : ''}`);
    l.push('');
  }
  if (s.blocked.length) {
    l.push('**Bloqueos anotados**', '');
    for (const b of s.blocked.slice(-5)) l.push(`- ${dia(b.at)}${b.task ? ` #${b.task}` : ''}: ${textoSeguro(b.text)}`);
    l.push('');
  }
  if (s.recent.length) {
    l.push('**Actividad reciente**', '');
    for (const r of s.recent.slice(0, 8)) l.push(`- ${dia(r.at)} \`${r.branch || '-'}\` ${r.summary}`);
    l.push('');
  }
  l.push(`_${s.events} evento(s) en el historial · generado ${dia(s.generatedAt)}${s.forgeSyncedAt ? ` · forja consultada ${dia(s.forgeSyncedAt)}` : ' · sin datos de la forja'}_`, FIN);
  return l.join('\n');
}

/** Pone (o sustituye) el bloque generado en el texto. Sin marcadores, lo añade al final: la prosa no se toca. */
function conBloque(texto, bloque) {
  const t = String(texto || '');
  const eol = t.includes('\r\n') ? '\r\n' : '\n';
  const b = bloque.split('\n').join(eol);
  const i = t.indexOf(INI); const j = t.indexOf(FIN);
  if (i >= 0 && j > i) return t.slice(0, i) + b + t.slice(j + FIN.length);
  return `${t.replace(/\s*$/, '')}${eol}${eol}## Estado generado${eol}${eol}${b}${eol}`;
}

/** Lineas para la terminal. */
function lineas(s) {
  const out = [];
  for (const f of s.phases) out.push(`  Fase ${f.number} · ${f.name} — ${f.state}: ${f.done}/${f.total}${f.progressFrom === 'forge' ? '' : ' (segun casillas)'}`);
  const vals = Object.entries(s.validation).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))).slice(0, 3);
  for (const [b, v] of vals) out.push(`  ✓ validado en local: ${b} @ ${String(v.sha || '').slice(0, 8)} (${dia(v.at)})`);
  for (const b of s.blocked.slice(-3)) out.push(`  ⛔ ${dia(b.at)}${b.task ? ` #${b.task}` : ''}: ${b.text}`);
  if (!s.forgeSyncedAt) out.push("  ⓘ Sin datos de la forja: el avance sale de las casillas ('harness.js estado-forja' lo consulta).");
  else {
    const horas = Math.round((Date.parse(s.generatedAt) - Date.parse(s.forgeSyncedAt)) / 3600000);
    if (horas >= 24) out.push(`  ⓘ La forja se consulto hace ${Math.round(horas / 24)} dia(s): el avance puede ir atrasado.`);
  }
  out.push(`  ${s.events} evento(s) en ${DIR_EVENTOS}/`);
  return out;
}

module.exports = {
  VERSION, DIR_EVENTOS, TIPOS, INI, FIN,
  slugRama, textoSeguro, evento, ficheroDeRama, hayHistorial, anotar, leerEventos, filtrar,
  rutaPendientes, rutaInstantanea, pendiente, leerPendientes, volcar, guardarInstantanea,
  fasesDeTexto, baselineDe, instantanea, resumenEvento, bloqueAuto, conBloque, lineas,
};
