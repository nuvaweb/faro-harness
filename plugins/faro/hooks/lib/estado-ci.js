// lib/estado-ci.js — DOMINIO PURO (#289): de lo que la forja dice del CI de un PR/MR a un estado comun.
//   verde      todo lo que corrio paso
//   rojo       algo fallo por el codigo (manda sobre lo pendiente: ya se sabe que no entra)
//   pendiente  algo en cola o en curso
//   sin-ci     no hay nada configurado que haya corrido
//   sin-cuota  fallo porque la forja no tiene minutos o credito: NO es un fallo del codigo
// Sin E/S: los adaptadores (github-contrato.js, forge-gitlab-proyecto.js) traen los datos.
'use strict';

const ESTADOS = Object.freeze(['verde', 'rojo', 'pendiente', 'sin-ci', 'sin-cuota']);

// GitHub no documenta un conclusion propio para "sin minutos": el job falla sin arrancar y la causa va
// en la anotacion del check-run ("The job was not started because ..."). Si GitHub cambiara el texto,
// el fallo se veria como rojo con la anotacion a la vista: nunca se oculta un fallo.
const RE_FACTURACION = /job was not started because|spending limit|billing|payments have failed|budget is preventing|account is locked|minutes quota|compute minutes|no more ci minutes/i;
const FALLO_GH = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale']);

// MOTIVO (#pipeline): ademas del estado, POR QUE esta asi, en una linea que se pueda leer sin abrir la
// forja: en cola (sin runner libre), corriendo, esperando aprobacion de un entorno, jobs manuales...
// 'pendiente' a secas no deja decidir si esperar, lanzar algo o seguir con otra cosa.
const nombres = (xs, max = 4) => { const n = [...new Set(xs.filter(Boolean))]; return n.slice(0, max).join(', ') + (n.length > max ? ` y ${n.length - max} mas` : ''); };
const minutosDesde = (iso, ahora) => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? Math.max(0, Math.round((ahora - t) / 60000)) : null; };
const desde = (min) => (min === null || min === undefined ? '' : ` (lleva ${min} min)`);

// Fases de un check-run de GitHub sin terminar: queued | in_progress | waiting (entorno con aprobacion) |
// requested | pending. 'motivo' junta las que haya, de la mas bloqueante a la menos.
function motivoPendienteGithub(checkRuns = [], statuses = [], ahora = Date.now()) {
  const por = { waiting: [], queued: [], in_progress: [], otros: [] };
  let masAntiguo = null;
  for (const c of checkRuns) {
    if (c.status === 'completed') continue;
    (por[c.status] || por.otros).push(c.name);
    if (c.status === 'queued' || c.status === 'requested' || c.status === 'pending') { const m = minutosDesde(c.started_at || c.created_at, ahora); if (m !== null) masAntiguo = Math.max(masAntiguo || 0, m); }
  }
  const sts = statuses.filter((x) => x.state === 'pending').map((x) => x.context);
  const partes = [];
  if (por.waiting.length) partes.push(`esperando aprobacion de un entorno protegido: ${nombres(por.waiting)}`);
  if (por.queued.length || por.otros.length) partes.push(`en cola, sin runner libre todavia: ${nombres([...por.queued, ...por.otros])}${desde(masAntiguo)}`);
  if (por.in_progress.length) partes.push(`corriendo: ${nombres(por.in_progress)}`);
  if (sts.length) partes.push(`estado externo pendiente: ${nombres(sts)}`);
  return { fase: por.waiting.length ? 'esperando-aprobacion' : (por.queued.length || por.otros.length) ? 'en-cola' : 'corriendo', motivo: partes.join(' · ') || 'en curso' };
}

