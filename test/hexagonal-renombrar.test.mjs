// Renombrado a la convencion hexagonal en ingles (decision 2026-11-29): harness.js hexagonal --renombrar
// muestra el plan; con --aplicar hace git mv de las carpetas, reescribe los imports y la seccion
// '## Hexagonal' de ARCHITECTURE.md. Se niega con el arbol sucio.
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
const RN = require(path.join(HOOKS, 'lib', 'hexagonal-renombrar.js'));
const LENG = require(path.join(HOOKS, 'lib', 'hexagonal-lenguajes.js'));
const fich = (obj) => Object.entries(obj).map(([rel, texto]) => ({ rel, ...LENG.extraer(rel, texto) }));

const ARQ_ES = `# Arquitectura

## Hexagonal
- dominio: src/*/dominio/
- aplicación: src/*/aplicacion/
- puertos: src/*/puertos/
- adaptadores: \`src/*/adaptadores/\`
- compartido: src/compartido/
- composicion: src/entradas/
- permitidos: zod

## Otra
- dominio: esto no se toca
`;

// ---------- motor ----------

test('plan: carpetas, imports y contrato al inglés; lo profundo se mueve primero', () => {
  const p = RN.planRenombrado(ARQ_ES, fich({
    'src/leads/dominio/lead.ts': "import { Money } from '../../compartido/money.ts';",
    'src/leads/aplicacion/qualify.ts': "import { Lead } from '../dominio/lead.ts';\nimport { z } from 'zod';\nimport d from 'dominio';",
    'src/leads/adaptadores/memory/repo.ts': "import type { LeadRepository } from '../../puertos/lead-repository.ts';",
    'src/leads/puertos/lead-repository.ts': 'export interface LeadRepository {}',
    'src/compartido/money.ts': 'export type Money = number;',
    'src/entradas/worker.ts': "import { qualify } from '../leads/aplicacion/qualify.ts';",
  }), (rel) => rel === 'src');
  assert.deepStrictEqual(p.movimientos.map((m) => `${m.de}→${m.a}`), [
    'src/leads/adaptadores→src/leads/adapters',
    'src/leads/aplicacion→src/leads/application',
    'src/leads/dominio→src/leads/domain',
    'src/leads/puertos→src/leads/ports',
    'src/compartido→src/shared',
    'src/entradas→src/entrypoints',
  ]);
  assert.deepStrictEqual(p.omitidos, []);
  const ed = p.ediciones.map((e) => `${e.rel}:${e.linea}:${e.a}`).sort();
  assert.deepStrictEqual(ed, [
    'src/entrypoints/worker.ts:1:../leads/application/qualify.ts',
    'src/leads/adapters/memory/repo.ts:1:../../ports/lead-repository.ts',
    'src/leads/application/qualify.ts:1:../domain/lead.ts',
    'src/leads/domain/lead.ts:1:../../shared/money.ts',
  ]);
  assert.match(p.arquitectura, /- domain: src\/\*\/domain\//);
  assert.match(p.arquitectura, /- application: src\/\*\/application\//);
  assert.match(p.arquitectura, /- adapters: `src\/\*\/adapters\/`/);
  assert.match(p.arquitectura, /- shared: src\/shared\//);
  assert.match(p.arquitectura, /- entrypoints: src\/entrypoints\//);
  assert.match(p.arquitectura, /- allowed: zod/);
  assert.match(p.arquitectura, /## Otra\n- dominio: esto no se toca/);
});

test('plan: python con imports absolutos y relativos', () => {
  const p = RN.planRenombrado(null, fich({
    'src/leads/aplicacion/q.py': 'from src.leads.dominio.lead import Lead\nfrom ..puertos import Repo\nimport requests\n',
  }), (rel) => rel === 'src');
  assert.deepStrictEqual(p.ediciones.map((e) => e.a).sort(), ['..ports', 'src.leads.domain.lead']);
});

test('plan: destino que ya existe o dos carpetas al mismo destino, omitidos para fusionar a mano', () => {
  const p = RN.planRenombrado(null, fich({
    'src/leads/dominio/a.ts': 'export const a = 1;',
    'src/entradas/a.ts': 'export const a = 1;',
    'src/composicion/b.ts': 'export const b = 1;',
  }), (rel) => rel === 'src/leads/domain');
  // composicion/ (primera en orden) va a entrypoints/; entradas/ ya no puede; dominio/ choca con domain/.
  assert.deepStrictEqual(p.omitidos.map((o) => o.de).sort(), ['src/entradas', 'src/leads/dominio']);
  assert.deepStrictEqual(p.movimientos.map((m) => m.de), ['src/composicion']);
  assert.ok(p.aMano.some((t) => /fusiona a mano/.test(t)));
});

test('plan: nada que renombrar en un repo ya en inglés', () => {
  const p = RN.planRenombrado('## Hexagonal\n- domain: src/*/domain/\n', fich({ 'src/leads/domain/a.ts': "import x from '../ports/p';" }), () => true);
  assert.deepStrictEqual([p.movimientos, p.ediciones, p.arquitectura], [[], [], null]);
  assert.match(RN.pintarRenombrado('x', p).join('\n'), /nada que renombrar/);
});

// ---------- cableado: harness.js hexagonal --renombrar [--aplicar] ----------

function escribir(dir, rel, txt) {
  fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), txt);
}
function repoES() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-hexren-'));
  escribir(dir, 'ARCHITECTURE.md', ARQ_ES);
  escribir(dir, 'src/leads/dominio/lead.ts', "import { Money } from '../../compartido/money.ts';\nexport type Lead = { m: Money };\n");
  escribir(dir, 'src/leads/aplicacion/qualify.ts', "import type { Lead } from '../dominio/lead.ts';\nexport const q = (l: Lead) => l;\n");
  escribir(dir, 'src/compartido/money.ts', 'export type Money = number;\n');
  escribir(dir, 'src/entradas/worker.ts', "import { q } from '../leads/aplicacion/qualify.ts';\nexport default q;\n");
  escribir(dir, 'tsconfig.json', '{ "compilerOptions": { "paths": { "@shared/*": ["src/compartido/*"] } } }\n');
  const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T'); git('config', 'commit.gpgsign', 'false');
  git('add', '-A'); git('commit', '-q', '-m', 'init');
  return dir;
}
const run = (dir, ...args) => spawnSync(process.execPath, [HARNESS, ...args], { cwd: dir, encoding: 'utf8', timeout: 90000, env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });

test('--renombrar sin --aplicar solo muestra el plan; no toca nada', () => {
  const dir = repoES();
  const r = run(dir, 'hexagonal', '--renombrar');
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /mover\s+src\/compartido\/ → src\/shared\//);
  assert.match(r.stdout, /--aplicar/);
  assert.ok(fs.existsSync(path.join(dir, 'src/compartido/money.ts')));
});

test('--renombrar --aplicar: git mv, imports, contrato; después la declaración no tiene errores de idioma', () => {
  const dir = repoES();
  const r = run(dir, 'hexagonal', '--renombrar', '--aplicar');
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'src/shared/money.ts')));
  assert.ok(!fs.existsSync(path.join(dir, 'src/compartido')));
  assert.match(fs.readFileSync(path.join(dir, 'src/leads/domain/lead.ts'), 'utf8'), /'\.\.\/\.\.\/shared\/money\.ts'/);
  assert.match(fs.readFileSync(path.join(dir, 'src/entrypoints/worker.ts'), 'utf8'), /'\.\.\/leads\/application\/qualify\.ts'/);
  assert.match(fs.readFileSync(path.join(dir, 'ARCHITECTURE.md'), 'utf8'), /- domain: src\/\*\/domain\//);
  assert.match(r.stdout, /tsconfig\.json/);
  const st = spawnSync('git', ['status', '--porcelain'], { cwd: dir, encoding: 'utf8' }).stdout;
  assert.match(st, /^R/m);
  const j = JSON.parse(run(dir, 'hexagonal', '--json').stdout);
  assert.ok(!j.errores.some((e) => /español/.test(e)), JSON.stringify(j.errores));
});

