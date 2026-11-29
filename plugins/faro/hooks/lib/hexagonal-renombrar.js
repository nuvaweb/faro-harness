// lib/hexagonal-renombrar.js — DOMINIO del renombrado a la convencion hexagonal en ingles (decision
// 2026-11-29-hexagonal-por-bounded-context). Puro: recibe el contrato, el codigo ya extraido y una
// funcion que dice si una ruta existe; devuelve el plan. El adaptador de disco (hexagonal-fuentes.js)
// lo aplica con git mv.
//
//   carpetas  dominio/ aplicacion/ puertos/ adaptadores/ compartido/ entradas/ composicion/
//             → domain/ application/ ports/ adapters/ shared/ entrypoints/
//   nubes     adapters/cloudflare/ adapters/gcp/ … → adapters/cf/ adapters/google/ (nombre canonico)
//   imports   los que apuntan a esas carpetas (relativos, alias de raiz y rutas absolutas del repo)
//   contrato  las claves y rutas de la seccion '## Hexagonal' de ARCHITECTURE.md
'use strict';

const { CARPETA_ES, CLAVES_ES, NUBE_CANONICA, rutaEnIngles } = require('./hexagonal.js');

const sinAcentos = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const enIngles = (seg) => CARPETA_ES[sinAcentos(String(seg).toLowerCase())] || null;
const ADAPTERS = new Set(['adapters', 'adaptadores']);
// Los segmentos de una ruta en su nombre estandar: capas al ingles y, justo bajo adapters/, cada nube a
// su nombre canonico (cloudflare/ → cf/, gcp/ → google/). Cada segmento se mira con su padre ORIGINAL.
function traducir(segs) {
  return segs.map((seg, i) => {
    const en = enIngles(seg);
    if (en) return en;
    const canon = i > 0 && ADAPTERS.has(sinAcentos(String(segs[i - 1]).toLowerCase())) && NUBE_CANONICA[String(seg).toLowerCase()];
    return canon && canon !== seg ? canon : seg;
  });
}

// Un rel de fichero tras los movimientos ({ de } escrito con sus padres originales): cada carpeta
// movida cambia a su nombre en ingles.
function moverRuta(rel, movs) {
  const movidas = new Set(movs.map((m) => m.de));
  const segs = rel.split('/');
  const tr = traducir(segs);
  return segs.map((seg, i) => (i < segs.length - 1 && movidas.has(segs.slice(0, i + 1).join('/')) ? tr[i] : seg)).join('/');
}

