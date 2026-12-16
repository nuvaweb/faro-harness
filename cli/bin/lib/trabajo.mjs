// trabajo.mjs — cómo se trabaja en el repo (#42): rama principal, worktrees para agentes en paralelo y comando
// para abrir un worktree en el IDE. El asistente solo pregunta lo que no puede deducir y siempre propone un
// valor por defecto (con --yes se toman los valores por defecto sin preguntar).
//
// Se guarda en faro/config.json:
//   "flujo":     { "rama_principal": "main" }                       (lo lee lib/flujo.js del plugin)
//   "worktrees": { "herramienta": "git", "carpeta": ".claude/worktrees", "max_agentes": 3, "abrir_ide": "code {ruta}" }
// FARO no gestiona la forja: la protección de la rama principal solo se COMPRUEBA (la configura devops).
import { execFileSync } from 'node:child_process';
import { elige, pregunta, YES } from './core.mjs';

const DEFECTO = Object.freeze({ rama: 'main', herramienta: 'git', carpeta: '.claude/worktrees', max: 3 });
// Herramientas de worktrees que se ofrecen si su CLI responde (la de git siempre está).
const HERRAMIENTAS = { orca: ['orca-ide', 'orca'], herdr: ['herdr'] };
const IDES = { code: 'code {ruta}', cursor: 'cursor {ruta}' };

const responde = (bin) => { try { execFileSync(bin, ['--version'], { stdio: 'ignore', timeout: 5000, windowsHide: true }); return true; } catch { return false; } };

/** Rama a la que apunta origin/HEAD, o null si no hay remoto o no se sabe. */
function ramaRemota(destino) {
  try {
    const r = execFileSync('git', ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd: destino, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
    return r.replace(/^origin\//, '') || null;
  } catch { return null; }
}

const ramaValida = (v) => /^[A-Za-z0-9._/-]+$/.test(v || '') && !/(^[/.-]|\.\.|\/\/|[/.]$|\.lock$)/.test(v);
const carpetaValida = (v) => !!v && !/(^|[\\/])\.\.([\\/]|$)/.test(v) && !/^([A-Za-z]:)?[\\/]/.test(v);

/**
 * Pregunta (o deduce con --yes) cómo se trabaja en el repo. Devuelve { flujo, worktrees } para config.json.
 * @param {{ destino?: string, detectar?: (bin: string) => boolean }} opts  detectar: para tests
 */
async function preguntarTrabajo({ destino = null, detectar = responde } = {}) {
  const ramaDetectada = (destino && ramaRemota(destino)) || DEFECTO.rama;
  const disponibles = Object.entries(HERRAMIENTAS).filter(([, bins]) => bins.some(detectar)).map(([k]) => k);
  const ides = Object.entries(IDES).filter(([k]) => detectar(k));
  if (YES) {
    return {
      flujo: { rama_principal: ramaDetectada },
      worktrees: { herramienta: DEFECTO.herramienta, carpeta: DEFECTO.carpeta, max_agentes: DEFECTO.max, abrir_ide: ides.length ? ides[0][1] : null },
    };
  }
  const rama = (await pregunta('Rama principal (a donde se integra todo)', ramaDetectada,
    (v) => (ramaValida(v || ramaDetectada) ? undefined : 'Nombre de rama no válido.'))) || ramaDetectada;
  const herramienta = disponibles.length
    ? await elige('¿Con qué se crean los worktrees de los agentes en paralelo?', {
      git: { etiqueta: 'git worktree (por defecto)', explica: 'Sin nada que instalar.' },
      ...Object.fromEntries(disponibles.map((k) => [k, { etiqueta: k, explica: `Su CLI responde en este equipo.` }])),
    })
    : DEFECTO.herramienta;
  const carpeta = (await pregunta('Carpeta de los worktrees (relativa al repo)', DEFECTO.carpeta,
    (v) => (carpetaValida(v || DEFECTO.carpeta) ? undefined : 'Ruta relativa dentro del repo, sin «..».'))) || DEFECTO.carpeta;
  const maxTxt = await pregunta('Máximo de agentes a la vez', String(DEFECTO.max),
    (v) => (/^[1-9]\d?$/.test(String(v || DEFECTO.max)) ? undefined : 'Un número entre 1 y 99.'));
  const ide = await elige('Comando para abrir un worktree en el IDE', {
    ...Object.fromEntries(ides.map(([k, cmd]) => [k, { etiqueta: cmd, explica: 'Detectado en este equipo.' }])),
    ninguno: { etiqueta: 'Ninguno', explica: 'Se abre a mano.' },
    otro: { etiqueta: 'Otro…', explica: 'Escribe el comando; {ruta} es la carpeta del worktree.' },
  });
  let abrir = ide === 'ninguno' ? null : (IDES[ide] || null);
  if (ide === 'otro') abrir = (await pregunta('Comando ({ruta} = carpeta del worktree)', 'code {ruta}', (v) => (String(v || '').includes('{ruta}') ? undefined : 'Debe llevar {ruta}.'))) || null;
  return {
    flujo: { rama_principal: rama },
    worktrees: { herramienta, carpeta: carpeta.replace(/\\/g, '/').replace(/\/$/, ''), max_agentes: Number(maxTxt || DEFECTO.max), abrir_ide: abrir },
  };
}

export { preguntarTrabajo, ramaRemota, ramaValida, carpetaValida, DEFECTO };
