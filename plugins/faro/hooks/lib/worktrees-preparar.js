'use strict';
// Crear y preparar worktrees (#100), del lado de FARO. La preparacion en si vive en preparar-worktree.js,
// AUTONOMO, que FARO copia al repo (scripts/preparar-worktree.cjs) para que lo use cualquiera que cree
// worktrees: FARO (--crear, --preparar), Orca (orca.yaml scripts.setup), Conductor o una persona.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const P = require('./preparar-worktree.js');

const SCRIPT = 'scripts/preparar-worktree.cjs';
const ORDEN_SETUP = `node ${SCRIPT}`;

const git = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();

// La base por defecto: la rama por defecto del remoto (origin/HEAD), o origin/main.
function baseDefecto(root) {
  try { return git(root, ['rev-parse', '--abbrev-ref', 'origin/HEAD']); } catch { return 'origin/main'; }
}

// Crea .claude/worktrees/<rama con '-'> con una rama nueva desde la base, y lo prepara.
function crear(root, rama, o = {}) {
  if (!rama || !/^[\w./-]+$/.test(rama) || rama.startsWith('-')) throw new Error(`nombre de rama no valido: '${rama}'`);
  const principal = P.principalDe(root);
  const ruta = path.join(principal, '.claude', 'worktrees', rama.replace(/\//g, '-'));
  if (fs.existsSync(ruta)) throw new Error(`ya existe ${ruta}`);
  git(principal, ['worktree', 'add', '-q', '-b', rama, ruta, o.base || baseDefecto(principal)]);
  return { ruta, ...P.preparar(ruta, { principal, ejecutar: o.ejecutar }) };
}

// Deja el script en el repo y lo engancha a Orca (scripts.setup de orca.yaml) sin pisar un setup que ya
// exista. Devuelve las lineas a mostrar.
function configurarOrca(root) {
  const lineas = [];
  const destino = path.join(root, SCRIPT);
  const fuente = fs.readFileSync(path.join(__dirname, 'preparar-worktree.js'), 'utf8');
  const previo = fs.existsSync(destino) ? fs.readFileSync(destino, 'utf8') : null;
  if (previo !== fuente) {
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    fs.writeFileSync(destino, fuente);
    lineas.push(`${previo === null ? 'Creado' : 'Actualizado'} ${SCRIPT}.`);
  } else lineas.push(`${SCRIPT} ya estaba al día.`);
  const yaml = path.join(root, 'orca.yaml');
  const txt = fs.existsSync(yaml) ? fs.readFileSync(yaml, 'utf8') : null;
  if (txt === null) {
    fs.writeFileSync(yaml, `scripts:\n  setup: ${ORDEN_SETUP}\n`);
    lineas.push(`Creado orca.yaml con scripts.setup: ${ORDEN_SETUP}`);
  } else if (txt.includes(ORDEN_SETUP)) {
    lineas.push('orca.yaml ya prepara los worktrees con el script.');
  } else if (/^scripts:/m.test(txt)) {
    lineas.push(`orca.yaml ya tiene 'scripts:': no lo toco. Añade a mano en su setup: ${ORDEN_SETUP}`);
  } else {
    fs.writeFileSync(yaml, `${txt.replace(/\s*$/, '\n')}scripts:\n  setup: ${ORDEN_SETUP}\n`);
    lineas.push(`Añadido a orca.yaml scripts.setup: ${ORDEN_SETUP}`);
  }
  if (!fs.existsSync(path.join(root, P.INCLUDE))) lineas.push(`Declara en ${P.INCLUDE} los ignorados que cada worktree necesita (una ruta por línea, p. ej. .env o .dev.vars).`);
  return lineas;
}

// harness.js worktrees --preparar [ruta] | --crear <rama> [--base <ref>] | --orca. null si no es suyo.
function cli(argv, { root, out }) {
  const valor = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : undefined; };
  if (argv.includes('--preparar')) {
    const r = valor('--preparar');
    const res = P.preparar(r && !r.startsWith('--') ? r : process.cwd());
    out(P.resumen(res));
    return res.orden && !res.instalado ? 1 : 0;
  }
  if (argv.includes('--crear')) {
    const res = crear(root, valor('--crear'), { base: valor('--base') });
    out(`Worktree en ${res.ruta}\n${P.resumen(res)}`);
    return res.orden && !res.instalado ? 1 : 0;
  }
  if (argv.includes('--orca')) { out(configurarOrca(root).join('\n')); return 0; }
  return null;
}

module.exports = { SCRIPT, ORDEN_SETUP, crear, configurarOrca, cli };
