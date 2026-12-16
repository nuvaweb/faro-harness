// layout.mjs — dónde vive lo de FARO en un repo (#293, #42). ESPEJO de plugins/faro/hooks/lib/paths.js
// (el wizard es otro paquete npm y no puede importar el motor): si cambia la tabla o la detección allí, cambia aquí.
//
// Layout 'en' (el vigente, #42): plano y en inglés bajo faro/ — specs/, changes/, tasks/, decisions/, governance/,
// learnings/, docs/, reports/, presentations/, sources/, flows/, scratch/, notebooks/, STATUS.md y config.json.
// Un repo sin nada de FARO nace así. Layout 'faro' (#293): faro/ con la taxonomía antigua (faro/gestion/...,
// faro/ESTADO.md). Layout 'legado': lo anterior a 2.0, todo en la raíz. Los dos antiguos se siguen leyendo hasta
// que el repo se migra (`harness.js migrar-layout`). En la raíz quedan CLAUDE.md, .claude/, README.md y scripts/.
import fs from 'node:fs';
import path from 'node:path';

const BASE = 'faro';
// Carpetas de primer nivel del layout antiguo (las que cuelgan de faro/ en 'faro' y de la raíz en 'legado').
const AREAS = ['gestion', 'fuentes', 'documentos', 'flujos', 'borrador', 'notebooks'];

// Ruta lógica (taxonomía antigua) -> ruta bajo faro/ en el layout 'en'. La más larga primero. = EN de paths.js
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

const existe = (destino, rel) => { try { return fs.existsSync(path.join(destino, rel)); } catch { return false; } };

/** Ruta lógica -> ruta del layout 'en' (con faro/ delante), o null si no es de FARO. */
function aEn(r) {
  for (const [de, a] of EN) {
    if (r === de || r.startsWith(`${de}/`)) {
      const resto = r.slice(de.length).replace(/^\//, '');
      return [BASE, a, resto].filter(Boolean).join('/') + (r.endsWith('/') && !resto ? '/' : '');
    }
  }
  return null;
}

const MARCAS_EN = ['STATUS.md', 'specs', 'changes', 'tasks', 'decisions', 'governance'];
const MARCAS_FARO = ['ESTADO.md', 'gestion'];

function detectarLayout(destino) {
  if (MARCAS_FARO.some((f) => existe(destino, `${BASE}/${f}`))) return 'faro';
  if (MARCAS_EN.some((f) => existe(destino, `${BASE}/${f}`)) || existe(destino, `${BASE}/config.json`)) return 'en';
  if (['ESTADO.md', 'INICIATIVA.md', '.faro.json', 'gestion'].some((f) => existe(destino, f))) return 'legado';
  return 'en';
}

/** Ruta lógica (la del layout antiguo: 'gestion/x', 'ESTADO.md', '.faro.json') -> ruta física en ese repo. */
function rutaFaro(destino, rel) {
  const r = String(rel || '').replace(/\\/g, '/').replace(/^\.\//, '');
  const layout = detectarLayout(destino);
  if (layout === 'legado') return r;
  // migración a medias: si la config sigue en .faro.json, se lee ahí (misma regla que el motor, lib/paths.js)
  if (r === '.faro.json') return !existe(destino, `${BASE}/config.json`) && existe(destino, '.faro.json') ? '.faro.json' : `${BASE}/config.json`;
  if (layout === 'en') return aEn(r) || r;
  if (r === 'ESTADO.md' || r === 'INICIATIVA.md') return `${BASE}/ESTADO.md`;
  return AREAS.includes(r.split('/')[0]) ? `${BASE}/${r}` : r;
}

/** Fichero de configuración del repo (NO ~/.faro.json, que es el almacén de credenciales del usuario). */
const rutaConfig = (destino) => rutaFaro(destino, '.faro.json');

export { BASE, AREAS, EN, aEn, detectarLayout, rutaFaro, rutaConfig };
