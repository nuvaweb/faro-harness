---
status: aceptada
date: 2026-12-19
deciders: "@FernandoTWE"
version: 3.20.0
description: Cada PR deja su nota en changes/unreleased; el CI junta las notas y sube la versión en un PR de release con auto-merge. Sustituye en parte a 2026-11-16-flujo-directo-a-main.
---

# CHANGELOG y versión por fragmentos, con PR de release

## Contexto

Cada PR subía la versión de `plugin.json` y escribía su sección en `CHANGELOG.md`. Son ficheros
comunes sin dueño: 27 de los últimos 30 commits de main tocaban los dos, y dos PR en paralelo
chocaban siempre (#68 y #70, y el aviso `[conflictos]` de validate). Issue #75.

## Decisión

- Cada PR que publica deja su nota en `changes/unreleased/<N>-<slug>.md` y no toca la versión ni el CHANGELOG.
- En main, el job `preparar-release` junta los fragmentos en la rama `release/siguiente` y abre o
  actualiza el PR `chore(release): X.Y.Z` con auto-merge. La versión sale de los commits Conventional
  desde el último tag (`lib/flujo.js`, `bumpDe`), la misma regla de siempre.
- Al integrarse el PR de release, el job `release` publica el tag y la release, como antes.
- El CI no escribe en main: el PR de release pasa la misma puerta que cualquier otro. No hace falta
  un bot que se salte la protección de la rama.
- Un PR creado con el `GITHUB_TOKEN` no lanza workflows. El script dispara el CI en la rama con
  `workflow_dispatch` para que el PR tenga sus checks obligatorios.
- Un cambio que solo toca CHANGELOG, versión y fragmentos no corre la suite: los jobs arrancan y pasan
  enseguida, para no gastar minutos en cada release.

## Alternativas descartadas

- **Commit del CI directo en main:** exige que un bot se salte la protección de la rama.
- **Seguir con el bump por PR y resolver conflictos con un merge driver:** dos PR seguirían
  reclamando la misma versión; el conflicto es de significado, no de texto.

## Consecuencias

- Requiere activar en el repo «Allow GitHub Actions to create and approve pull requests».
- Cada integración puede actualizar el PR de release; se publica cuando ese PR entra.
- Pendiente: llevarlo a los repos que adoptan faro (el CI que genera `harness.js ci`).
