### Cambiado

- **CHANGELOG y versión por fragmentos: dos PR en paralelo ya no chocan.** Cada PR deja su nota en
  `changes/unreleased/<N>-<slug>.md` y no toca `plugin.json` ni `CHANGELOG.md`. Al integrarse, el CI abre
  o actualiza el PR de release (`chore(release): X.Y.Z`): calcula la versión con los commits desde el último
  tag, junta las notas y se integra solo con el auto-merge; al entrar, se publica el tag. El PR de release no
  corre la suite (solo toca CHANGELOG, versión y fragmentos), pero sus checks obligatorios pasan. Decisión:
  `faro/gestion/decisions/2026-12-19-changelog-y-version-por-fragmentos.md`.
