# Convención de PR/MR: la del repo, la detectada o el estándar FARO

- Fecha: 2026-12-11
- Estado: aceptada
- Tarea: #94

## Contexto

Un MR abierto con `harness.js pr crear` en un repo de GitLab no pasó la validación del pipeline. La norma no estaba en el CI del repo: la inyecta una política de grupo que define devops.

- Título esperado: `tipo(módulo): PREFIJO-número descripción`, con tipos y prefijos cerrados.
- Secciones obligatorias: `## Ticket`, `## Qué cambia`, `## Por qué` y `## Cómo se probó`.

FARO solo conocía su formato Conventional, así que el fallo aparecía tarde, con el MR ya abierto.

## Decisión

La norma no la define FARO, la define el repo. FARO la cumple y la comprueba **antes** de abrir la petición. Se resuelve en tres niveles, por este orden:

1. **El repo**, en su configuración (`faro/config.json` o `.faro.json` > `flujo.peticion`):
   ```json
   { "tipos": ["feat", "fix", "bugfix", "chore"], "prefijos": { "feat": "FEAT", "fix": "BUG" },
     "prefijo_defecto": "TASK", "alcance_obligatorio": true, "ticket": true,
     "secciones": ["Ticket", "Qué cambia", "Por qué", "Cómo se probó"] }
   ```
   Es configuración del repo: FARO no lleva reglas de ninguna organización (FARO es agnóstico).
2. **Lo detectado en el repo:** la plantilla estándar de la forja (`.gitlab/merge_request_templates/*.md`, `.github/pull_request_template.md`…). Sus encabezados son las secciones obligatorias.
3. **El estándar FARO:**
   - título `tipo(alcance): PREFIJO-N descripción`;
   - el prefijo sale del tipo, coherente con la etiqueta de la issue (`feat` → `FEAT`, `fix` → `BUG`, el resto → `TASK`);
   - el número es la issue de la forja, salvo que se pase `--ticket CLAVE-N`;
   - cuerpo con las cuatro secciones.

El título sigue siendo Conventional: el ticket va dentro de la descripción, así que el tipo sigue decidiendo la versión que publica el CI. Si la convención no admite un tipo, se usa el equivalente permitido.

**El cuerpo tiene que explicar el cambio:**
- Lo que falte se redacta con los datos del cambio: los commits, el objetivo de la issue y los tests tocados.
- Una sección vacía o de relleno impide abrir la petición.
- Una sección pobre da un aviso que dice cuál es y por qué.

## Consecuencias

- Un repo sujeto a una política de grupo declara la norma una vez en `flujo.peticion` y FARO la cumple siempre.
- Sin red, «Por qué» no se puede redactar a partir de la issue. Si falta, se pide en `--cuerpo`.
- Pendiente: un comando para reajustar una petición **ya abierta**, que hoy se corrige a mano en la forja.
