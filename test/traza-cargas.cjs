// Preload de la cache de tests (lib/cache-tests.js): anota QUE FICHEROS DE CODIGO usa de verdad un fichero de test,
// el y todos los procesos node que lance. test/run.js lo inyecta con NODE_OPTIONS=--require <este fichero> y
// FARO_TRAZA_DIR=<carpeta propia del fichero de test>; los hijos heredan ambas variables.
//
// Cada proceso escribe en su propio log, linea a linea y sin buffer (un proceso matado a medias ya dejo lo cargado):
//   c <ruta>    modulo cargado (require o import, via module.registerHooks) o fichero leido (readFile*)
//   ! <motivo>  la traza puede estar INCOMPLETA: se lanzo un proceso con un env que pierde este preload. run.js
//               usa entonces la huella estatica (amplia) para ese test: ante la duda, se vuelve a ejecutar.
// Sin FARO_TRAZA_DIR no hace nada. Nunca lanza: un fallo de la traza no puede romper un test.
'use strict';
const DIR = process.env.FARO_TRAZA_DIR;
if (DIR) {
  try {
    const fs = require('fs');
    const path = require('path');
    const { fileURLToPath } = require('url');
    const RE_CODIGO = /\.(?:mjs|cjs|js|jsx|ts|tsx|mts|cts)$/;
    const MARCA = path.basename(__filename);
    const vistos = new Set();
    let fd = null;
    const escribir = (linea) => {
      try {
        if (fd === null) fd = fs.openSync(path.join(DIR, `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}.log`), 'a');
        fs.writeSync(fd, linea + '\n');
      } catch { /* sin traza: no rompe el test */ }
    };
    const anotar = (f, { todo = false } = {}) => {
      try {
        let p = f;
        if (typeof p !== 'string') { if (p instanceof URL) p = p.href; else if (Buffer.isBuffer(p)) p = p.toString(); else return; }
        if (p.startsWith('file:')) p = fileURLToPath(p);
        else if (/^[a-z]+:/i.test(p) && !/^[a-z]:[\\/]/i.test(p)) return;          // node:, data:… (no C:\)
        if (!todo && !RE_CODIGO.test(p)) return;
        p = path.resolve(p);
        if (vistos.has(p)) return;
        vistos.add(p);
        escribir(`c ${p}`);
      } catch { /* nada */ }
    };
    if (process.argv[1]) anotar(process.argv[1]);
    const Module = require('module');
    if (typeof Module.registerHooks === 'function') {
      Module.registerHooks({ load(url, ctx, next) { anotar(url); return next(url, ctx); } });
    } else {
      escribir('! node sin module.registerHooks');
    }
    // ficheros LEIDOS (codigo como texto, datos del propio repo): run.js se queda con los de dentro del repo
    const rfs = fs.readFileSync;
    fs.readFileSync = function (f, ...r) { anotar(f, { todo: true }); return rfs.call(this, f, ...r); };
    const rf = fs.readFile;
    fs.readFile = function (f, ...r) { anotar(f, { todo: true }); return rf.call(this, f, ...r); };
    const rfp = fs.promises.readFile;
    fs.promises.readFile = function (f, ...r) { anotar(f, { todo: true }); return rfp.call(this, f, ...r); };
    // un proceso lanzado con un env que pierde el preload deja la traza incompleta
    const cp = require('child_process');
    const conservaTraza = (env) => !env || (String(env.NODE_OPTIONS || '').includes(MARCA) && env.FARO_TRAZA_DIR === DIR);
    const opcionesDe = (args) => {
      for (const a of args) if (a && typeof a === 'object' && !Array.isArray(a)) return a;
      return null;
    };
    for (const nombre of ['spawn', 'spawnSync', 'execFile', 'execFileSync', 'exec', 'execSync', 'fork']) {
      const orig = cp[nombre];
      if (typeof orig !== 'function') continue;
      cp[nombre] = function (...args) {
        try { const o = opcionesDe(args.slice(1)); if (o && 'env' in o && !conservaTraza(o.env)) escribir(`! ${nombre} ${String(args[0]).slice(0, 120).replace(/\s+/g, ' ')} sin la traza en env`); } catch { /* nada */ }
        return orig.apply(this, args);
      };
    }
    // los `import { spawnSync } from 'node:child_process'` ven las versiones envueltas
    try { Module.syncBuiltinESMExports(); } catch { /* nada */ }
  } catch { /* la traza nunca rompe un test */ }
}
