// 'pr crear' abre la peticion en BORRADOR y 'pr listo' la saca de ahi: el CI corre UNA vez, cuando el
// trabajo esta validado. Caso real: MR abiertos ya listos + un push por paso = varios pipelines de 15 min.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const require = createRequire(import.meta.url);
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `faro-${n}-`));

function apiFalsa(prefijo, rutas) {
  const llamadas = [];
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url).replace(prefijo, ''); const metodo = (opts.method || 'GET').toUpperCase();
    const body = opts.body ? JSON.parse(typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body)) : null;
    llamadas.push({ metodo, ruta: u, body });
    for (const [re, metodoR, resp] of rutas) { if (re.test(u) && metodoR === metodo) { const r = resp(body); return { ok: r.status < 400, status: r.status, text: async () => JSON.stringify(r.body), json: async () => r.body }; } }
    return { ok: false, status: 404, text: async () => '{}', json: async () => ({ message: 'Not Found ' + u }) };
  };
  return llamadas;
}

async function github() {
  const mod = await import(`file://${path.join(HOOKS, 'lib', 'github.js').replace(/\\/g, '/')}`);
  const home = tmp('home'); const cfg = path.join(home, '.faro.json');
  fs.writeFileSync(cfg, JSON.stringify({ tokens: { 'github.com': { token: 'tok', forja: 'github', user: { login: 'fer' } } } }));
  process.env.FARO_CONFIG_PATH = cfg; process.env.FARO_GITHUB_TOKEN = ''; process.env.GITHUB_TOKEN = '';
  return mod.default({
    ROOT: tmp('root'), IS_TEMPLATE: false, specBase: 'gestion/cambios',
    git: (...a) => (a[0] === 'remote' ? 'git@github.com:org/repo.git' : ''),
    forge: () => ({ forge: 'github', host: 'github.com', owner: 'org', project: 'repo', path: 'org/repo' }),
    fases: () => [], isDone: (e) => e === 'done', isActive: (e) => e === 'in_progress',
  });
}
async function gitlab() {
  const mod = await import(`file://${path.join(HOOKS, 'lib', 'forge-gitlab.js').replace(/\\/g, '/')}`);
  process.env.HOME = tmp('home'); process.env.USERPROFILE = process.env.HOME; process.env.FARO_CONFIG_PATH = path.join(process.env.HOME, '.faro.json');
  return mod.default({
    ROOT: tmp('root'), git: () => '', specBase: 'gestion/cambios',
    forge: () => ({ forge: 'gitlab', host: 'gitlab.com', owner: 'g', project: 'p', path: 'g/p' }),
    tokenPara: () => 'tok', guardarToken: () => {}, faroSchema: () => ({ enums: { labels: [] } }),
    fases: () => [], isDone: (e) => e === 'done', isActive: (e) => e === 'in_progress',
  });
}

test('GitHub: crearPr en borrador manda draft:true; marcarListo usa markPullRequestReadyForReview', async () => {
  const a = await github();
  let pr = { number: 7, node_id: 'PR_7', html_url: 'https://github.com/org/repo/pull/7', title: 'feat: x', draft: true };
  const ll = apiFalsa('https://api.github.com/', [
    [/^repos\/org\/repo\/pulls$/, 'POST', (b) => ({ status: 201, body: { ...pr, draft: !!b.draft } })],
    [/^repos\/org\/repo\/pulls\?state=open&head=org:feat%2F7-x/, 'GET', () => ({ status: 200, body: [pr] })],
    [/^graphql$/, 'POST', () => { pr = { ...pr, draft: false }; return { status: 200, body: { data: {} } }; }],
  ]);
  const c = await a.crearPr({ titulo: 'feat: x', head: 'feat/7-x', base: 'main', borrador: true });
  assert.ok(c.ok && c.borrador, JSON.stringify(c));
  assert.strictEqual(ll.find((l) => l.metodo === 'POST' && /pulls$/.test(l.ruta)).body.draft, true);
  const r = await a.marcarListo('feat/7-x');
  assert.deepStrictEqual([r.ok, r.yaListo, r.numero, r.nodeId], [true, false, 7, 'PR_7']);
  assert.match(ll.find((l) => l.ruta === 'graphql').body.query, /markPullRequestReadyForReview/);
  const otra = await a.marcarListo('feat/7-x');
  assert.ok(otra.ok && otra.yaListo, 'ya lista: no repite la mutacion');
  assert.strictEqual(ll.filter((l) => l.ruta === 'graphql').length, 1);
});

