# Notas de cambio pendientes de publicar

Cada PR que publica (feat, fix, perf, refactor o `!`) deja aquí **su propio fichero**,
`<N>-<slug>.md` (N = número de la issue), con las secciones de Keep a Changelog:

```markdown
### Corregido

- **Qué se arregla, en una frase.** Qué notaba la persona y qué pasa ahora.
```

Secciones: `Añadido`, `Cambiado`, `Obsoleto`, `Eliminado`, `Corregido`, `Seguridad`.

**No toques la versión de `plugin.json` ni `CHANGELOG.md`.** Al integrarse el PR, el CI junta los
fragmentos en el PR de release (`chore(release): X.Y.Z`, rama `release/siguiente`): calcula la versión
con los commits Conventional desde el último tag, escribe la sección del CHANGELOG y borra los
fragmentos. Cuando ese PR entra (auto-merge), se publica el tag. Así dos PR en paralelo no chocan.

Este README no es un fragmento: el CI lo ignora.
