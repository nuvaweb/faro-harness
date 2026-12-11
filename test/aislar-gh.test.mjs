// #88: la bateria no ve el gh del desarrollador. Sin token de FARO, credenciales recurre a
// 'gh auth token'; con una cuenta de gh activa en la maquina, los tests "sin credencial" salian a la red.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

test('bateria: GH_CONFIG_DIR apunta a un directorio propio sin sesion de gh', () => {
  assert.strictEqual(process.env.FARO_EN_BATERIA, '1', 'ejecutar con node test/run.js');
  const d = process.env.GH_CONFIG_DIR;
  assert.ok(d, 'GH_CONFIG_DIR sin fijar: los tests verian el gh real');
  assert.ok(!fs.existsSync(path.join(d, 'hosts.yml')), 'el directorio de gh de la bateria no debe tener sesion');
});

test('bateria: sin token de FARO, credenciales no recurre al gh del sistema', async () => {
  process.env.FARO_CONFIG_PATH = path.join(fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'faro-sin-gh-')), '.faro.json');
  const { createRequire } = await import('node:module');
  const CRED = createRequire(import.meta.url)('../plugins/faro/hooks/lib/credenciales.js')();
  assert.strictEqual(CRED.tokenPara('github.com', 'org'), null);
});