test('GitHub: sin borrador no manda draft; sin peticion abierta, marcarListo lo dice', async () => {
  const a = await github();
  const ll = apiFalsa('https://api.github.com/', [
    [/^repos\/org\/repo\/pulls$/, 'POST', () => ({ status: 201, body: { number: 8, node_id: 'N', html_url: 'u', draft: false } })],
    [/^repos\/org\/repo\/pulls\?state=open/, 'GET', () => ({ status: 200, body: [] })],
  ]);
  await a.crearPr({ titulo: 'fix: y', head: 'fix/8-y', base: 'main' });
  assert.ok(!('draft' in ll[0].body));
  const r = await a.marcarListo('fix/8-y');
  assert.ok(!r.ok && /no tiene peticion abierta/.test(r.msg));
});

test('GitLab: crearPr en borrador antepone Draft:; marcarListo lo quita (PUT del titulo)', async () => {
  const a = await gitlab();
  let mr = { iid: 3, web_url: 'https://gitlab.com/g/p/-/merge_requests/3', title: 'Draft: feat(api): z', draft: true };
  const ll = apiFalsa('https://gitlab.com/api/v4/', [
    [/^projects\/g%2Fp\/merge_requests$/, 'POST', (b) => ({ status: 201, body: { ...mr, title: b.title } })],
    [/^projects\/g%2Fp\/merge_requests\?state=opened&source_branch=feat%2F3-z/, 'GET', () => ({ status: 200, body: [mr] })],
    [/^projects\/g%2Fp\/merge_requests\/3$/, 'PUT', (b) => { mr = { ...mr, title: b.title, draft: false }; return { status: 200, body: mr }; }],
  ]);
  const c = await a.crearPr({ titulo: 'feat(api): z', head: 'feat/3-z', base: 'main', borrador: true });
  assert.ok(c.ok && c.borrador, JSON.stringify(c));
  assert.strictEqual(ll[0].body.title, 'Draft: feat(api): z');
  const r = await a.marcarListo('feat/3-z');
  assert.deepStrictEqual([r.ok, r.yaListo, r.numero, r.titulo], [true, false, 3, 'feat(api): z']);
  assert.strictEqual(ll.find((l) => l.metodo === 'PUT').body.title, 'feat(api): z');
  const otra = await a.marcarListo('feat/3-z');
  assert.ok(otra.ok && otra.yaListo);
  assert.strictEqual(ll.filter((l) => l.metodo === 'PUT').length, 1);
});

test('flujo: borrador por defecto; se desactiva por config o FARO_PR_BORRADOR=0', () => {
  const F = require(path.join(HOOKS, 'lib', 'flujo.js'));
  assert.strictEqual(F.config({ env: {}, cfgRepo: {} }).borrador, true);
  assert.strictEqual(F.config({ env: {}, cfgRepo: { borrador: false } }).borrador, false);
  assert.strictEqual(F.config({ env: { FARO_PR_BORRADOR: '0' }, cfgRepo: {} }).borrador, false);
});

