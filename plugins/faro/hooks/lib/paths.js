// paths.js — MAPA UNICO de areas logicas -> carpeta fisica del repo. Fuente de verdad de la taxonomia:
// renombrar una carpeta = cambiar aqui su valor (+ git mv + fallback legado), SIN cazar literales por el harness.
//
// TRES LAYOUTS, leidos los tres (lectura dual):
//  - 'en' (#42, el vigente): plano y en ingles bajo faro/ — specs/, changes/, tasks/, decisions/, governance/,
//    learnings/, docs/, reports/, presentations/, sources/, flows/, notebooks/, scratch/, STATUS.md y config.json.
//    Un repo sin nada de FARO nace asi.
//  - 'faro' (#293): todo bajo faro/ pero con la taxonomia antigua — faro/{gestion,fuentes,documentos,flujos,
//    borrador,notebooks}/, faro/ESTADO.md. Se pasa a 'en' con `harness.js migrar-layout`.
//  - 'legado': lo anterior a 2.0, todo en la raiz (gestion/, ESTADO.md, .faro.json). `migrar-layout` lo lleva a 'en'.
//
// RUTA LOGICA: el codigo, faro-schema.json y los textos escriben las rutas como en el layout antiguo
// ('gestion/decisions/', 'gestion/cambios/specs/', 'ESTADO.md', '.faro.json'); ruta() las traduce al layout del
// repo. NUNCA se compone `${dir('gestion')}/algo`: en 'en' cada subcarpeta de gestion vive en un sitio distinto.
// scripts/ es del producto y se queda en la raiz.
'use strict';
const fs = require('fs');
const path = require('path');

const BASE = 'faro';

// legado -> faro: lo que se mueve de la raiz a faro/ (#293). Orden = orden del plan.
const MIGRACION = [
  ['gestion', `${BASE}/gestion`],
  ['fuentes', `${BASE}/fuentes`],
  ['documentos', `${BASE}/documentos`],
  ['flujos', `${BASE}/flujos`],
  ['borrador', `${BASE}/borrador`],
  ['notebooks', `${BASE}/notebooks`],
  ['ESTADO.md', `${BASE}/ESTADO.md`],
  ['INICIATIVA.md', `${BASE}/ESTADO.md`],
  ['.faro.json', `${BASE}/config.json`],
];

// Ruta logica (taxonomia antigua, sin faro/) -> ruta en el layout 'en' (relativa a faro/; '' = faro/ mismo).
// La MAS LARGA PRIMERO: se aplica la primera que encaje. Lo que quede en gestion/ sin entrada propia va a governance/.
const EN = [
  ['gestion/cambios/specs', 'specs'],
  ['gestion/cambios/changes', 'changes'],
  ['gestion/cambios', ''],
  ['gestion/tareas', 'tasks'],
  ['gestion/decisions', 'decisions'],
  ['gestion/aprendizajes', 'learnings'],
  ['gestion/requisitos.md', 'governance/requirements.md'],
  ['gestion/risks.md', 'governance/risks.md'],
  ['gestion/kpis.md', 'governance/kpis.md'],
  ['gestion/compliance', 'governance/compliance'],
  ['gestion/reporting/informes', 'reports'],
  ['gestion/reporting/presentaciones', 'presentations'],
  ['gestion/reporting', 'reports'],
  ['gestion/resumen.json', 'summary.json'],
  ['gestion/monorepo-plan.json', 'config/monorepo-plan.json'],
  ['gestion/historico', 'reports/historico'],
  ['gestion', 'governance'],
  ['documentos', 'docs'],
  ['fuentes', 'sources'],
  ['flujos', 'flows'],
  ['borrador', 'scratch'],
  ['notebooks', 'notebooks'],
  ['ESTADO.md', 'STATUS.md'],
  ['INICIATIVA.md', 'STATUS.md'],
  ['.faro.json', 'config.json'],
];

const existe = (root, rel) => { try { return fs.existsSync(path.join(root, rel)); } catch { return false; } };

