// lib/hexagonal-fuentes.js — ADAPTADOR de disco de la verificacion hexagonal (#280).
//
// Lee el contrato (ARCHITECTURE.md de la base) y el codigo de la base, ya extraido por lenguaje, y se
// lo entrega al dominio (lib/hexagonal.js) con rutas relativas a esa base: la raiz del repo, o la
// carpeta de la app en un monorepo. Excluye lo que no es codigo del equipo con la misma lista que el
// resto de senales de salud (lib/generados.js).
'use strict';

const generados = require('./generados.js');
const LENG = require('./hexagonal-lenguajes.js');

const SALTAR = new Set(['node_modules', 'dist', 'build', 'coverage', 'vendor', '.git', 'faro', 'gestion', 'documentos', 'fuentes', 'flujos', 'borrador']);

module.exports = function ({ fs, path, ROOT }) {
  // base: '' (raiz) o 'apps/<x>'. Devuelve { arquitectura: texto|null, ficheros: [{ rel, lenguaje, imports, es }] }.
  function leerBase(base) {
    let arquitectura = null;
    try { arquitectura = fs.readFileSync(path.join(ROOT, base, 'ARCHITECTURE.md'), 'utf8'); } catch { /* sin contrato */ }
    const rels = [];
    (function rec(dir, depth) {
      if (depth > 12) return;
      let entradas;
      try { entradas = fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }); } catch { return; }
      for (const e of entradas) {
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (e.name.startsWith('.') || generados.excluidoPorRuta(rel)) continue;
        if (e.isDirectory()) {
          // En un monorepo, la raiz no se mete en las apps: cada una se mide con su propio contrato.
          if (!SALTAR.has(e.name) && !(dir === base && !base && (e.name === 'apps' || e.name === 'packages'))) rec(rel, depth + 1);
        } else if (LENG.lenguajeDe(e.name)) rels.push(rel);
      }
    })(base, 0);
    const ficheros = [];
    for (const rel of generados.depurar(ROOT, rels, fs, path)) {
      let texto = '';
      try { texto = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { continue; }
      const relBase = base ? rel.slice(base.length + 1) : rel;
      ficheros.push({ rel: relBase, ...LENG.extraer(relBase, texto) });
    }
    return { arquitectura, ficheros };
  }
  // Si una ruta relativa a la base existe (para planRenombrado).
  const existe = (base) => (rel) => fs.existsSync(path.join(ROOT, base, rel));

  // Aplica un plan de lib/hexagonal-renombrar.js: git mv de cada carpeta (la mas profunda primero),
  // reescribe las lineas de import y el ARCHITECTURE.md. Se niega con el arbol sucio en la base (asi el
  // cambio es un diff limpio que se revisa y se deshace con git) o con movimientos omitidos.
  // Devuelve { movidas, lineas, configuracion: [rel de ficheros de config que aun citan rutas antiguas] }.
  function aplicarRenombrado(base, plan, execFileSync) {
    const git = (...a) => execFileSync('git', ['-C', ROOT, ...a], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    if (plan.omitidos.length) throw new Error(`hay movimientos que no se pueden hacer solos (${plan.omitidos.map((o) => o.de).join(', ')}): fusiónalos a mano y vuelve a ejecutar`);
    const sucio = git('status', '--porcelain', '--', base || '.').trim();
    if (sucio) throw new Error('hay cambios sin commit: haz commit o stash antes de renombrar, para que el renombrado sea un diff limpio');
    const enBase = (rel) => (base ? `${base}/${rel}` : rel);
    for (const m of plan.movimientos) git('mv', enBase(m.de), enBase(m.a));
    let lineas = 0;
    const porFichero = new Map();
    for (const e of plan.ediciones) { if (!porFichero.has(e.rel)) porFichero.set(e.rel, []); porFichero.get(e.rel).push(e); }
    for (const [rel, eds] of porFichero) {
      const abs = path.join(ROOT, enBase(rel));
      const texto = fs.readFileSync(abs, 'utf8').split('\n');
      for (const e of eds) {
        const i = e.linea - 1;
        if (texto[i] === undefined || !texto[i].includes(e.de)) continue;
        texto[i] = texto[i].replace(e.de, e.a);
        lineas++;
      }
      fs.writeFileSync(abs, texto.join('\n'));
    }
    if (plan.arquitectura) fs.writeFileSync(path.join(ROOT, base, 'ARCHITECTURE.md'), plan.arquitectura);
    // Configuracion que sigue citando las carpetas antiguas: se lista, no se toca.
    const antiguas = plan.movimientos.map((m) => m.de);
    const configuracion = [];
    (function rec(dir, depth) {
      if (depth > 4) return;
      let entradas;
      try { entradas = fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }); } catch { return; }
      for (const e of entradas) {
        const rel = dir ? `${dir}/${e.name}` : e.name;
        if (e.isDirectory()) { if (!e.name.startsWith('.') && !SALTAR.has(e.name)) rec(rel, depth + 1); continue; }
        if (!/\.(json|jsonc|toml|ya?ml)$/i.test(e.name)) continue;
        let t = '';
        try { t = fs.readFileSync(path.join(ROOT, rel), 'utf8'); } catch { continue; }
        if (antiguas.some((a) => t.includes(`${a}/`) || t.includes(`${a}"`))) configuracion.push(rel);
      }
    })(base, 0);
    return { movidas: plan.movimientos.length, lineas, configuracion };
  }

  return { leerBase, existe, aplicarRenombrado };
};
