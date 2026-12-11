'use strict';
// CONVENCION DE LA PETICION (PR/MR) (#94). Puro: recibe la config y un lector de ficheros, no toca red.
//
// Quien define la norma, por orden:
//   1) EL REPO, en su config (faro/config.json o .faro.json > flujo.peticion). FARO no trae reglas de
//      ninguna organizacion: si una politica de grupo exige otra cosa, el repo la declara aqui.
//        { "tipos": ["feat","fix","bugfix","chore"], "prefijos": {"feat":"FEAT","fix":"BUG"},
//          "prefijo_defecto": "TASK", "alcance_obligatorio": true, "ticket": true,
//          "secciones": ["Ticket","Qué cambia","Por qué","Cómo se probó"] }
//   2) Si no, LO DETECTADO en el repo: la plantilla de MR/PR (sus encabezados son las secciones).
//   3) Si tampoco, el ESTANDAR FARO: 'tipo(alcance): PREFIJO-N descripcion' y las cuatro secciones.
//      El prefijo sale del tipo, coherente con la etiqueta que FARO pone a la issue (FEAT/BUG/TASK).
//
// El titulo sigue siendo Conventional ('tipo(alcance): ...'): el ticket va DENTRO de la descripcion,
// asi que el tipo sigue decidiendo la version que publica el CI (flujo.bumpDe).

const RE_TITULO = /^([a-z]+)(\(([^)\s]+)\))?(!)?: (\S.*)$/;
const RE_TICKET = /^[A-Z][A-Z0-9]+-\d+\b/;

const SECCIONES_FARO = Object.freeze(['Ticket', 'Qué cambia', 'Por qué', 'Cómo se probó']);
const PREFIJOS_FARO = Object.freeze({ feat: 'FEAT', fix: 'BUG', bugfix: 'BUG', revert: 'BUG' });
const PREFIJO_DEFECTO = 'TASK';

// Plantillas estandar de las forjas, por orden de preferencia (la primera que exista).
const PLANTILLAS = ['.gitlab/merge_request_templates', '.github/pull_request_template.md', '.github/PULL_REQUEST_TEMPLATE.md',
  '.github/PULL_REQUEST_TEMPLATE', 'docs/pull_request_template.md', 'pull_request_template.md'];

// Tipo permitido equivalente cuando la convencion no admite el pedido. 'chore' es el comodin.
const EQUIVALENTES = Object.freeze({ fix: ['fix', 'bugfix'], bugfix: ['bugfix', 'fix'], revert: ['revert', 'fix', 'bugfix'] });

// Nombres que significan la MISMA seccion (clave normalizada -> grupo).
const GRUPOS = [
  ['ticket', 'issue', 'tarea', 'referencia', 'referencias', 'incidencia'],
  ['que cambia', 'cambios', 'que hace', 'resumen de cambios'],
  ['por que', 'porque', 'motivo', 'motivacion'],
  ['como se probo', 'como se ha probado', 'pruebas', 'como probarlo', 'tests', 'test plan', 'testing', 'verificacion'],
];

// Carpetas que no dicen nada del modulo (se saltan al deducir el alcance).
const GENERICAS = new Set(['src', 'lib', 'libs', 'app', 'apps', 'packages', 'plugins', 'internal', 'pkg', 'cmd', 'source',
  'test', 'tests', '__tests__', 'spec', 'specs', 'unit', 'e2e', 'integration', 'docs', 'doc', 'scripts', 'bin', 'dist', 'build']);

