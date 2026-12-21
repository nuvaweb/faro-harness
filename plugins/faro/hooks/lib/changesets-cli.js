// lib/changesets-cli.js — 'harness.js changeset [status|add|init]' y la revision de la rama que usan validate y
// 'pr crear' / 'pr listo'. La logica pura vive en lib/changesets.js.
//
//   changeset [status] [--json]   que paquetes toca la rama, cuales tienen changeset, errores y avisos
//   changeset add [--tipo patch|minor|major] [--frase "..."] [--paquetes a,b] [--vacio]
//                                 escribe .changeset/<rama>.md con los paquetes que faltan; tipo segun los commits
//   changeset init [--aplicar]    prepara Changesets en el repo (config + README) y dice que instalar y que CI
//
// ctx = {root, git, ramaPrincipal, forja, out}. git(...args) -> stdout recortado ('' si falla).
'use strict';
const fs = require('fs');
const path = require('path');
const CS = require('./changesets.js');

function baseDe(ctx) {
  const { git, ramaPrincipal = 'main' } = ctx;
  for (const ref of [`origin/${ramaPrincipal}`, ramaPrincipal]) {
    const mb = git('merge-base', ref, 'HEAD');
    if (mb) return { ref, mb };
  }
  return null;
}

/** Revision de la rama actual contra la principal. null si el repo no usa Changesets. */
function revisarRama(ctx) {
  const { root, git } = ctx;
  if (!CS.activo(root)) return null;
  const cfg = CS.leerConfig(root);
  const lista = CS.paquetes(root);
  // En el CI de un PR el checkout queda en HEAD suelto: la rama la da ctx.rama (GITHUB_HEAD_REF).
  const rama = ctx.rama || git('rev-parse', '--abbrev-ref', 'HEAD');
  const base = baseDe(ctx);
  if (!cfg.ok) return { activo: true, base, rama, paquetes: lista, errores: [`[changeset] ${cfg.error}`], avisos: [], faltan: [], cubre: [], bumpCommits: null };
  if (!base) return { activo: true, base: null, rama, paquetes: lista, errores: [], avisos: ['sin rama principal con la que comparar: no reviso los changesets de la rama.'], faltan: [], cubre: [], bumpCommits: null };
  const lineas = (s) => String(s || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  const cambiados = [...new Set([...lineas(git('diff', '--name-only', base.mb)), ...lineas(git('ls-files', '--others', '--exclude-standard'))])];
  const mensajes = String(git('log', '--format=%B%x00', `${base.mb}..HEAD`) || '').split('\0').map((m) => m.trim()).filter(Boolean);
  if (process.env.PR_TITULO) mensajes.push(process.env.PR_TITULO);
  let bumpCommits = null;
  try { bumpCommits = require('./flujo.js').bumpDe(mensajes); } catch { bumpCommits = null; }
  const versionesBase = {};
  for (const p of lista) {
    const rel = p.ruta === '.' ? 'package.json' : `${p.ruta}/package.json`;
    try { const j = JSON.parse(git('show', `${base.mb}:${rel}`) || 'null'); if (j && j.version) versionesBase[p.name] = String(j.version); } catch { /* paquete nuevo */ }
  }
  const changesets = CS.changesetsDe(root, cambiados);
  const r = CS.revisar({ paquetes: lista, config: cfg.config, cambiados, changesets, bumpCommits, rama, versionesBase });
  return { activo: true, base, rama, paquetes: lista, changesets, cambiados, mensajes, bumpCommits, ...r };
}

/** Sugerencia para repos con paquetes y sin Changesets (null si no aplica). */
function sugerencia(root) {
  if (CS.activo(root)) return null;
  const tieneWs = fs.existsSync(path.join(root, 'pnpm-workspace.yaml'));
  let pkg = null; try { pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')); } catch { pkg = null; }
  if (!tieneWs && !(pkg && pkg.name && pkg.version)) return null;
  return "sin Changesets: la version y el CHANGELOG se deciden a mano al publicar. 'harness.js changeset init' lo prepara (estandar de la industria; vale para monorepo y para un solo paquete).";
}

function gestorDe(root) {
  if (fs.existsSync(path.join(root, 'pnpm-lock.yaml')) || fs.existsSync(path.join(root, 'pnpm-workspace.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(root, 'yarn.lock'))) return 'yarn';
  return 'npm';
}

function opcion(argv, nombre) {
  const i = argv.indexOf(nombre);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : null;
}

function cli(argv, ctx) {
  const out = ctx.out || ((...l) => l.forEach((s) => console.log(s)));
  const sub = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'status';
  const { root } = ctx;

  if (sub === 'init') {
    const plan = CS.planInit(root, { ramaPrincipal: ctx.ramaPrincipal, gestor: gestorDe(root), forja: ctx.forja });
    const aplicar = argv.includes('--aplicar');
    out(`Changesets en este repo (${plan.paquetes.length} paquete(s): ${plan.paquetes.map((p) => `${p.name}${p.private ? ' (privado)' : ''}`).slice(0, 10).join(', ') || 'ninguno'}):`);
    if (!plan.crear.length) out('  .changeset/ ya esta preparado.');
    for (const f of plan.crear) {
      if (aplicar) { fs.mkdirSync(path.dirname(path.join(root, f.rel)), { recursive: true }); fs.writeFileSync(path.join(root, f.rel), f.texto); }
      out(`  ${aplicar ? 'creado' : 'crear'}: ${f.rel}`);
    }
    plan.avisos.forEach((a) => out(`  ⚠ ${a}`));
    out('', 'Pasos:', ...plan.pasos.map((p, i) => `  ${i + 1}. ${p}`));
    out(`  ${plan.pasos.length + 1}. Desde aqui, cada PR que cambie codigo publicable lleva su changeset: harness.js changeset add.`);
    if (!aplicar && plan.crear.length) out('', 'Aplicalo con: harness.js changeset init --aplicar (en su propia PR).');
    return 0;
  }

  const r = revisarRama(ctx);
  if (!r) {
    out(sugerencia(root) || 'Este repo no usa Changesets (no hay .changeset/config.json).');
    return sub === 'status' ? 0 : 1;
  }

  if (sub === 'add') {
    const vacio = argv.includes('--vacio') || argv.includes('--empty');
    const tipo = opcion(argv, '--tipo') || opcion(argv, '--type') || r.bumpCommits || 'patch';
    if (!CS.TIPOS.includes(tipo)) { out(`Tipo no valido: ${tipo} (${CS.TIPOS.join(', ')}).`); return 1; }
    const lista = (opcion(argv, '--paquetes') || opcion(argv, '--packages') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const nombres = vacio ? [] : (lista.length ? lista : r.faltan);
    if (!vacio && !nombres.length) { out(r.cubre.length ? `Ya hay changeset para todo lo que toca la rama: ${r.cubre.map((c) => `${c.name} (${c.type})`).join(', ')}.` : 'La rama no toca codigo publicable: no hace falta changeset.'); return 0; }
    const desconocidos = nombres.filter((n) => !r.paquetes.some((p) => p.name === n));
    if (desconocidos.length) { out(`No son paquetes del repo: ${desconocidos.join(', ')}.`); return 1; }
    const frase = opcion(argv, '--frase') || opcion(argv, '--summary') || CS.fraseDe(r.mensajes && r.mensajes[0]) || CS.fraseDe(r.rama.replace(/^[a-z]+\//, '').replace(/[-_]/g, ' '));
    const rel = CS.rutaNueva(root, r.rama);
    const texto = CS.contenido(nombres.map((name) => ({ name, type: tipo })), frase);
    fs.mkdirSync(path.join(root, CS.DIR), { recursive: true });
    fs.writeFileSync(path.join(root, rel), texto);
    out(`Creado ${rel}${r.bumpCommits && !opcion(argv, '--tipo') ? ` (tipo ${tipo}: lo piden los commits)` : ''}:`, '', texto.trimEnd(), '', 'Revisa la frase (va tal cual al CHANGELOG) y commitea el fichero con el cambio.');
    return 0;
  }

  if (argv.includes('--json')) { out(JSON.stringify({ base: r.base && r.base.ref, rama: r.rama, paquetes: r.paquetes, cubre: r.cubre, faltan: r.faltan, bumpCommits: r.bumpCommits, errores: r.errores, avisos: r.avisos }, null, 2)); return r.errores.length ? 1 : 0; }
  out(`Changesets — rama ${r.rama}${r.base ? ` contra ${r.base.ref}` : ''}:`);
  out(`  Paquetes: ${r.paquetes.map((p) => p.name).slice(0, 12).join(', ') || 'ninguno'}${r.paquetes.length > 12 ? '…' : ''}`);
  if (r.cubre.length) out(`  Con changeset: ${r.cubre.map((c) => `${c.name} (${c.type})`).join(', ')}`);
  if (r.bumpCommits) out(`  Los commits piden: ${r.bumpCommits}`);
  r.errores.forEach((e) => out(`  ✖ ${e}`));
  r.avisos.forEach((a) => out(`  ⚠ ${a}`));
  if (!r.errores.length && !r.avisos.length) out('  ✅ Todo cubierto.');
  return r.errores.length ? 1 : 0;
}

module.exports = { cli, revisarRama, sugerencia, baseDe, gestorDe };