// El especificador de un import con sus segmentos en espanol traducidos, o null si no cambia o no es
// una ruta del repo (un paquete externo llamado 'dominio' no se toca).
function specEnIngles(spec, lenguaje, existe) {
  const s = String(spec);
  const sep = lenguaje === 'py' ? '.' : '/';
  const relativo = s.startsWith('.') || s.startsWith('/') || /^[@~#]\//.test(s);
  const primero = s.split(sep)[0];
  if (!relativo && !(primero && existe(primero))) return null;
  const segs = s.split(sep);
  const partes = traducir(segs);
  return partes.some((x, i) => x !== segs[i]) ? partes.join(sep) : null;
}

// La seccion '## Hexagonal' con claves y rutas en ingles. Devuelve el texto nuevo o null si no cambia.
function arquitecturaEnIngles(texto) {
  if (!texto) return null;
  const lineas = texto.split('\n');
  let dentro = false;
  let cambia = false;
  const out = lineas.map((l) => {
    if (/^##\s/.test(l)) dentro = /^##\s+hexagonal\b/i.test(l);
    if (!dentro) return l;
    const m = l.match(/^(\s*[-*]\s*)([^:]+?)(\s*:\s*)(.*)$/);
    if (!m) return l;
    const clave = CLAVES_ES[sinAcentos(m[2].trim().toLowerCase())] || m[2];
    const valores = m[4].split(',').map((v) => {
      const lim = v.trim();
      const tick = /^`.*`$/.test(lim);
      const ruta = tick ? lim.slice(1, -1) : lim;
      const en = rutaEnIngles(ruta);
      if (!en) return v;
      return v.replace(lim, tick ? `\`${en}\`` : en);
    }).join(',');
    const nueva = `${m[1]}${clave}${m[3]}${valores}`;
    if (nueva !== l) cambia = true;
    return nueva;
  });
  return cambia ? out.join('\n') : null;
}

// arquitectura: texto de ARCHITECTURE.md (o null); ficheros: [{ rel, lenguaje, imports:[{spec,linea}] }];
// existe(rel): si una ruta (fichero o carpeta) existe en la base.
// Devuelve { movimientos:[{de,a}], omitidos:[{de,a,motivo}], ediciones:[{rel,linea,de,a}],
//            arquitectura: texto|null, aMano:[texto] }.
function planRenombrado(arquitectura, ficheros, existe = () => false) {
  // Carpetas con nombre en espanol, de la mas profunda a la menos (asi los padres no se han movido).
  const carpetas = new Set();
  for (const f of ficheros) {
    const segs = f.rel.split('/').slice(0, -1);
    const tr = traducir(segs);
    segs.forEach((seg, i) => { if (tr[i] !== seg) carpetas.add(segs.slice(0, i + 1).join('/')); });
  }
  const movimientos = [];
  const omitidos = [];
  for (const de of [...carpetas].sort((a, b) => b.split('/').length - a.split('/').length || a.localeCompare(b))) {
    const segs = de.split('/');
    const a = segs.slice(0, -1).concat(traducir(segs)[segs.length - 1]).join('/');
    // Dos carpetas espanolas que van al mismo destino (entradas/ y composicion/) o un destino que ya existe.
    if (existe(a) || movimientos.some((m) => m.a === a)) omitidos.push({ de, a, motivo: `${a} ya existe: fusiona a mano` });
    else movimientos.push({ de, a });
  }
  const ediciones = [];
  for (const f of ficheros) {
    for (const imp of f.imports || []) {
      const nuevo = specEnIngles(imp.spec, f.lenguaje, existe);
      if (nuevo) ediciones.push({ rel: moverRuta(f.rel, movimientos), linea: imp.linea, de: imp.spec, a: nuevo });
    }
  }
  const aMano = [];
  if (omitidos.length) aMano.push(...omitidos.map((o) => `${o.de} → ${o.a}: ${o.motivo}`));
  if (movimientos.length) aMano.push('revisa las rutas antiguas en configuración (tsconfig paths, package.json exports, wrangler, CI): harness.js las lista al aplicar');
  return { movimientos, omitidos, ediciones, arquitectura: arquitecturaEnIngles(arquitectura), aMano };
}

function pintarRenombrado(donde, p) {
  const out = [`Renombrado a la convención en inglés — ${donde}`];
  if (!p.movimientos.length && !p.omitidos.length && !p.ediciones.length && !p.arquitectura) {
    out.push('  nada que renombrar: carpetas y declaración ya están en inglés');
    return out;
  }
  for (const m of p.movimientos) out.push(`  mover   ${m.de}/ → ${m.a}/`);
  for (const o of p.omitidos) out.push(`  OMITIDO ${o.de}/ → ${o.a}/ (${o.motivo})`);
  if (p.ediciones.length) out.push(`  imports ${p.ediciones.length} línea(s) en ${new Set(p.ediciones.map((e) => e.rel)).size} fichero(s)`);
  if (p.arquitectura) out.push('  ARCHITECTURE.md: claves y rutas de «## Hexagonal» al inglés');
  for (const t of p.aMano) out.push(`  a mano: ${t}`);
  return out;
}

module.exports = { planRenombrado, pintarRenombrado, moverRuta, specEnIngles, arquitecturaEnIngles };
