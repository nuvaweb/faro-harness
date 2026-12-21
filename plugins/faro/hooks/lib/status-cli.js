// lib/status-cli.js — el comando 'harness.js status' y los enganches del historial (#130). La logica pura
// esta en lib/status.js; aqui va lo que toca git y la terminal. Recibe sus dependencias (ctx) para poder
// probarse sin el harness entero:
//   ctx = { root, git, gitWrite, estadoFile, leerCacheTareas, subida, cfg, out }
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('./status.js');

const USO = [
  'Uso: harness.js status                      resumen: fases, validaciones, bloqueos (sin red)',
  '     harness.js status --json               la instantanea (status.json) por la salida',
  '     harness.js status --history [--task N] [--since AAAA-MM-DD] [--type T] [--branch R]',
  '     harness.js status note|decision|blocked "<texto>" [--task N]   apunta un evento',
  '     harness.js status write                regenera el bloque <!-- faro:auto --> del fichero de estado',
  '     harness.js status migrate [--aplicar]  pasa ESTADO.md (y el resto) a faro/ (migrar-layout)',
].join('\n');

const activo = (ctx) => !(ctx.cfg && ctx.cfg.status_historial === false);
const val = (a, k) => { const i = a.indexOf(k); return i >= 0 ? (a[i + 1] || null) : null; };
const leer = (ctx) => { try { return fs.readFileSync(path.join(ctx.root, ctx.estadoFile), 'utf8'); } catch { return ''; } };
const shaHead = (ctx) => { try { return ctx.git('rev-parse', 'HEAD'); } catch { return null; } };
const rama = (ctx) => { try { return ctx.git('rev-parse', '--abbrev-ref', 'HEAD'); } catch { return null; } };
const baseline = (ctx) => () => S.baselineDe(leer(ctx), ctx.estadoFile);

/** La instantanea al dia: eventos versionados + los pendientes de esta rama + STATUS.md + cache de la forja. */
function construir(ctx) {
  const eventos = [...S.leerEventos(ctx.root), ...S.leerPendientes(ctx.root, rama(ctx)).map((e) => ({ ...e, pending: true }))]
    .sort((a, b) => String(a.at).localeCompare(String(b.at)));
  let forja = null; try { forja = ctx.leerCacheTareas ? ctx.leerCacheTareas() : null; } catch { forja = null; }
  const s = S.instantanea({ eventos, texto: leer(ctx), forja, fuente: ctx.estadoFile });
  S.guardarInstantanea(ctx.root, s);
  return { s, eventos };
}

/** Enganche de 'validate --gates' con el arbol limpio: apunta la validacion (sin tocar el arbol). */
function anotarValidacion(ctx, { sha, gates = [], alcance = '', completo = false }) {
  if (!activo(ctx)) return false;
  const datos = { gates: (gates || []).map((g) => ({ gate: String(g.gate || g.nombre || '?'), status: String(g.estado || g.status || 'skip'), cached: Boolean(g.reutilizado || g.cached) })), scope: S.textoSeguro(alcance).slice(0, 200), full: Boolean(completo) };
  try { return S.pendiente(ctx.root, S.evento('validation', datos, { branch: rama(ctx), sha })); } catch { return false; }
}

/**
 * Enganche de 'pr crear' / 'pr listo', DESPUES de validar y ANTES de subir: vuelca lo apuntado (y los extra)
 * al fichero de la rama y lo commitea aparte. Ese commit solo toca faro/status/events, asi que la validacion
 * del commit anterior se traslada al nuevo HEAD (no cambia codigo). Nunca rompe el flujo.
 */
function volcarEnRama(ctx, extra = []) {
  if (!activo(ctx)) return null;
  const head = rama(ctx);
  const antes = shaHead(ctx);
  const r = S.volcar(ctx.root, head, extra.map((e) => ({ ...e, branch: head, sha: e.sha || antes })), { baseline: baseline(ctx) });
  if (!r.fichero) return null;
  const add = ctx.gitWrite('add', '--', S.DIR_EVENTOS);
  const c = add && add.ok !== false ? ctx.gitWrite('commit', '-m', `chore(status): historial de ${head} (${r.n} evento(s))`, '--', S.DIR_EVENTOS) : { ok: false };
  if (!c || c.ok === false) { ctx.out(`  ⚠ No pude commitear el historial (${r.fichero}): queda sin commitear, añadelo tu.`); return r; }
  // La validacion era del commit de antes; el nuevo solo añade el historial: sigue valiendo.
  try {
    const v = ctx.subida.leerValidacion(ctx.root);
    if (v && v.sha === antes) { const { sha, fecha, ...resto } = v; ctx.subida.registrar(ctx.root, shaHead(ctx), resto); }
  } catch { /* la constancia avisara de SHA distinto */ }
  ctx.out(`  Historial de la rama: ${r.n} evento(s) en ${r.fichero} (commit aparte, solo ${S.DIR_EVENTOS}).`);
  return r;
}

