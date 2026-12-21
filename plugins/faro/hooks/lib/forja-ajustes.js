// lib/forja-ajustes.js — AJUSTES RECOMENDADOS DE LA FORJA (#131): 'harness.js forja ajustes [--aplicar]'.
//
// El flujo de FARO (validar en local, auto-merge, tren o cola de fusion, ramas borradas al integrar) depende
// de ajustes del repo que solo cambia quien lo administra. Este comando:
//   1. LEE los ajustes del repo (GitHub o GitLab; basta ser miembro) y los compara con los recomendados.
//   2. Con --aplicar, cambia por API los que faltan (hace falta admin en GitHub, Maintainer en GitLab) y los
//      RELEE: la forja a veces acepta el cambio y no lo guarda (plan, version).
//   3. Si no hay permiso, no falla: dice que pedirle al admin del repo y por que, y deja el mensaje preparado.
//
// Nunca toca la proteccion de main, los rulesets ni los bypass: eso es decision de la persona.
'use strict';

// Cada ajuste: clave de la API, valor recomendado, por que (para el mensaje al admin) y donde esta en la web.
// cuando(ctx): solo se recomienda si tiene sentido en este repo (p. ej. exigir pipeline sin pipeline bloquea todo).
const GITHUB = [
  { key: 'allow_auto_merge', want: true, title: 'Permitir auto-merge', where: 'Settings > General > Pull Requests > Allow auto-merge',
    why: "'pr crear' activa el auto-merge: la peticion entra sola cuando el CI pasa, sin que nadie este mirando." },
  { key: 'allow_update_branch', want: true, title: 'Sugerir actualizar la rama', where: 'Settings > General > Pull Requests > Always suggest updating pull request branches',
    why: 'Con la rama por detras de main, la peticion ofrece ponerla al dia con un boton (o la API), sin rebase a mano.' },
  { key: 'delete_branch_on_merge', want: true, title: 'Borrar la rama al integrar', where: 'Settings > General > Pull Requests > Automatically delete head branches',
    why: 'Las ramas integradas desaparecen solas y las peticiones apiladas se reapuntan a main.' },
  { key: 'allow_squash_merge', want: true, title: 'Permitir squash', where: 'Settings > General > Pull Requests > Allow squash merging',
    why: 'FARO integra con squash: el titulo de la peticion es el commit que entra en main y decide la version.' },
  { key: 'can_approve_pull_request_reviews', want: true, title: 'Actions puede abrir PR (release)', where: 'Settings > Actions > General > Workflow permissions > Allow GitHub Actions to create and approve pull requests',
    why: "Con Changesets, el CI abre solo el PR de release ('changeset version': sube versiones y escribe el CHANGELOG). Sin este permiso, ese paso falla. OJO: el mismo interruptor deja a Actions APROBAR PR; si la rama exige revisiones, exige tambien CODEOWNERS o usa un token de GitHub App para el release en vez de activarlo.",
    cuando: (c) => c.changesets, api: 'workflow', optIn: '--permitir-pr-de-actions' },
];
const GITLAB = [
  { key: 'only_allow_merge_if_pipeline_succeeds', want: true, title: 'Exigir pipeline en verde', where: 'Settings > Merge requests > Merge checks > Pipelines must succeed',
    why: 'Sin esto, una MR con el pipeline en rojo se puede fusionar.', cuando: (c) => c.tieneCi },
  { key: 'remove_source_branch_after_merge', want: true, title: 'Borrar la rama al fusionar', where: 'Settings > Merge requests > Enable "Delete source branch" option by default',
    why: 'Las ramas integradas desaparecen solas.' },
  { key: 'merge_pipelines_enabled', want: true, title: 'Pipelines de resultado combinado', where: 'Settings > Merge requests > Merge options > Enable merged results pipelines',
    why: 'El pipeline prueba la rama YA combinada con main: lo que pasa es lo que entra.', cuando: (c) => c.tieneCi },
  { key: 'merge_trains_enabled', want: true, title: 'Trenes de fusion', where: 'Settings > Merge requests > Merge options > Enable merge trains',
    why: 'Las MR se encolan y cada una se prueba sobre las de delante: ninguna rompe main al entrar y nadie rebasa a mano.', cuando: (c) => c.tieneCi },
  { key: 'squash_option', want: 'default_on', acepta: ['default_on', 'always'], title: 'Squash activado por defecto', where: 'Settings > Merge requests > Squash commits when merging > Encourage',
    why: 'FARO integra con squash: el titulo de la MR es el commit que entra en main y decide la version.' },
];

