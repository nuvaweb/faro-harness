import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify, coincideRepo } from '../bin/crear.mjs';
import * as model from '../bin/lib/model.mjs';

test('el área (departamento) ya no forma parte del catálogo', () => {
  assert.equal('DOMINIOS' in model, false);
  assert.equal('dominiosVisibles' in model, false);
});

test('slugify normaliza acentos, espacios y símbolos', () => {
  assert.equal(slugify('Análisis de Red'), 'analisis-de-red');
  assert.equal(slugify('  Solución 360!!  '), 'solucion-360');
  assert.equal(slugify('---'), '');
});

test('coincideRepo: encuentra por nombre actual', () => {
  const r = { name: 'faro-solucion-360', topics: ['faro'] };
  assert.ok(coincideRepo(r, 'solucion'));
  assert.ok(coincideRepo(r, 'SOLUCION 360'));
  assert.ok(!coincideRepo(r, 'gratia'));
});

test('coincideRepo: encuentra por nombre ANTIGUO (topic antes-*)', () => {
  const r = { name: 'faro-solucion-360', topics: ['faro', 'antes-analisis-de-red'] };
  assert.ok(coincideRepo(r, 'analisis red'));      // con espacios y sin tildes
  assert.ok(coincideRepo(r, 'Análisis'));           // con tilde
  assert.ok(!coincideRepo(r, 'gestion'));
  assert.ok(!coincideRepo({ name: 'faro-x', topics: [] }, 'analisis'));
});
