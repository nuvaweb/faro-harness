// CONFLICTOS DE FUSION (lib/conflictos.js): con tren no se rebasa por ir detras; sin tren, rebase limpio
// automatico solo si la rama no esta publicada; recetas para generados; focos; consejos de forja y CI.
import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const HARNESS = path.join(HOOKS, 'harness.js');
const CF = createRequire(import.meta.url)(path.join(HOOKS, 'lib', 'conflictos.js'));
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `faro-${n}-`));
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8', timeout: 60000 });

test('alDia: con tren y sin conflictos sigue; sin tren rebasa solo si no esta publicada', () => {
  assert.strictEqual(CF.alDia({ detras: 0 }).accion, 'al-dia');
  assert.strictEqual(CF.alDia({ detras: 3, tren: true }).accion, 'tren');
  assert.strictEqual(CF.alDia({ detras: 3, tren: false, publicada: false }).accion, 'rebase');
  assert.strictEqual(CF.alDia({ detras: 3, tren: false, publicada: true }).accion, 'proponer');
  // Los conflictos paran SIEMPRE, con tren o sin el: el tren no resuelve conflictos.
  assert.strictEqual(CF.alDia({ detras: 3, tren: true, conflictos: ['a.ts'] }).accion, 'conflictos');
  // Sin merge-tree no se puede saber en seco: no se afirma nada.
  assert.strictEqual(CF.alDia({ detras: 3, tren: true, soportado: false }).accion, 'sin-saber');
});

test('receta: los generados se regeneran, no se resuelven a mano', () => {
  assert.strictEqual(CF.receta('pnpm-lock.yaml').tipo, 'lockfile');
  assert.match(CF.receta('pnpm-lock.yaml').pasos.join(' '), /pnpm install/);
  assert.strictEqual(CF.receta('packages/db/migrations/meta/_journal.json').tipo, 'migracion-drizzle');
  assert.match(CF.receta('packages/db/migrations/0042_x.sql').pasos.join(' '), /drizzle-kit check/);
  assert.match(CF.receta('ESTADO.md').pasos.join(' '), /estado-forja --escribir/);
  assert.strictEqual(CF.receta('apps/console/src/locales/es.json').tipo, 'i18n');
  assert.strictEqual(CF.receta('packages\\domain\\src\\index.ts').tipo, 'barrel');
  assert.strictEqual(CF.receta('src/servicio.ts'), null);
  const l = CF.lineasConflicto(['pnpm-lock.yaml', 'apps/web/pnpm-lock.yaml', 'src/x.ts'], { base: 'main', publicada: true }).join('\n');
  assert.match(l, /git rebase origin\/main/);
  assert.match(l, /misma receta que arriba/);
  assert.match(l, /force-with-lease/);
});

test('focos: cuenta por integracion (no por commit) y sugiere partir los de solo-añadir', () => {
  const bloque = (fs_) => `@@abc\n\n${fs_.join('\n')}\n`;
  const salida = [
    bloque(['pnpm-lock.yaml', 'packages/domain/src/index.ts', 'src/a.ts']),
    bloque(['pnpm-lock.yaml', 'packages/domain/src/index.ts', 'packages/domain/src/index.ts']),
    bloque(['pnpm-lock.yaml', 'packages/domain/src/index.ts', 'locales/es.json']),
    bloque(['src/b.ts']),
  ].join('');
  const r = CF.focos(salida);
  assert.strictEqual(r.integraciones, 4);
  const idx = r.focos.find((x) => x.fichero === 'packages/domain/src/index.ts');
  assert.strictEqual(idx.toques, 3, 'el mismo fichero dos veces en una integracion cuenta una');
  assert.strictEqual(idx.tipo, 'barrel');
  assert.match(idx.sugerencia, /exports/);
  assert.ok(!r.focos.some((x) => x.fichero === 'src/a.ts'), 'menos de 3 toques no es foco');
});

test('consejosIntegracion: tren activo, falta de merged results y metodo que obliga a rebasar', () => {
  const t = CF.consejosIntegracion({ forja: 'gitlab', tren: true, resultadosFusion: true, metodo: 'ff' });
  assert.ok(t.some((c) => c.ok === true && /Tren de fusion ACTIVO/.test(c.texto)));
  assert.ok(!t.some((c) => /OBLIGA a rebasar/.test(c.texto)), 'con tren, fast-forward no obliga a rebasar a mano');
  const sin = CF.consejosIntegracion({ forja: 'gitlab', tren: null, resultadosFusion: false, metodo: 'ff' }).map((c) => c.texto).join('\n');
  assert.match(sin, /Merged results pipelines/);
  assert.match(sin, /OBLIGA a rebasar/);
  assert.match(sin, /Merge commit/);
  assert.match(CF.consejosIntegracion({ forja: 'github', privado: false, org: true })[0].texto, /merge_group/);
});