const clave = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[¿?¡!:.*_`#]/g, ' ').replace(/\s+/g, ' ').trim();
const grupoDe = (s) => { const k = clave(s); return GRUPOS.find((g) => g.includes(k)) || null; };
const mismaSeccion = (a, b) => { const ka = clave(a); const kb = clave(b); if (ka === kb) return true; const g = grupoDe(a); return !!g && g.includes(kb); };

function encabezados(md) {
  const out = [];
  for (const l of String(md || '').split(/\r?\n/)) { const m = l.match(/^#{2,4}\s+(.+?)\s*#*\s*$/); if (m) out.push(m[1].trim()); }
  return out;
}

function detectarPlantilla(ficheros) {
  const leer = (r) => { try { return ficheros.leer(r); } catch { return null; } };
  const listar = (d) => { try { return ficheros.listar(d) || []; } catch { return []; } };
  for (const p of PLANTILLAS) {
    if (!/\.md$/i.test(p)) {
      const mds = listar(p).filter((f) => /\.md$/i.test(f)).sort((a, b) => (/^default\.md$/i.test(b) ? 1 : 0) - (/^default\.md$/i.test(a) ? 1 : 0));
      for (const f of mds) { const t = leer(`${p}/${f}`); if (t !== null) return { ruta: `${p}/${f}`, texto: t }; }
      continue;
    }
    const t = leer(p);
    if (t !== null) return { ruta: p, texto: t };
  }
  return null;
}

/**
 * La convencion que aplica a este repo.
 * @param {{config?: object, ficheros: {leer(rel): string|null, listar(dir): string[]}}} o config = el bloque 'flujo'
 */
function convencion({ config = {}, ficheros } = {}) {
  const pc = (config && typeof config.peticion === 'object' && config.peticion) || null;
  const pl = ficheros ? detectarPlantilla(ficheros) : null;
  const deplantilla = pl ? encabezados(pl.texto) : [];
  const secciones = (pc && Array.isArray(pc.secciones) && pc.secciones.length) ? pc.secciones.map(String)
    : deplantilla.length ? deplantilla : [...SECCIONES_FARO];
  return {
    origen: pc ? 'repo' : deplantilla.length ? 'plantilla' : 'faro',
    plantilla: pl && deplantilla.length ? pl.ruta : null,
    tipos: pc && Array.isArray(pc.tipos) && pc.tipos.length ? pc.tipos.map(String) : null,
    prefijos: { ...PREFIJOS_FARO, ...((pc && pc.prefijos) || {}) },
    prefijoDefecto: (pc && pc.prefijo_defecto) || PREFIJO_DEFECTO,
    alcanceObligatorio: !!(pc && pc.alcance_obligatorio),
    conTicket: !(pc && pc.ticket === false),
    secciones,
  };
}

const prefijoDe = (tipo, c) => (c.prefijos && c.prefijos[tipo]) || c.prefijoDefecto || PREFIJO_DEFECTO;

function tipoPermitido(tipo, c) {
  if (!c.tipos || c.tipos.includes(tipo)) return tipo;
  for (const t of [...(EQUIVALENTES[tipo] || [tipo]), 'chore']) if (c.tipos.includes(t)) return t;
  return c.tipos[0];
}

// El modulo mas tocado: la carpeta no generica mas profunda de cada fichero, la que mas se repite.
function alcanceDeRutas(rutas) {
  const n = new Map();
  for (const r of rutas || []) {
    const dirs = String(r).replace(/\\/g, '/').split('/').slice(0, -1).filter((d) => d && !GENERICAS.has(d.toLowerCase()) && !d.startsWith('.'));
    if (!dirs.length) continue;
    const d = dirs[dirs.length - 1].toLowerCase().replace(/[^a-z0-9_-]/g, '');
    if (d) n.set(d, (n.get(d) || 0) + 1);
  }
  let mejor = null; let max = 0;
  for (const [d, k] of n) if (k > max) { mejor = d; max = k; }
  return mejor;
}

/**
 * Titulo segun la convencion. Entra ya en Conventional (flujo.tituloConventional).
 * @returns {{titulo: string, errores: string[], cambios: string[]}}
 */
function titulo(t, { issue = null, ticket = null, alcanceDefecto = null } = {}, c) {
  const errores = []; const cambios = [];
  const m = String(t || '').trim().match(RE_TITULO);
  if (!m) return { titulo: String(t || '').trim(), errores: ['el título no es «tipo(alcance): descripción»'], cambios };
  let [, tipo, , alcance, rompe, desc] = m;
  const tp = tipoPermitido(tipo, c);
  if (tp !== tipo) { cambios.push(`tipo '${tipo}' -> '${tp}' (la convención solo admite ${c.tipos.join(', ')})`); tipo = tp; }
  if (!alcance && alcanceDefecto) { alcance = alcanceDefecto; cambios.push(`alcance '(${alcance})' deducido de los ficheros tocados`); }
  if (!alcance && c.alcanceObligatorio) errores.push(`falta el alcance: pon el módulo en el título, «${tipo}(<módulo>): …»`);
  if (c.conTicket && !RE_TICKET.test(desc)) {
    const tk = ticket ? String(ticket).trim() : issue ? `${prefijoDe(tipo, c)}-${issue}` : null;
    if (tk) { desc = `${tk} ${desc}`; cambios.push(`ticket ${tk}${ticket ? '' : ` (de la issue #${issue})`}`); }
    else if (c.origen === 'repo') errores.push('falta el ticket: ancla la petición a una issue (rama <tipo>/<N>-…) o pasa --ticket <CLAVE-N>');
  }
  return { titulo: `${tipo}${alcance ? `(${alcance})` : ''}${rompe || ''}: ${desc}`, errores, cambios };
}

// --- cuerpo ---------------------------------------------------------------------------------------

function trocear(md) {
  const pre = []; const secs = [];
  for (const l of String(md || '').replace(/\r\n/g, '\n').split('\n')) {
    const m = l.match(/^(#{2,4})\s+(.+?)\s*#*\s*$/);
    if (m) secs.push({ nombre: m[2].trim(), lineas: [] });
    else (secs.length ? secs[secs.length - 1].lineas : pre).push(l);
  }
  return { pre, secs };
}
const contenido = (s) => s.lineas.join('\n').trim();
function relleno(txt) {
  const t = String(txt || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>\n]*>/g, '').replace(/[\s.…\-*_:]+/g, ' ').trim();
  return !t || /^(todo|tbd|pendiente|n ?\/? ?a|xxx|tba)$/i.test(t);
}
const sinTipo = (c) => String(c).replace(/^[a-z]+(\([^)]*\))?!?:\s*/, '').trim();

function redactar(seccion, hechos = {}) {
  const g = grupoDe(seccion);
  if (!g) return null;
  if (g[0] === 'que cambia') {
    const cs = (hechos.commits || []).filter((c) => c && !/^Merge /.test(c) && !/^chore\(estado\)/.test(c)).map(sinTipo).filter(Boolean);
    return cs.length ? [...new Set(cs)].map((c) => `- ${c}`).join('\n') : null;
  }
  if (g[0] === 'por que') return hechos.objetivo ? String(hechos.objetivo).trim() : null;
  if (g[0] === 'como se probo') {
    const ts = hechos.tests || [];
    return ts.length ? `${ts.map((t) => `- \`${t}\``).join('\n')}\n\nLa suite completa la corre el CI de la petición.` : null;
  }
  return null;
}

function calidad(seccion, txt, tituloPet) {
  const g = grupoDe(seccion);
  if (!g) return null;
  if (g[0] === 'que cambia' && !/^\s*([-*+]|\d+\.)\s+\S/m.test(txt)) return `«${seccion}» sin puntos: enumera los cambios concretos («- …»), uno por línea.`;
  if (g[0] === 'por que') {
    const kt = clave(sinTipo(tituloPet || '')).replace(/^[a-z][a-z0-9]+-\d+ /, '');
    if (clave(txt).length < 25 || (kt && (kt.includes(clave(txt)) || clave(txt) === kt))) return `«${seccion}» repite el título o se queda corto: explica el motivo (qué problema había y para quién).`;
  }
  if (g[0] === 'como se probo' && !/(test|prueba|`|\bnpm\b|\bnode\b|pnpm|pytest|\bci\b|comando|manual|curl|verific)/i.test(txt)) {
    return `«${seccion}» no cita tests ni comandos: di qué se ejecutó y con qué resultado.`;
  }
  return null;
}

