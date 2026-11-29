// Hexagonal por bounded context (decision 2026-11-29): frontera entre contextos (solo index,
// contracts/ y events/), genericos frente a nicho, nombre del contexto, sin nombres de producto en
// el nucleo, y la hexagonal plana sin contextos bloquea.
import { test } from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const HX = require(path.join(RAIZ, 'plugins', 'faro', 'hooks', 'lib', 'hexagonal.js'));
const LENG = require(path.join(RAIZ, 'plugins', 'faro', 'hooks', 'lib', 'hexagonal-lenguajes.js'));

const fich = (obj) => Object.entries(obj).map(([rel, texto]) => ({ rel, ...LENG.extraer(rel, texto) }));
const reglas = (r) => r.violaciones.map((v) => `${v.rel}:${v.regla}`);
const DECL = (extra = '') => HX.leerDeclaracion(`## Hexagonal
- domain: src/*/domain/
- application: src/*/application/
- ports: src/*/ports/
- adapters: src/*/adapters/
- shared: src/shared/
- entrypoints: src/entrypoints/
${extra}`);

// ---------- comodines ----------

test('el * de la declaración marca el contexto', () => {
  const d = DECL();
  assert.strictEqual(HX.capaDe('src/billing/domain/invoice.ts', d), 'domain');
  assert.strictEqual(HX.contextoDe('src/billing/domain/invoice.ts', d), 'billing');
  assert.strictEqual(HX.capaDe('src/lead-scoring/adapters/postgres/repo.ts', d), 'adapters');
  assert.strictEqual(HX.contextoDe('src/shared/money.ts', d), null);
  assert.strictEqual(HX.capaDe('src/billing/index.ts', d), null);
  assert.deepStrictEqual(HX.raizContexto('src/billing/contracts/invoice.ts', d), { contexto: 'billing', raiz: 'src/billing' });
  assert.strictEqual(HX.raizContexto('src/shared/money.ts', d), null);
  assert.strictEqual(HX.raizContexto('src/entrypoints/worker.ts', d), null);
});

// ---------- frontera ----------

test('un contexto importa de otro su index, contracts/ y events/ sin violación', () => {
  const r = HX.comprobar(DECL(), fich({
    'src/leads/application/enrich-lead.ts': [
      "import { charge } from '../../billing';",
      "import { charge2 } from '../../billing/index.ts';",
      "import type { Invoice } from '../../billing/contracts/invoice.ts';",
      "import type { InvoicePaid } from '../../billing/events/invoice-paid.ts';",
    ].join('\n'),
  }));
  assert.deepStrictEqual(r.violaciones, []);
});

test('un contexto que entra en el interior de otro: violación de frontera', () => {
  const r = HX.comprobar(DECL(), fich({
    'src/leads/application/enrich-lead.ts': "import { Invoice } from '../../billing/domain/invoice.ts';",
    'src/leads/adapters/postgres/repo.ts': "import { x } from '../../../billing/adapters/postgres/repo.ts';",
  }));
  assert.deepStrictEqual(reglas(r).sort(), [
    'src/leads/adapters/postgres/repo.ts:leads → interior de billing',
    'src/leads/application/enrich-lead.ts:leads → interior de billing',
  ]);
  assert.match(r.violaciones[0].arreglo, /contracts\//);
});

test('python: la frontera también se aplica con imports absolutos', () => {
  const r = HX.comprobar(DECL(), fich({
    'src/leads/application/enrich.py': 'from src.billing.domain.invoice import Invoice\nfrom src.billing.contracts import InvoiceDto\n',
  }));
  assert.deepStrictEqual(reglas(r), ['src/leads/application/enrich.py:leads → interior de billing']);
});

// ---------- genericos frente a nicho ----------

test('un genérico no depende de uno de nicho; el nicho sí usa el genérico', () => {
  const r = HX.comprobar(DECL('- generic: identity, conversations\n'), fich({
    'src/conversations/application/route.ts': "import type { Claim } from '../../labor-claims/contracts/claim.ts';\nimport { User } from '../../identity';",
    'src/labor-claims/application/register.ts': "import { registerTool } from '../../conversations';",
  }));
  assert.deepStrictEqual(reglas(r), ['src/conversations/application/route.ts:genérico conversations → nicho labor-claims']);
});

test('sin generic declarado, no se aplica la regla de genéricos', () => {
  const r = HX.comprobar(DECL(), fich({ 'src/identity/application/x.ts': "import { a } from '../../labor-claims';" }));
  assert.deepStrictEqual(r.violaciones, []);
});

// ---------- nombres ----------

test('contexto con nombre que no es kebab-case en inglés: violación', () => {
  const r = HX.comprobar(DECL(), fich({
    'src/leadScoring/domain/score.ts': 'export const s = 1;',
    'src/Billing/domain/x.ts': 'export const s = 1;',
    'src/lead-scoring/domain/score.ts': 'export const s = 1;',
  }));
  assert.deepStrictEqual(reglas(r).sort(), [
    'src/Billing/domain/x.ts:contexto con nombre no estándar',
    'src/leadScoring/domain/score.ts:contexto con nombre no estándar',
  ]);
});

test('nombres de producto en el núcleo: violación; en adapters/<tech>/ valen', () => {
  const r = HX.comprobar(DECL(), fich({
    'src/leads/adapters/zoho/zoho-lead-repository.ts': 'export const r = 1;',
    'src/leads/adapters/memory/lead-repository.ts': 'export const r = 1;',
    'src/leads/ports/zoho-repository.ts': 'export interface R {}',
    'src/leads/domain/cloudflareLead.ts': 'export const l = 1;',
    'src/leads/application/aws/x.ts': 'export const l = 1;',
    'src/leads/ports/lead-repository.ts': 'export interface R {}',
    'src/leads/domain/memory-cache.ts': 'export const l = 1;',
  }));
  assert.deepStrictEqual(reglas(r).sort(), [
    'src/leads/application/aws/x.ts:application con nombre de producto',
    'src/leads/domain/cloudflareLead.ts:domain con nombre de producto',
    'src/leads/ports/zoho-repository.ts:ports con nombre de producto',
  ]);
  assert.match(r.violaciones.find((v) => /zoho-repository/.test(v.rel)).arreglo, /adapters\/zoho\//);
});

test('un <tech> declarado en allowed no cuenta como producto', () => {
  const r = HX.comprobar(DECL('- allowed: email\n'), fich({
    'src/notify/adapters/email/sender.ts': 'export const s = 1;',
    'src/notify/domain/email-address.ts': 'export const e = 1;',
  }));
  assert.deepStrictEqual(r.violaciones, []);
});

// ---------- sin contextos ----------

test('hexagonal plana sin contextos: error de declaración que bloquea', () => {
  const d = HX.leerDeclaracion('## Hexagonal\n- domain: src/domain/\n- adapters: src/adapters/\n- entrypoints: src/index.ts\n');
  const r = HX.comprobar(d, fich({ 'src/domain/a.ts': 'export const a = 1;' }));
  assert.strictEqual(r.conforme, false);
  assert.ok(r.errores.some((e) => /sin bounded contexts/.test(e) && /hexagonal --plan/.test(e)), JSON.stringify(r.errores));
});

test('hexagonal plana en un paquete de contexto: correcta', () => {
  const d = HX.leerDeclaracion('## Hexagonal\n- domain: src/domain/\n- adapters: src/adapters/\n');
  const r = HX.comprobar(d, fich({ 'src/domain/a.ts': 'export const a = 1;' }), { contextoPropio: 'billing' });
  assert.deepStrictEqual(r.errores, []);
  assert.strictEqual(r.conforme, true);
});