function normalizarGithub({ checkRuns = [], statuses = [], anotaciones = {}, ahora = Date.now() } = {}) {
  if (!checkRuns.length && !statuses.length) return { estado: 'sin-ci', fallidos: [], motivo: 'ningun check ni estado en el commit: el repo no tiene CI para esta rama, o aun no ha arrancado' };
  const rojos = []; const cuota = []; let pendiente = false;
  for (const c of checkRuns) {
    if (c.status !== 'completed') { pendiente = true; continue; }
    if (!FALLO_GH.has(c.conclusion)) continue;
    const notas = anotaciones[c.id] || [];
    (notas.some((n) => RE_FACTURACION.test(String(n.message || ''))) ? cuota : rojos).push(c.name);
  }
  for (const s of statuses) {
    if (s.state === 'pending') pendiente = true;
    else if (s.state === 'failure' || s.state === 'error') rojos.push(s.context);
  }
  if (rojos.length) return { estado: 'rojo', fallidos: rojos, motivo: `fallo: ${nombres(rojos)}` };
  if (pendiente) return { estado: 'pendiente', fallidos: [], ...motivoPendienteGithub(checkRuns, statuses, ahora) };
  if (cuota.length) return { estado: 'sin-cuota', fallidos: cuota, motivo: 'la forja no tiene minutos de CI (no es un fallo del codigo)' };
  return { estado: 'verde', fallidos: [], motivo: 'todo paso' };
}

// Los check-runs fallidos cuyas anotaciones hay que leer para distinguir cuota de codigo.
const fallidosGithub = (checkRuns = []) => checkRuns.filter((c) => c.status === 'completed' && FALLO_GH.has(c.conclusion));

const EN_CURSO_GL = new Set(['created', 'waiting_for_resource', 'preparing', 'pending', 'running', 'scheduled', 'manual']);

// Pipeline de GitLab sin terminar: el motivo sale de sus JOBS (el estado del pipeline solo dice el peor).
//   pending con runner null      en cola: ningun runner libre (o ninguno con las etiquetas del job)
//   waiting_for_resource         esperando a que se libere un resource_group / entorno
//   manual                       jobs manuales sin lanzar (p. ej. un MR en borrador): nadie los va a correr solo
//   created / scheduled          aun no le toca (etapa anterior sin acabar / programado)
function motivoPendienteGitlab(pipeline, jobs = [], ahora = Date.now()) {
  const de = (st) => jobs.filter((j) => j.status === st);
  const cola = de('pending'); const recurso = de('waiting_for_resource'); const manual = de('manual');
  const corriendo = [...de('running'), ...de('preparing')];
  const espera = cola.reduce((m, j) => { const x = j.queued_duration != null ? Math.round(j.queued_duration / 60) : minutosDesde(j.created_at, ahora); return x === null ? m : Math.max(m || 0, x); }, null);
  const partes = [];
  if (cola.length) partes.push(`en cola, sin runner libre: ${nombres(cola.map((j) => j.name))}${desde(espera)}${cola.some((j) => (j.tag_list || []).length) ? ` · etiquetas pedidas: ${nombres(cola.flatMap((j) => j.tag_list || []))}` : ''}`);
  if (recurso.length) partes.push(`esperando un recurso o entorno ocupado: ${nombres(recurso.map((j) => j.name))}`);
  if (corriendo.length) partes.push(`corriendo: ${nombres(corriendo.map((j) => j.name))}`);
  if (manual.length && !cola.length && !corriendo.length && !recurso.length) partes.push(`jobs manuales sin lanzar: ${nombres(manual.map((j) => j.name))} (nadie los correra solo: lanzalos desde el MR o, si es un borrador, pr listo)`);
  if (!partes.length) partes.push(pipeline.status === 'scheduled' ? 'programado' : pipeline.status === 'created' ? 'creado, sin jobs en marcha todavia' : `en curso (${pipeline.status})`);
  const fase = cola.length ? 'en-cola' : recurso.length ? 'esperando-recurso' : corriendo.length ? 'corriendo' : manual.length || pipeline.status === 'manual' ? 'manual' : 'en-cola';
  return { fase, motivo: partes.join(' · ') };
}

