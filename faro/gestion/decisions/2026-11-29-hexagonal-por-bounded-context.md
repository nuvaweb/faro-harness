# Hexagonal por bounded context: cada pieza en su dominio

- **Estado:** aprobada (2026-11-29)
- **Fecha:** 2026-11-29
- **Amplía:** [2026-11-22-despliegue-agnostico-multinube](2026-11-22-despliegue-agnostico-multinube.md) (sección «Arquitectura hexagonal») y [2026-11-24-calidad-ub-mode-hexagonal](2026-11-24-calidad-ub-mode-hexagonal.md)

## Por qué

La convención hexagonal partía el código por capa (`src/domain`, `src/adapters`…) y, en monorepo, en paquetes por capa (`packages/domain`, `packages/<port>`). Con eso las carpetas no dicen qué hace el negocio, y los nombres de producto (`zoho/`, `lusha/`, `cloudflare/`) se cuelan en el núcleo. Decisión del usuario: **cada pieza por su dominio (bounded context)**. Primero se parte por contexto de negocio y, dentro, por capas. Los nombres quedan estandarizados y los productos solo aparecen donde se implementan. El gate lo **condiciona siempre**, para que la estructura se perfile sola.

## Objetivos

- Estructura estándar, en inglés, con el contexto de negocio como primer nivel.
- Productos y proveedores solo en `adapters/<tech>/`. Puertos y carpetas del núcleo, con el nombre de su papel en el negocio.
- Un contexto solo entra en otro por su API pública.
- Reglas deterministas en `harness.js hexagonal` que bloquean con `validate --gates`.

## No objetivos y antiobjetivos

- ~~No romper los repos con hexagonal plana~~ — revisado por el usuario: la hexagonal plana **bloquea** (ver «Sin contextos declarados»). Revisado de nuevo el 2026-12-19: avisa y sugiere, no bloquea. Lo que no se rompe es el camino: `--plan` propone los contextos y `--renombrar` hace lo mecánico.
- FARO no mantiene una lista de productos. Producto es lo que el propio repo nombra en `adapters/<tech>/`, más las nubes que ya reconoce (`SDK_NUBE`).
- Antiobjetivo: contextos nombrados por capa técnica (`api/`, `db/`, `utils/`) o por producto (`zoho/`).

## Enfoques considerados

- **A. Contexto primero, capas dentro, con gate que bloquea (elegido).**
- **B. Capa primero y contexto dentro de cada capa** (`domain/leads`, `adapters/leads`). Dispersa cada pieza por cuatro carpetas: es justo lo que se quiere evitar.
- **C. Solo convención documentada, sin gate.** No perfila la estructura: es consejo que nadie mide.

## Diseño

### Estructura

```
src/
  <context>/            sustantivo de negocio, en inglés; kebab-case en JS/TS (lead-scoring), snake_case en Python (lead_scoring)
    domain/             reglas puras
    application/        casos de uso
    ports/              interfaces por papel: lead-repository, contact-enricher, clock
    adapters/<tech>/    único sitio con nombres de producto: cf/, aws/, zoho/, memory/
    contracts/          API pública: tipos que otros contextos pueden importar
    events/             API pública: hechos de negocio en pasado (lead-qualified, invoice-paid)
    index.*             API pública: lo que el contexto exporta
  shared/               kernel compartido: solo tipos y reglas puras
  entrypoints/          composición (worker.ts, lambda.ts, server.ts)
```

En monorepo: `packages/<context>/` (un paquete por contexto, con la misma estructura bajo `src/`, nunca un paquete por capa) y `apps/<entrypoint>/`.

### Declaración en `ARCHITECTURE.md > ## Hexagonal`

Las rutas admiten `*` como segmento, que marca el contexto:

```
## Hexagonal
- domain: src/*/domain/
- application: src/*/application/
- ports: src/*/ports/
- adapters: src/*/adapters/
- shared: src/shared/
- entrypoints: src/entrypoints/
- generic:
- allowed:
```

