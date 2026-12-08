import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tipoDeTopics } from '../bin/lib/model.mjs';
import { AYUDA } from '../bin/lib/modos.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const fuente = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('tipoDeTopics: la etiqueta del listado sale de la naturaleza, no del área', () => {
  assert.equal(tipoDeTopics(['faro', 'nat-worker']), 'Cloudflare Workers');
  assert.equal(tipoDeTopics(['faro', 'dom-producto']), 'repo FARO', 'un dom-* heredado se ignora');
  assert.equal(tipoDeTopics(['faro', 'nat-otra']), 'otra');
  assert.equal(tipoDeTopics([]), 'repo FARO');
});

test('crear y adoptar ya no tienen paso de área (domain) ni lo preguntan', () => {
  for (const f of ['bin/flows/crear.mjs', 'bin/flows/adoptar.mjs']) {
    const src = fuente(f);
    assert.doesNotMatch(src, /key:\s*'domain'/, `${f}: sin paso 'domain'`);
    assert.doesNotMatch(src, /¿De qué área es\?/, `${f}: no pregunta el área`);
    assert.doesNotMatch(src, /argVal\('(domain|departamento|area)'\)/, `${f}: no lee --domain`);
  }
});

test('la ayuda ya no ofrece --domain', () => {
  assert.doesNotMatch(AYUDA, /--domain/);
});
