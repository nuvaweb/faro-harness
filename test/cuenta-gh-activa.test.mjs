// El harness avisa si la cuenta activa de gh no es la de FARO (#86). Paso el 2026-12-11: la activa era
// una de solo lectura y el hito de las issues fallo en silencio.
import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HOOKS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'plugins', 'faro', 'hooks');
const require = createRequire(import.meta.url);
const { cuentaActivaGh, avisoCuentaGh } = require(path.join(HOOKS, 'lib', 'cuenta-gh.js'));

const HOSTS = 'github.com:\n    git_protocol: https\n    users:\n        Duena:\n        otra-cuenta:\n    user: otra-cuenta\nghe.ejemplo.com:\n    user: alguien\n';
const dirCon = (txt) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-')); if (txt != null) fs.writeFileSync(path.join(d, 'hosts.yml'), txt); return d; };

test('cuentaActivaGh: lee la cuenta activa del host pedido en hosts.yml', () => {
  const d = dirCon(HOSTS);
  assert.strictEqual(cuentaActivaGh('github.com', { GH_CONFIG_DIR: d }), 'otra-cuenta');
  assert.strictEqual(cuentaActivaGh('ghe.ejemplo.com', { GH_CONFIG_DIR: d }), 'alguien');
  assert.strictEqual(cuentaActivaGh('gitlab.com', { GH_CONFIG_DIR: d }), null);
});

test('cuentaActivaGh: sin fichero o sin gh devuelve null', () => {
  assert.strictEqual(cuentaActivaGh('github.com', { GH_CONFIG_DIR: dirCon(null) }), null);
});

test('avisoCuentaGh: avisa con el comando si difieren; calla si coinciden o falta un dato', () => {
  const a = avisoCuentaGh({ faro: 'Duena', gh: 'otra-cuenta' });
  assert.match(a, /otra-cuenta/);
  assert.match(a, /gh auth switch -u Duena/);
  assert.strictEqual(avisoCuentaGh({ faro: 'Duena', gh: 'duena' }), null, 'GitHub no distingue mayusculas');
  assert.strictEqual(avisoCuentaGh({ faro: null, gh: 'otra-cuenta' }), null);
  assert.strictEqual(avisoCuentaGh({ faro: 'Duena', gh: null }), null);
});
