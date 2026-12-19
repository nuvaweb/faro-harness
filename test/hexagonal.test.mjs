// Cambio 'hexagonal-verificada' (#280): FARO impulsa y verifica la arquitectura hexagonal en los repos
// de codigo. Un test por escenario del delta specs/hexagonal/spec.md.
//
// Dos niveles, como el diseno: el DOMINIO (lib/hexagonal.js, puro: recibe textos y la declaracion) y
// los ADAPTADORES (extractores por lenguaje y lectura de disco), mas el cableado en harness.js
// (comando 'hexagonal', aviso y gate de validate).
import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOKS = path.join(RAIZ, 'plugins', 'faro', 'hooks');
const HARNESS = path.join(HOOKS, 'harness.js');
const require = createRequire(import.meta.url);
const HX = require(path.join(HOOKS, 'lib', 'hexagonal.js'));
const LENG = require(path.join(HOOKS, 'lib', 'hexagonal-lenguajes.js'));

const SECCION = `## Hexagonal
- domain: \`src/*/domain/\`
- application: src/*/application/
- ports: src/*/ports/
- adapters: src/*/adapters/
- shared: src/shared/
- entrypoints: src/index.ts
- allowed: zod
`;
const ARQ = `# Arquitectura — t\n\n## Mapa de módulos\n- orders: pedidos\n\n${SECCION}\n## Testing\nnode --test\n`;

// Ficheros ya extraidos (como los entrega el adaptador) a partir de { rel: texto }.
const fich = (obj) => Object.entries(obj).map(([rel, texto]) => ({ rel, ...LENG.extraer(rel, texto) }));
const reglas = (r) => r.violaciones.map((v) => `${v.rel}:${v.regla}`);

// ---------- Requisito: la hexagonal se declara en ARCHITECTURE.md ----------

test('declaracion: lee capas, entrypoints y allowed de la seccion (con o sin backticks)', () => {
  const d = HX.leerDeclaracion(ARQ);
  assert.strictEqual(d.declarada, true);
  assert.deepStrictEqual(d.capas.domain, ['src/*/domain/']);
  assert.deepStrictEqual(d.capas.adapters, ['src/*/adapters/']);
  assert.deepStrictEqual(d.capas.shared, ['src/shared/']);
  assert.deepStrictEqual(d.entrypoints, ['src/index.ts']);
  assert.deepStrictEqual(d.allowed, ['zod']);
  assert.deepStrictEqual(d.errores, []);
});

test('declaracion: sin la seccion no esta declarada', () => {
  const d = HX.leerDeclaracion('# Arquitectura\n## Mapa de módulos\n- x\n');
  assert.strictEqual(d.declarada, false);
});

test('declaracion: una seccion sin domain es un error de declaracion y no da el repo por conforme', () => {
  const d = HX.leerDeclaracion('## Hexagonal\n- adapters: src/*/adapters/\n');
  assert.strictEqual(d.declarada, true);
  assert.ok(d.errores.some((e) => /domain/.test(e)), JSON.stringify(d.errores));
  const r = HX.comprobar(d, []);
  assert.strictEqual(r.conforme, false);
});

// ---------- Requisito: el dominio no depende de infraestructura ----------

test('domain que importa un adaptador: violacion domain → adapters con fichero y linea', () => {
  const d = HX.leerDeclaracion(ARQ);
  const r = HX.comprobar(d, fich({
    'src/orders/domain/order.ts': "import { z } from 'zod';\nimport { save } from '../adapters/memory/repo.ts';\n",
    'src/orders/adapters/memory/repo.ts': 'export const save = () => {};\n',
  }));
  const v = r.violaciones.find((x) => x.rel === 'src/orders/domain/order.ts');
  assert.ok(v, JSON.stringify(r.violaciones));
  assert.strictEqual(v.regla, 'domain → adapters');
  assert.strictEqual(v.linea, 2);
  assert.strictEqual(r.conforme, false);
});

