// Hexagonal por bounded context en monorepo (decision 2026-11-29): cada contexto es un paquete
// packages/<context>/ (@<scope>/<context>) con su '## Hexagonal'; apps/ es composicion; un paquete sin
// '## Hexagonal' es una pieza tecnica (ui, config) y no se le exige nada.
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
const fich = (obj) => Object.entries(obj).map(([rel, texto]) => ({ rel, ...LENG.extraer(rel, texto) }));
const reglas = (r) => r.violaciones.map((v) => `${v.rel}:${v.regla}`);

const PAQUETE = (extra = '') => `# Arquitectura\n\n## Hexagonal\n- domain: src/domain/\n- application: src/application/\n- ports: src/ports/\n- adapters: src/adapters/\n${extra}`;
const APP = '# Arquitectura\n\n## Hexagonal\n- entrypoints: src/entrypoints/\n';
const PAQUETES = { '@mono/billing': 'billing', '@mono/leads': 'leads', '@mono/identity': 'identity' };

// ---------- motor ----------

test('paquete de contexto: importa de otro su raíz, contracts y events; el interior es violación', () => {
  const r = HX.comprobar(HX.leerDeclaracion(PAQUETE()), fich({
    'src/application/enrich.ts': [
      "import { charge } from '@mono/billing';",
      "import type { Invoice } from '@mono/billing/contracts';",
      "import type { Paid } from '@mono/billing/src/events/paid.ts';",
      "import { Inv } from '@mono/billing/src/domain/invoice.ts';",
    ].join('\n'),
  }), { paquetesContexto: PAQUETES, contextoPropio: 'leads' });
  assert.deepStrictEqual(reglas(r), ['src/application/enrich.ts:leads → interior de billing']);
  assert.strictEqual(r.violaciones[0].linea, 4);
  assert.deepStrictEqual(r.errores, []);
});

test('paquete de contexto: los imports de otros paquetes de contexto no son «paquete externo» en domain', () => {
  const r = HX.comprobar(HX.leerDeclaracion(PAQUETE()), fich({
    'src/domain/lead.ts': "import type { Money } from '@mono/billing/contracts';",
  }), { paquetesContexto: PAQUETES, contextoPropio: 'leads' });
  assert.deepStrictEqual(r.violaciones, []);
});

test('paquete genérico que importa uno de nicho: violación, con los generic de todos los paquetes', () => {
  const r = HX.comprobar(HX.leerDeclaracion(PAQUETE()), fich({
    'src/application/login.ts': "import { x } from '@mono/leads';",
  }), { paquetesContexto: PAQUETES, contextoPropio: 'identity', generic: ['identity', 'billing'] });
  assert.deepStrictEqual(reglas(r), ['src/application/login.ts:genérico identity → nicho leads']);
});

test('el paquete de un contexto se llama @<scope>/<carpeta>', () => {
  const d = HX.leerDeclaracion(PAQUETE());
  const mal = HX.comprobar(d, [], { contextoPropio: 'billing', paquete: { nombre: '@mono/payments', carpeta: 'billing' } });
  assert.ok(mal.errores.some((e) => /@<scope>\/billing/.test(e)), JSON.stringify(mal.errores));
  const bien = HX.comprobar(d, [], { contextoPropio: 'billing', paquete: { nombre: '@mono/billing', carpeta: 'billing' } });
  assert.deepStrictEqual(bien.errores, []);
});