Todo en inglés, también las claves (`composition` vale como alias de `entrypoints`). Una clave en español (`dominio`, `permitidos`…) es un error de declaración con su nombre en inglés.

`shared` cuenta como dominio puro y no importa ninguna otra capa.

### Reglas (bloquean siempre que haya violación)

1. **Frontera de contexto:** si hay contextos declarados (`*`), un fichero de un contexto solo puede importar de otro contexto su `index.*` (o la raíz del contexto, que resuelve a él). Lo demás es una violación «`<ctx>` → interior de `<otro>`».
2. **Nombres de producto en el núcleo:** ningún segmento de ruta (carpeta o nombre base de fichero) bajo `domain`, `application`, `ports` o `shared` puede ser un producto. Producto: cada `<tech>` que aparece en `adapters/<tech>/` en el repo, más las nubes conocidas. Vale también para el nombre del contexto y para los **nombres exportados** del núcleo (`export class ZohoLeadMapper` en `domain/` es violación). Lo declarado en `allowed` deja de contar como producto (escape para un `<tech>` que es palabra común, como `email`).
3. **Todo en inglés (decisión del usuario):** las carpetas de capa declaradas deben llamarse `domain`, `application`, `ports`, `adapters`, `shared` y `entrypoints`. Una declaración que use carpetas en español (`dominio/`, `aplicacion/`, `puertos/`, `adaptadores/`, `compartido/`, `entradas/`) es un error de declaración que bloquea, con el renombrado exacto como arreglo. Las claves en español también son error (revisado por el usuario: «todo en inglés, también shared, domain y ports»).
4. Las reglas de capas existentes siguen igual, ahora dentro de cada contexto.
5. **API pública = `index.*`, `contracts/` y `events/`** (reglas que aportó el usuario): de otro contexto solo se importan sus contratos o se escuchan sus eventos. En el resto de la regla 1, «interior» es cualquier otra ruta.
6. **Genéricos frente a nicho:** `- generic: identity, messaging, billing` declara los contextos genéricos. Un contexto genérico no puede importar uno que no lo sea. Los de nicho sí usan los genéricos (registran su tool en `conversations` o su fuente en `knowledge`). Sin `generic` declarado, la regla no se aplica.
7. **Nombre del contexto:** en inglés y con el separador de su lenguaje (decisión del usuario, 2026-11-29): kebab-case en JS/TS (`^[a-z][a-z0-9]*(-[a-z0-9]+)*$`) y snake_case si el contexto tiene Python (`^[a-z][a-z0-9]*(_[a-z0-9]+)*$`), porque un paquete Python con guion no se puede importar. Si no lo cumple, es una violación; si solo falla el separador, `--renombrar` lo corrige (`lead_scoring/` → `lead-scoring/` en JS/TS, y al revés en Python).
8. **Eventos y contratos: negocio, sin marca** (decisión del usuario: «los eventos también sin marca, a lo que representan… hechos»). La API pública se publica a otros contextos y, a menudo, por un bus (Queues, SQS, EventBridge, Service Bus):
   - ni la ruta ni los nombres exportados de `contracts/` y `events/` llevan producto («evento/contrato con nombre de producto»), ni importan un SDK de nube;
   - cada fichero de `events/` es un **hecho de negocio en pasado**, con el separador de su lenguaje (`lead-qualified.ts`, `invoice-paid.ts`; en Python, `lead_qualified.py`). La última palabra acaba en `-ed`/`-en` o es un participio irregular conocido (`paid`, `sent`, `sold`…); `index`, `types`, `schema`, `registry` y `catalog` quedan fuera;
   - el bus es un puerto `ports/event-publisher` con su adaptador en `adapters/<tech>/`.
