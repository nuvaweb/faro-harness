// Preload de `npm test`: los repos temporales de los tests no firman commits ni tags.
// Si el ~/.gitconfig del desarrollador firma (p. ej. commit.gpgsign con 1Password u otro
// agente), cada `git commit` de un test esperaría al agente y fallaría. Solo afecta a los
// procesos de test (se hereda por entorno); la config real del usuario no se toca.
const sinFirma = "'commit.gpgsign=false' 'tag.gpgsign=false'";
const previos = process.env.GIT_CONFIG_PARAMETERS;
process.env.GIT_CONFIG_PARAMETERS = previos ? `${previos} ${sinFirma}` : sinFirma;