const RECOMENDADOS = { github: GITHUB, gitlab: GITLAB };

/** Compara los ajustes leidos con los recomendados. -> [{key,title,where,why,actual,want,ok,unknown}] */
function comparar(forja, actual, ctx = {}) {
  const lista = (RECOMENDADOS[forja] || []).filter((r) => !r.cuando || r.cuando(ctx));
  return lista.map((r) => {
    const v = actual ? actual[r.key] : undefined;
    const unknown = v === undefined || v === null;
    const ok = !unknown && (r.acepta ? r.acepta.includes(v) : v === r.want);
    const fila = { key: r.key, title: r.title, where: r.where, why: r.why, actual: unknown ? null : v, want: r.want, ok, unknown };
    if (r.optIn && !(ctx.optIn || []).includes(r.optIn)) fila.optIn = r.optIn;   // amplia permisos: solo si se pide
    return fila;
  });
}

/** Cuerpo del cambio por API con lo que falta (lo desconocido no se toca: el plan puede no tenerlo; lo que amplia
 *  permisos, tampoco, salvo que se pida con su opcion). */
const cambiosDe = (filas) => Object.fromEntries(filas.filter((f) => !f.ok && !f.unknown && !f.optIn).map((f) => [f.key, f.want]));

/** Mensaje listo para el admin del repo: que activar, donde y por que. */
function mensajeAdmin({ forja, repo, filas, url = null }) {
  const pend = filas.filter((f) => !f.ok && !f.unknown);
  if (!pend.length) return '';
  const quien = forja === 'gitlab' ? 'Maintainer u Owner' : 'admin';
  const l = [
    `Hola: para que el flujo de FARO funcione bien en ${repo || 'el repo'}, necesito que alguien con rol ${quien} active estos ajustes${url ? ` (${url})` : ''}:`,
    '',
  ];
  for (const f of pend) l.push(`- ${f.title} — ${f.where}`, `  Por que: ${f.why}`);
  l.push('', 'Tambien puede aplicarlos de una vez con: node .claude/hooks/harness.js forja ajustes --aplicar', 'No cambia la proteccion de main ni da permisos a nadie. Gracias.');
  return l.join('\n');
}

const noPermiso = (status) => status === 401 || status === 403 || status === 404;

/**
 * Orquesta leer -> comparar -> (aplicar -> releer). adaptador = { forja, repo, url, leer(), cambiar(body) }:
 * leer() -> {ok,status,body}; cambiar(body) -> {ok,status,body}. Devuelve {codigo, lineas, mensaje, filas}.
 */