test('domain que hace E/S (fetch o node:fs): violacion domain hace E/S', () => {
  const d = HX.leerDeclaracion(ARQ);
  const r = HX.comprobar(d, fich({
    'src/orders/domain/price.ts': 'export async function price() { return fetch("https://x"); }\n',
    'src/orders/domain/reader.ts': "import fs from 'node:fs';\nexport const read = () => fs.readFileSync('x');\n",
    'src/orders/domain/config.ts': 'export const k = process.env.KEY;\n',
  }));
  const rs = reglas(r);
  assert.ok(rs.includes('src/orders/domain/price.ts:domain hace E/S'), rs.join('\n'));
  assert.ok(rs.includes('src/orders/domain/reader.ts:domain hace E/S'), rs.join('\n'));
  assert.ok(rs.includes('src/orders/domain/config.ts:domain hace E/S'), rs.join('\n'));
});

test('domain con paquete permitido, shared o modulo sin E/S: sin violacion', () => {
  const d = HX.leerDeclaracion(ARQ);
  const r = HX.comprobar(d, fich({
    'src/orders/domain/order.ts': "import { z } from 'zod';\nimport path from 'node:path';\nimport { Id } from './id.ts';\nimport type { Repo } from '../ports/order-repository.ts';\nimport { Money } from '../../shared/money.ts';\n",
    'src/orders/domain/id.ts': 'export type Id = string;\n',
    'src/orders/ports/order-repository.ts': "import type { Id } from '../domain/id.ts';\nexport interface Repo { get(id: Id): unknown }\n",
    'src/shared/money.ts': 'export type Money = number;\n',
  }));
  assert.deepStrictEqual(r.violaciones, []);
  assert.strictEqual(r.conforme, true);
});

test('domain con paquete externo no permitido: violacion domain usa paquete externo', () => {
  const d = HX.leerDeclaracion(ARQ);
  const r = HX.comprobar(d, fich({ 'src/orders/domain/a.ts': "import axios from 'axios';\n" }));
  assert.deepStrictEqual(reglas(r), ['src/orders/domain/a.ts:domain usa paquete externo']);
});

test('domain que importa application: violacion domain → application', () => {
  const d = HX.leerDeclaracion(ARQ);
  const r = HX.comprobar(d, fich({ 'src/orders/domain/a.ts': "import { x } from '../application/place-order.ts';\n" }));
  assert.deepStrictEqual(reglas(r), ['src/orders/domain/a.ts:domain → application']);
});

test('shared no depende de ninguna capa de un contexto', () => {
  const d = HX.leerDeclaracion(ARQ);
  const r = HX.comprobar(d, fich({ 'src/shared/money.ts': "import { Order } from '../orders/domain/order.ts';\n" }));
  assert.deepStrictEqual(reglas(r), ['src/shared/money.ts:shared → domain']);
});

// ---------- Requisito: solo la composicion importa adaptadores ----------

test('caso de uso que importa un adaptador: violacion application → adapters', () => {
  const d = HX.leerDeclaracion(ARQ);
  const r = HX.comprobar(d, fich({
    'src/orders/application/place-order.ts': "import { save } from '../adapters/memory/repo.ts';\nimport { Order } from '../domain/order.ts';\n",
  }));
  assert.deepStrictEqual(reglas(r), ['src/orders/application/place-order.ts:application → adapters']);
});

test('la composicion cablea adaptadores y casos de uso sin violacion', () => {
  const d = HX.leerDeclaracion(ARQ);
  const r = HX.comprobar(d, fich({
    'src/index.ts': "import { save } from './orders/adapters/memory/repo.ts';\nimport { place } from './orders/application/place-order.ts';\nexport default { fetch: () => place(save) };\n",
    'src/orders/adapters/memory/repo.ts': "import fs from 'node:fs';\nexport const save = () => fetch('x');\n",
  }));
  assert.deepStrictEqual(r.violaciones, []);
});

// ---------- Requisito: Python con las mismas reglas ----------

test('python: domain que importa requests sin permitir: violacion domain usa paquete externo', () => {
  const d = HX.leerDeclaracion(ARQ);
  const r = HX.comprobar(d, fich({
    'src/orders/domain/fare.py': 'from dataclasses import dataclass\nimport requests\n',
  }));
  assert.deepStrictEqual(reglas(r), ['src/orders/domain/fare.py:domain usa paquete externo']);
  assert.strictEqual(r.violaciones[0].linea, 2);
});

