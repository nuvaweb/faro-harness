# Estructura de `faro/`: en inglés, plana y por propósito

- **Fecha:** 2026-12-08
- **Estado:** aceptada (2026-12-08), incluido `STATUS.md`
- **Issue:** #42
- **Relacionada:** [Trabajo en paralelo con worktrees](2026-12-08-trabajo-en-paralelo-con-worktrees.md)

## Por qué

El layout actual tiene tres problemas:

- **Mezcla idiomas:** `gestion/`, `tareas/` y `requisitos.md` en español; `decisions/`, `risks.md`, `changes/` y `specs/` en inglés.
- **Esconde lo importante en profundidad:** la spec viva está en `faro/gestion/cambios/specs/`, a tres niveles.
- **No separa quién escribe cada cosa.** Con agentes en paralelo eso es lo que decide si hay conflictos.

La estructura nueva es plana (un nivel bajo `faro/`), en inglés, sigue estándares conocidos (OpenSpec, ADR, RAID, ISO 42001) y agrupa las carpetas por propósito.

## Estructura

```
faro/
├── config.json             configuración del repo (rama principal, flujo, espacios…)
├── STATUS.md               GENERADO: índice del estado (fases y tareas) desde tasks/
│
├── specs/                  QUÉ hace el sistema hoy: la verdad viva            (OpenSpec)
│   └── <capability>/spec.md
├── changes/                QUÉ va a cambiar: propuestas en curso              (OpenSpec)
│   ├── <slug>/             proposal.md · design.md · tasks.md · specs/ (delta)
│   └── archive/            cambios ya integrados en specs/
├── tasks/                  una tarea por issue: <N>.json (fuente de STATUS.md)
├── decisions/              por qué se decidió algo: AAAA-MM-DD-<slug>.md       (ADR / MADR)
│
├── governance/             registros del proyecto, uno por tema
│   ├── risks.md            riesgos, supuestos, problemas y dependencias       (RAID)
│   ├── requirements.md     requisitos (EARS)
│   ├── kpis.md
│   └── compliance/         evaluaciones de impacto, controles                 (ISO 42001)
├── learnings/              lecciones aprendidas: AP-NNN-<slug>.md
│
├── docs/                   documentación controlada (doc_id) y plantillas
├── reports/                informes para personas (.md/.docx, con fecha)
├── presentations/          presentaciones, one-pagers y roadmaps (.html)
├── sources/                material de partida (insumos que no escribimos)
├── flows/                  exports ejecutables (n8n…)
├── notebooks/              Jupyter                                            (Cookiecutter DS)
├── scratch/                borrador desechable
└── .cache/                 índice del grafo y cachés (en .gitignore)
```

Cómo leerla, de arriba abajo: **qué es** (specs) → **qué cambia** (changes) → **quién lo hace** (tasks) → **por qué** (decisions) → **qué vigilamos** (governance, learnings) → **qué contamos** (docs, reports, presentations) → **materia prima y herramientas** (sources, flows, notebooks, scratch).

`monorepo-plan.json` pasa a `faro/config/monorepo-plan.json` (se queda aparte: lo escribe el plan del monorepo, no la persona).

## Quién escribe cada carpeta

Esta es la regla que hace posible el trabajo en paralelo:

| Tipo | Carpetas | Quién escribe |
|---|---|---|
| **Una unidad por fichero** | `changes/<slug>/`, `tasks/<N>.json`, `decisions/`, `reports/`, `presentations/` (con fecha) | El agente, en su worktree y su PR |
| **Registro compartido** | `specs/` (al archivar), `governance/*`, `learnings/` (numeración) | Solo el coordinador, desde `main` y en serie |
| **Generado** | `STATUS.md`, `.cache/` | Lo regenera el motor. No se edita a mano ni se commitea en ramas de trabajo |
| **De consulta** | `docs/`, `sources/`, `flows/`, `notebooks/` | Quien tenga el cambio que lo toca, como cualquier fichero |

Un agente que detecta un riesgo, un requisito o una lección lo apunta en su PR («Para el coordinador»). El coordinador lo pasa a `governance/` o `learnings/` al consolidar.

### Correspondencia con el layout actual