test('app de composición: sin domain; cablea adapters de un paquete pero no entra en su domain', () => {
  const d = HX.leerDeclaracion(APP);
  assert.deepStrictEqual(d.errores, []);
  const r = HX.comprobar(d, fich({
    'src/entrypoints/worker.ts': [
      "import { createBilling } from '@mono/billing';",
      "import { D1InvoiceRepository } from '@mono/billing/adapters/cloudflare';",
      "import { Invoice } from '@mono/billing/domain/invoice';",
    ].join('\n'),
  }), { paquetesContexto: PAQUETES });
  assert.strictEqual(r.composicionPura, true);
  assert.deepStrictEqual(reglas(r), ['src/entrypoints/worker.ts:app → interior de billing']);
  assert.match(r.violaciones[0].arreglo, /adapters\//);
});

// ---------- cableado: harness.js hexagonal en un monorepo ----------

function escribir(dir, rel, txt) {
  fs.mkdirSync(path.join(dir, path.dirname(rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), txt);
}
function monorepo({ billingNombre = '@mono/billing' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'faro-hexmono-'));
  escribir(dir, 'package.json', JSON.stringify({ name: 'mono', private: true }));
  escribir(dir, 'pnpm-workspace.yaml', 'packages:\n  - "apps/*"\n  - "packages/*"\n');
  escribir(dir, '.faro.json', JSON.stringify({ teams: ['desarrollo'], monorepo: { apps: { api: { rol: 'API' } } } }));
  escribir(dir, 'apps/api/package.json', JSON.stringify({ name: 'mono-api', version: '1.0.0' }));
  escribir(dir, 'apps/api/ARCHITECTURE.md', APP);
  escribir(dir, 'apps/api/src/entrypoints/worker.ts', "import { createBilling } from '@mono/billing';\nimport { D1 } from '@mono/billing/adapters/cloudflare';\n");
  escribir(dir, 'packages/billing/package.json', JSON.stringify({ name: billingNombre, version: '0.1.0' }));
  escribir(dir, 'packages/billing/ARCHITECTURE.md', PAQUETE('- generic: billing\n'));
  escribir(dir, 'packages/billing/src/domain/invoice.ts', 'export type Invoice = { id: string };\n');
  escribir(dir, 'packages/billing/src/adapters/cloudflare/d1.ts', "import type { Invoice } from '../../domain/invoice.ts';\nexport const D1 = 1;\n");
  escribir(dir, 'packages/leads/package.json', JSON.stringify({ name: '@mono/leads', version: '0.1.0' }));
  escribir(dir, 'packages/leads/ARCHITECTURE.md', PAQUETE());
  escribir(dir, 'packages/leads/src/application/enrich.ts', "import { Invoice } from '@mono/billing/src/domain/invoice.ts';\n");
  escribir(dir, 'packages/ui/package.json', JSON.stringify({ name: '@mono/ui', version: '0.1.0' }));
  escribir(dir, 'packages/ui/ARCHITECTURE.md', '# UI\nComponentes.\n');
  escribir(dir, 'packages/ui/src/button.tsx', "import fs from 'node:fs';\nexport const B = 1;\n");
  const git = (...a) => spawnSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q'); git('config', 'user.email', 't@example.com'); git('config', 'user.name', 'T'); git('config', 'commit.gpgsign', 'false');
  git('add', '-A'); git('commit', '-q', '-m', 'init');
  return dir;
}
const run = (dir, ...args) => spawnSync(process.execPath, [HARNESS, ...args], { cwd: dir, encoding: 'utf8', timeout: 90000, env: { ...process.env, CLAUDE_PROJECT_DIR: dir } });

test('harness.js hexagonal mide apps y paquetes de contexto; ui sin declarar no se juzga', () => {
  const r = run(monorepo(), 'hexagonal', '--json');
  assert.strictEqual(r.status, 1, r.stdout + r.stderr);
  const j = JSON.parse(r.stdout);
  const por = Object.fromEntries(j.map((x) => [x.app, x]));
  assert.strictEqual(por.api.conforme, true, JSON.stringify(por.api));
  assert.strictEqual(por.billing.conforme, true, JSON.stringify(por.billing));
  assert.deepStrictEqual(por.leads.violaciones.map((v) => v.regla), ['leads → interior de billing']);
  assert.strictEqual(por.ui.declaracion.declarada, false);
});

test('harness.js hexagonal: un paquete de contexto mal nombrado es un error de declaración', () => {
  const r = run(monorepo({ billingNombre: '@mono/payments' }), 'hexagonal', '--json', 'billing');
  const j = JSON.parse(r.stdout);
  assert.ok(j.errores.some((e) => /@<scope>\/billing/.test(e)), r.stdout);
  assert.strictEqual(r.status, 1);
});
