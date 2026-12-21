#!/usr/bin/env node
// scripts/sync-version.js — tras 'changeset version' (npm run version-packages, en el PR de release):
// copia la version de package.json a plugins/faro/.claude-plugin/plugin.json (la que leen las caches de los
// usuarios para actualizarse) y a package-lock.json (Changesets no toca el lockfile).
//   node scripts/sync-version.js           sincroniza
//   node scripts/sync-version.js --check   solo comprueba (exit 1 si no coinciden)
'use strict';
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const RUTA_PLUGIN = path.join(RAIZ, 'plugins', 'faro', '.claude-plugin', 'plugin.json');
const RUTA_LOCK = path.join(RAIZ, 'package-lock.json');

// Sustituye el campo "version" de primer nivel sin reformatear el fichero (respeta CRLF y sangria).
function conVersion(texto, version) {
  return texto.replace(/^(\s*"version"\s*:\s*")[^"]*(")/m, `$1${version}$2`);
}

function main(argv) {
  const version = JSON.parse(fs.readFileSync(path.join(RAIZ, 'package.json'), 'utf8')).version;
  if (!/^\d+\.\d+\.\d+/.test(String(version || ''))) { console.error(`package.json sin version valida: '${version}'`); return 1; }
  const plugin = fs.readFileSync(RUTA_PLUGIN, 'utf8');
  const actual = JSON.parse(plugin).version;
  if (argv.includes('--check')) {
    if (actual === version) { console.log(`plugin.json y package.json en ${version}.`); return 0; }
    console.error(`plugin.json (${actual}) no coincide con package.json (${version}): node scripts/sync-version.js`);
    return 1;
  }
  if (actual !== version) fs.writeFileSync(RUTA_PLUGIN, conVersion(plugin, version));
  if (fs.existsSync(RUTA_LOCK)) {
    const lock = JSON.parse(fs.readFileSync(RUTA_LOCK, 'utf8'));
    lock.version = version;
    if (lock.packages && lock.packages['']) lock.packages[''].version = version;
    fs.writeFileSync(RUTA_LOCK, `${JSON.stringify(lock, null, 2)}\n`);
  }
  console.log(`Version ${version} en plugin.json${fs.existsSync(RUTA_LOCK) ? ' y package-lock.json' : ''}.`);
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { conVersion };
