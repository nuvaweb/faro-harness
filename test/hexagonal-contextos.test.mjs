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

test('hexagonal plana sin contextos: se sugiere partir por contextos con un aviso, no bloquea', () => {
  const d = HX.leerDeclaracion('## Hexagonal\n- domain: src/domain/\n- adapters: src/adapters/\n- entrypoints: src/index.ts\n');
  const r = HX.comprobar(d, fich({ 'src/domain/a.ts': 'export const a = 1;' }), { version: '99.0.0' });
  assert.deepStrictEqual(r.errores, []);
  assert.strictEqual(r.conforme, true);
  assert.ok(r.avisos.some((e) => /sin bounded contexts/.test(e) && /hexagonal --plan/.test(e) && /mode: incremental/.test(e)), JSON.stringify(r.avisos));
});

test('mode: incremental deja constancia de la migración en curso', () => {
  const d = HX.leerDeclaracion('## Hexagonal\n- mode: incremental — por capas mientras migramos\n- domain: src/domain/\n- adapters: src/adapters/\n');
  assert.strictEqual(d.modo, 'incremental');
  const r = HX.comprobar(d, fich({ 'src/domain/a.ts': 'export const a = 1;' }));
  assert.deepStrictEqual(r.errores, []);
  assert.ok(r.avisos.some((e) => /migración declarada en curso/.test(e)), JSON.stringify(r.avisos));
});

test('un modo desconocido es un error de declaración', () => {
  const d = HX.leerDeclaracion('## Hexagonal\n- mode: a-medias\n- domain: src/*/domain/\n');
  assert.ok(d.errores.some((e) => /modo desconocido/.test(e)), JSON.stringify(d.errores));
});

// ---------- trinquete: solo bloquea lo que añade la rama ----------

test('trinquete: lo que ya estaba en la base es heredado; lo añadido, nuevo (sin mirar la línea)', () => {
  const v = (rel, linea, regla = 'domain → adapters', detalle = 'x') => ({ rel, linea, regla, detalle });
  const base = { violaciones: [v('a.ts', 3)], errores: ['decl vieja'] };
  const actual = { violaciones: [v('a.ts', 9), v('a.ts', 12), v('b.ts', 1)], errores: ['decl vieja', 'decl nueva'] };
  const t = HX.trinquete(actual, base);
  assert.deepStrictEqual(t.violacionesHeredadas.map((x) => x.linea), [9]);
  assert.deepStrictEqual(t.violaciones.map((x) => `${x.rel}:${x.linea}`), ['a.ts:12', 'b.ts:1']);
  assert.deepStrictEqual(t.errores, ['decl nueva']);
  assert.deepStrictEqual(t.erroresHeredados, ['decl vieja']);
});

test('trinquete: sin base (o la base no declaraba) todo es nuevo', () => {
  const actual = { violaciones: [{ rel: 'a.ts', linea: 1, regla: 'r', detalle: 'd' }], errores: ['e'] };
  const t = HX.trinquete(actual, null);
  assert.strictEqual(t.violaciones.length, 1);
  assert.deepStrictEqual(t.errores, ['e']);
});

// ---------- aviso previo antes de que una regla pase a bloquear ----------

test('una regla en transición avisa hasta su versión y bloquea desde ella', () => {
  const esc = { 'regla-x': { desde: '3.20.0' } };
  assert.strictEqual(HX.reglaBloquea('regla-x', '3.19.4', esc), false);
  assert.strictEqual(HX.reglaBloquea('regla-x', '3.20.0', esc), true);
  assert.strictEqual(HX.reglaBloquea('regla-y', '3.19.0', esc), true);
  assert.match(HX.avisoPrevio('regla-x', esc), /bloqueará desde faro 3\.20\.0/);
  assert.strictEqual(HX.versionMenor('3.9.0', '3.10.0'), true);
});

test('hexagonal plana en un paquete de contexto: correcta', () => {
  const d = HX.leerDeclaracion('## Hexagonal\n- domain: src/domain/\n- adapters: src/adapters/\n');
  const r = HX.comprobar(d, fich({ 'src/domain/a.ts': 'export const a = 1;' }), { contextoPropio: 'billing' });
  assert.deepStrictEqual(r.errores, []);
  assert.strictEqual(r.conforme, true);
});

// ---------- eventos y contratos: hechos de negocio, sin marca ----------