test('revisarCiIntegracion: atajos por etiqueta dentro del tren, merge_group y cache remota de turbo', () => {
  const ci = 'workflow:\n  rules:\n    - if: $CI_PIPELINE_SOURCE == "merge_request_event"\nx:\n  script: if echo ",$CI_MERGE_REQUEST_LABELS," | grep -q ci::omitir; then exit 0; fi\n';
  const av = CF.revisarCiIntegracion(ci, { forja: 'gitlab', turbo: true }).join('\n');
  assert.match(av, /merge_train/);
  assert.match(av, /TURBO_REMOTE_CACHE_SIGNATURE_KEY/);
  const ok = ci.replace('if echo', 'if [ "$CI_MERGE_REQUEST_EVENT_TYPE" != "merge_train" ] && echo');
  assert.ok(!CF.revisarCiIntegracion(ok, { forja: 'gitlab' }).some((x) => /merge_train/.test(x)));
  assert.match(CF.revisarCiIntegracion('workflow:\n  rules:\n    - if: $CI_COMMIT_BRANCH\n', { forja: 'gitlab' }).join('\n'), /merge_request_event/);
  assert.match(CF.revisarCiIntegracion('on:\n  pull_request:\n', { forja: 'github' }).join('\n'), /merge_group/);
});

test('cableado: pr crear/listo pasan el tren a la comprobacion de desfase, rerere se activa y el tren encola', () => {
  const src = fs.readFileSync(HARNESS, 'utf8');
  const crear = src.slice(src.indexOf('async function cmdPrCrear'), src.indexOf('function exigirArbolLimpioYAlDia'));
  assert.match(crear, /const ajustes = await ajustesFusionDe\(m\);\s+if \(!borrador\) exigirArbolLimpioYAlDia\('No abro la peticion', \{ tren: Boolean\(ajustes && ajustes\.tren\) \}\)/);
  const listo = src.slice(src.indexOf('async function cmdPrListo'), src.indexOf('async function cmdTerminar'));
  assert.match(listo, /exigirArbolLimpioYAlDia\('No la marco lista', \{ tren:/);
  const ayuda = src.slice(src.indexOf('function exigirArbolLimpioYAlDia'), src.indexOf('async function cmdPrListo'));
  assert.ok(ayuda.indexOf('activarRerere()') < ayuda.indexOf("'fetch', '--quiet'"), 'rerere antes de cualquier rebase');
  assert.match(ayuda, /t\(\['rebase', '--abort'\]\)/, 'un rebase que falla se deshace');
  assert.match(ayuda, /git\('config', '--get', 'rerere\.enabled'\) !== null\) return/, 'respeta un rerere ya decidido');
  const gl = fs.readFileSync(path.join(HOOKS, 'lib', 'forge-gitlab-proyecto.js'), 'utf8');
  assert.match(gl, /merge_trains\/merge_requests\/\$\{numero\}`, \{ method: 'POST', body: \{ when_pipeline_succeeds: true/);
  const pr = fs.readFileSync(path.join(HOOKS, 'lib', 'forge-gitlab-proyecto.js'), 'utf8');
  assert.match(pr, /tren: v\(b\.merge_trains_enabled\)/);
  assert.match(src, /cmd === 'conflictos'\) cmdConflictos\(\)/);
});

test('harness.js conflictos: focos del historial de la principal, sin forja ni red', () => {
  const origen = tmp('conf-origen'); git(origen, 'init', '-q', '--bare', '-b', 'main');
  const dir = tmp('conf-repo');
  git(dir, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.email', 't@t'], ['user.name', 'T'], ['commit.gpgsign', 'false'], ['rerere.enabled', 'false']]) git(dir, 'config', k, v);
  git(dir, 'remote', 'add', 'origin', origen);
  for (let i = 0; i < 5; i++) {
    fs.appendFileSync(path.join(dir, 'index.ts'), `export * from './m${i}';\n`);
    fs.writeFileSync(path.join(dir, `m${i}.ts`), `export const v${i} = ${i};\n`);
    git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', `feat: m${i}`);
  }
  git(dir, 'push', '-q', 'origin', 'main');
  const r = spawnSync(process.execPath, [HARNESS, 'conflictos'], { cwd: dir, encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stderr + r.stdout);
  assert.match(r.stdout, /index\.ts — 5 \(100%\) \[barrel\]/);
  assert.match(r.stdout, /merge=union/);
  assert.match(r.stdout, /rerere sin activar|rerere activo/);
});