function normalizarGitlab({ pipeline = null, jobsFallidos = [], jobs = [], ahora = Date.now() } = {}) {
  if (!pipeline) return { estado: 'sin-ci', fallidos: [], motivo: 'el MR no tiene pipeline: sin .gitlab-ci.yml para esta rama, reglas que no lo crean, o aun no ha arrancado' };
  if (pipeline.status === 'skipped') return { estado: 'sin-ci', fallidos: [], motivo: 'pipeline saltado: ninguna regla creo jobs para este cambio' };
  if (pipeline.status === 'success') return { estado: 'verde', fallidos: [], motivo: 'todo paso' };
  if (EN_CURSO_GL.has(pipeline.status)) return { estado: 'pendiente', fallidos: [], ...motivoPendienteGitlab(pipeline, jobs, ahora) };
  const fallidos = (jobsFallidos.length ? jobsFallidos : jobs.filter((j) => j.status === 'failed' && !j.allow_failure));
  const nom = fallidos.map((j) => j.name);
  if (fallidos.length && fallidos.every((j) => j.failure_reason === 'ci_quota_exceeded')) return { estado: 'sin-cuota', fallidos: nom, motivo: 'la forja no tiene minutos de CI (no es un fallo del codigo)' };
  if (pipeline.status === 'canceled') return { estado: 'rojo', fallidos: nom, motivo: 'pipeline cancelado (otro mas nuevo lo sustituyo, o alguien lo paro): sube un commit o relanzalo' };
  const razones = [...new Set(fallidos.map((j) => j.failure_reason).filter((r) => r && r !== 'script_failure'))];
  return { estado: 'rojo', fallidos: nom, motivo: `fallo: ${nombres(nom) || pipeline.status}${razones.length ? ` (${razones.join(', ')})` : ''}` };
}

// ---- Por que la peticion NO se fusiona (aparte del CI) -------------------------------------------
// -> { fusionable, codigo, motivo, accion, bypass, autoMerge }
//   bypass: la bloquea una politica de aprobacion que la web del MR puede dejar saltar (pr bypass).
//   accion: 'esperar' (lo resuelve el tiempo/CI) | 'bypass' | 'rebase' | 'conflictos' | 'aprobar' | 'humano'
const GL_FUSION = {
  mergeable: ['esperar', 'fusionable'],
  ci_must_pass: ['esperar', 'el pipeline tiene que pasar antes'],
  ci_still_running: ['esperar', 'el pipeline sigue en marcha'],
  checking: ['esperar', 'GitLab esta calculando si se puede fusionar'],
  unchecked: ['esperar', 'GitLab aun no ha comprobado si se puede fusionar'],
  preparing: ['esperar', 'GitLab esta preparando la peticion'],
  approvals_syncing: ['esperar', 'sincronizando aprobaciones'],
  not_approved: ['aprobar', 'faltan aprobaciones'],
  requested_changes: ['humano', 'un revisor pidio cambios'],
  draft_status: ['humano', 'esta en borrador: pr listo la saca'],
  need_rebase: ['rebase', 'la rama va por detras de la principal: rebase'],
  conflict: ['conflictos', 'tiene conflictos con la principal'],
  discussions_not_resolved: ['humano', 'hay hilos de revision sin resolver'],
  blocked_status: ['humano', 'la bloquea otra peticion (enlace de bloqueo)'],
  merge_request_blocked: ['humano', 'la bloquea otra peticion (enlace de bloqueo)'],
  not_open: ['humano', 'no esta abierta'],
  broken_status: ['rebase', 'la rama no se puede fusionar tal cual (rota respecto a la principal)'],
  jira_association_missing: ['humano', 'el titulo o la descripcion deben citar una incidencia de Jira'],
  title_regex: ['humano', 'el titulo no cumple la expresion que exige el proyecto'],
  security_policy_violations: ['bypass', 'una politica de seguridad o aprobacion la bloquea'],
  security_policy_pipeline_check: ['esperar', 'esperando el pipeline que exige la politica de seguridad'],
  commits_status: ['humano', 'algun commit no cumple las reglas del proyecto'],
  locked_paths: ['humano', 'toca rutas bloqueadas'],
  locked_lfs_files: ['humano', 'toca ficheros LFS bloqueados'],
  external_status_checks: ['esperar', 'faltan comprobaciones externas'],
  merge_time: ['esperar', 'tiene una hora de fusion programada'],
};
// politica: lo que devuelve politicas-mr.bloqueoPorPolitica (o null).
function fusionGitlab(mr, { politica = null } = {}) {
  if (!mr) return { fusionable: false, codigo: '?', motivo: 'no pude leer la peticion', accion: 'humano', bypass: false, autoMerge: false };
  if (mr.state === 'merged') return { fusionable: false, codigo: 'merged', motivo: 'ya esta integrada', accion: 'integrada', bypass: false, autoMerge: false };
  if (mr.state === 'closed') return { fusionable: false, codigo: 'closed', motivo: 'esta cerrada sin integrar', accion: 'humano', bypass: false, autoMerge: false };
  const codigo = mr.detailed_merge_status || mr.merge_status || '?';
  const autoMerge = !!(mr.merge_when_pipeline_succeeds || mr.auto_merge_enabled);
  let [accion, motivo] = GL_FUSION[codigo] || ['humano', `estado de fusion '${codigo}'`];
  const bypass = !!politica;
  if (bypass) { accion = 'bypass'; motivo = `la bloquea una politica de aprobacion: ${politica.politicas.map((p) => `'${p.nombre}' (${p.tipo})`).join(', ') || codigo}`; }
  return { fusionable: codigo === 'mergeable' && !bypass, codigo, motivo, accion, bypass, autoMerge };
}

