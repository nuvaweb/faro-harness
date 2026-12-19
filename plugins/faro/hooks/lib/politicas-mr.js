'use strict';
// lib/politicas-mr.js — MR bloqueado por una POLITICA de aprobacion (licencias, hallazgos de seguridad...).
// Puro: recibe el MR y sus reglas de aprobacion (API de GitLab) y devuelve que lo bloquea y como saltarlo.
//
// GitLab solo deja saltar una politica a quien la politica lo permite (bypass_settings: usuarios, grupos,
// roles), desde la web del MR y con un MOTIVO que queda en el MR. No hay API: lo aplica el agente en el
// navegador (Claude in Chrome) con la sesion de la persona. La propia forja es la autorizacion: si el boton
// de bypass no aparece, esa cuenta no puede, y se para ahi. El motivo lo da la PERSONA, nunca el agente:
// es la constancia de quien asume el riesgo.
// Doc: docs.gitlab.com/user/application_security/policies/merge_request_approval_policies/

// Reglas que crea una politica de aprobacion (no las de aprobacion normales ni las de code owners).
const ES_POLITICA = (r) => r && (r.rule_type === 'report_approver' || !!r.report_type || !!r.scan_result_policies || !!r.security_orchestration_policy_configuration_id);
const TIPO = { license_scanning: 'licencias', scan_finding: 'hallazgos de seguridad', any_merge_request: 'cualquier MR', code_coverage: 'cobertura' };

// bloqueoPorPolitica(mr, reglas) -> null | { politicas: [{ nombre, tipo, faltan }], estado }
function bloqueoPorPolitica(mr, reglas) {
  if (!mr || mr.state !== 'opened') return null;
  const pendientes = (Array.isArray(reglas) ? reglas : []).filter((r) => ES_POLITICA(r) && !r.approved);
  const estado = mr.detailed_merge_status || mr.merge_status || '';
  const porEstado = /polic|security_policy/.test(estado);
  if (!pendientes.length && !porEstado) return null;
  return {
    estado,
    politicas: pendientes.map((r) => ({ nombre: String(r.name || 'politica').slice(0, 120), tipo: TIPO[r.report_type] || r.report_type || 'politica', faltan: r.approvals_required })),
  };
}

const MOTIVO_MIN = 15;
// motivoValido(m) -> null si vale, o el porque no: el motivo queda en el MR y en la auditoria.
function motivoValido(m) {
  const t = String(m || '').trim();
  if (!t) return 'falta --motivo "<motivo>": lo da la persona que asume el bypass (no lo inventa el agente).';
  if (t.length < MOTIVO_MIN) return `el motivo es demasiado corto (${t.length} caracteres, minimo ${MOTIVO_MIN}): explica por que es aceptable saltar la politica.`;
  if (/[\r\n]/.test(t)) return 'el motivo va en una sola linea.';
  return null;
}

// pista(b, iid) -> una linea para 'pr ver' y 'pr listo' cuando hay bloqueo.
const pista = (b, iid) => `   ⛔ Bloqueado por politica${b.politicas.length > 1 ? 's' : ''}: ${b.politicas.map((p) => `'${p.nombre}' (${p.tipo})`).join(', ') || b.estado}. Si tu cuenta tiene excepcion, el MR muestra el bypass: harness.js pr bypass ${iid} --motivo "<tu motivo>"`;

// instrucciones({ url, iid, b, motivo }) -> lineas que guian al agente en el navegador. Sin coordenadas
// ni textos exactos de la web (cambian entre versiones de GitLab): describe el objetivo y cuando parar.
function instrucciones({ url, iid, b, motivo }) {
  return [
    `BYPASS DE POLITICA en !${iid}: ${b.politicas.map((p) => `'${p.nombre}' (${p.tipo})`).join(', ') || b.estado}`,
    `Motivo (de la persona, literal): ${motivo}`,
    '',
    'Hazlo en el navegador con la sesion de la persona (Claude in Chrome, mcp__claude-in-chrome__*):',
    `  1. Abre ${url} en una pestaña nueva.`,
    '  2. En el bloque de aprobaciones / politicas de seguridad del MR, busca la accion de bypass de la politica',
    '     (en GitLab: «Bypass» o «Bypass policy», a veces dentro del detalle de la politica bloqueante).',
    '  3. Si NO aparece: esta cuenta no tiene excepcion en esa politica. PARA aqui, no busques otra via, y dile a',
    '     la persona quien puede aprobarla (los aprobadores de la regla salen en harness.js pr ver).',
    '  4. Si aparece: pega el motivo tal cual (sin reescribirlo) y confirma. Solo esa politica, nada mas del MR.',
    `  5. Relee el estado: harness.js pr ver ${iid}  — la politica debe salir aprobada/omitida. Si no, informa tal cual.`,
    '',
    'No fusiona: el bypass solo levanta la politica. La fusion sigue su curso (auto-merge o pr mergear).',
  ];
}

module.exports = { bloqueoPorPolitica, motivoValido, pista, instrucciones, MOTIVO_MIN };