test('python: domain que importa un adaptador por ruta absoluta o relativa', () => {
  const d = HX.leerDeclaracion(ARQ);
  const r = HX.comprobar(d, fich({
    'src/orders/domain/a.py': 'from src.orders.adapters.memory import save\n',
    'src/orders/domain/b.py': 'from ..adapters import memory\n',
    'src/orders/domain/c.py': 'import os\nx = os.environ["K"]\n',
  }));
  const rs = reglas(r);
  assert.ok(rs.includes('src/orders/domain/a.py:domain → adapters'), rs.join('\n'));
  assert.ok(rs.includes('src/orders/domain/b.py:domain → adapters'), rs.join('\n'));
  assert.ok(rs.includes('src/orders/domain/c.py:domain hace E/S'), rs.join('\n'));
});

// ---------- Requisito: plan de migracion ----------

test('plan: clasifica puros como domain y los que hacen E/S como adapters', () => {
  const p = HX.planMigracion(fich({
    'src/service.ts': "export const bring = () => fetch('https://x');\n",
    'src/calc.ts': 'export const sum = (a, b) => a + b;\n',
    'src/index.ts': "import { bring } from './service.ts';\n",
  }));
  assert.ok(p.domain.includes('src/calc.ts'), JSON.stringify(p));
  assert.ok(p.adapters.includes('src/service.ts'), JSON.stringify(p));
  assert.ok(p.entrypoints.includes('src/index.ts'), JSON.stringify(p));
  assert.match(p.seccion, /^## Hexagonal/m);
  assert.match(p.seccion, /- domain: src\/\*\/domain\//);
  assert.ok(p.pasos.length >= 3);
});

// ---------- Requisito: el dominio del analisis es puro ----------

test('motor: lib/hexagonal.js no hace E/S ni carga modulos; los adaptadores no se cargan desde el', () => {
  const src = fs.readFileSync(path.join(HOOKS, 'lib', 'hexagonal.js'), 'utf8')
    .replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const re of [/require\s*\(/, /\bprocess\./, /\bfs\./, /fetch\s*\(/]) assert.doesNotMatch(src, re);
  const harness = fs.readFileSync(HARNESS, 'utf8');
  assert.match(harness, /require\('\.\/lib\/hexagonal\.js'\)/);
});

// ---------- Cableado: comando y validate ----------

function repoCon(ficheros, { estado = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-hex-'));
  const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  git('config', 'commit.gpgsign', 'false');
  if (estado) {
    fs.mkdirSync(path.join(dir, 'documentos', 'funcional'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'documentos', 'funcional', 'f.md'), '# F\n## Fuera de alcance\n- Nada mas\n');
    fs.writeFileSync(path.join(dir, 'ESTADO.md'), `---
iniciativa: T
fases_total: 1
fase_actual: 1
owner: t
funcional: documentos/funcional/f.md
---

### Fase 1 · Una — in_progress
Lo que trae esta fase.
Objetivo: 2026-12-01
- [ ] #1 · Algo — @t
`);
  }
  for (const [rel, txt] of Object.entries(ficheros)) {
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), txt);
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'init');
  return dir;
}
const run = (dir, ...args) => spawnSync(process.execPath, [HARNESS, ...args], {
  cwd: dir, encoding: 'utf8', timeout: 90000, env: { ...process.env, CLAUDE_PROJECT_DIR: dir },
});
const bloqueantes = (salida) => String(salida).split(/Avisos \(NO bloquean/)[0];

const VIOLA = {
  'ARCHITECTURE.md': ARQ,
  'src/orders/domain/order.ts': "import { save } from '../adapters/memory/repo.ts';\n",
  'src/orders/adapters/memory/repo.ts': 'export const save = () => {};\n',
  'src/index.ts': "import { save } from './orders/adapters/memory/repo.ts';\n",
};

test('comando: harness.js hexagonal --json devuelve capas y violaciones, y sale con error', () => {
  const r = run(repoCon(VIOLA, { estado: false }), 'hexagonal', '--json');
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  const j = JSON.parse(r.stdout);
  const base = Array.isArray(j) ? j[0] : j;
  assert.deepStrictEqual(base.declaracion.capas.domain, ['src/*/domain/']);
  assert.strictEqual(base.violaciones[0].regla, 'domain → adapters');
});

test('comando: --plan propone la seccion sin tocar el arbol de trabajo', () => {
  const dir = repoCon({
    'ARCHITECTURE.md': '# Arquitectura\n## Mapa de módulos\n- x\n',
    'src/servicio.ts': "export const traer = () => fetch('https://x');\n",
    'src/calculo.ts': 'export const suma = (a, b) => a + b;\n',
  }, { estado: false });
  const r = run(dir, 'hexagonal', '--plan');
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /## Hexagonal/);
  assert.match(r.stdout, /src\/calculo\.ts/);
  const st = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }).stdout;
  assert.strictEqual(st.trim(), '', `el plan no debe escribir nada:\n${st}`);
});

test('validate --gates: con la hexagonal declarada y una violacion, error [hexagonal]', () => {
  // La rama trae la declaracion y la violacion: es nueva frente a main.
  const r = run(ramaSobre(repoCon({ 'src/x.ts': 'export const x = 1;\n' }), VIOLA), 'validate', '--gates');
  assert.notStrictEqual(r.status, 0, r.stdout);
  assert.match(bloqueantes(r.stdout), /\[hexagonal\]/);
});

test('validate: con codigo y sin seccion, aviso [hexagonal] que no tumba', () => {
  const dir = repoCon({
    'ARCHITECTURE.md': '# Arquitectura\n## Mapa de módulos\n- x\n',
    'src/a.ts': 'export const a = 1;\n',
  });
  const r = run(dir, 'validate');
  assert.doesNotMatch(bloqueantes(r.stdout), /\[hexagonal\]/);
  assert.match(r.stdout, /\[hexagonal\][^\n]*hexagonal --plan/);
});

// Trinquete en validate: la deuda que ya estaba en la principal avisa; lo que añade la rama bloquea.
function ramaSobre(dir, ficheros) {
  const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('branch', '-M', 'main');
  git('checkout', '-q', '-b', 'feat/1-algo');
  for (const [rel, txt] of Object.entries(ficheros)) {
    fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), txt);
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'cambio');
  return dir;
}

