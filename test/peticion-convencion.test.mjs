// CONVENCION DE PETICION (PR/MR) (#94). Tres niveles, por orden:
//   1) la que define el repo en su config (flujo.peticion): FARO no trae reglas de ninguna organizacion;
//   2) si no, la que se DETECTA en el repo: la plantilla de MR/PR y sus encabezados '##';
//   3) si tampoco, el estandar FARO: 'tipo(alcance): PREFIJO-N descripcion' + Ticket · Que cambia ·
//      Por que · Como se probo. El prefijo sale del tipo, coherente con la etiqueta (FEAT/BUG/TASK).
// Ademas el cuerpo se ANALIZA: secciones vacias o de relleno no abren la peticion; las pobres avisan.
import { test } from 'node:test';
import assert from 'node:assert';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const require = createRequire(import.meta.url);
const P = require(path.join(HOOKS, 'lib', 'peticion.js'));
const FLUJO = require(path.join(HOOKS, 'lib', 'flujo.js'));

const ficheros = (mapa) => ({ leer: (rel) => (rel in mapa ? mapa[rel] : null), listar: (dir) => Object.keys(mapa).filter((k) => path.posix.dirname(k) === dir).map((k) => path.posix.basename(k)) });

const BUENO = [
  '## Qué cambia', '', '- El título se adapta a la convención del repo.', '- El cuerpo se comprueba antes de abrir.', '',
  '## Por qué', '', 'La política del grupo rechazaba el MR en el pipeline, cuando ya estaba abierto.', '',
  '## Cómo se probó', '', '- `node test/run.js test/peticion-convencion.test.mjs`: 12 tests en verde.',
].join('\n');

test('sin config ni plantilla: estandar FARO (ticket por tipo, 4 secciones)', () => {
  const c = P.convencion({ config: {}, ficheros: ficheros({}) });
  assert.strictEqual(c.origen, 'faro');
  assert.deepStrictEqual(c.secciones, ['Ticket', 'Qué cambia', 'Por qué', 'Cómo se probó']);
  assert.strictEqual(P.prefijoDe('feat', c), 'FEAT');
  assert.strictEqual(P.prefijoDe('fix', c), 'BUG');
  assert.strictEqual(P.prefijoDe('docs', c), 'TASK');
  assert.strictEqual(P.prefijoDe('chore', c), 'TASK');
});

test('la config del repo manda sobre la plantilla y el estandar', () => {
  const config = { peticion: { tipos: ['feat', 'fix', 'bugfix', 'chore'], prefijos: { feat: 'FEAT', fix: 'BUG', chore: 'TECH' }, alcance_obligatorio: true, secciones: ['Ticket', 'Qué cambia', 'Por qué', 'Cómo se probó'] } };
  const c = P.convencion({ config, ficheros: ficheros({ '.gitlab/merge_request_templates/Default.md': '## Resumen\n' }) });
  assert.strictEqual(c.origen, 'repo');
  assert.strictEqual(c.alcanceObligatorio, true);
  assert.strictEqual(P.prefijoDe('chore', c), 'TECH');
  assert.deepStrictEqual(c.tipos, ['feat', 'fix', 'bugfix', 'chore']);
});

test('sin config: se detecta la plantilla de MR/PR del repo y sus secciones', () => {
  const gl = P.convencion({ config: {}, ficheros: ficheros({ '.gitlab/merge_request_templates/Default.md': '## Ticket\n\n<clave>\n\n## Resumen\n\n## Riesgos\n' }) });
  assert.strictEqual(gl.origen, 'plantilla');
  assert.strictEqual(gl.plantilla, '.gitlab/merge_request_templates/Default.md');
  assert.deepStrictEqual(gl.secciones, ['Ticket', 'Resumen', 'Riesgos']);
  const gh = P.convencion({ config: {}, ficheros: ficheros({ '.github/pull_request_template.md': '### Qué cambia\n### Pruebas\n' }) });
  assert.deepStrictEqual(gh.secciones, ['Qué cambia', 'Pruebas']);
});

test('titulo: anade alcance y ticket desde la issue; respeta --ticket', () => {
  const c = P.convencion({ config: {}, ficheros: ficheros({}) });
  const r = P.titulo('feat: convención de petición', { issue: 94, alcanceDefecto: 'peticion' }, c);
  assert.strictEqual(r.titulo, 'feat(peticion): FEAT-94 convención de petición');
  assert.deepStrictEqual(r.errores, []);
  const t = P.titulo('fix(oidc): sub fijo', { issue: 36, ticket: 'DFP-1234' }, c);
  assert.strictEqual(t.titulo, 'fix(oidc): DFP-1234 sub fijo');
  const ya = P.titulo('feat(oidc): FEAT-36 Identity habla OIDC (#36)', { issue: 36 }, c);
  assert.strictEqual(ya.titulo, 'feat(oidc): FEAT-36 Identity habla OIDC (#36)', 'si ya lleva ticket no se duplica');
  // El tipo sigue decidiendo la version que publica el CI.
  assert.strictEqual(FLUJO.bumpDe([r.titulo]), 'minor');
});