async function ejecutar(adaptador, { aplicar = false, ctx = {} } = {}) {
  const { forja, repo } = adaptador;
  const out = [];
  const r = await adaptador.leer();
  if (r.sinToken) return { codigo: 2, lineas: ['SIN_TOKEN: conectate -> node .claude/hooks/harness.js auth'], filas: [] };
  if (!r.ok || !r.body) return { codigo: 1, lineas: [`No pude leer los ajustes de ${repo} (HTTP ${r.status || '?'})${noPermiso(r.status) ? ': tu token no ve el repo o no tiene permiso de lectura.' : '.'}`], filas: [] };
  let filas = comparar(forja, r.body, ctx);
  const linea = (f) => `  ${f.ok ? '✅' : f.unknown ? '❔' : '✖'} ${f.title.padEnd(34)} ${f.unknown ? '(la forja no lo informa: plan o version)' : `${JSON.stringify(f.actual)}${f.ok ? '' : ` → ${JSON.stringify(f.want)}`}`}`;
  out.push(`Ajustes de ${forja} en ${repo}:`, ...filas.map(linea));
  const cambios = cambiosDe(filas);
  for (const f of filas.filter((x) => !x.ok && !x.unknown && x.optIn)) out.push('', `ⓘ ${f.title}: no se aplica solo porque amplia permisos. ${f.why} Si lo quieres: harness.js forja ajustes --aplicar ${f.optIn}`);
  if (!Object.keys(cambios).length) { out.push('', filas.some((x) => !x.ok && !x.unknown) ? '✅ El resto, como recomienda FARO.' : '✅ Todo como recomienda FARO.'); return { codigo: 0, lineas: out, filas }; }
  if (!aplicar) {
    out.push('', `Faltan ${Object.keys(cambios).length}. Aplicalos con: harness.js forja ajustes --aplicar (hace falta ${forja === 'gitlab' ? 'Maintainer' : 'admin'} del repo).`);
    return { codigo: 0, lineas: out, filas, mensaje: mensajeAdmin({ forja, repo, filas, url: adaptador.url }) };
  }
  const c = await adaptador.cambiar(cambios);
  if (!c.ok) {
    const msg = mensajeAdmin({ forja, repo, filas, url: adaptador.url });
    out.push('', noPermiso(c.status)
      ? `⚠ No tienes permiso para cambiarlos (HTTP ${c.status}). Para esto es necesario que el admin del repo los active. Mensaje preparado para enviarle:`
      : `⚠ La forja no acepto el cambio (HTTP ${c.status || '?'}${c.body && c.body.message ? `: ${String(JSON.stringify(c.body.message)).slice(0, 200)}` : ''}). Si es un tema de permisos, pide al admin del repo que los active. Mensaje preparado:`,
    '', msg);
    return { codigo: 1, lineas: out, filas, mensaje: msg, sinPermiso: noPermiso(c.status) };
  }
  // Se RELEE: GitLab (y GitHub en algunos planes) responde 200 sin guardar un campo que no admite.
  const r2 = await adaptador.leer();
  filas = r2.ok && r2.body ? comparar(forja, r2.body, ctx) : filas;
  const siguen = filas.filter((f) => !f.ok && !f.unknown);
  out.push('', 'Despues de aplicar:', ...filas.map(linea));
  if (siguen.length) {
    const msg = mensajeAdmin({ forja, repo, filas, url: adaptador.url });
    out.push('', `⚠ La forja acepto el cambio pero ${siguen.map((f) => f.title).join(', ')} sigue(n) igual (plan, version o politica de la organizacion). Pideselo al admin:`, '', msg);
    return { codigo: 1, lineas: out, filas, mensaje: msg };
  }
  out.push('', '✅ Ajustes aplicados.');
  return { codigo: 0, lineas: out, filas };
}

/** Adaptadores sobre las APIs que ya usa el harness (mismo token). */
// Los permisos de Actions viven en otro endpoint (actions/permissions/workflow): se leen y cambian aparte y se
// mezclan con los del repo, para que el resto del flujo vea un solo objeto de ajustes.
const CLAVES_WORKFLOW = new Set(GITHUB.filter((r) => r.api === 'workflow').map((r) => r.key));
function adaptadorGithub({ ghApi, ghRepo }) {
  const R = ghRepo && ghRepo(); if (!R) return null;
  const p = `repos/${R.org}/${R.repo}`;
  const pw = `${p}/actions/permissions/workflow`;
  const leer = async () => {
    const r = await ghApi(p);
    if (!r || !r.ok || !r.body) return r;
    let w = null; try { w = await ghApi(pw); } catch { w = null; }
    return { ...r, body: { ...r.body, ...(w && w.ok && w.body ? w.body : {}) } };
  };
  const cambiar = async (body) => {
    const repo = {}; const wf = {};
    for (const [k, v] of Object.entries(body)) (CLAVES_WORKFLOW.has(k) ? wf : repo)[k] = v;
    let r = { ok: true, status: 200, body: null };
    if (Object.keys(repo).length) r = await ghApi(p, { method: 'PATCH', body: repo });
    if (r.ok && Object.keys(wf).length) r = await ghApi(pw, { method: 'PUT', body: wf });
    return r;
  };
  return { forja: 'github', repo: `${R.org}/${R.repo}`, url: `https://github.com/${R.org}/${R.repo}/settings`, leer, cambiar };
}
function adaptadorGitlab({ api, ruta, host = 'gitlab.com' }) {
  if (!api || !ruta) return null;
  const p = `projects/${encodeURIComponent(ruta)}`;
  return { forja: 'gitlab', repo: ruta, url: `https://${host}/${ruta}/-/settings/merge_requests`, leer: () => api(p), cambiar: (body) => api(p, { method: 'PUT', body }) };
}

module.exports = { RECOMENDADOS, comparar, cambiosDe, mensajeAdmin, ejecutar, adaptadorGithub, adaptadorGitlab, noPermiso };
