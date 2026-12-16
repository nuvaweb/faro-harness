#!/usr/bin/env node
'use strict';
// Prepara un worktree recien creado (#100): copia del checkout principal los ignorados declarados en
// .worktreeinclude (.env, .dev.vars...; el mismo formato que Claude Code) e instala las dependencias con
// el gestor del lockfile. AUTONOMO (solo modulos de Node): FARO lo copia al repo como
// scripts/preparar-worktree.cjs para que lo use cualquiera que cree worktrees (FARO, Orca con
// scripts.setup, Conductor, una persona). Uso: node scripts/preparar-worktree.cjs [ruta-del-worktree]
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const INCLUDE = '.worktreeinclude';
// Nunca se copian: se regeneran instalando o compilando (y copiarlos es justo lo lento).
const REGENERABLES = /(^|\/)(node_modules|\.pnpm-store|dist|build|out|coverage|\.next|\.nuxt|\.astro|\.svelte-kit|\.turbo|\.cache|\.wrangler|\.vite|__pycache__|\.venv|venv|target)(\/|$)/;

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();

// El checkout principal de un worktree: la carpeta del git-common-dir.
function principalDe(ruta) {
  const comun = path.resolve(ruta, git(ruta, ['rev-parse', '--git-common-dir']));
  return path.dirname(comun);
}

// El gestor de paquetes, por el lockfile (el primero que haya, en este orden). null sin package.json.
function gestorDe(ruta) {
  const hay = (f) => fs.existsSync(path.join(ruta, f));
  if (!hay('package.json')) return null;
  if (hay('pnpm-lock.yaml')) return 'pnpm';
  if (hay('bun.lock') || hay('bun.lockb')) return 'bun';
  if (hay('yarn.lock')) return 'yarn';
  return 'npm';
}

// La orden de instalar, con el lockfile congelado (lo que hay en la rama, sin reescribirlo).
function ordenInstalar(gestor, ruta) {
  const conLock = ruta ? fs.existsSync(path.join(ruta, 'package-lock.json')) : true;
  return {
    pnpm: ['pnpm', 'install', '--frozen-lockfile'],
    bun: ['bun', 'install', '--frozen-lockfile'],
    yarn: ['yarn', 'install', '--frozen-lockfile'],
    npm: conLock ? ['npm', 'ci'] : ['npm', 'install'],
  }[gestor] || null;
}

// La configuracion del repo: worktrees.instalar en .faro.json (una orden propia, o false para no instalar).
function configDe(ruta) {
  try { return (JSON.parse(fs.readFileSync(path.join(ruta, '.faro.json'), 'utf8')).worktrees) || {}; } catch { return {}; }
}

// Lo que hay que copiar del principal: los ignorados que casan con .worktreeinclude (sintaxis de
// .gitignore, la resuelve git), sin lo regenerable. Rutas relativas con '/'.
function aCopiar(principal) {
  const inc = path.join(principal, INCLUDE);
  if (!fs.existsSync(inc)) return [];
  let txt = '';
  try { txt = git(principal, ['ls-files', '--others', '--ignored', '--directory', `--exclude-from=${inc}`]); } catch { return []; }
  return txt.split(/\r?\n/).map((l) => l.trim().replace(/^"|"$/g, '').replace(/\/$/, '')).filter((r) => r && !REGENERABLES.test(r + '/'));
}

// Copia sin pisar: lo que ya exista en el worktree se queda como esta.
function copiar(principal, ruta, rels) {
  const copiados = [];
  for (const rel of rels) {
    const de = path.join(principal, rel); const a = path.join(ruta, rel);
    if (!fs.existsSync(de) || fs.existsSync(a)) continue;
    fs.mkdirSync(path.dirname(a), { recursive: true });
    fs.cpSync(de, a, { recursive: true, errorOnExist: false, force: false });
    copiados.push(rel);
  }
  return copiados;
}

function ejecutarOrden(orden, cwd) {
  // En Windows npm/pnpm/yarn son .cmd: hace falta la shell; la orden es fija o la del propio repo.
  const r = typeof orden === 'string'
    ? spawnSync(orden, { cwd, stdio: 'inherit', shell: true, windowsHide: true })
    : spawnSync(orden[0], orden.slice(1), { cwd, stdio: 'inherit', shell: process.platform === 'win32', windowsHide: true });
  return r.status === 0;
}

// Prepara el worktree. {ejecutar} sustituye la ejecucion (pruebas). Devuelve lo hecho y los avisos.
function preparar(ruta, o = {}) {
  ruta = path.resolve(ruta);
  const principal = o.principal || principalDe(ruta);
  const ejecutar = o.ejecutar || ejecutarOrden;
  const res = { copiados: [], orden: null, instalado: null, avisos: [] };
  if (path.resolve(principal) !== ruta) res.copiados = copiar(principal, ruta, aCopiar(principal));
  const cfg = configDe(ruta);
  const gestor = gestorDe(ruta);
  if (cfg.instalar === false) return res;
  if (typeof cfg.instalar === 'string' && cfg.instalar.trim()) res.orden = cfg.instalar.trim();
  else if (gestor && !fs.existsSync(path.join(ruta, 'node_modules'))) res.orden = ordenInstalar(gestor, ruta);
  if (res.orden) res.instalado = ejecutar(res.orden, ruta);
  if (gestor === 'npm' && typeof cfg.instalar !== 'string') {
    res.avisos.push('Con varios worktrees, pnpm instala y se borra casi al instante (un almacén global y enlaces, en lugar de una copia de node_modules por worktree): https://pnpm.io/git-worktrees');
  }
  return res;
}

function resumen(res) {
  const l = [];
  l.push(res.copiados.length ? `Copiados del principal: ${res.copiados.join(', ')}` : 'Nada que copiar (o ya estaba): .worktreeinclude declara qué ignorados se copian.');
  if (res.orden) l.push(`${res.instalado ? 'Instalado' : 'FALLÓ la instalación'}: ${Array.isArray(res.orden) ? res.orden.join(' ') : res.orden}`);
  for (const a of res.avisos) l.push(`Consejo: ${a}`);
  return l.join('\n');
}

module.exports = { INCLUDE, REGENERABLES, principalDe, gestorDe, ordenInstalar, aCopiar, copiar, preparar, resumen };

if (require.main === module) {
  try {
    const res = preparar(process.argv[2] || process.cwd());
    console.log(resumen(res));
    process.exitCode = res.orden && !res.instalado ? 1 : 0;
  } catch (e) { console.error(`preparar-worktree: ${e.message}`); process.exitCode = 1; }
}