test('--renombrar --aplicar se niega con el árbol sucio', () => {
  const dir = repoES();
  fs.appendFileSync(path.join(dir, 'src/compartido/money.ts'), '// cambio\n');
  const r = run(dir, 'hexagonal', '--renombrar', '--aplicar');
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout + r.stderr, /sin commit/);
  assert.ok(fs.existsSync(path.join(dir, 'src/compartido/money.ts')));
});

test('plan: las nubes bajo adapters/ pasan a su nombre canónico, con sus imports', () => {
  const p = RN.planRenombrado(null, fich({
    'src/leads/adaptadores/cloudflare/repo.ts': 'export const r = 1;',
    'src/leads/adapters/gcp/repo.ts': 'export const r = 1;',
    'src/entrypoints/worker.ts': "import { r } from '../leads/adaptadores/cloudflare/repo.ts';",
    'src/leads/domain/cloudflare.ts': 'export const c = 1;',
  }), (rel) => rel === 'src');
  assert.deepStrictEqual(p.movimientos.map((m) => `${m.de}→${m.a}`), [
    'src/leads/adaptadores/cloudflare→src/leads/adaptadores/cf',
    'src/leads/adapters/gcp→src/leads/adapters/google',
    'src/leads/adaptadores→src/leads/adapters',
  ]);
  assert.deepStrictEqual(p.ediciones.map((e) => e.a), ['../leads/adapters/cf/repo.ts']);
  assert.strictEqual(RN.moverRuta('src/leads/adaptadores/cloudflare/repo.ts', p.movimientos), 'src/leads/adapters/cf/repo.ts');
});

