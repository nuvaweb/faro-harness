// lib/estado-forja.js — ESTADO.md GENERADO DESDE LA FORJA (#92).
//
// La forja manda: hito 'Fase N' = fase, issue = tarea, PR con 'Closes #N' = avance. ESTADO.md es la
// vista que lee el agente sin red; aqui se calcula con los datos que YA trae hechosTareas (misma forma
// en GitHub y GitLab: forge-gitlab-tareas.issueComun/prComun), sin otra llamada a la red.
//
//   plan(texto, hechos, {ahora, dias})  -> que tareas van en cada fase, avance, sin fase, mantenimiento
//   aplicar(texto, plan)                -> {texto, cambios}: el generador de siempre (estado-indice.regenerar),
//                                          que conserva todo lo demas byte a byte
//   documentosSinTarea(root)            -> ADR recientes y propuestas activas sin '#N'
//   resumen(plan, cambios) / lineas(c)  -> lo que se guarda en cache y se muestra en la sesion
//
// Reglas (por que asi):
//   - Una issue entra en ESTADO.md si su fase tiene seccion y no esta cerrada (done), y si tiene
//     responsable (asignado en la forja, o el '@quien' que ya tenia su linea). Sin responsable NO se
//     escribe: una linea sin '@quien' bloquea validate a todo el equipo. Se avisa y cuenta en el avance.
//   - Una fase de la forja sin seccion en ESTADO.md no se inventa (la seccion lleva descripcion y fecha,
//     que son de la persona): se avisa.
//   - Lo descartado (cerrado como 'no se hara') sale del total; no cuenta como hecho.
//   - Una linea cuya issue no devuelve la forja (cerradas antiguas, fuera de la ventana de lectura)
//     cuenta con lo que dice su casilla y no se toca.
//   - Mantenimiento: PR integrados en la ventana que no cierran ninguna tarea (chore, docs, ci,
//     dependabot). Los de bots se cuentan aparte; las releases son ruido de proceso.
//   - SEGURIDAD: titulos y logins vienen de la forja (dato no confiable): una linea, sin control,
//     recortados, sin marcadores [resp:]/[bloq:]/[cu:] ni '@' que el lector de ESTADO.md interprete; logins solo [\w.-].
'use strict';
const fs = require('fs');
const path = require('path');

const RE_CAB = /^###\s+Fase\s+(\d+)\s*[·:]\s*(.+?)\s*(?:—|--|-)\s*(\w+)\s*$/;
const RE_TITULO_NIVEL = /^#{1,3}\s/;
const RE_TAREA = /^[ \t]*-\s\[( |x|X)\]\s+#(\d+)\b(.*)$/;
const RE_QUIEN = /\s—\s@([\w.-]+)/;
const DIA = 86400000;

const faseDeHito = (i) => { const m = i && i.milestone && /^Fase\s+(\d+)\b/i.exec(String(i.milestone.title || '')); return m ? Number(m[1]) : null; };
const login = (s) => (typeof s === 'string' && /^[\w.-]{1,60}(\[bot\])?$/.test(s) ? s : null);
const fecha = (s) => { const t = Date.parse(s || ''); return Number.isFinite(t) ? t : null; };
const cerradaDone = (e) => /^(done|closed)$/i.test(String(e || ''));

function tituloSeguro(t) {
  // El lector de ESTADO.md (lib/estado.js, ciclo.refDeTarea) interpreta en cada linea de tarea marcadores
  // entre corchetes ([resp:], [bloq:], [cu:], [pm:], [gh:]) y el primer '@quien'. Un titulo de la forja no
  // debe poder fingirlos: los corchetes pasan a parentesis y la arroba a su forma de ancho completo (＠),
  // que se lee igual y ningun patron reconoce.
  const s = String(t === undefined || t === null ? '' : t).replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\[/g, '(').replace(/\]/g, ')').replace(/@/g, '\uFF20').replace(/ {2,}/g, ' ').trim();
  return s.length > 120 ? `${s.slice(0, 119)}…` : s;
}

/** Fases y lineas de tarea de ESTADO.md: [{num, nombre, estado, lineas: Map(numero -> {hecha, quien})}]. */
function leerFases(texto) {
  const fases = [];
  let actual = null;
  for (const t of String(texto).split(/\r?\n/)) {
    const c = RE_CAB.exec(t);
    if (c) { actual = { num: Number(c[1]), nombre: c[2], estado: c[3], lineas: new Map() }; fases.push(actual); continue; }
    if (RE_TITULO_NIVEL.test(t)) { actual = null; continue; }
    const m = actual && RE_TAREA.exec(t);
    if (m && !actual.lineas.has(Number(m[2]))) {
      const q = RE_QUIEN.exec(m[3]);
      actual.lineas.set(Number(m[2]), { hecha: m[1] !== ' ', quien: q ? q[1] : null });
    }
  }
  return fases;
}

