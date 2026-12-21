// lib/constancia.js — CONSTANCIA en la peticion de lo validado en local (puro, sin red ni git).
// 'pr crear' y 'pr listo' corren validate --gates antes de subir; sin esto, lo que paso en local solo lo veia
// quien lo lanzo y la persona que aprueba tenia que fiarse o leer el diff entero. Con esto cada MR/PR lleva un
// comentario con el SHA validado, cada gate (typecheck, lint, tests...) y su resultado, y los avisos de subida.
//   - resumenGates(gr): [name, {status, out, reutilizado}] de code.gateResults -> [{gate, estado, reutilizado, detalle}]
//   - comentario(v, {sha, sinValidar, avisos}): markdown del comentario; lleva MARCA para reconocerlo.
'use strict';

const MARCA = '<!-- faro:validacion-local -->';
const ICONO = { pass: '✅', fail: '❌', skip: '⏭️', deps: '⚠️', busy: '⏳' };
const ESTADO = { pass: 'pasa', fail: 'falla', skip: 'no aplica', deps: 'no evaluado (dependencias)', busy: 'no evaluado (saturado)' };

// DETALLE PUBLICO: el comentario va a la forja, asi que de la salida de un gate SOLO sale la linea de recuento de
// tests (p. ej. "ℹ pass 42"); nunca una linea libre, que podria llevar un token, una URL con credenciales o una
// @mencion. Aun asi se tachan patrones de credencial y se neutraliza markdown/HTML/@ por si el recuento los trae.
const RE_RECUENTO = /(\b\d+\s+(passed|pass|passing|failed|tests?)\b)|(^\s*ℹ\s+(pass|fail|tests)\s+\d+)|(\bTests?:\s+\d+)/i;
const RE_SECRETO = /([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@|\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|xox[abpr]-[\w-]{10,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{20,})\b|\bBearer\s+\S+|\b[A-Za-z0-9+/_-]{32,}={0,2}/g;
function seguro(t) {
  return String(t).replace(RE_SECRETO, (m, esquema) => (esquema ? `${esquema}[oculto]@` : '[oculto]'))
    .replace(/[`<>]/g, '').replace(/@/g, '@\u200b').replace(/\|/g, '\\|');
}
function lineaResumen(out) {
  const lineas = String(out || '').replace(/\u001b\[[0-9;]*m/g, '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && RE_RECUENTO.test(l));
  return lineas.length ? seguro(lineas.slice(-2).join(' · ')).slice(0, 160) : '';
}

function resumenGates(gr) {
  const out = [];
  for (const [nombre, r] of (gr || [])) {
    const x = r || {};
    out.push({ gate: String(nombre), estado: x.status || 'skip', reutilizado: Boolean(x.reutilizado), detalle: lineaResumen(x.out) });
  }
  return out;
}

const corto = (sha) => String(sha || '').slice(0, 8);

function comentario(v, { sha = '', sinValidar = false, avisos = [] } = {}) {
  const l = [MARCA, '### Validación local (FARO)', ''];
  if (sinValidar) {
    l.push(`⚠️ Subida con \`--sin-validar\`: **no se validó en local** \`${corto(sha)}\`. El CI es la única comprobación.`);
  } else if (!v || (v.sha && sha && v.sha !== sha)) {
    l.push(`ⓘ No hay validación local registrada para \`${corto(sha)}\` (sin gates de código en este repo, o se validó otro commit). El CI es la comprobación.`);
  } else {
    const gates = Array.isArray(v.gates) ? v.gates : [];
    const cuenta = (e) => gates.filter((g) => g.estado === e).length;
    const fallos = cuenta('fail'); const verdes = cuenta('pass'); const otros = gates.length - fallos - verdes;
    const resumen = gates.length ? [`${verdes} en verde`, fallos && `${fallos} en rojo`, otros && `${otros} sin evaluar o sin aplicar`].filter(Boolean).join(', ') : 'sin gates de código que correr';
    l.push(`${fallos ? '❌' : '✅'} \`validate --gates${v.completo ? ' --completo' : ''}\` sobre \`${corto(v.sha)}\`${v.fecha ? ` (${String(v.fecha).replace('T', ' ').slice(0, 16)} UTC)` : ''}: ${resumen}.`);
    if (v.alcance) l.push('', `> ${String(v.alcance).trim().split(/\r?\n/).join('\n> ')}`);
    if (gates.length) {
      l.push('', '| Gate | Resultado | Detalle |', '|---|---|---|');
      for (const g of gates) l.push(`| ${g.gate} | ${ICONO[g.estado] || '•'} ${ESTADO[g.estado] || g.estado}${g.reutilizado ? ' (reutilizado, sin cambios)' : ''} | ${g.detalle || ''} |`);
    }
  }
  if (avisos && avisos.length) {
    l.push('', '**Avisos de la subida** (no bloquean; justifícalos aquí si siguen):');
    for (const a of avisos.slice(0, 12)) l.push(`- ${a}`);
  }
  l.push('', '_Lo que el CI repite aquí es la comprobación final; esto es lo que ya pasó en la máquina de quien la abre._');
  return l.join('\n');
}

// SIN ENLACE DE SESION: la linea 'Claude-Session: https://claude.ai/code/...' solo la abre quien lanzo la sesion;
// para el resto del equipo es ruido. Lo que sirve en la peticion es la constancia de arriba (pruebas y resultado).
const RE_SESION = /^[ \t]*Claude-Session:[^\n]*\n?/gim;
const sinSesion = (texto) => String(texto || '').replace(RE_SESION, '').replace(/\n{3,}/g, '\n\n').trimEnd();

module.exports = { MARCA, resumenGates, comentario, lineaResumen, sinSesion };
