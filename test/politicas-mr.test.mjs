// MR bloqueado por una política de aprobación (licencias, hallazgos de seguridad): 'pr ver' lo dice y
// 'pr bypass' guía al agente en el navegador, solo si la cuenta tiene excepción y con el motivo de la persona.
import { test } from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const P = createRequire(import.meta.url)(path.join(HOOKS, 'lib', 'politicas-mr.js'));

const licencias = { name: 'Licencias denegadas', rule_type: 'report_approver', report_type: 'license_scanning', approved: false, approvals_required: 1 };
const normal = { name: 'Revisión', rule_type: 'regular', approved: false, approvals_required: 1 };

test('detecta la política pendiente; ignora las reglas normales y las ya aprobadas', () => {
  const mr = { state: 'opened', detailed_merge_status: 'not_approved' };
  const b = P.bloqueoPorPolitica(mr, [licencias, normal]);
  assert.deepStrictEqual(b.politicas, [{ nombre: 'Licencias denegadas', tipo: 'licencias', faltan: 1 }]);
  assert.strictEqual(P.bloqueoPorPolitica(mr, [normal]), null);
  assert.strictEqual(P.bloqueoPorPolitica(mr, [{ ...licencias, approved: true }]), null);
  assert.strictEqual(P.bloqueoPorPolitica({ state: 'merged' }, [licencias]), null);
});

test('también por el estado de fusión aunque las reglas no lleguen (policies_denied)', () => {
  const b = P.bloqueoPorPolitica({ state: 'opened', detailed_merge_status: 'policies_denied' }, []);
  assert.ok(b && b.estado === 'policies_denied');
});

test('el motivo lo da la persona: obligatorio, con sustancia y en una línea', () => {
  assert.match(P.motivoValido(''), /--motivo/);
  assert.match(P.motivoValido('ok'), /corto/);
  assert.match(P.motivoValido('una razón larga\ncon salto'), /una sola linea/);
  assert.strictEqual(P.motivoValido('MIT-0 aprobada por legal el 2026-12-18 (ticket LEG-12)'), null);
});

test('las instrucciones abren el MR en Chrome, paran si no hay bypass y no fusionan', () => {
  const b = P.bloqueoPorPolitica({ state: 'opened' }, [licencias]);
  const txt = P.instrucciones({ url: 'https://gitlab.com/g/p/-/merge_requests/7', iid: 7, b, motivo: 'MIT-0 aprobada por legal (LEG-12)' }).join('\n');
  assert.match(txt, /mcp__claude-in-chrome/);
  assert.match(txt, /merge_requests\/7/);
  assert.match(txt, /Motivo \(de la persona, literal\): MIT-0 aprobada por legal \(LEG-12\)/);
  assert.match(txt, /Si NO aparece.*PARA aqui/s);
  assert.match(txt, /No fusiona/);
  assert.match(P.pista(b, 7), /pr bypass 7 --motivo/);
});

test('GitLab: pr ver avisa del bloqueo y pr bypass da las instrucciones del MR real', async () => {
  const fs = await import('node:fs'); const os = await import('node:os');
  const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `faro-${n}-`));
  process.env.HOME = tmp('home'); process.env.USERPROFILE = process.env.HOME; process.env.FARO_CONFIG_PATH = path.join(process.env.HOME, '.faro.json');
  const mod = await import(`file://${path.join(HOOKS, 'lib', 'forge-gitlab.js').replace(/\\/g, '/')}`);
  const a = mod.default({
    ROOT: tmp('root'), git: () => '', specBase: 'gestion/cambios',
    forge: () => ({ forge: 'gitlab', host: 'gitlab.com', owner: 'g', project: 'p', path: 'g/p' }),
    tokenPara: () => 'tok', guardarToken: () => {}, faroSchema: () => ({ enums: { labels: [] } }),
    fases: () => [], isDone: (e) => e === 'done', isActive: (e) => e === 'in_progress',
  });
  const mr = { iid: 7, state: 'opened', title: 't', source_branch: 'feat/7-x', target_branch: 'main', web_url: 'https://gitlab.com/g/p/-/merge_requests/7', detailed_merge_status: 'not_approved', head_pipeline: { status: 'success' } };
  globalThis.fetch = async (url) => {
    const u = String(url);
    const body = /merge_requests\/7\/approvals$/.test(u) ? { approved: false, approvals_left: 1, approvals_required: 1, approved_by: [], rules: [licencias] } : /merge_requests\/7$/.test(u) ? mr : null;
    return { ok: !!body, status: body ? 200 : 404, text: async () => JSON.stringify(body || {}), json: async () => body || {} };
  };
  const salida = []; const log = console.log; console.log = (...x) => salida.push(x.join(' '));
  try {
    await a.cmdPrVer('7');
    await a.cmdPrBypass('7', ['--motivo', 'MIT-0 aprobada por legal (LEG-12)']);
  } finally { console.log = log; }
  const txt = salida.join('\n');
  assert.match(txt, /Bloqueado por politica: 'Licencias denegadas' \(licencias\)/);
  assert.match(txt, /BYPASS DE POLITICA en !7/);
  assert.match(txt, /Abre https:\/\/gitlab\.com\/g\/p\/-\/merge_requests\/7/);
});