9. **Nubes con nombre canónico** (decisión del usuario): en `adapters/` cada nube va con un solo nombre: `aws/`, `cf/` (Cloudflare), `google/` y `azure/`. Los alias (`cloudflare/`, `gcp/`, `google-cloud/`, `gcloud/`, `amazon/`, `microsoft-azure/`) son una violación con su renombrado, que `--renombrar` hace solo. El adaptador de una nube se crea **cuando toca** desplegar en ella, no por adelantado; el de memoria (`memory/`) sí desde el principio, para tests y local. Antes de escribir una pieza de un proveedor se piensa dónde va: lo portable por tecnología en `adapters/<tech>/` (un repositorio SQL en `adapters/postgres/`), lo exclusivo de una nube en `adapters/<cloud>/` (D1, KV o Queues en `adapters/cf/`), y la forma de conectarse en el entrypoint de esa nube (Hyperdrive: `entrypoints/worker.ts` pasa `env.HYPERDRIVE.connectionString` al repositorio de `adapters/postgres/`). Un workflow se parte igual: los pasos son casos de uso en `application/`, el proceso se arranca con un puerto de negocio (`ports/lead-processing`) y el encadenamiento va en el adaptador de su nube (Cloudflare Workflows en `adapters/cf/`, Step Functions en `adapters/aws/` con su state machine en `infra/modules/aws/`). Los pasos son idempotentes porque el motor reintenta.

### Monorepo: contexto = paquete

- Cada contexto es un paquete `packages/<context>/` con su `ARCHITECTURE.md` y su `## Hexagonal` (`src/domain/`…). El paquete se llama `@<scope>/<context>`: el nombre del paquete debe acabar en el nombre de su carpeta, o es una violación.
- `harness.js hexagonal` y `validate` miden también los paquetes con `ARCHITECTURE.md`, no solo las apps.
- Entre paquetes de contexto vale `@<scope>/<otro>` y `@<scope>/<otro>/contracts|events…`; una ruta profunda distinta es una violación de frontera. Estos imports no cuentan como «paquete externo» en el núcleo. Rige también la regla 6, con la unión de los `generic` de todos los contratos.
- **Apps = composición** (`apps/<name>`):
  - Se nombran por lo que exponen (`api`, `web`, `backoffice`, `jobs`), en kebab-case y nunca por producto.
  - Una app sirve a varias nubes con varios entrypoints (`src/entrypoints/worker.ts`, `lambda.ts`): pasar de nube es añadir un fichero, no otra app.
  - Si su `## Hexagonal` declara solo `entrypoints`, es una **app de composición**: no hace falta `domain` y no lleva lógica de negocio.
  - Puede importar de un paquete de contexto `@<scope>/<ctx>`, `/contracts`, `/events` y `/adapters/…` (cablear adaptadores es su trabajo), pero nunca su `domain/` ni su `application/`.
  - Una app con dominio propio (monorepo sin paquetes de contexto) declara `src/*/domain/…` y sigue las reglas de cualquier repo.
- Un paquete sin `## Hexagonal` no es un contexto: solo para piezas técnicas compartidas (ui, config, session). No se le exige nada.
- Fuera de alcance: el acceso al esquema de base de datos de otro contexto. No se puede deducir de forma agnóstica; lo vigila `revisor-code`.

### Sin contextos declarados (hexagonal plana)

> Revisado el 2026-12-19 ([2026-12-19-hexagonal-trinquete-y-aviso-previo](2026-12-19-hexagonal-trinquete-y-aviso-previo.md)): ya no bloquea. Es un aviso que sugiere agrupar por contexto, en cada `validate`, con `- mode: incremental` para declarar la migración en curso. Y el gate solo bloquea lo que añade la rama frente a main.

~~**Bloquea** (decisión del usuario)~~: una declaración sin `*` era un error de declaración, «sin bounded contexts: parte el código por contexto de negocio (src/<context>/domain/…); propuesta: harness.js hexagonal --plan». Excepción: un paquete de contexto del monorepo, donde el propio paquete es el contexto y `src/domain/` es lo correcto. La regla 2 se aplica igualmente.

### Renombrado automático: `harness.js hexagonal --renombrar [--aplicar]`

Decisión del usuario: el harness actualiza los nombres él mismo.