// GitHub: mergeable_state (no documentado como enum estable, pero estos son los que devuelve).
const GH_FUSION = {
  clean: ['esperar', 'fusionable'],
  has_hooks: ['esperar', 'fusionable (con hooks de pre-recepcion)'],
  unstable: ['esperar', 'fusionable, pero hay checks no obligatorios en rojo o en curso'],
  blocked: ['aprobar', 'la protege una regla de rama: faltan checks obligatorios o aprobaciones'],
  behind: ['rebase', 'la rama va por detras de la principal y la proteccion exige que este al dia'],
  dirty: ['conflictos', 'tiene conflictos con la principal'],
  draft: ['humano', 'esta en borrador: pr listo la saca'],
  unknown: ['esperar', 'GitHub esta calculando si se puede fusionar'],
};
function fusionGithub(pr, { ci = null } = {}) {
  if (!pr) return { fusionable: false, codigo: '?', motivo: 'no pude leer la peticion', accion: 'humano', bypass: false, autoMerge: false };
  if (pr.merged || pr.merged_at) return { fusionable: false, codigo: 'merged', motivo: 'ya esta integrada', accion: 'integrada', bypass: false, autoMerge: false };
  if (pr.state === 'closed') return { fusionable: false, codigo: 'closed', motivo: 'esta cerrada sin integrar', accion: 'humano', bypass: false, autoMerge: false };
  const codigo = pr.draft ? 'draft' : (pr.mergeable_state || 'unknown');
  let [accion, motivo] = GH_FUSION[codigo] || ['humano', `estado de fusion '${codigo}'`];
  // 'blocked' mezcla checks pendientes y aprobaciones: si el CI aun corre, lo que toca es esperar.
  if (codigo === 'blocked' && ci && ci.estado === 'pendiente') { accion = 'esperar'; motivo = 'la protege una regla de rama y el CI obligatorio sigue en marcha'; }
  return { fusionable: ['clean', 'has_hooks', 'unstable'].includes(codigo), codigo, motivo, accion, bypass: false, autoMerge: !!pr.auto_merge };
}

// Siguiente paso, comun: con un bypass disponible se aplica YA (no hace falta esperar al pipeline) y se
// sigue con otra cosa mientras el pipeline va en cola; si solo queda esperar, no se bloquea a nadie.
function siguientePaso({ ci, fusion }) {
  if (fusion && fusion.accion === 'integrada') return 'integrada';
  if (fusion && fusion.accion === 'bypass') return 'bypass';
  if (ci && ci.estado === 'rojo') return 'arreglar';
  if (fusion && ['rebase', 'conflictos'].includes(fusion.accion)) return fusion.accion;
  if (ci && ci.estado === 'pendiente') return 'seguir-mientras';
  if (fusion && fusion.fusionable) return fusion.autoMerge ? 'entra-sola' : 'fusionar';
  return fusion ? fusion.accion : 'esperar';
}