test('titulo: tipo no admitido por la convencion -> el equivalente permitido', () => {
  const c = P.convencion({ config: { peticion: { tipos: ['feat', 'fix', 'bugfix', 'chore'] } }, ficheros: ficheros({}) });
  assert.strictEqual(P.titulo('docs(readme): guía nueva', { issue: 5 }, c).titulo, 'chore(readme): TASK-5 guía nueva');
  assert.strictEqual(P.titulo('refactor(api): separar capas', { issue: 6 }, c).titulo, 'chore(api): TASK-6 separar capas');
  const solo = P.convencion({ config: { peticion: { tipos: ['feat', 'bugfix'] } }, ficheros: ficheros({}) });
  assert.strictEqual(P.titulo('fix(api): nulo', { issue: 7 }, solo).titulo, 'bugfix(api): BUG-7 nulo');
});

test('titulo: alcance obligatorio sin forma de deducirlo -> error claro', () => {
  const c = P.convencion({ config: { peticion: { alcance_obligatorio: true } }, ficheros: ficheros({}) });
  const r = P.titulo('feat: algo', { issue: 3 }, c);
  assert.match(r.errores.join(' '), /alcance/i);
});

test('alcanceDeRutas: el modulo mas tocado, saltando carpetas genericas', () => {
  assert.strictEqual(P.alcanceDeRutas(['src/oidc/a.ts', 'src/oidc/b.ts', 'src/db/c.ts', 'test/oidc.test.ts']), 'oidc');
  assert.strictEqual(P.alcanceDeRutas(['plugins/faro/hooks/lib/peticion.js', 'plugins/faro/hooks/harness.js']), 'hooks');
  assert.strictEqual(P.alcanceDeRutas(['README.md']), null);
});

test('cuerpo: equivalencias de nombre y Ticket rellenado con la issue', () => {
  const c = P.convencion({ config: {}, ficheros: ficheros({}) });
  const cuerpo = BUENO.replace('## Cómo se probó', '## Cómo se ha probado').replace('## Qué cambia', '## Que cambia');
  const r = P.cuerpo(cuerpo, { issue: 94, ticket: 'FEAT-94' }, c);
  assert.deepStrictEqual(r.errores, []);
  assert.match(r.cuerpo, /^## Ticket\n\nFEAT-94 · #94/m);
  assert.match(r.cuerpo, /^## Cómo se probó$/m);
  assert.match(r.cuerpo, /^## Qué cambia$/m);
  assert.strictEqual(r.cuerpo.indexOf('## Ticket'), 0, 'Ticket va el primero');
});

test('cuerpo vacio: se redacta con los hechos (commits, tests, objetivo de la issue)', () => {
  const c = P.convencion({ config: {}, ficheros: ficheros({}) });
  const r = P.cuerpo('', { issue: 94, ticket: 'FEAT-94', hechos: {
    commits: ['feat(peticion): convención del repo', 'test: casos de plantilla'],
    tests: ['test/peticion-convencion.test.mjs'],
    objetivo: 'Que toda petición cumpla la convención que le toca y explique bien el cambio.',
  } }, c);
  assert.deepStrictEqual(r.errores, []);
  assert.match(r.cuerpo, /## Qué cambia\n\n- convención del repo\n- casos de plantilla/);
  assert.match(r.cuerpo, /## Por qué\n\nQue toda petición cumpla/);
  assert.match(r.cuerpo, /## Cómo se probó\n\n- `test\/peticion-convencion\.test\.mjs`/);
});

test('cuerpo: seccion que falta sin hechos, vacia o de relleno -> error que dice cual', () => {
  const c = P.convencion({ config: {}, ficheros: ficheros({}) });
  const r = P.cuerpo('## Qué cambia\n\n- algo concreto que cambia\n\n## Por qué\n\n<motivo>\n\n## Cómo se probó\n\nTODO', { issue: 1 }, c);
  assert.match(r.errores.join(' | '), /Por qué/);
  assert.match(r.errores.join(' | '), /Cómo se probó/);
  assert.doesNotMatch(r.errores.join(' | '), /Qué cambia/);
  const falta = P.cuerpo('## Qué cambia\n\n- x cambia de verdad aquí', { issue: 1 }, c);
  assert.match(falta.errores.join(' | '), /falta.*Por qué/i);
});

test('calidad: secciones pobres avisan diciendo cual y por que', () => {
  const c = P.convencion({ config: {}, ficheros: ficheros({}) });
  const r = P.cuerpo('## Qué cambia\n\nCambios varios.\n\n## Por qué\n\nconvención de petición\n\n## Cómo se probó\n\nFunciona bien.', { issue: 2, titulo: 'feat(x): TASK-2 convención de petición' }, c);
  assert.deepStrictEqual(r.errores, []);
  const t = r.avisos.join(' | ');
  assert.match(t, /Qué cambia.*puntos/);
  assert.match(t, /Por qué.*título/);
  assert.match(t, /Cómo se probó.*(test|comando)/);
});

test('el bug sigue llevando Causa · Arreglo · Test ademas de la convencion', () => {
  const c = P.convencion({ config: {}, ficheros: ficheros({}) });
  const r = P.cuerpo(BUENO + '\n\n## Causa\n\nnull sin comprobar\n\n## Arreglo\n\nse comprueba\n\n## Test\n\nregresion', { issue: 9 }, c);
  assert.deepStrictEqual(r.errores, []);
  assert.match(r.cuerpo, /## Causa/);
});