test('validate --gates: una rama que no toca la arquitectura no se bloquea por la deuda de main', () => {
  const dir = ramaSobre(repoCon(VIOLA), { 'src/orders/domain/otra.ts': 'export const otra = 1;\n' });
  const r = run(dir, 'validate', '--gates');
  assert.doesNotMatch(bloqueantes(r.stdout), /\[hexagonal\]/, r.stdout);
  assert.match(r.stdout, /\[hexagonal\][^\n]*deuda heredada de/);
});

test('validate --gates: una violación nueva en la rama bloquea', () => {
  const dir = ramaSobre(repoCon(VIOLA), { 'src/orders/domain/peor.ts': "import { save } from '../adapters/memory/repo.ts';\n" });
  const r = run(dir, 'validate', '--gates');
  assert.match(bloqueantes(r.stdout), /\[hexagonal\][^\n]*1 violación\(es\) nueva\(s\)[^\n]*peor\.ts/, r.stdout);
});

test('validate: repo documental sin ARCHITECTURE.md no dice nada de la hexagonal', () => {
  const r = run(repoCon({}), 'validate');
  assert.doesNotMatch(r.stdout, /hexagonal/i);
});

// ---------- /faro:code y revisores: la hexagonal se propone al nacer el codigo y se exige al revisar ----------

const leer = (...p) => fs.readFileSync(path.join(RAIZ, 'plugins', 'faro', ...p), 'utf8');

test('/faro:code scaffoldea hexagonal y la plantilla de ARCHITECTURE.md trae la seccion', () => {
  const s = leer('skills', 'code', 'SKILL.md');
  assert.match(s, /## Hexagonal/);
  for (const c of ['domain/', 'application/', 'ports/', 'adapters/', 'shared/', 'entrypoints/', 'src/*/domain/']) assert.ok(s.includes(c), `falta ${c}`);
  assert.match(s, /harness\.js" hexagonal/);
});

test('revisor-code y revisor-code-worker ejecutan harness.js hexagonal y la violacion es bloqueante', () => {
  for (const a of ['revisor-code.md', 'revisor-code-worker.md']) {
    const t = leer('agents', a);
    assert.match(t, /harness\.js" hexagonal/, a);
    assert.match(t, /bloqueante/i, a);
  }
  assert.match(leer('agents', 'revisor-code-worker.md'), /bindings[^\n]*adaptador/i);
});