test('eventos: hecho de negocio en pasado y sin marca, en la ruta y en lo exportado', () => {
  const r = HX.comprobar(DECL(), fich({
    'src/leads/adapters/zoho/zoho-lead-repository.ts': 'export const r = 1;',
    'src/leads/adapters/aws/sqs-event-publisher.ts': 'export const p = 1;',
    'src/leads/events/lead-qualified.ts': "export type LeadQualified = { type: 'lead.qualified' };",
    'src/leads/events/index.ts': "export * from './lead-qualified.ts';",
    'src/billing/events/invoice-paid.ts': 'export type InvoicePaid = {};',
    'src/leads/events/zoho-lead-synced.ts': 'export type X = {};',
    'src/leads/events/lead-sync.ts': 'export type ZohoLeadPayload = {};',
    'src/leads/events/LeadCreated.ts': 'export type LeadCreated = {};',
    'src/leads/events/lead-scored.ts': "import { SQSClient } from '@aws-sdk/client-sqs';",
    'src/billing/events/order_shipped.py': 'class OrderShipped: pass\n',
  }));
  assert.deepStrictEqual(reglas(r).sort(), [
    'src/leads/events/LeadCreated.ts:evento no es kebab-case en inglés',
    'src/leads/events/lead-scored.ts:evento usa SDK de nube',
    'src/leads/events/lead-sync.ts:evento con nombre de producto',
    'src/leads/events/lead-sync.ts:evento no es un hecho en pasado',
    'src/leads/events/zoho-lead-synced.ts:evento con nombre de producto',
  ]);
  const v = r.violaciones.find((x) => /zoho-lead-synced/.test(x.rel));
  assert.match(v.arreglo, /hecho de negocio/);
  assert.match(v.arreglo, /ports\/event-publisher/);
  assert.match(v.arreglo, /adapters\/<tech>\//);
});

test('contratos sin marca; el núcleo tampoco exporta nombres de producto', () => {
  const r = HX.comprobar(DECL(), fich({
    'src/leads/adapters/zoho/x.ts': 'export const r = 1;',
    'src/leads/contracts/lead-summary.ts': 'export type LeadSummary = {};',
    'src/leads/contracts/lead.ts': 'export type ZohoLead = {};',
    'src/leads/domain/lead.ts': 'export class ZohoLeadMapper {}',
  }));
  assert.deepStrictEqual(reglas(r).sort(), [
    'src/leads/contracts/lead.ts:contrato con nombre de producto',
    'src/leads/domain/lead.ts:domain con nombre de producto',
  ]);
});

test('eventos de un paquete de contexto (src/events/ o events/)', () => {
  const d = HX.leerDeclaracion('## Hexagonal\n- domain: src/domain/\n- adapters: src/adapters/\n');
  const r = HX.comprobar(d, fich({
    'src/events/invoice-paid.ts': 'export type InvoicePaid = {};',
    'src/events/send-invoice.ts': 'export type SendInvoice = {};',
  }), { contextoPropio: 'billing' });
  assert.deepStrictEqual(reglas(r), ['src/events/send-invoice.ts:evento no es un hecho en pasado']);
});

// ---------- nubes con nombre canónico: aws/, cf/, google/, azure/ ----------

test('adapters/<cloud>/ con alias: violación con su nombre canónico, una vez por carpeta', () => {
  const r = HX.comprobar(DECL(), fich({
    'src/leads/adapters/cloudflare/d1-lead-repository.ts': 'export const a = 1;',
    'src/leads/adapters/cloudflare/queue-event-publisher.ts': 'export const a = 1;',
    'src/leads/adapters/gcp/firestore.ts': 'export const a = 1;',
    'src/leads/adapters/cf/x.ts': 'export const a = 1;',
    'src/leads/adapters/aws/y.ts': 'export const a = 1;',
    'src/leads/adapters/azure/z.ts': 'export const a = 1;',
    'src/leads/adapters/google/w.ts': 'export const a = 1;',
  }));
  assert.deepStrictEqual(r.violaciones.map((v) => `${v.regla}:${v.detalle}`).sort(), [
    'nube con nombre no estándar:src/leads/adapters/cloudflare/ → src/leads/adapters/cf/',
    'nube con nombre no estándar:src/leads/adapters/gcp/ → src/leads/adapters/google/',
  ]);
  assert.match(r.violaciones[0].arreglo, /--renombrar/);
  assert.strictEqual(HX.NUBE_CANONICA.cloudflare, 'cf');
});

test('el núcleo no puede nombrar una nube, tampoco con su nombre canónico', () => {
  const r = HX.comprobar(DECL(), fich({ 'src/leads/ports/cf-queue.ts': 'export interface Q {}', 'src/leads/domain/google-lead.ts': 'export const l = 1;' }));
  assert.deepStrictEqual(reglas(r).sort(), ['src/leads/domain/google-lead.ts:domain con nombre de producto', 'src/leads/ports/cf-queue.ts:ports con nombre de producto']);
});

// ---------- separador según el lenguaje: kebab-case en JS/TS, snake_case en Python ----------

test('contexto: snake_case si tiene Python (un paquete con guion no se importa), kebab-case si no', () => {
  const r = HX.comprobar(DECL(), fich({
    'src/lead_scoring/domain/score.py': 'class Score: pass\n',
    'src/billing-rules/domain/rule.py': 'class Rule: pass\n',
    'src/order_tracking/domain/order.ts': 'export const o = 1;',
    'src/lead-routing/domain/route.ts': 'export const r = 1;',
  }));
  const v = r.violaciones.map((x) => `${x.rel}:${x.detalle}`).sort();
  assert.deepStrictEqual(v, [
    'src/billing-rules/domain/rule.py:billing-rules → billing_rules',
    'src/order_tracking/domain/order.ts:order_tracking → order-tracking',
  ]);
  assert.match(r.violaciones.find((x) => /billing-rules/.test(x.rel)).arreglo, /no se puede importar/);
  assert.ok(r.violaciones.every((x) => /--renombrar/.test(x.arreglo)));
});

test('evento: el separador de su lenguaje, con el nombre bueno en el detalle', () => {
  const r = HX.comprobar(DECL(), fich({
    'src/leads/events/lead-qualified.py': 'class LeadQualified: pass\n',
    'src/leads/events/lead_scored.ts': 'export type LeadScored = {};',
    'src/leads/events/order_shipped.py': 'class OrderShipped: pass\n',
    'src/leads/events/lead_qualify.py': 'class LeadQualify: pass\n',
    'src/leads/events/lead-routed.ts': 'export type LeadRouted = {};',
  }));
  assert.deepStrictEqual(r.violaciones.map((x) => `${x.regla}:${x.detalle}`).sort(), [
    'evento no es kebab-case en inglés:lead_scored.ts → lead-scored.ts',
    'evento no es snake_case en inglés:lead-qualified.py → lead_qualified.py',
    'evento no es un hecho en pasado:lead_qualify.py',
  ]);
});
