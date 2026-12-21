'use strict';
// lib/conflictos.js — CONFLICTOS DE FUSION: prevenirlos, resolverlos bien y no pagarlos en el CI.
//
// Puro (sin git ni red): recibe hechos y devuelve decisiones y textos. Lo usan 'pr crear'/'pr listo'
// (al dia con la principal), 'harness.js conflictos' (focos y ajustes de la forja) y 'harness.js ci'.
//
// Por que asi (patron de la industria, contrastado):
//   - Tren de fusion (GitLab Premium/Ultimate, «merged results pipelines» + «merge trains») o cola de
//     fusion (GitHub, evento merge_group): la forja prueba cada peticion SOBRE las anteriores y fusiona
//     en orden. Con eso, ir por detras de la principal sin conflictos NO obliga a rebasar: el tren prueba
//     el resultado combinado. Sin tren, lo validado en local debe ser lo que se fusiona: rebase.
//   - Sin plan para el tren: metodo «merge commit» (no exige rama al dia, a diferencia de fast-forward)
//     + «merged results pipelines» (Free) para que el pipeline del MR pruebe la fusion.
//   - Los ficheros GENERADOS no se resuelven a mano: se regeneran (lockfile -> install; migraciones
//     drizzle -> descartar la propia, rebasar, regenerar y 'drizzle-kit check'; ESTADO.md -> la forja).
//   - git rerere recuerda como resolviste un conflicto y lo reaplica en el siguiente rebase.
//   - 'merge=union' en .gitattributes NO vale para JSON ni ficheros estructurados: orden arbitrario y,
//     al rebasar, resucita lineas borradas. Para lineas sueltas (CHANGELOG) mejor fragmentos.

const MOTIVO = 'el tren de fusion prueba el resultado combinado con la principal';

// alDia({detras, conflictos, soportado, tren, publicada}) -> { accion, motivo }
//   accion: 'al-dia' | 'tren' (sigue sin rebasar) | 'rebase' (limpio, lo hace el harness)
//           | 'proponer' (limpio, pero la rama ya esta publicada: reescribirla es decision de la persona)
//           | 'conflictos' | 'sin-saber' (git sin merge-tree: no se puede saber en seco)
function alDia({ detras = 0, conflictos = [], soportado = true, tren = false, publicada = false } = {}) {
  if (!detras) return { accion: 'al-dia' };
  if (soportado && conflictos.length) return { accion: 'conflictos' };
  if (!soportado) return { accion: 'sin-saber' };
  if (tren) return { accion: 'tren', motivo: MOTIVO };
  return publicada ? { accion: 'proponer' } : { accion: 'rebase' };
}

