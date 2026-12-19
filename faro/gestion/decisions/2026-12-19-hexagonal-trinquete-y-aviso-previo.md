---
status: aceptada
date: 2026-12-19
deciders: "@FernandoTWE"
version: 3.19.0
description: El gate hexagonal solo bloquea lo que añade la rama; los bounded contexts se sugieren sin bloquear; una regla avisa antes de bloquear.
---

# Hexagonal: trinquete contra main, contextos como sugerencia y aviso previo de reglas

**Modifica:** [2026-11-29-hexagonal-por-bounded-context](2026-11-29-hexagonal-por-bounded-context.md) (sección «Sin contextos declarados»).

## Contexto

La 3.18.0 convirtió «sin bounded contexts» en error de declaración. Con eso, `validate --gates` falló en cualquier MR de un repo cuya arquitectura ya estaba declarada por capas como migración incremental. Quedaron bloqueados cambios que no tocaban la arquitectura: un lienzo, un desglose de uso, un guardarraíl. El problema estaba en el plugin:

- **La regla bloqueaba a quien no la había roto.** Ninguno de esos cambios empeoraba el diseño.
- **Cambió la regla, no el repo.** Las 8 apps ya declaraban su deuda. La versión nueva la convirtió en un bloqueo general sin avisar antes.
- **El estándar del sector es un trinquete.** PHPStan o detekt guardan una línea base de la deuda existente, bloquean solo lo que añade el MR y avisan de lo antiguo hasta que se paga.

## Alternativas consideradas

- **A. Trinquete contra la base de la rama, calculado en el momento (elegida).** Se comprueba el código de la base (`git cat-file`) con las mismas reglas. Lo que ya estaba es aviso y lo añadido bloquea. No hay que guardar ningún fichero de línea base que se desfase.
- **B. Fichero de línea base versionado (como `phpstan-baseline.neon`).** Hay que regenerarlo y revisarlo en cada PR que paga deuda. Además, cualquier MR puede «bendecir» deuda nueva editándolo.
- **C. Dejar la regla bloqueante y que cada repo la desactive.** Si se desactiva, se pierde también para el código nuevo.
- **D. Bloquear «sin bounded contexts» solo sin `mode: incremental`.** Se descartó por decisión del usuario: los contextos son la dirección de la arquitectura, no una regla rota. Se sugieren con insistencia, pero no bloquean.

## Decisión

1. **Trinquete.** `validate --gates` compara cada base (repo, app o paquete) con su estado en el commit del que sale la rama: `FARO_BASE_HEXAGONAL`, `FARO_BASE` (GitHub: `HEAD^1` del merge) o `CI_MERGE_REQUEST_DIFF_BASE_SHA` (GitLab), y si no, el merge-base con `origin/<principal>` o `<principal>`. Una violación se identifica por fichero, regla y detalle, sin el número de línea, y se cuentan las repeticiones. Lo nuevo bloquea y lo heredado sale como aviso («deuda heredada de …»). Si no hay base con la que comparar, todo cuenta como nuevo y se avisa de por qué. Una declaración que no existía en la base hace nuevo todo lo que incumple: quien declara la sección, la cumple.
2. **Los contextos se sugieren, no se exigen.** «Sin bounded contexts» es siempre un aviso. Propone agrupar por contexto de negocio y remite a `harness.js hexagonal --plan`. Aparece en cada `validate` y en `harness.js hexagonal`. `- mode: incremental` en la sección `## Hexagonal` deja constancia de que la migración está en curso. Un modo desconocido es un error de declaración.
3. **Aviso previo.** Una regla que pasa de aviso a bloqueo entra en `ESCALADAS` (`lib/hexagonal.js`) con la versión del plugin desde la que bloquea, al menos una minor después de la que la anuncia. Hasta entonces es un aviso que dice «bloqueará desde faro X». El CHANGELOG lo anuncia en la versión que avisa.

## Consecuencias

- Un MR solo se bloquea por lo que él mismo añade a la arquitectura. La deuda heredada sigue visible en cada `validate` hasta que se paga.
- El trinquete necesita la base en el clon. El CI de GitHub ya la tiene (`fetch-depth: 2` y `FARO_BASE`). En GitLab, sin `CI_MERGE_REQUEST_DIFF_BASE_SHA` o con un clon que no la incluye, todo cuenta como nuevo, como antes, y el aviso dice cómo traerla.
- Los paquetes de contexto del monorepo se comparan con la lista de contextos actual, no con la de la base. Es una aproximación aceptable: esa lista cambia muy poco.
- Endurecer una regla cuesta dos versiones: una que avisa y otra que bloquea.