- Por defecto enseña el plan y no toca nada. Con `--aplicar`, lo ejecuta.
- **Mecánico, y por eso automático:** las carpetas de capa en español pasan a su nombre en inglés (`dominio/` → `domain/`, `aplicacion/` → `application/`, `puertos/` → `ports/`, `adaptadores/` → `adapters/`, `compartido/` → `shared/`, `entradas/` y `composicion/` → `entrypoints/`), y las de nube bajo `adapters/` a su nombre canónico (`cloudflare/` → `cf/`, `gcp/` → `google/`…), con `git mv`. Se reescriben los imports que apuntan a esas carpetas (los relativos en JS/TS, y los relativos y absolutos con puntos en Python) y las rutas de la sección `## Hexagonal`.
- **Seguridad:**
  - Si el destino ya existe, ese movimiento no se hace y se dice por qué.
  - Si el árbol de trabajo tiene cambios sin commitear, se niega a aplicar.
  - Solo toca la línea exacta de cada import.
  - Los imports con alias de raíz (`@/`, `~/`, `#/`) se reescriben como los relativos; la configuración (`tsconfig paths`, `package.json exports`, wrangler, CI) no se toca: al aplicar se listan los ficheros `json|jsonc|toml|yaml` que aún citan las carpetas antiguas.
- **No automático:** partir un código plano en contextos (decidir qué fichero es de qué contexto es una decisión de negocio). Para eso está `--plan`.
- El cálculo es puro, en `lib/hexagonal-renombrar.js`; el adaptador que mueve y escribe vive en `lib/hexagonal-fuentes.js`.

### Portabilidad entre nubes

Con esta estructura, la nube solo vive en `adapters/<cloud>/` (`aws/`, `cf/`, `google/`, `azure/`), su entrypoint en `entrypoints/` y su `infra/modules/<cloud>/`, y el gate impide que su SDK o su nombre entren en el núcleo. Cambiar de nube es añadir adaptadores, un entrypoint y su infra. Condición: que los puertos se definan por lo que hace el negocio y no por la API de un proveedor. La migración de datos y las garantías propias de cada nube (consistencia, límites) quedan fuera.

Ejemplo, de Cloudflare a AWS:

```
src/leads/
  domain/lead.ts                  sin cambios
  application/enrich-lead.ts      sin cambios
  ports/lead-repository.ts        save(lead), byId(id): sin cambios
  ports/job-queue.ts              enqueue(job): sin cambios
  adapters/cf/                    d1-lead-repository.ts, queue-job-queue.ts (ya existían)
  adapters/aws/                   dynamo-lead-repository.ts, sqs-job-queue.ts (SE AÑADEN)
  adapters/lusha/                 API de terceros, vale en las dos nubes
  adapters/memory/                tests y desarrollo local
src/entrypoints/worker.ts         ya existía
src/entrypoints/lambda.ts         SE AÑADE: monta adapters/aws/
infra/modules/aws/                SE AÑADE, con los mismos outputs que infra/modules/cloudflare/
```

Se rompería si el caso de uso usara `env.DB` (el gate lo bloquea), si el puerto se llamara `d1-repository` (bloquea) o si el puerto expusiera conceptos de D1 como `prepare` o `batch` (eso solo lo ve el revisor).

### `planMigracion`

Propone la sección con `src/*/…`, `shared` y `entrypoints`, y entre los pasos «parte por contexto de negocio y nombra los contextos y los puertos por su papel, no por producto». Mantiene la sugerencia de renombrar las carpetas en español.

### Documentación y plugin

Nueva versión menor del plugin con su entrada de CHANGELOG. Se actualizan la skill `code` (árbol del scaffold y ejemplo de `## Hexagonal`, en inglés y por contexto), `revisor-code` (las reglas nuevas) y la decisión multinube (el monorepo por contexto, no `packages/domain` + `packages/<port>`).

## Lo que queda al constructor

Los textos exactos de las violaciones y arreglos, cómo se resuelve un import a la raíz de un contexto en Python y en JS, y los nombres internos.
