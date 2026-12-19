#!/usr/bin/env node
// scripts/release-ci.js — PUBLICACION AUTOMATICA desde el CI, con CHANGELOG y version por FRAGMENTOS (#75).
//
//   node scripts/release-ci.js comprobar --base <ref>   (en el PR) avisa si un cambio que publica no trae su
//                                                        fragmento o si toca la version a mano
//   node scripts/release-ci.js preparar                  (en main) junta los fragmentos, calcula la version
//                                                        con los commits desde el ultimo tag y abre o
//                                                        actualiza el PR de release (rama release/siguiente)
//   node scripts/release-ci.js publicar                  (en main) si la version de plugin.json no tiene
//                                                        tag, crea vX.Y.Z y la release con su CHANGELOG
//   node scripts/release-ci.js solo-release --base <ref> imprime solo=true si el cambio solo toca CHANGELOG,
//                                                        plugin.json y fragmentos (el CI se salta la suite)
//
// Por que: si cada PR sube plugin.json y escribe en CHANGELOG.md, dos PR en paralelo SIEMPRE chocan. Ahora cada
// PR deja su nota en changes/unreleased/<N>-<slug>.md (secciones '### Añadido', '### Corregido'...) y solo el PR
// de release toca la version y el CHANGELOG (patron changesets/release-please). El CI no escribe en main: abre un
// PR que se integra con el auto-merge como cualquier otro. Que parte de la version toca lo decide lib/flujo.js
// (bumpDe) con los commits Conventional desde el ultimo tag. Avisa, no rompe.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const RAIZ = path.join(__dirname, '..');
const flujo = require(path.join(RAIZ, 'plugins', 'faro', 'hooks', 'lib', 'flujo.js'));
const RUTA_PLUGIN = path.join('plugins', 'faro', '.claude-plugin', 'plugin.json');

// ---- logica pura (tests: test/release-ci.test.mjs) ----

// Seccion '## X.Y.Z — fecha' del CHANGELOG (sin el titulo). null si no esta.
function seccionChangelog(texto, version) {
  const lineas = String(texto || '').split(/\r?\n/);
  const esCab = (l) => /^## /.test(l);
  const ini = lineas.findIndex((l) => esCab(l) && l.replace(/^##\s*\[?/, '').startsWith(version));
  if (ini < 0) return null;
  let fin = lineas.findIndex((l, i) => i > ini && esCab(l));
  if (fin < 0) fin = lineas.length;
  return lineas.slice(ini + 1, fin).join('\n').trim() || null;
}

const DIR_FRAGMENTOS = 'changes/unreleased';
const RAMA_RELEASE = 'release/siguiente';
// Orden de Keep a Changelog; una seccion desconocida va al final, en el orden en que aparece.
const SECCIONES = ['Añadido', 'Cambiado', 'Obsoleto', 'Eliminado', 'Corregido', 'Seguridad'];
const FICHEROS_RELEASE = (r) => r === 'CHANGELOG.md' || r === RUTA_PLUGIN.replace(/\\/g, '/') || r.startsWith(`${DIR_FRAGMENTOS}/`);

// '### Seccion' -> [entradas]. Una entrada es un '- ' con sus lineas de continuacion. Sin '###' va a Cambiado.
function parsearFragmento(texto) {
  const out = {};
  let seccion = 'Cambiado';
  let actual = null;
  const cerrar = () => { if (actual) { (out[seccion] = out[seccion] || []).push(actual.replace(/\s+$/, '')); actual = null; } };
  for (const l of String(texto || '').replace(/\r\n/g, '\n').split('\n')) {
    const cab = l.match(/^###\s+(.+?)\s*$/);
    if (cab) { cerrar(); seccion = cab[1]; continue; }
    if (/^[-*] /.test(l)) { cerrar(); actual = l; continue; }
    if (actual && (l.trim() === '' || /^\s/.test(l))) { actual += `\n${l}`; continue; }
    if (l.trim()) { cerrar(); actual = l; }
  }
  cerrar();
  return out;
}

// Fragmentos [{nombre, texto}] -> cuerpo de la seccion de la version (ordenados por nombre: <N>-<slug>).
function juntarFragmentos(fragmentos) {
  const por = {};
  const vistos = [];
  for (const f of [...(fragmentos || [])].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), 'es', { numeric: true }))) {
    for (const [sec, entradas] of Object.entries(parsearFragmento(f.texto))) {
      if (!por[sec]) { por[sec] = []; vistos.push(sec); }
      por[sec].push(...entradas);
    }
  }
  const orden = [...SECCIONES.filter((s) => por[s]), ...vistos.filter((s) => !SECCIONES.includes(s))];
  return orden.map((s) => `### ${s}\n\n${por[s].join('\n')}`).join('\n\n');
}