const yaAbierta = (ctx, head) => S.leerEventos(ctx.root).some((e) => e.type === 'pr.opened' && e.branch === head);

function cli(argv, ctx) {
  const a = argv || [];
  const sub = a[0] && !a[0].startsWith('--') ? a[0] : null;
  if (sub === 'help' || a.includes('--help')) { ctx.out(USO); return 0; }
  if (sub === 'migrate' || sub === 'migrar') {
    return require('./migrar-layout.js').cli(a.includes('--aplicar') ? [] : ['--plan'], { root: ctx.root, out: ctx.out });
  }
  if (sub === 'note' || sub === 'decision' || sub === 'blocked') {
    const texto = S.textoSeguro(a.slice(1).filter((x, i, arr) => !x.startsWith('--') && arr[i - 1] !== '--task').join(' '));
    if (!texto) { ctx.out(USO); return 1; }
    const task = val(a, '--task'); const n = task ? Number(String(task).replace('#', '')) : null;
    const ev = S.evento(sub, { text: texto, ...(Number.isInteger(n) && n > 0 ? { task: n } : {}) }, { branch: rama(ctx), sha: shaHead(ctx) });
    if (!activo(ctx)) { ctx.out('ⓘ El historial de estado esta desactivado (status_historial: false en la config).'); return 0; }
    const ok = S.pendiente(ctx.root, ev);
    ctx.out(ok ? `✅ Apuntado (${sub}). Entra en ${S.DIR_EVENTOS}/ con el proximo 'pr crear' de esta rama.` : '⚠ No pude apuntarlo.');
    return ok ? 0 : 1;
  }
  if (sub === 'write' || sub === 'escribir') {
    const ruta = path.join(ctx.root, ctx.estadoFile);
    if (!fs.existsSync(ruta)) { ctx.out(`ⓘ No hay ${ctx.estadoFile}: nada que regenerar.`); return 0; }
    const { s } = construir(ctx);
    const prev = fs.readFileSync(ruta, 'utf8');
    const nuevo = S.conBloque(prev, S.bloqueAuto(s));
    if (nuevo === prev) { ctx.out(`✅ ${ctx.estadoFile}: el bloque generado ya estaba al dia.`); return 0; }
    fs.writeFileSync(ruta, nuevo, 'utf8');
    ctx.out(`✅ ${ctx.estadoFile}: bloque generado al dia (entre ${S.INI} y ${S.FIN}). La prosa no se toca.`);
    return 0;
  }
  if (sub) { ctx.out(USO); return 1; }
  const { s, eventos } = construir(ctx);
  if (a.includes('--json')) { ctx.out(JSON.stringify(s, null, 2)); return 0; }
  if (a.includes('--history')) {
    const lista = S.filtrar(eventos, { task: val(a, '--task'), since: val(a, '--since'), type: val(a, '--type'), branch: val(a, '--branch') });
    if (!lista.length) { ctx.out('Sin eventos con ese filtro.'); return 0; }
    for (const e of lista) ctx.out(`${String(e.at).slice(0, 16).replace('T', ' ')}  ${String(e.type).padEnd(12)} ${(e.branch || '-').padEnd(28)} ${String(e.sha || '').slice(0, 8)}  ${S.resumenEvento(e)}${e.pending ? '  (sin volcar)' : ''}`);
    return 0;
  }
  ctx.out(`Estado (${ctx.estadoFile} + ${S.DIR_EVENTOS}/):`);
  for (const l of S.lineas(s)) ctx.out(l);
  if (!S.hayHistorial(ctx.root)) ctx.out(`  ⓘ Aun sin historial: el primer 'pr crear' lo empieza con un punto de partida sacado de ${ctx.estadoFile}.`);
  return 0;
}

module.exports = { cli, construir, anotarValidacion, volcarEnRama, yaAbierta, USO };