/** Ruta logica -> ruta del layout 'en' (con faro/ delante), o null si no es de FARO. */
function aEn(r) {
  for (const [de, a] of EN) {
    if (r === de || r.startsWith(`${de}/`)) {
      const resto = r.slice(de.length).replace(/^\//, '');
      return [BASE, a, resto].filter(Boolean).join('/') + (r.endsWith('/') && !resto ? '/' : '');
    }
  }
  return null;
}

/** Inversa de aEn: ruta del layout 'en' SIN faro/ delante -> ruta logica. Varias logicas van al mismo sitio
 *  (reports/ = informes y reporting; STATUS.md = ESTADO e INICIATIVA): gana la primera de EN. */
function deEn(r) {
  const cands = EN.filter(([, a]) => a && (r === a || r.startsWith(`${a}/`))).sort((x, y) => y[1].length - x[1].length);
  if (cands.length) { const [de, a] = cands[0]; return de + r.slice(a.length); }
  if (r === 'specs' || r.startsWith('specs/') || r === 'changes' || r.startsWith('changes/')) return `gestion/cambios/${r}`;
  return null;
}

// Marcas de cada layout bajo faro/. config.json esta en los dos: no decide.
const MARCAS_EN = ['STATUS.md', 'specs', 'changes', 'tasks', 'decisions', 'governance'];
const MARCAS_FARO = ['ESTADO.md', 'gestion'];

/** 'en' (vigente), 'faro' (taxonomia antigua bajo faro/) o 'legado' (en la raiz). Un repo sin nada nace 'en'. */
function detectarLayout(root) {
  if (MARCAS_FARO.some((f) => existe(root, `${BASE}/${f}`))) return 'faro';
  if (MARCAS_EN.some((f) => existe(root, `${BASE}/${f}`)) || existe(root, `${BASE}/config.json`)) return 'en';
  if (['ESTADO.md', 'INICIATIVA.md', '.faro.json', 'gestion'].some((f) => existe(root, f))) return 'legado';
  return 'en';
}

function paths(ROOT) {
  const root = ROOT || process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const layout = detectarLayout(root);
  const legado = layout === 'legado';
  const ingles = layout === 'en';

  // Ruta LOGICA (la del layout antiguo, como la escriben faro-schema.json y los textos: 'gestion/decisions/',
  // 'documentos/plantillas/x.md', 'ESTADO.md', '.faro.json') -> ruta FISICA segun el layout de este repo.
  // Lo que no es de FARO (src/, scripts/, apps/...) se devuelve tal cual. En 'en' tambien acepta la ruta del
  // layout 'faro' ('faro/gestion/x'), por si llega de un texto o de un repo a medio migrar.
  const ruta = (rel) => {
    const r = String(rel || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (legado) return r;
    if (r === '.faro.json') return CONFIG;
    if (ingles) {
      const sinBase = r.startsWith(`${BASE}/`) ? r.slice(BASE.length + 1) : null;
      if (sinBase !== null && sinBase !== '.faro.json') { const t = aEn(sinBase); return t || r; }
      return aEn(r) || r;
    }
    if (r === 'ESTADO.md' || r === 'INICIATIVA.md') return ESTADO;
    const seg = r.split('/')[0];
    return MIGRACION.some(([de]) => de === seg) ? `${BASE}/${r}` : r;
  };

  // ESTADO del trabajo. En el layout antiguo, el legado INICIATIVA.md manda si es el unico que existe.
  const ESTADO = legado
    ? (existe(root, 'INICIATIVA.md') && !existe(root, 'ESTADO.md') ? 'INICIATIVA.md' : 'ESTADO.md')
    : ingles ? `${BASE}/STATUS.md` : `${BASE}/ESTADO.md`;
  // Configuracion del repo (NO confundir con ~/.faro.json, el almacen de credenciales del usuario).
  // Migracion a medias (faro/ ya existe pero la config sigue en .faro.json): se sigue leyendo .faro.json, nunca
  // se ignora en silencio. Misma regla que lib/tdd.js y cli/bin/lib/layout.mjs.
  const CONFIG = legado || (!existe(root, `${BASE}/config.json`) && existe(root, '.faro.json')) ? '.faro.json' : `${BASE}/config.json`;

  // Base UNICA del flujo spec-driven: aqui cuelgan specs/ y changes/.
  const specBase = ruta('gestion/cambios').replace(/\/$/, '');

  // area logica -> carpeta fisica segun el layout.
  const AREAS = {
    documentos: ruta('documentos'),  // documentacion controlada (doc_id)
    fuentes: ruta('fuentes'),        // material de partida (source material / insumos)
    gestion: ruta('gestion'),        // registros del proyecto ('en': governance/). Sus subcarpetas: ruta('gestion/x')
    cambios: specBase,               // flujo spec-driven (specs + changes)
    flujos: ruta('flujos'),          // exports tecnicos ejecutables (n8n)
    borrador: ruta('borrador'),      // scratch desechable
    notebooks: ruta('notebooks'),    // capa tecnica: notebooks Jupyter (estandar Cookiecutter Data Science)
    scripts: 'scripts',              // utilidades del repo: del producto, siempre en la raiz
    // SUBRUTAS de gestion. Fuente UNICA: evita literales 'gestion/...' sueltos.
    reporting: ruta('gestion/reporting'),
    informes: ruta('gestion/reporting/informes'),
    presentaciones: ruta('gestion/reporting/presentaciones'),
    decisiones: ruta('gestion/decisions'),
    tareas: ruta('gestion/tareas'),
    aprendizajes: ruta('gestion/aprendizajes'),
  };

  const dir = (area) => (Object.prototype.hasOwnProperty.call(AREAS, area) ? AREAS[area] : area);
  // Inversa de ruta(): ruta FISICA de este repo -> ruta LOGICA. Para mover ficheros entre repos con layouts distintos.
  const logica = (rel) => {
    const r = String(rel || '').replace(/\\/g, '/').replace(/^\.\//, '');
    if (legado || !r.startsWith(`${BASE}/`)) return r;
    const sin = r.slice(BASE.length + 1);
    if (sin === 'config.json') return '.faro.json';
    if (!ingles) return sin;
    return deEn(sin) || r;
  };
  // Todo lo que en el layout antiguo colgaba de gestion/, para recorrerlo entero; sin repetir lo que ya esta dentro de otra.
  const GESTION_DIRS = [...new Set([AREAS.gestion, AREAS.decisiones, ruta('gestion/brainstorming'), AREAS.informes,
    AREAS.presentaciones, AREAS.aprendizajes, `${specBase}/specs`, `${specBase}/changes`])]
    .filter((d, i, a) => !a.some((o) => o !== d && d.startsWith(`${o}/`)));
  const abs = (rel) => path.join(root, rel);
  return { AREAS, GESTION_DIRS, dir, abs, ruta, logica, specBase, ESTADO, CONFIG, layout, legado, BASE, root };
}

module.exports = paths;
module.exports.BASE = BASE;
module.exports.MIGRACION = MIGRACION;
module.exports.EN = EN;
module.exports.aEn = aEn;
module.exports.detectarLayout = detectarLayout;