const ARQ_EN = '# Arquitectura\n\n## Hexagonal\n- domain: src/*/domain/\n- application: src/*/application/\n- ports: src/*/ports/\n- adapters: src/*/adapters/\n- shared: src/shared/\n- entrypoints: src/entrypoints/\n';

test('plan: cada contexto al separador de su lenguaje, con sus imports; sin declaración no se toca', () => {
  const ficheros = fich({
    'src/lead_scoring/domain/score.ts': 'export const s = 1;',
    'src/lead_scoring/dominio/old.ts': 'export const o = 1;',
    'src/billing-rules/domain/rule.py': 'class Rule: pass\n',
    'src/lead-routing/domain/route.ts': 'export const r = 1;',
    'src/entrypoints/worker.ts': "import { s } from '../lead_scoring/domain/score.ts';\nimport { r } from '../lead-routing/domain/route.ts';",
  });
  const p = RN.planRenombrado(ARQ_EN, ficheros, (rel) => rel === 'src');
  assert.deepStrictEqual(p.movimientos.map((m) => `${m.de}→${m.a}`), [
    'src/lead_scoring/dominio→src/lead_scoring/domain',
    'src/billing-rules→src/billing_rules',
    'src/lead_scoring→src/lead-scoring',
  ]);
  assert.deepStrictEqual(p.ediciones.map((e) => `${e.rel}:${e.a}`), ['src/entrypoints/worker.ts:../lead-scoring/domain/score.ts']);
  assert.strictEqual(RN.moverRuta('src/lead_scoring/dominio/old.ts', p.movimientos), 'src/lead-scoring/domain/old.ts');
  const sin = RN.planRenombrado(null, ficheros, (rel) => rel === 'src');
  assert.deepStrictEqual(sin.movimientos.map((m) => m.de), ['src/lead_scoring/dominio']);
});

test('--renombrar --aplicar: contexto JS con guion bajo pasa a kebab-case y el gate queda limpio', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-hexsep-'));
  escribir(dir, 'ARCHITECTURE.md', ARQ_EN);
  escribir(dir, 'src/lead_scoring/domain/score.ts', 'export const s = 1;\n');
  escribir(dir, 'src/entrypoints/worker.ts', "import { s } from '../lead_scoring/domain/score.ts';\nexport default s;\n");
  const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T'); git('config', 'commit.gpgsign', 'false');
  git('add', '-A'); git('commit', '-q', '-m', 'init');
  const antes = JSON.parse(run(dir, 'hexagonal', '--json').stdout);
  assert.ok(JSON.stringify(antes).includes('lead_scoring → lead-scoring'));
  const r = run(dir, 'hexagonal', '--renombrar', '--aplicar');
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(fs.existsSync(path.join(dir, 'src/lead-scoring/domain/score.ts')));
  assert.match(fs.readFileSync(path.join(dir, 'src/entrypoints/worker.ts'), 'utf8'), /'\.\.\/lead-scoring\/domain\/score\.ts'/);
  const d = run(dir, 'hexagonal', '--json');
  assert.ok(!d.stdout.includes('contexto con nombre no estándar'), d.stdout);
});