// ---- Decision del ciclo (#289): faro/config.json > validacion = ci | local | ambos (sin clave: local) ----
const MODOS = new Set(['ci', 'local', 'ambos']);
const modoValidacion = (meta) => (meta && MODOS.has(meta.validacion) ? meta.validacion : 'local');
const consultaCi = (modo) => modo === 'ci' || modo === 'ambos';
const lista = (f) => (f && f.length ? ` (${f.join(', ')})` : '');

// ramas: [{rama, estado, fallidos}] con el estado del CI de su PR/MR (null si no se consulto).
// argsLocal: los args de validate local, o una funcion (ramasQueEntran) => args para medirlos solo
// sobre lo que de verdad se integra.
// -> { integrar, excluidas, args (null si no entra nada), avisos }
function decidirConsolidar({ modo, ramas = [], argsLocal: al }) {
  const argsDe = (integrar) => (typeof al === 'function' ? al(integrar) : al);
  if (!consultaCi(modo)) { const integrar = ramas.map((x) => x.rama); return { integrar, excluidas: [], args: argsDe(integrar), avisos: [] }; }
  const avisos = []; const integrar = []; const excluidas = []; let respaldo = false;
  for (const x of ramas) {
    if (x.estado === 'rojo') { excluidas.push(x); avisos.push(`✖ ${x.rama}: CI en rojo${lista(x.fallidos)}. No entra hasta que pase.`); continue; }
    if (x.estado === 'pendiente') { excluidas.push(x); avisos.push(`⏳ ${x.rama}: CI en curso. No entra hasta que termine.`); continue; }
    integrar.push(x.rama);
    if (x.estado === 'sin-cuota') { respaldo = true; avisos.push(`⚠ ${x.rama}: la forja no tiene minutos de CI (cuota agotada, no es un fallo del código). Valido en local la suite completa.`); }
    else if (x.estado !== 'verde') { respaldo = true; avisos.push(`ⓘ ${x.rama}: sin CI en la forja. Valido en local la suite completa.`); }
  }
  if (!integrar.length) return { integrar, excluidas, args: null, avisos };
  if (respaldo) return { integrar, excluidas, args: ['validate', '--todas'], avisos };
  if (modo === 'ci') { avisos.push('✅ CI verde en la forja: no repito la suite en local (solo el ciclo).'); return { integrar, excluidas, args: ['validate'], avisos }; }
  return { integrar, excluidas, args: argsDe(integrar), avisos };
}

// publicar: la suite completa local se mantiene (lleva el commit de archivado que el CI no ha visto);
// en ci/ambos, ademas, el CI de develop en rojo bloquea.
function decidirPublicar({ modo, estado, fallidos = [] }) {
  if (!consultaCi(modo) || !estado) return { bloquear: false, aviso: null };
  if (estado === 'rojo') return { bloquear: true, aviso: `El CI de develop está en rojo${lista(fallidos)}. No publico hasta que pase.` };
  if (estado === 'sin-cuota') return { bloquear: false, aviso: 'La forja no tiene minutos de CI (cuota agotada). Publico con la validación local completa.' };
  if (estado === 'pendiente') return { bloquear: false, aviso: 'El CI de develop sigue en curso. Publico con la validación local completa.' };
  if (estado === 'sin-ci') return { bloquear: false, aviso: 'develop no tiene CI en la forja. Publico con la validación local completa.' };
  return { bloquear: false, aviso: null };
}

module.exports = { ESTADOS, normalizarGithub, normalizarGitlab, fallidosGithub, motivoPendienteGithub, motivoPendienteGitlab, fusionGitlab, fusionGithub, siguientePaso, RE_FACTURACION, modoValidacion, consultaCi, decidirConsolidar, decidirPublicar };