test('harness: pr crear no activa auto-merge en borrador; pr listo valida antes; terminar abre lista', () => {
  const src = fs.readFileSync(path.join(HOOKS, 'harness.js'), 'utf8');
  const crear = src.slice(src.indexOf('async function cmdPrCrear'), src.indexOf('async function cmdPrListo'));
  assert.match(crear, /m\.crearPr\(\{[^}]*borrador \}\)/);
  assert.match(crear, /if \(!borrador && autoMerge/);
  const listo = src.slice(src.indexOf('async function cmdPrListo'), src.indexOf('async function cmdTerminar'));
  const iVal = listo.indexOf("'validate', '--gates'"); const iPush = listo.indexOf('publicarRamaSiHaceFalta'); const iListo = listo.indexOf('m.marcarListo');
  assert.ok(listo.includes("git('status', '--porcelain')") && iVal > 0 && iVal < iPush && iPush < iListo, 'arbol limpio -> validar -> subir -> marcar lista');
  // Desfase: se trae la principal y, si la rama va por detras, se para ANTES de validar (y dice si chocaria).
  const iFetch = listo.indexOf("'fetch', '--quiet', 'origin', RAMA_PRINCIPAL"); const iDet = listo.indexOf('HEAD..origin/');
  assert.ok(iFetch > 0 && iFetch < iDet && iDet < iVal, 'fetch -> contar desfase -> validar');
  assert.match(listo, /conflictosEnSeco\(g, `origin\/\$\{RAMA_PRINCIPAL\}`, 'HEAD'\)/);
  assert.match(listo, /git rebase origin\//);
  const term = src.slice(src.indexOf('async function cmdTerminar'));
  assert.match(term, /'pr', 'crear', '--base', RAMA_PRINCIPAL, '--titulo', titulo, '--listo'/);
  assert.match(src, /cmd === 'pr' && process\.argv\[3\] === 'listo'/);
});

test('ESTADO.md al dia en cada PR (#115): pr crear y pr listo lo sincronizan con la forja; terminar pasa por pr crear', () => {
  const src = fs.readFileSync(path.join(HOOKS, 'harness.js'), 'utf8');
  const crear = src.slice(src.indexOf('async function cmdPrCrear'), src.indexOf('async function cmdPrListo'));
  const iSinc = crear.indexOf('await sincronizarEstadoEnRama(m)'); const iPub = crear.indexOf('publicarRamaSiHaceFalta');
  assert.ok(iSinc > 0 && iSinc < iPub, 'pr crear: sincroniza antes de subir');
  const listo = src.slice(src.indexOf('async function cmdPrListo'), src.indexOf('async function cmdTerminar'));
  const iS = listo.indexOf('await sincronizarEstadoEnRama(m)'); const iDet = listo.indexOf('HEAD..origin/'); const iVal = listo.indexOf("'validate', '--gates'");
  assert.ok(iDet > 0 && iDet < iS && iS < iVal, 'pr listo: tras comprobar el desfase y antes de validar');
  const sinc = src.slice(src.indexOf('async function sincronizarEstadoEnRama'));
  assert.match(sinc.slice(0, 300), /reconciliarTareas\(gh, \{ cerrar: true, marcar: true \}\)/);
  const term = src.slice(src.indexOf('async function cmdTerminar'), src.indexOf('async function cmdTerminar') + 6000);
  assert.ok(!term.includes('reconciliarTareas('), 'terminar no lo repite: lo hace pr crear');
  // El commit de ESTADO.md lleva solo ESTADO.md, aunque haya otras cosas preparadas.
  assert.match(src, /chore\(estado\): sincronizado con la forja[^\n]*'--', ESTADO_FILE\)/);
});

// Quitar el borrador en GitLab NO lanza pipeline: el del borrador se queda con los jobs en manual y el MR
// bloqueado. marcarListo lanza uno nuevo del MR (ya sin borrador, con los jobs normales).
test('GitLab: marcarListo lanza un pipeline nuevo del MR al quitar el borrador', async () => {
  const a = await gitlab();
  let mr = { iid: 4, web_url: 'u', title: 'Draft: fix: w', draft: true };
  const ll = apiFalsa('https://gitlab.com/api/v4/', [
    [/^projects\/g%2Fp\/merge_requests\?state=opened/, 'GET', () => ({ status: 200, body: [mr] })],
    [/^projects\/g%2Fp\/merge_requests\/4$/, 'PUT', (b) => { mr = { ...mr, title: b.title, draft: false }; return { status: 200, body: mr }; }],
    [/^projects\/g%2Fp\/merge_requests\/4\/pipelines$/, 'POST', () => ({ status: 201, body: { id: 99, web_url: 'p99' } })],
  ]);
  const r = await a.marcarListo('fix/4-w');
  assert.ok(r.ok && !r.yaListo && r.pipeline === 'p99', JSON.stringify(r));
  assert.strictEqual(ll.filter((l) => l.metodo === 'POST').length, 1);
});

test('GitLab: ya lista pero con el pipeline en manual (borrador quitado a mano) → lo relanza; si no, nada', async () => {
  const a = await gitlab();
  const mr = { iid: 5, web_url: 'u', title: 'fix: v', draft: false };
  let estado = 'manual';
  const ll = apiFalsa('https://gitlab.com/api/v4/', [
    [/^projects\/g%2Fp\/merge_requests\?state=opened/, 'GET', () => ({ status: 200, body: [mr] })],
    [/^projects\/g%2Fp\/merge_requests\/5\/pipelines\?per_page=1$/, 'GET', () => ({ status: 200, body: [{ id: 1, status: estado }] })],
    [/^projects\/g%2Fp\/merge_requests\/5\/pipelines$/, 'POST', () => ({ status: 201, body: { id: 2, web_url: 'p2' } })],
  ]);
  const r = await a.marcarListo('fix/5-v');
  assert.ok(r.ok && r.yaListo && r.pipeline === 'p2', JSON.stringify(r));
  estado = 'success';
  const r2 = await a.marcarListo('fix/5-v');
  assert.ok(r2.ok && r2.yaListo && !r2.pipeline);
  assert.strictEqual(ll.filter((l) => l.metodo === 'POST').length, 1);
});
