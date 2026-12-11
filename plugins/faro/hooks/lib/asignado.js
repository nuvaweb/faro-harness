'use strict';
// Quien recibe una tarea en asignar-tarea (#58), igual en GitHub y GitLab.
// '-' o 'nadie' en la posicion del login, o la marca --sin-asignar, crean la tarea SIN asignado:
// un agente que abre trabajo para otros no siempre sabe quien lo hara, y exigir un login lo bloqueaba.
// Con --sin-asignar el login se omite: se inserta '-' para que slug y cuerpo no se desplacen.

const VACIOS = new Set(['-', 'nadie', 'ninguno']);
const MARCA = '--sin-asignar';

function extraerAsignado(argv) {
  const sin = (argv || []).filter((a) => a !== MARCA);
  if (sin.length !== (argv || []).length) sin.splice(1, 0, '-');
  const crudo = String(sin[1] || '').replace(/^@/, '');
  const sinAsignar = VACIOS.has(crudo.toLowerCase());
  return { argv: sin, quien: sinAsignar ? '' : crudo, sinAsignar };
}

const AYUDA = "   <login> puede ser '-' (o --sin-asignar): la tarea se crea SIN asignado, para que la coja quien corresponda.";

module.exports = { extraerAsignado, AYUDA, MARCA };
