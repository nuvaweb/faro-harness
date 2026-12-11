// lib/cuenta-gh.js — ¿la cuenta ACTIVA de gh es la de FARO? (#86)
//
// En gh puede haber varias cuentas iniciadas y la activa no tiene por que ser la que usa FARO. Paso el
// 2026-12-11: la activa era una de solo lectura, lo creado con gh salio a su nombre y el hito fallo en
// silencio. Se lee del hosts.yml de gh, SIN red ni proceso (unos ms): el arranque no se resiente.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

function dirConfigGh(env = process.env) {
  if (env.GH_CONFIG_DIR) return env.GH_CONFIG_DIR;
  if (process.platform === 'win32' && env.APPDATA) return path.join(env.APPDATA, 'GitHub CLI');
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'gh');
}

/** Login activo de gh para `host`, o null (sin gh, sin fichero o sin ese host). */
function cuentaActivaGh(host, env = process.env) {
  let txt;
  try { txt = fs.readFileSync(path.join(dirConfigGh(env), 'hosts.yml'), 'utf8'); } catch { return null; }
  let dentro = false;
  for (const linea of txt.split(/\r?\n/)) {
    const raiz = linea.match(/^([^\s#][^:]*):\s*$/);
    if (raiz) { dentro = raiz[1].trim() === host; continue; }
    const u = dentro && linea.match(/^ {4}user:\s*["']?([^"'\s]+)["']?\s*$/);
    if (u) return u[1];
  }
  return null;
}

/** Aviso si gh y FARO usan cuentas distintas; null si coinciden o falta un dato. */
function avisoCuentaGh({ faro, gh }) {
  if (!faro || !gh || String(faro).toLowerCase() === String(gh).toLowerCase()) return null;
  return `⚠ Cuenta de gh: la activa es @${gh}, pero FARO trabaja como @${faro}. Lo que se haga con gh directo saldra a nombre de @${gh} y puede fallar por permisos (sin error visible). Cambiala: gh auth switch -u ${faro}`;
}

module.exports = { cuentaActivaGh, avisoCuentaGh, dirConfigGh };
