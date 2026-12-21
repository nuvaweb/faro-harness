// AJUSTES DE LA FORJA (#131, lib/forja-ajustes.js): leer y comparar con lo recomendado, aplicar por API y
// releer; sin permiso, mensaje preparado para el admin con el porque de cada ajuste. GitHub y GitLab.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const req = createRequire(import.meta.url);
const FA = req(path.join(HOOKS, 'lib', 'forja-ajustes.js'));

// Forja simulada: guarda lo que se le cambia; 'ignora' simula un campo que acepta y no guarda (plan).
function forja(forjaN, inicial, { status = 200, ignora = [] } = {}) {
  const estado = { ...inicial }; const llamadas = [];
  return {
    estado, llamadas,
    ad: {
      forja: forjaN, repo: 'org/repo', url: 'https://forja/org/repo/settings',
      leer: async () => ({ ok: true, status: 200, body: { ...estado } }),
      cambiar: async (body) => {
        llamadas.push(body);
        if (status !== 200) return { ok: false, status, body: { message: 'Must have admin rights to Repository.' } };
        for (const [k, v] of Object.entries(body)) if (!ignora.includes(k)) estado[k] = v;
        return { ok: true, status: 200, body: { ...estado } };
      },
    },
  };
}

test('comparar: ok, pendiente y desconocido (la forja no lo informa)', () => {
  const f = FA.comparar('github', { allow_auto_merge: true, allow_update_branch: false, delete_branch_on_merge: null });
  const por = Object.fromEntries(f.map((x) => [x.key, x]));
  assert.strictEqual(por.allow_auto_merge.ok, true);
  assert.strictEqual(por.allow_update_branch.ok, false);
  assert.strictEqual(por.delete_branch_on_merge.unknown, true);
  assert.deepStrictEqual(FA.cambiosDe(f), { allow_update_branch: true }, 'lo desconocido no se toca');
});

test('GitLab: sin .gitlab-ci.yml no recomienda exigir pipeline ni tren (bloquearia todo); squash acepta always', () => {
  const sin = FA.comparar('gitlab', {}, { tieneCi: false }).map((x) => x.key);
  assert.ok(!sin.includes('only_allow_merge_if_pipeline_succeeds'));
  assert.ok(!sin.includes('merge_trains_enabled'));
  const con = FA.comparar('gitlab', { squash_option: 'always' }, { tieneCi: true });
  assert.ok(con.some((x) => x.key === 'merge_trains_enabled'));
  assert.strictEqual(con.find((x) => x.key === 'squash_option').ok, true);
});

test('sin --aplicar solo informa y deja el mensaje para el admin; no cambia nada', async () => {
  const s = forja('github', { allow_auto_merge: false, allow_update_branch: true, delete_branch_on_merge: true, allow_squash_merge: true });
  const r = await FA.ejecutar(s.ad);
  assert.strictEqual(r.codigo, 0);
  assert.strictEqual(s.llamadas.length, 0);
  assert.match(r.lineas.join('\n'), /✖ Permitir auto-merge\s+false → true/);
  assert.match(r.mensaje, /Permitir auto-merge — Settings > General > Pull Requests > Allow auto-merge\n  Por que: /);
});

test('--aplicar con permiso: cambia solo lo que falta y lo relee', async () => {
  const s = forja('gitlab', { only_allow_merge_if_pipeline_succeeds: true, remove_source_branch_after_merge: false, merge_pipelines_enabled: false, merge_trains_enabled: false, squash_option: 'default_off' });
  const r = await FA.ejecutar(s.ad, { aplicar: true, ctx: { tieneCi: true } });
  assert.strictEqual(r.codigo, 0);
  assert.deepStrictEqual(s.llamadas, [{ remove_source_branch_after_merge: true, merge_pipelines_enabled: true, merge_trains_enabled: true, squash_option: 'default_on' }]);
  assert.match(r.lineas.join('\n'), /✅ Ajustes aplicados/);
});

test('--aplicar sin permiso (403): no falla en silencio, pide al admin y explica el motivo', async () => {
  const s = forja('github', { allow_auto_merge: false, allow_update_branch: false, delete_branch_on_merge: true, allow_squash_merge: true }, { status: 403 });
  const r = await FA.ejecutar(s.ad, { aplicar: true });
  assert.strictEqual(r.codigo, 1); assert.strictEqual(r.sinPermiso, true);
  const t = r.lineas.join('\n');
  assert.match(t, /No tienes permiso para cambiarlos \(HTTP 403\)\. Para esto es necesario que el admin del repo los active/);
  assert.match(t, /rol admin active estos ajustes \(https:\/\/forja\/org\/repo\/settings\)/);
  assert.match(t, /Por que: 'pr crear' activa el auto-merge/);
  assert.ok(!/Borrar la rama/.test(r.mensaje), 'el mensaje solo pide lo que falta');
});

