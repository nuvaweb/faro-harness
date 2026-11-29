// Hexagonal estandar en ingles (domain/application/ports/adapters/shared/entrypoints): una declaracion
// con claves o carpetas en espanol es un error que bloquea, con el renombrado exacto como arreglo.
// SDKs de nube prohibidos en el nucleo.
import { test } from 'node:test';
import assert from 'node:assert';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const RAIZ = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOKS = path.join(RAIZ, 'plugins', 'faro', 'hooks');
const require = createRequire(import.meta.url);
const HX = require(path.join(HOOKS, 'lib', 'hexagonal.js'));
const LENG = require(path.join(HOOKS, 'lib', 'hexagonal-lenguajes.js'));

const fich = (obj) => Object.entries(obj).map(([rel, texto]) => ({ rel, ...LENG.extraer(rel, texto) }));
const EN = (allowed = 'zod') => `## Hexagonal
- domain: src/*/domain/
- application: src/*/application/
- ports: src/*/ports/
- adapters: src/*/adapters/
- shared: src/shared/
- entrypoints: src/entrypoints/
- allowed: ${allowed}
`;
const ES = `## Hexagonal
- dominio: src/*/dominio/
- aplicación: src/*/aplicacion/
- puertos: src/*/puertos/
- adaptadores: src/*/adaptadores/
- compartido: src/compartido/
- composicion: src/index.ts
- permitidos: zod
`;

test('la declaración estándar en inglés no tiene errores', () => {
  const d = HX.leerDeclaracion(EN());
  assert.deepStrictEqual(d.capas.domain, ['src/*/domain/']);
  assert.deepStrictEqual(d.capas.application, ['src/*/application/']);
  assert.deepStrictEqual(d.capas.ports, ['src/*/ports/']);
  assert.deepStrictEqual(d.capas.adapters, ['src/*/adapters/']);
  assert.deepStrictEqual(d.capas.shared, ['src/shared/']);
  assert.deepStrictEqual(d.entrypoints, ['src/entrypoints/']);
  assert.deepStrictEqual(d.allowed, ['zod']);
  assert.deepStrictEqual(d.errores, []);
});

test('composition también vale como clave de entrypoints', () => {
  const d = HX.leerDeclaracion('## Hexagonal\n- domain: src/*/domain/\n- composition: src/main.ts\n');
  assert.deepStrictEqual(d.entrypoints, ['src/main.ts']);
  assert.deepStrictEqual(d.errores, []);
});

test('claves y carpetas en español: se leen, pero cada una es un error con su nombre en inglés', () => {
  const d = HX.leerDeclaracion(ES);
  assert.deepStrictEqual(d.capas.domain, ['src/*/dominio/']);
  assert.deepStrictEqual(d.entrypoints, ['src/index.ts']);
  const txt = d.errores.join('\n');
  for (const [es, en] of [['dominio', 'domain'], ['aplicación', 'application'], ['puertos', 'ports'], ['adaptadores', 'adapters'], ['compartido', 'shared'], ['composicion', 'entrypoints'], ['permitidos', 'allowed']]) {
    assert.ok(txt.includes(`clave en español: \`${es}\` → \`${en}\``), `${es}\n${txt}`);
  }
  for (const [es, en] of [['src/*/dominio/', 'src/*/domain/'], ['src/*/adaptadores/', 'src/*/adapters/'], ['src/compartido/', 'src/shared/']]) {
    assert.ok(txt.includes(`carpeta en español: \`${es}\` → \`${en}\``), `${es}\n${txt}`);
  }
  assert.match(txt, /--renombrar/);
  assert.strictEqual(HX.comprobar(d, []).conforme, false);
});

test('rutaEnIngles cambia solo los segmentos en español', () => {
  assert.strictEqual(HX.rutaEnIngles('src/billing/dominio/'), 'src/billing/domain/');
  assert.strictEqual(HX.rutaEnIngles('src/entradas/worker.ts'), 'src/entrypoints/worker.ts');
  assert.strictEqual(HX.rutaEnIngles('src/billing/domain/'), null);
});

test('SDK de nube en application es violación aunque esté en allowed', () => {
  const d = HX.leerDeclaracion(EN('@aws-sdk/client-s3'));
  const r = HX.comprobar(d, fich({ 'src/files/application/x.ts': "import { S3Client } from '@aws-sdk/client-s3';" }));
  assert.strictEqual(r.conforme, false);
  assert.deepStrictEqual(r.violaciones.map((v) => v.regla), ['application usa SDK de nube']);
});