// Inserta '## X.Y.Z — fecha' justo debajo de '## [Unreleased]' (o tras el titulo si no lo hay). Respeta CRLF.
function insertarVersion(changelog, version, fecha, cuerpo) {
  const nl = String(changelog).includes('\r\n') ? '\r\n' : '\n';
  const lineas = String(changelog).replace(/\r\n/g, '\n').split('\n');
  let i = lineas.findIndex((l) => /^## \[?Unreleased\]?/i.test(l));
  if (i < 0) i = Math.max(0, lineas.findIndex((l) => /^# /.test(l)));
  let j = i + 1;
  while (j < lineas.length && lineas[j].trim() === '') j++;
  const bloque = ['', `## ${version} — ${fecha}`, '', ...String(cuerpo).replace(/\r\n/g, '\n').split('\n'), ''];
  return [...lineas.slice(0, i + 1), ...bloque, ...lineas.slice(j)].join('\n').replace(/\n/g, nl);
}

// En main: { preparar, version, bump, notas } o { preparar:false, motivo }. mensajes = commits desde el ultimo tag.
function planRelease({ version, mensajes, fragmentos }) {
  if (!(fragmentos || []).length) return { preparar: false, motivo: `sin fragmentos en ${DIR_FRAGMENTOS}: nada que publicar.` };
  const bump = flujo.bumpDe(mensajes);
  if (!bump) return { preparar: false, motivo: 'hay fragmentos pero ningun commit publica (solo docs/chore/test): esperan al siguiente feat/fix.' };
  return { preparar: true, version: flujo.siguienteVersion(version, bump), bump, notas: juntarFragmentos(fragmentos) };
}

// En el PR: avisos[]. Un cambio que publica trae su fragmento; la version solo la sube el PR de release.
function comprobarFragmentos({ mensajes, rama, versionBase, versionPr, fragmentosNuevos }) {
  if (String(rama || '').startsWith('release/')) return [];
  const avisos = [];
  const bump = flujo.bumpDe(mensajes);
  if (bump && !(fragmentosNuevos || []).length) avisos.push(`El cambio publica (${bump}) y no trae fragmento: añade ${DIR_FRAGMENTOS}/<N>-<slug>.md con su nota ('### Añadido', '### Corregido'...). Sin nota no sale en el CHANGELOG.`);
  if (String(versionPr) !== String(versionBase)) avisos.push(`plugin.json cambia la version (${versionBase} -> ${versionPr}): ya no se sube a mano, la sube el PR de release al juntar los fragmentos. Deja la version como en main.`);
  return avisos;
}

const soloRelease = (rutas) => (rutas || []).length > 0 && rutas.every((r) => FICHEROS_RELEASE(String(r).replace(/\\/g, '/')));

// En main: { publicar, tag, notas, motivo }.
function planPublicar({ version, tags, changelog }) {
  const tag = `v${version}`;
  if (!/^\d+\.\d+\.\d+$/.test(String(version || ''))) return { publicar: false, motivo: `version invalida en plugin.json: '${version}'` };
  if ((tags || []).includes(tag)) return { publicar: false, tag, motivo: `${tag} ya existe: este merge no cambia la version (docs/chore/test), nada que publicar.` };
  const notas = seccionChangelog(changelog, version);
  return { publicar: true, tag, notas: notas || `Version ${version}.` };
}

// ---- efectos (solo en el CI) ----
const git = (...a) => execFileSync('git', a, { cwd: RAIZ, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const leer = (ruta) => fs.readFileSync(path.join(RAIZ, ruta), 'utf8');
const versionDe = (json) => JSON.parse(json).version;

// Lee los fragmentos de main, prepara la rama release/siguiente desde main y abre o actualiza su PR con
// auto-merge. Lo que dispara el CI del PR es un workflow_dispatch: un PR creado con el GITHUB_TOKEN no lanza
// workflows por si solo, y sin los checks obligatorios el auto-merge no entraria nunca.
function preparar(seco) {
  const dir = path.join(RAIZ, DIR_FRAGMENTOS);
  const fragmentos = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.md') && n !== 'README.md').map((nombre) => ({ nombre, texto: fs.readFileSync(path.join(dir, nombre), 'utf8') })) : [];
  const version = versionDe(leer(RUTA_PLUGIN));
  // Commits desde el ultimo tag publicado (git describe): son los que deciden cuanto sube la version.
  let desde = null;
  try { desde = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'); } catch { desde = null; }
  const mensajes = git('log', '--format=%B%x00', desde ? `${desde}..HEAD` : 'HEAD').split('\0').map((x) => x.trim()).filter(Boolean);
  const plan = planRelease({ version, mensajes, fragmentos });
  if (!plan.preparar) { console.log(plan.motivo); return 0; }
  const fecha = new Date().toISOString().slice(0, 10);
  const titulo = `chore(release): ${plan.version}`;
  if (seco) { console.log(`Prepararia ${titulo} (${plan.bump}) con ${fragmentos.length} fragmento(s):\n${plan.notas}`); return 0; }
  git('checkout', '-B', RAMA_RELEASE);
  const pj = path.join(RAIZ, RUTA_PLUGIN);
  fs.writeFileSync(pj, fs.readFileSync(pj, 'utf8').replace(/("version"\s*:\s*")[^"]+(")/, `$1${plan.version}$2`));
  fs.writeFileSync(path.join(RAIZ, 'CHANGELOG.md'), insertarVersion(leer('CHANGELOG.md'), plan.version, fecha, plan.notas));
  for (const f of fragmentos) git('rm', '-q', path.posix.join(DIR_FRAGMENTOS, f.nombre));
  git('add', 'CHANGELOG.md', RUTA_PLUGIN.replace(/\\/g, '/'));
  git('-c', 'user.name=github-actions[bot]', '-c', 'user.email=41898282+github-actions[bot]@users.noreply.github.com', 'commit', '-q', '-m', titulo);
  git('push', '-f', 'origin', RAMA_RELEASE);
  const gh = (...a) => execFileSync('gh', a, { cwd: RAIZ, encoding: 'utf8' }).trim();
  const cuerpo = `Release preparada por el CI con ${fragmentos.length} fragmento(s) de \`${DIR_FRAGMENTOS}\` (${plan.bump}).\n\nAl integrarse, el job 'release' publica el tag v${plan.version}. Si entra otro cambio antes, este PR se rehace solo.\n\n${plan.notas}`;
  const abierto = gh('pr', 'list', '--head', RAMA_RELEASE, '--state', 'open', '--json', 'number', '-q', '.[0].number');
  if (abierto) gh('pr', 'edit', abierto, '--title', titulo, '--body', cuerpo);
  else {
    try { gh('pr', 'create', '--head', RAMA_RELEASE, '--base', 'main', '--title', titulo, '--body', cuerpo); } catch (e) {
      console.log(`::error title=release::No pude abrir el PR de release: ${String(e.stderr || e.message).split('\n')[0]}. Si dice que GitHub Actions no puede crear PR, activa en el repo Settings > Actions > General > «Allow GitHub Actions to create and approve pull requests». La rama ${RAMA_RELEASE} ya esta subida: tambien puedes abrir el PR a mano.`);
      return 1;
    }
  }
  const n = abierto || gh('pr', 'list', '--head', RAMA_RELEASE, '--state', 'open', '--json', 'number', '-q', '.[0].number');
  try { gh('pr', 'merge', n, '--auto', '--squash'); } catch (e) { console.log(`::warning title=release::No pude activar el auto-merge del PR #${n}: ${String(e.message).split('\n')[0]}`); }
  gh('workflow', 'run', 'ci.yml', '--ref', RAMA_RELEASE);
  console.log(`PR de release #${n}: ${titulo}.`);
  return 0;
}

function main(argv) {
  const [modo] = argv;
  const val = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : null; };
  if (modo === 'comprobar') {
    const base = val('--base') || 'origin/main';
    const mensajes = git('log', '--format=%B%x00', `${base}..HEAD`).split('\0').map((x) => x.trim()).filter(Boolean);
    const titulo = process.env.PR_TITULO || '';
    const nuevos = git('diff', '--name-only', '--diff-filter=A', `${base}...HEAD`, '--', DIR_FRAGMENTOS).split('\n').filter(Boolean);
    const avisos = comprobarFragmentos({ mensajes: titulo ? [titulo, ...mensajes] : mensajes, rama: process.env.PR_RAMA || git('rev-parse', '--abbrev-ref', 'HEAD'), versionBase: versionDe(git('show', `${base}:${RUTA_PLUGIN.replace(/\\/g, '/')}`)), versionPr: versionDe(leer(RUTA_PLUGIN)), fragmentosNuevos: nuevos });
    console.log(`Fragmentos nuevos: ${nuevos.length ? nuevos.join(', ') : 'ninguno'}`);
    for (const a of avisos) console.log(`::warning title=version::${a}`);
    return 0;
  }
  if (modo === 'solo-release') {
    let rutas = [];
    try { rutas = git('diff', '--name-only', `${val('--base') || 'HEAD~1'}...HEAD`).split('\n').filter(Boolean); } catch { rutas = []; }
    console.log(`solo=${soloRelease(rutas)}`);
    return 0;
  }
  if (modo === 'preparar') return preparar(argv.includes('--seco'));
  if (modo === 'publicar') {
    const plan = planPublicar({ version: versionDe(leer(RUTA_PLUGIN)), tags: git('tag', '--list').split('\n'), changelog: leer('CHANGELOG.md') });
    if (!plan.publicar) { console.log(plan.motivo); return 0; }
    const notas = path.join(process.env.RUNNER_TEMP || require('os').tmpdir(), 'notas-release.md');
    fs.writeFileSync(notas, plan.notas);
    if (argv.includes('--seco')) { console.log(`Publicaria ${plan.tag}:\n${plan.notas}`); return 0; }
    // gh crea el tag sobre el commit de main y la release en un solo paso (GITHUB_TOKEN del job).
    execFileSync('gh', ['release', 'create', plan.tag, '--target', process.env.GITHUB_SHA || git('rev-parse', 'HEAD'), '--title', plan.tag, '--notes-file', notas], { cwd: RAIZ, stdio: 'inherit' });
    console.log(`Publicada ${plan.tag}.`);
    return 0;
  }
  console.error('Uso: node scripts/release-ci.js comprobar [--base <ref>] | preparar [--seco] | publicar [--seco] | solo-release [--base <ref>]');
  return 2;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { seccionChangelog, planPublicar, parsearFragmento, juntarFragmentos, insertarVersion, planRelease, comprobarFragmentos, soloRelease, DIR_FRAGMENTOS, RAMA_RELEASE };