test('la forja acepta y no guarda (plan): se detecta al releer y se pide al admin', async () => {
  const s = forja('gitlab', { remove_source_branch_after_merge: true, squash_option: 'default_on', merge_pipelines_enabled: false, merge_trains_enabled: false, only_allow_merge_if_pipeline_succeeds: true }, { ignora: ['merge_trains_enabled'] });
  const r = await FA.ejecutar(s.ad, { aplicar: true, ctx: { tieneCi: true } });
  assert.strictEqual(r.codigo, 1);
  assert.match(r.lineas.join('\n'), /acepto el cambio pero Trenes de fusion sigue\(n\) igual/);
  assert.match(r.mensaje, /Maintainer u Owner/);
});

test('sin token o sin lectura: lo dice y no inventa', async () => {
  const a = await FA.ejecutar({ forja: 'github', repo: 'o/r', leer: async () => ({ ok: false, sinToken: true }) });
  assert.strictEqual(a.codigo, 2);
  const b = await FA.ejecutar({ forja: 'gitlab', repo: 'o/r', leer: async () => ({ ok: false, status: 404 }) });
  assert.match(b.lineas[0], /HTTP 404\): tu token no ve el repo/);
});

test('adaptadores: GitHub PATCH repos/<org>/<repo>; GitLab PUT projects/<ruta codificada>', async () => {
  const vistos = [];
  const gh = FA.adaptadorGithub({ ghRepo: () => ({ org: 'o', repo: 'r' }), ghApi: async (p, o) => { vistos.push([p, (o && o.method) || 'GET']); return { ok: true }; } });
  await gh.leer(); await gh.cambiar({ a: 1 });
  const gl = FA.adaptadorGitlab({ ruta: 'g/sub/p', host: 'gitlab.com', api: async (p, o) => { vistos.push([p, (o && o.method) || 'GET']); return { ok: true }; } });
  await gl.cambiar({ a: 1 });
  assert.deepStrictEqual(vistos, [['repos/o/r', 'GET'], ['repos/o/r', 'PATCH'], ['projects/g%2Fsub%2Fp', 'PUT']]);
  assert.strictEqual(gl.url, 'https://gitlab.com/g/sub/p/-/settings/merge_requests');
});

test('harness: forja ajustes cableado antes del informe de forja', () => {
  const h = fs.readFileSync(path.join(HOOKS, 'harness.js'), 'utf8');
  assert.ok(h.indexOf("process.argv[3] === 'ajustes') cmdForjaAjustes()") < h.indexOf("cmd === 'forja') FORGE.cmdForge(git);"));
});

test('forja ajustes: con Changesets recomienda que Actions abra PR, y el adaptador usa el endpoint de workflow', async () => {
  assert.ok(!FA.comparar('github', {}, {}).some((f) => f.key === 'can_approve_pull_request_reviews'));
  assert.ok(FA.comparar('github', {}, { changesets: true }).some((f) => f.key === 'can_approve_pull_request_reviews'));
  const llamadas = [];
  const ghApi = async (p, o = {}) => { llamadas.push([o.method || 'GET', p, o.body]); return { ok: true, status: 200, body: p.endsWith('/workflow') ? { can_approve_pull_request_reviews: false } : { allow_auto_merge: true } }; };
  const ad = FA.adaptadorGithub({ ghApi, ghRepo: () => ({ org: 'o', repo: 'r' }) });
  assert.deepStrictEqual((await ad.leer()).body, { allow_auto_merge: true, can_approve_pull_request_reviews: false });
  // Amplia permisos (Actions tambien puede aprobar PR): se informa, pero --aplicar no lo cambia sin la opcion.
  const sinOpt = FA.comparar('github', { can_approve_pull_request_reviews: false }, { changesets: true });
  assert.deepStrictEqual(FA.cambiosDe(sinOpt), {});
  assert.deepStrictEqual(FA.cambiosDe(FA.comparar('github', { can_approve_pull_request_reviews: false }, { changesets: true, optIn: ['--permitir-pr-de-actions'] })), { can_approve_pull_request_reviews: true });
  const r = await FA.ejecutar({ forja: 'github', repo: 'o/r', leer: async () => ({ ok: true, body: { allow_auto_merge: true, allow_update_branch: true, delete_branch_on_merge: true, allow_squash_merge: true, can_approve_pull_request_reviews: false } }), cambiar: async () => { throw new Error('no debe cambiar'); } }, { aplicar: true, ctx: { changesets: true } });
  assert.equal(r.codigo, 0);
  assert.match(r.lineas.join('\n'), /amplia permisos[^]*--permitir-pr-de-actions/);
  await ad.cambiar({ allow_auto_merge: true, can_approve_pull_request_reviews: true });
  assert.deepStrictEqual(llamadas.slice(2), [['PATCH', 'repos/o/r', { allow_auto_merge: true }], ['PUT', 'repos/o/r/actions/permissions/workflow', { can_approve_pull_request_reviews: true }]]);
});