test('cloudflare:workers en domain es violación', () => {
  const r = HX.comprobar(HX.leerDeclaracion(EN()), fich({ 'src/leads/domain/a.ts': "import { env } from 'cloudflare:workers';" }));
  assert.deepStrictEqual(r.violaciones.map((v) => v.regla), ['domain usa SDK de nube']);
});

test('SDK de nube en ports y en shared también es violación', () => {
  const r = HX.comprobar(HX.leerDeclaracion(EN()), fich({
    'src/leads/ports/p.ts': "import { Agent } from 'agents';",
    'src/shared/s.ts': "import w from 'wrangler';",
  }));
  assert.deepStrictEqual(r.violaciones.map((v) => v.regla).sort(), ['ports usa SDK de nube', 'shared usa SDK de nube']);
});

test('SDK de nube en adapters/<tech>/ es válido', () => {
  const r = HX.comprobar(HX.leerDeclaracion(EN()), fich({ 'src/files/adapters/aws/s3-file-store.ts': "import { S3Client } from '@aws-sdk/client-s3';\nimport w from 'wrangler';" }));
  assert.deepStrictEqual(r.violaciones, []);
  assert.strictEqual(r.conforme, true);
});

test('esSdkNube reconoce la lista y no confunde paquetes parecidos', () => {
  for (const s of ['cloudflare:workers', 'agents', 'wrangler', 'aws-lambda', '@cloudflare/workers-types', '@aws-sdk/client-s3', '@azure/storage-blob', 'aws-sdk', '@google-cloud/storage']) {
    assert.strictEqual(HX.esSdkNube(s), true, s);
  }
  for (const s of ['zod', 'agentsmith', 'node:fs', '@awsome/x', './agents', 'aws-sdk-mock', '@google-cloudx/y']) assert.strictEqual(HX.esSdkNube(s), false, s);
  assert.ok(HX.SDK_NUBE.includes('@aws-sdk/'));
});

test('cada violación trae un arreglo de una línea que dirige hacia la hexagonal, en inglés', () => {
  const d = HX.leerDeclaracion(EN('@aws-sdk/client-s3'));
  const r = HX.comprobar(d, fich({
    'src/files/application/x.ts': "import { S3Client } from '@aws-sdk/client-s3';",
    'src/files/domain/a.ts': "import fs from 'fs';\nimport axios from 'axios';\nimport { b } from '../adapters/memory/b';",
  }));
  assert.ok(r.violaciones.length >= 4);
  for (const v of r.violaciones) {
    assert.ok(typeof v.arreglo === 'string' && v.arreglo.length > 0 && !v.arreglo.includes('\n'), v.regla);
    assert.doesNotMatch(v.arreglo, /dominio\/|adaptadores\/|puertos\/|aplicacion\//, v.regla);
  }
  const nube = r.violaciones.find((v) => /SDK de nube/.test(v.regla));
  assert.match(nube.arreglo, /ports\//);
  assert.match(nube.arreglo, /adapters\/<tech>\//);
  assert.match(r.violaciones.find((v) => /paquete externo/.test(v.regla)).arreglo, /allowed/);
  assert.match(r.violaciones.find((v) => /→/.test(v.regla)).arreglo, /domain/);
});

test('pintar muestra el arreglo bajo cada violación', () => {
  const d = HX.leerDeclaracion(EN());
  const r = HX.comprobar(d, fich({ 'src/leads/domain/a.ts': "import w from 'wrangler';" }));
  const txt = HX.pintar('x', d, r).join('\n');
  assert.match(txt, /domain usa SDK de nube/);
  assert.match(txt, /arreglo: .*ports\/.*adapters\//);
});

test('planMigracion propone contextos en inglés y renombrar las carpetas españolas', () => {
  const p = HX.planMigracion(fich({ 'src/dominio/a.ts': 'export const a=1', 'src/index.ts': '' }));
  for (const l of ['- domain: src/*/domain/', '- application: src/*/application/', '- ports: src/*/ports/', '- adapters: src/*/adapters/', '- shared: src/shared/', '- entrypoints: src/entrypoints/', '- generic:']) {
    assert.ok(p.seccion.includes(l), `${l}\n${p.seccion}`);
  }
  assert.ok(p.pasos.some((x) => /dominio\/ → domain\//.test(x) && /--renombrar/.test(x)));
  assert.match(p.pasos[0], /contexto de negocio/);
  assert.ok(p.pasos.some((x) => /lead-repository/.test(x) && /d1-repository/.test(x)));
});

test('planMigracion no pide renombrar si no hay carpetas en español', () => {
  const p = HX.planMigracion(fich({ 'src/a.ts': 'export const a=1', 'src/index.ts': '' }));
  assert.ok(!p.pasos.some((x) => /→ domain\//.test(x)));
});