function estadoDe(i) {
  if (i.state !== 'closed') return 'pendiente';
  return i.state_reason === 'not_planned' ? 'descartada' : 'hecha';
}

/**
 * -> {registros, fases:[{num,nombre,estado,hechas,total,descartadas,nuevas,cerradas}], sinFase, sinResponsable,
 *     faseSinSeccion:[{num, issues}], mantenimiento:{prs, bots}}
 */
function plan(texto, hechos, { ahora = new Date(), dias = 7 } = {}) {
  const tAhora = ahora.getTime();
  const desde = tAhora - dias * DIA;
  const fases = leerFases(texto);
  const porNum = new Map(fases.map((f) => [f.num, f]));
  const dondeEsta = new Map();   // issue -> {fase, quien, hecha} (primera aparicion)
  for (const f of fases) for (const [n, l] of f.lineas) if (!dondeEsta.has(n)) dondeEsta.set(n, { fase: f.num, ...l });

  const issues = new Map();
  for (const i of (hechos && hechos.issues) || []) {
    if (i && Number.isInteger(i.number) && i.number > 0 && !i.pull_request && !issues.has(i.number)) issues.set(i.number, i);
  }

  const registros = [];
  const sinFase = [];
  const sinResponsable = [];
  const sinSeccion = new Map();
  const avance = new Map(fases.map((f) => [f.num, { num: f.num, nombre: f.nombre, estado: f.estado, hechas: 0, total: 0, descartadas: 0, nuevas: 0, cerradas: 0 }]));
  const contar = (num, est, { creada = null, cerrada = null } = {}) => {
    const a = avance.get(num); if (!a) return;
    if (est === 'descartada') { a.descartadas += 1; return; }
    a.total += 1;
    if (est === 'hecha') { a.hechas += 1; if (cerrada !== null && cerrada >= desde) a.cerradas += 1; }
    if (creada !== null && creada >= desde) a.nuevas += 1;
  };

  for (const [n, i] of issues) {
    const est = estadoDe(i);
    const linea = dondeEsta.get(n);
    const fase = faseDeHito(i) ?? (linea ? linea.fase : null);
    if (fase === null) { if (est === 'pendiente') sinFase.push(n); continue; }
    if (!porNum.has(fase)) {
      if (est !== 'descartada') { if (!sinSeccion.has(fase)) sinSeccion.set(fase, []); sinSeccion.get(fase).push(n); }
      continue;
    }
    contar(fase, est, { creada: fecha(i.created_at), cerrada: fecha(i.closed_at) });
    const asignado = ((i.assignees || []).map((a) => login(a && a.login)).find(Boolean)) || null;
    const responsable = asignado || (linea && linea.quien) || null;
    const destino = porNum.get(fase);
    if (!linea && cerradaDone(destino.estado)) continue;          // la historia de una fase cerrada no se reescribe
    if (!responsable) { if (!linea && est === 'pendiente') sinResponsable.push(n); if (!linea) continue; }
    const titulo = tituloSeguro(i.title) || `Issue ${n}`;
    registros.push({ issue: n, fase, titulo, responsable: responsable || '', estado: est });
  }
  // Lineas de ESTADO.md cuya issue no trajo la forja: cuentan con lo que dice su casilla.
  for (const [n, l] of dondeEsta) if (!issues.has(n)) contar(l.fase, l.hecha ? 'hecha' : 'pendiente');

  let prs = 0; let bots = 0;
  const tarea = require('./tarea.js');
  for (const p of (hechos && hechos.prs) || []) {
    const t = fecha(p && p.merged_at);
    if (t === null || t < desde || t > tAhora + DIA) continue;
    if (/^chore\(release\)/i.test(String(p.title || ''))) continue;
    if (tarea.issuesDePr(p).size) continue;
    prs += 1;
    const u = p.user || {};
    if (u.type === 'Bot' || /(\[bot\]|[-_]bot)$/i.test(String(u.login || ''))) bots += 1;
  }

  return {
    registros,
    fases: [...avance.values()],
    sinFase: sinFase.sort((a, b) => a - b),
    sinResponsable: sinResponsable.sort((a, b) => a - b),
    faseSinSeccion: [...sinSeccion.entries()].sort((a, b) => a[0] - b[0]).map(([num, l]) => ({ num, issues: l.sort((a, b) => a - b) })),
    mantenimiento: { prs, bots },
  };
}

/** Aplica el plan con el generador del indice (conserva todo lo demas, CRLF incluido). */
function aplicar(texto, p) {
  return require('./estado-indice.js').regenerar(texto, (p && p.registros) || []);
}