| Hoy | Nuevo |
|---|---|
| `faro/ESTADO.md` | `faro/STATUS.md` |
| `gestion/cambios/specs/` | `specs/` |
| `gestion/cambios/changes/` | `changes/` |
| `gestion/tareas/` | `tasks/` |
| `gestion/decisions/` | `decisions/` |
| `gestion/risks.md`, `requisitos.md`, `kpis.md`, `compliance/` | `governance/risks.md`, `requirements.md`, `kpis.md`, `compliance/` |
| `gestion/aprendizajes/` | `learnings/` |
| `gestion/reporting/informes/`, `presentaciones/` | `reports/`, `presentations/` |
| `documentos/`, `fuentes/`, `flujos/`, `borrador/` | `docs/`, `sources/`, `flows/`, `scratch/` |
| `gestion/resumen.json` | `summary.json` (generado, pero **versionado**: es el contrato de lectura de las integraciones y `.cache/` no se sube) |
| `gestion/monorepo-plan.json` | `config/monorepo-plan.json` |
| `gestion/historico/` | `reports/historico/` |
| `gestion/brainstorming/` y lo que quede en `gestion/` | `governance/` |

Lo que no cambia: los comandos y las skills (`/faro:aplicar`, `tareas`…) y los textos para el usuario, que siguen en español.

## Riesgo y cumplimiento en cada cambio (#44)

FARO ya cubre el proyecto entero:

- `validate` detecta el uso de IA por las dependencias y los bindings;
- `/faro:cumplimiento-ia` clasifica el nivel del RIA (Reglamento (UE) 2024/1689) con evidencia;
- `riesgos-ia.js` comprueba que las filas del RAID cubren las obligaciones (`RIA:art.14`…);
- ISO/IEC 42001 vive en `governance/compliance/`.

Lo que falta es que **cada cambio** se valore. Toda propuesta (`changes/<slug>/proposal.md`) lleva una sección corta, **Riesgo y cumplimiento**, que responde siempre a las mismas preguntas:

| Pregunta | Si la respuesta es sí |
|---|---|
| ¿Trata datos personales? | RGPD: base legal y minimización. EIPD si es a gran escala o de categorías especiales |
| ¿Usa o cambia un sistema de IA? | AI Act: ¿cambia el nivel declarado? Obligaciones del nivel (art. 50, o 9-15 si es alto). ISO 42001 si el proyecto lo declara |
| ¿Toca autenticación, permisos, secretos o datos expuestos? | Seguridad (ENS / ISO 27001): amenaza y control |
| ¿Introduce un riesgo, supuesto o dependencia nuevos? | Fila nueva en el RAID, que escribe el coordinador |
| Nada de lo anterior | `Sin impacto` y una línea que lo justifique |

Gates:

- `revisar-spec` no da por buena una propuesta sin esta sección;
- `pr crear` copia la sección en la descripción del PR («Para el coordinador»);
- `validate` sigue avisando con `[ria]` si el código usa IA y el proyecto no lo declara;
- un cambio que suba el nivel del RIA abre una tarea de tipo `compliance`.

Lo vuelca a `governance/` el coordinador, según la regla de los registros compartidos.

## Asistente (`iniciar` / `adoptar`)

Crea la estructura y pregunta solo lo que no puede deducir, proponiendo siempre un valor por defecto:

1. **Rama principal:** detecta `origin/HEAD` y propone `main`. Se guarda en `config.json > flujo.rama_principal`.
2. **Trabajo en paralelo:** herramienta de worktrees (`git` por defecto; `orca` o `herdr` si su CLI responde), carpeta de worktrees y máximo de agentes a la vez (3).
3. **Comando para abrir un worktree en el IDE:** `code {ruta}`, `cursor {ruta}`… o ninguno.

No pregunta por departamento ni área (#43). Deja en el `.gitignore` las líneas `faro/.cache/` y `.claude/worktrees/`. Comprueba, sin configurarla, que `main` está protegida.

## Cómo migrar sin romper nada

1. **`paths.js`:** añade el layout `en` con la tabla de arriba. `detectarLayout` reconoce `legado`, `faro` y `en`, y el motor lee los tres.
2. **Literales sueltos:** unas 90 referencias a `gestion/` y 70 a `cambios/` pasan a `paths().dir(area)` antes de mover nada.
3. **`migrar-layout`:** migra `faro` → `en` con sus reglas actuales: nunca a medias, con `git mv`, enlaces recalculados y sin commit, para que vaya en su propio PR.
4. **`iniciar`** crea directamente el layout `en`. **`adoptar`** y **`sincronizar`** ofrecen migrar sin imponerlo.
5. **Este repo** se migra el último, como prueba real.

Va después del #41 y antes de la fase 1 de worktrees.

## Pendiente

- Nada.