// --- Recetas por fichero -----------------------------------------------------------------------------
const RECETAS = [
  { re: /(^|\/)pnpm-lock\.yaml$/, tipo: 'lockfile', pasos: ['git checkout --theirs pnpm-lock.yaml  (o deja los marcadores: pnpm los entiende)', 'pnpm install  (regenera y resuelve el lockfile)', 'git add pnpm-lock.yaml'] },
  { re: /(^|\/)package-lock\.json$/, tipo: 'lockfile', pasos: ['git checkout --theirs package-lock.json', 'npm install  (npm >= 7 resuelve los marcadores y regenera)', 'git add package-lock.json'] },
  { re: /(^|\/)yarn\.lock$/, tipo: 'lockfile', pasos: ['git checkout --theirs yarn.lock', 'yarn install', 'git add yarn.lock'] },
  { re: /(^|\/)bun\.lockb?$/, tipo: 'lockfile', pasos: ['git checkout --theirs <bun.lock>', 'bun install', 'git add <bun.lock>'] },
  { re: /(^|\/)(drizzle|migrations)\/.*(_journal\.json|_snapshot\.json|\.sql)$/, tipo: 'migracion-drizzle', pasos: ['NO lo resuelvas a mano: descarta TU migracion (borra tu .sql, su snapshot y tu entrada del _journal.json)', 'Quedate con lo de la principal: git checkout --theirs <ficheros de migraciones>', 'Termina el rebase y REGENERA la tuya sobre la principal: drizzle-kit generate', 'Comprueba que no chocan con las de otras ramas: drizzle-kit check'] },
  { re: /(^|\/)(prisma\/migrations)\//, tipo: 'migracion-prisma', pasos: ['Descarta tu migracion, quedate con las de la principal y regenera: prisma migrate dev'] },
  { re: /(^|\/)(faro\/)?ESTADO\.md$/i, tipo: 'estado', pasos: ['Es una vista generada desde la forja: git checkout --theirs ESTADO.md', 'Regenera: node .claude/hooks/harness.js estado-forja --escribir'] },
  { re: /(^|\/)CHANGELOG\.md$/i, tipo: 'changelog', pasos: ['Conserva las DOS entradas (la tuya y la de la principal), cada una en su version', 'A medio plazo: fragmentos por PR (changesets/towncrier) y el CHANGELOG lo compone la release'] },
  { re: /(^|\/)(locales?|i18n|lang|translations?)\/.*\.json$/i, tipo: 'i18n', pasos: ['Une las claves de ambos lados (es JSON: nada de merge=union)', 'Valida que sigue siendo JSON: node -e "JSON.parse(require(\'fs\').readFileSync(\'<fichero>\',\'utf8\'))"'] },
  { re: /(^|\/)index\.(ts|tsx|js|mjs)$/, tipo: 'barrel', pasos: ['Conserva las exportaciones de ambos lados (suele ser añadir lineas)', 'Typecheck: confirma que no hay exportaciones duplicadas'] },
];

// receta(fichero) -> { tipo, pasos } | null
function receta(fichero) {
  const f = String(fichero || '').replace(/\\/g, '/');
  const r = RECETAS.find((x) => x.re.test(f));
  return r ? { tipo: r.tipo, pasos: r.pasos.slice() } : null;
}

// lineasConflicto(ficheros, {base, publicada}) -> lineas para la persona: como resolver, fichero a fichero.
function lineasConflicto(ficheros, { base = 'main', publicada = false } = {}) {
  const out = [`  Resuelvelo en local (gratis), no en el CI: git rebase origin/${base}`];
  const vistos = new Set();
  for (const f of ficheros) {
    const r = receta(f);
    if (!r) continue;
    if (vistos.has(r.tipo)) { out.push(`   · ${f}: misma receta que arriba (${r.tipo}).`); continue; }
    vistos.add(r.tipo);
    out.push(`   · ${f} (${r.tipo}, generado o de solo-añadir):`);
    for (const p of r.pasos) out.push(`       - ${p}`);
  }
  out.push('   · El resto: resuelvelo a mano; luego git add <fichero> && git rebase --continue (rerere recordara la resolucion).');
  out.push(publicada ? '  Despues sube SIN pisar trabajo ajeno: git push --force-with-lease   y repite.' : '  Y repite.');
  return out;
}

// --- Focos de conflicto ----------------------------------------------------------------------------
// Salida de: git log --first-parent -m --name-only --format=@@%H --since=<N>.days origin/<principal>
// Cada bloque es una integracion en la principal (con merge commits, -m da el diff contra el primer
// padre = lo que trajo el MR; con squash, cada commit ya es un MR).
function contarToques(salida) {
  const n = new Map(); let integraciones = 0; let actual = null;
  for (const l of String(salida || '').split(/\r?\n/)) {
    if (l.startsWith('@@')) { integraciones++; actual = new Set(); continue; }
    const f = l.trim();
    if (!f || !actual || actual.has(f)) continue;
    actual.add(f);
    n.set(f, (n.get(f) || 0) + 1);
  }
  return { integraciones, toques: n };
}

const SUGERENCIA = {
  lockfile: 'Inevitable, pero se regenera: no lo resuelvas a mano (receta lockfile). Agrupa las subidas de dependencias (Renovate/Dependabot por grupos y horario).',
  'migracion-drizzle': 'El _journal.json compartido choca en cada migracion: drizzle-kit v1 guarda cada migracion en su carpeta sin journal. Mientras, receta: descartar la tuya, rebasar, regenerar y drizzle-kit check.',
  'migracion-prisma': 'Una migracion por PR y regenerar tras rebasar.',
  estado: 'Vista generada: fuera de las peticiones (flujo.estado_en_pr: false, el defecto) y se regenera desde la forja.',
  changelog: 'Fragmentos por PR (changesets/towncrier): cada PR añade su fichero y la release compone el CHANGELOG.',
  i18n: 'Parte el JSON por namespace (i18next: un fichero por pantalla o dominio): dos PR de pantallas distintas ya no tocan el mismo fichero.',
  barrel: 'Barril de solo-añadir que tocan casi todos los PR: exporta por subrutas (package.json "exports": "./x": "./src/x/index.ts") o importa del modulo directo. (Inferencia de los datos del repo, no una norma de la industria.)',
};

// focos(salida, {min, top}) -> { integraciones, focos: [{fichero, toques, pct, tipo, sugerencia}] }
function focos(salida, { min = 0.1, top = 12 } = {}) {
  const { integraciones, toques } = contarToques(salida);
  if (!integraciones) return { integraciones, focos: [] };
  const lista = [...toques.entries()]
    .map(([fichero, t]) => { const r = receta(fichero); return { fichero, toques: t, pct: t / integraciones, tipo: r ? r.tipo : null }; })
    .filter((x) => x.toques >= 3 && x.pct >= min)
    .sort((a, b) => b.toques - a.toques || a.fichero.localeCompare(b.fichero))
    .slice(0, top)
    .map((x) => ({ ...x, sugerencia: x.tipo ? SUGERENCIA[x.tipo] : 'Fichero caliente: si es de solo-añadir (registro, lista, rutas), partelo para que cada PR toque el suyo.' }));
  return { integraciones, focos: lista };
}

// --- Ajustes de integracion de la forja ------------------------------------------------------------
// ajustes: { forja, metodo ('merge'|'rebase_merge'|'ff'|'squash'...), resultadosFusion (bool|null),
//            tren (bool|null), privado (bool|null), org (bool|null) }
function consejosIntegracion(a = {}) {
  const out = [];
  if (a.forja === 'gitlab') {
    if (a.tren) out.push({ ok: true, texto: 'Tren de fusion ACTIVO: cada MR se prueba sobre los anteriores. Encola con auto-merge (lo hace \'pr crear\'); ir por detras sin conflictos no obliga a rebasar.' });
    else if (a.tren === false && a.resultadosFusion) out.push({ ok: false, texto: 'Hay «merged results pipelines» pero no tren: activa «Merge trains» (Settings > Merge requests, Premium/Ultimate) para que dos MR verdes por separado no rompan main juntos.' });
    if (a.resultadosFusion === false) out.push({ ok: false, texto: 'Activa «Merged results pipelines» (Settings > Merge requests; Free): el pipeline del MR prueba la fusion con la principal actual. Es requisito del tren.' });
    if (!a.tren && /^(ff|rebase_merge)$/.test(String(a.metodo || ''))) out.push({ ok: false, texto: `Metodo de fusion '${a.metodo === 'ff' ? 'fast-forward' : 'merge commit con historia semi-lineal'}' sin tren: OBLIGA a rebasar cada MR cada vez que entra otro (el ciclo rebase-revalidar). Sin plan para el tren, usa «Merge commit» (no exige estar al dia) + merged results pipelines.` });
  } else if (a.forja === 'github') {
    const disponible = a.privado === false ? a.org !== false : null;
    out.push({ ok: null, texto: `Cola de fusion (merge queue): ${disponible === true ? 'disponible en este repo (publico de organizacion)' : 'solo repos publicos de organizacion o privados con Enterprise Cloud'}. Activala en la proteccion de la rama («Require merge queue») y haz que el CI corra tambien con 'merge_group'.` });
  }
  return out;
}

// --- Revision del CI pensando en el tren y la cache remota ----------------------------------------
// ciTexto: contenido de .gitlab-ci.yml o de los workflows de GitHub. turbo: el repo usa Turborepo.
function revisarCiIntegracion(ciTexto, { forja, turbo = false, tren = null } = {}) {
  const t = String(ciTexto || '');
  const out = [];
  if (forja === 'gitlab') {
    if (t && !/merge_request_event/.test(t)) out.push('.gitlab-ci.yml no corre en merge_request_event: los merged results pipelines y el tren no lanzan nada (workflow:rules con $CI_PIPELINE_SOURCE == "merge_request_event").');
    // Atajos por etiqueta (saltar tests) dentro del tren: el tren existe para probar el resultado combinado.
    if (/CI_MERGE_REQUEST_LABELS/.test(t) && !/merge_train/.test(t)) out.push('El CI salta pasos por etiqueta del MR ($CI_MERGE_REQUEST_LABELS) y no distingue el pipeline del tren: con tren, ese atajo deja entrar en main un resultado combinado sin tests. Aplica el atajo solo si [ "$CI_MERGE_REQUEST_EVENT_TYPE" != "merge_train" ].');
    // Con tren, el CI de los MR ya prueba la fusion; un pipeline extra de rama por cada push es gasto doble.
    if (tren && t && !/CI_OPEN_MERGE_REQUESTS/.test(t) && /CI_COMMIT_BRANCH/.test(t)) out.push('Con tren, evita el pipeline de rama cuando hay MR abierto (workflow:rules: if: $CI_COMMIT_BRANCH && $CI_OPEN_MERGE_REQUESTS -> when: never): el del MR y el del tren ya lo cubren.');
  }
  if (forja === 'github' && t && /pull_request/.test(t) && !/merge_group/.test(t)) out.push('Si activas la cola de fusion, el workflow debe escuchar tambien \'merge_group\' (on: merge_group): sin eso el check requerido nunca llega y la cola se atasca.');
  if (turbo && !/TURBO_(API|TOKEN|REMOTE_CACHE)/.test(t)) out.push('Turborepo sin cache remota: comparte la cache entre pipelines (servidor propio o Vercel) FIRMADA con TURBO_REMOTE_CACHE_SIGNATURE_KEY; que SOLO main escriba y los MR lean (token de solo lectura), para que un MR no envenene lo que reutiliza main.');
  return out;
}

module.exports = { alDia, receta, lineasConflicto, contarToques, focos, consejosIntegracion, revisarCiIntegracion, RECETAS, SUGERENCIA };