/**
 * Cuerpo segun la convencion: renombra equivalentes, rellena Ticket, redacta lo que falte con hechos
 * (commits, tests tocados, objetivo de la issue) y analiza la calidad.
 * @returns {{cuerpo: string, errores: string[], avisos: string[], redactadas: string[]}}
 */
function cuerpo(texto, { issue = null, ticket = null, titulo: tituloPet = '', hechos = {} } = {}, c) {
  const { pre, secs } = trocear(texto);
  const errores = []; const avisos = []; const redactadas = [];
  for (const req of c.secciones) {
    let s = secs.find((x) => clave(x.nombre) === clave(req)) || secs.find((x) => mismaSeccion(req, x.nombre));
    if (s && s.nombre !== req) s.nombre = req;
    const esTicket = (grupoDe(req) || [])[0] === 'ticket';
    if (esTicket) {
      const ref = [ticket, issue ? `#${issue}` : null].filter(Boolean).join(' · ');
      if (!s) { s = { nombre: req, lineas: ['', ref || '', ''] }; secs.unshift(s); }
      else if (relleno(contenido(s)) && ref) s.lineas = ['', ref, ''];
      if (relleno(contenido(s))) errores.push(`«${req}» vacía: ancla la petición a una issue o pasa --ticket <CLAVE-N>.`);
      continue;
    }
    if (!s || relleno(contenido(s))) {
      const r = redactar(req, hechos);
      if (r) {
        if (!s) { s = { nombre: req, lineas: [] }; secs.push(s); }
        s.lineas = ['', r, '']; redactadas.push(req);
      } else {
        errores.push(s ? `«${req}» está vacía o con texto de relleno: escríbela de verdad.` : `Falta la sección «## ${req}»: añádela al cuerpo (--cuerpo).`);
        continue;
      }
    }
    const q = calidad(req, contenido(s), tituloPet);
    if (q) avisos.push(q);
  }
  const partes = [];
  const p = pre.join('\n').trim(); if (p) partes.push(p);
  for (const s of secs) partes.push(`## ${s.nombre}\n\n${contenido(s)}`.trimEnd());
  return { cuerpo: partes.join('\n\n'), errores, avisos, redactadas };
}

module.exports = { convencion, prefijoDe, titulo, cuerpo, alcanceDeRutas, encabezados, SECCIONES_FARO, RE_TICKET };