/** ADR recientes (fecha en el nombre, dentro de 'dias') y propuestas activas sin ninguna referencia '#N'. */
function documentosSinTarea(root, { ahora = new Date(), dias = 30 } = {}) {
  const P = require('./paths.js')(root);
  const out = [];
  const leer = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  const tieneRef = (t) => /(^|[^\w&])#\d+\b/.test(t);
  const desde = ahora.getTime() - dias * DIA;
  const dirDec = P.abs(P.ruta('gestion/decisions'));   // #42: ruta logica, nunca dir('gestion') + subcarpeta
  let ns = [];
  try { ns = fs.readdirSync(dirDec); } catch { ns = []; }
  for (const n of ns) {
    const m = /^(\d{4}-\d{2}-\d{2})-.+\.md$/.exec(n);
    if (!m) continue;
    const t = Date.parse(`${m[1]}T00:00:00Z`);
    if (!Number.isFinite(t) || t < desde) continue;
    const txt = leer(path.join(dirDec, n));
    if (txt !== null && !tieneRef(txt)) out.push({ tipo: 'adr', nombre: n.replace(/\.md$/, '') });
  }
  const dirCh = P.abs(path.join(P.specBase, 'changes'));
  let cs = [];
  try { cs = fs.readdirSync(dirCh, { withFileTypes: true }); } catch { cs = []; }
  for (const d of cs) {
    if (!d.isDirectory() || d.name === 'archive' || d.name.startsWith('.')) continue;
    const txt = leer(path.join(dirCh, d.name, 'proposal.md'));
    if (txt !== null && !tieneRef(txt)) out.push({ tipo: 'propuesta', nombre: d.name });
  }
  return out;
}

const TIPO = { anadida: 'nueva', actualizada: 'cambiada', movida: 'cambia de fase' };

/** Lo que se guarda en la cache de tareas (pequeno: solo numeros y recuentos). */
function resumen(p, cambios = [], docs = []) {
  return {
    fases: p.fases.filter((f) => !cerradaDone(f.estado)).map(({ num, hechas, total, descartadas, nuevas, cerradas }) => ({ num, hechas, total, descartadas, nuevas, cerradas })),
    desfase: (cambios || []).map((c) => `#${c.id} ${TIPO[c.tipo] || c.tipo}`).slice(0, 12),
    nDesfase: (cambios || []).length,
    sinFase: p.sinFase.slice(0, 20),
    sinResponsable: p.sinResponsable.slice(0, 20),
    faseSinSeccion: p.faseSinSeccion.map((f) => f.num),
    mantenimiento: p.mantenimiento,
    docs: (docs || []).slice(0, 10).map((d) => `${d.tipo} ${tituloSeguro(d.nombre)}`),
  };
}

const lista = (xs, max = 6) => `${xs.slice(0, max).map((n) => `#${n}`).join(', ')}${xs.length > max ? '…' : ''}`;

/** Lineas cortas para la sesion y el informe. c: lo que devuelve resumen(). */
function lineas(c) {
  if (!c) return [];
  const out = [];
  const pct = (f) => (f.total ? Math.round((100 * f.hechas) / f.total) : 0);
  const fs3 = (c.fases || []).filter((f) => f.total || f.descartadas).slice(0, 3).map((f) => {
    const crece = [f.nuevas ? `+${f.nuevas} nueva${f.nuevas > 1 ? 's' : ''}` : '', f.cerradas ? `${f.cerradas} cerrada${f.cerradas > 1 ? 's' : ''}` : ''].filter(Boolean).join(', ');
    return `Fase ${f.num} ${f.hechas}/${f.total} (${pct(f)} %)${crece ? ` · ${crece} en 7 días` : ''}${f.descartadas ? ` · ${f.descartadas} descartada(s)` : ''}`;
  });
  if (fs3.length) out.push(`Avance (forja): ${fs3.join(' | ')}`);
  if (c.nDesfase) out.push(`⚠ ESTADO.md desfasado de la forja (${c.nDesfase}): ${c.desfase.slice(0, 5).join(', ')}${c.nDesfase > 5 ? '…' : ''} — se aplica solo al abrir tu PR (harness.js terminar) o ya: harness.js estado-forja --escribir`);
  if ((c.sinResponsable || []).length) out.push(`Sin responsable (no entran en ESTADO.md): ${lista(c.sinResponsable)} — asígnalas.`);
  if ((c.faseSinSeccion || []).length) out.push(`Hitos sin sección en ESTADO.md: ${c.faseSinSeccion.map((n) => `Fase ${n}`).join(', ')} — añade la sección (descripción y Objetivo).`);
  if ((c.docs || []).length) out.push(`Documentos sin tarea: ${c.docs.slice(0, 4).join(' · ')} — cita su #N (o ábrela con asignar-tarea).`);
  const m = c.mantenimiento || {};
  if (m.prs) out.push(`Mantenimiento (7 días): ${m.prs} PR sin tarea${m.bots ? ` (${m.bots} de bots)` : ''}.`);
  return out;
}

module.exports = { plan, aplicar, documentosSinTarea, resumen, lineas, leerFases, tituloSeguro };
