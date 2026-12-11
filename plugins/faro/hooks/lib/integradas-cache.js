// lib/integradas-cache.js — que ramas de trabajo ya estan integradas, sin repetir 'git merge-tree' (#81).
//
// Medido en el repo motor: el arranque tardaba 10,5 s y ~5 s eran un 'merge-tree' por rama, y DOS
// veces cada una. Integrada es para siempre (la base solo avanza): se guarda por sha de la rama.
// No integrada depende de la base: se guarda por sha de la rama + sha de la base. Puro: 'comprobar'
// hace el git de verdad y quien llama lee y guarda la cache.
'use strict';

function integradasConCache({ ramas = [], baseSha = '', previo = null, comprobar }) {
  const antes = previo || {};
  const cache = { integradas: {}, no: {} };
  const integradas = new Set();
  for (const { nombre, sha } of ramas) {
    const claveNo = `${sha}@${baseSha}`;
    let ok;
    if (sha && antes.integradas && antes.integradas[sha]) ok = true;
    else if (sha && baseSha && antes.no && antes.no[claveNo]) ok = false;
    else ok = Boolean(comprobar(nombre));
    if (ok) { integradas.add(nombre); if (sha) cache.integradas[sha] = 1; } else if (sha && baseSha) cache.no[claveNo] = 1;
  }
  return { integradas, cache };
}

module.exports = { integradasConCache };
