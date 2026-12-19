// lib/hexagonal.js — DOMINIO de la verificacion hexagonal (#280): ¿las dependencias reales del codigo
// respetan las capas que ARCHITECTURE.md declara?
//
// Por que existe: «el dominio no importa de infraestructura» era un ejemplo de invariante y lo
// revisaba un agente a ojo. Un dominio que importa la base de datos, hace fetch o lee process.env
// pasaba todos los gates en verde. Esto lo convierte en una regla DETERMINISTA, que puede bloquear.
//
// Lo declarado es lo exigible: las capas no se adivinan por nombres de carpeta; las dice la seccion
// '## Hexagonal' de ARCHITECTURE.md. Sin seccion, solo se puede proponer (planMigracion).
//
// Bounded context (decision 2026-11-29): primero el contexto de negocio y dentro las capas
// (src/<context>/domain/...). Todo en ingles: capas, carpetas y claves. Los nombres de producto solo
// viven en adapters/<tech>/. Un contexto solo entra en otro por su API publica (index, contracts, events).
//
// PURO por diseno (y lo comprueba un test): recibe textos, la declaracion y los ficheros YA extraidos
// (imports y usos de E/S, de lib/hexagonal-lenguajes.js). No lee disco, no carga modulos, no mira el
// entorno. La lectura vive en lib/hexagonal-fuentes.js y el cableado en harness.js.
'use strict';

const CAPAS = ['domain', 'application', 'ports', 'adapters', 'shared'];
// A que capas puede depender cada una. adapters y entrypoints: a todo (son el borde).
// shared es el kernel comun entre contextos: puro y sin dependencias de otra capa.
const PERMITIDO = {
  domain: ['domain', 'ports', 'shared'],
  ports: ['domain', 'ports', 'shared'],
  application: ['domain', 'ports', 'application', 'shared'],
  shared: ['shared'],
  adapters: CAPAS,
};
// Capas que NO pueden tocar el mundo: ni E/S ni paquetes externos fuera de 'allowed'.
const PURAS = ['domain', 'ports', 'shared'];
// El nucleo: sin SDKs de nube ni nombres de producto.
const NUCLEO = ['domain', 'ports', 'application', 'shared'];

// Modulos del sistema. Los de E/S nunca entran en el dominio; los puros (calculo, tipos) si.
const JS_ES = new Set(['fs', 'http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns', 'child_process', 'cluster',
  'worker_threads', 'os', 'readline', 'inspector', 'v8', 'process', 'module', 'repl', 'perf_hooks', 'stream', 'zlib', 'sqlite']);
const JS_PURO = new Set(['path', 'url', 'util', 'crypto', 'events', 'assert', 'buffer', 'string_decoder', 'querystring', 'punycode']);
const PY_ES = new Set(['os', 'sys', 'subprocess', 'socket', 'http', 'urllib', 'shutil', 'pathlib', 'sqlite3', 'ftplib',
  'smtplib', 'io', 'glob', 'tempfile', 'asyncio', 'logging', 'ssl', 'select', 'signal', 'threading', 'multiprocessing',
  'pickle', 'shelve']);
const PY_PURO = new Set(['__future__', 'abc', 'dataclasses', 'typing', 'enum', 'decimal', 'fractions', 'datetime', 're',
  'math', 'statistics', 'json', 'collections', 'functools', 'itertools', 'operator', 'uuid', 'copy', 'string', 'textwrap',
  'numbers', 'contextlib', 'types', 'hashlib', 'hmac', 'base64', 'bisect', 'heapq', 'random', 'secrets', 'time', 'zoneinfo',
  'unicodedata', 'warnings', 'csv']);

// SDKs de nube: prohibidos en el nucleo (con prioridad sobre 'allowed'); su sitio es adapters/<tech>/.
const SDK_NUBE = ['cloudflare:', 'agents', 'wrangler', 'aws-lambda', '@cloudflare/', '@aws-sdk/', '@azure/', 'aws-sdk', '@google-cloud/'];
function esSdkNube(spec) {
  const s = String(spec || '');
  return SDK_NUBE.some((p) => (/[:/]$/.test(p) ? s.startsWith(p) : s === p));
}

// Claves de la declaracion. Las estandar son las inglesas; las espanolas se leen para poder decir
// exactamente que renombrar, pero son un error de declaracion.
const CLAVES = {
  domain: 'domain', application: 'application', ports: 'ports', adapters: 'adapters', shared: 'shared',
  entrypoints: 'entrypoints', composition: 'entrypoints', allowed: 'allowed', generic: 'generic', mode: 'mode',
};
// Modos de la declaracion. 'incremental': la migracion a bounded contexts esta en curso y declarada.
// Partir por contextos se SUGIERE siempre (aviso con su plan, nunca bloqueo: decision del usuario
// 2026-12-19); el modo solo deja constancia de que la migracion esta planificada.
const MODOS = ['incremental'];

// AVISO PREVIO de las reglas que pasan de aviso a bloqueo (decision 2026-12-19): una regla nueva o
// endurecida avisa al menos una version (minor) antes de bloquear, diciendo desde cual bloqueara, para
// que los repos lleguen a tiempo. 'desde' es la version del plugin en la que empieza a bloquear.
// Vacia hoy: ninguna regla esta en transicion. Para endurecer una: anadirla aqui en la version N con
// desde = N+1 (minor) o mas, y que su mensaje de aviso diga desde cuando bloqueara (avisoPrevio()).
const ESCALADAS = {};
// a < b en semver (solo MAJOR.MINOR.PATCH; lo que no se entiende cuenta como 0).
function versionMenor(a, b) {
  const n = (v) => String(v || '').split(/[.+-]/).slice(0, 3).map((x) => parseInt(x, 10) || 0);
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
}
// ¿La regla ya bloquea en esta version del plugin? Sin version (uso puro, tests antiguos): si.
function reglaBloquea(regla, version, escaladas = ESCALADAS) {
  const e = escaladas[regla];
  return !e || !version || !versionMenor(version, e.desde);
}
// El texto que acompana al aviso de una regla en transicion.
function avisoPrevio(regla, escaladas = ESCALADAS) {
  const e = escaladas[regla];
  return e ? ` — bloqueará desde faro ${e.desde}: corrígelo antes de actualizar` : '';
}
const CLAVES_ES = {
  dominio: 'domain', aplicacion: 'application', puertos: 'ports', adaptadores: 'adapters', compartido: 'shared',
  composicion: 'entrypoints', entradas: 'entrypoints', permitidos: 'allowed', genericos: 'generic', modo: 'mode',
};
// Carpetas en espanol y su nombre estandar.
const CARPETA_ES = {
  dominio: 'domain', aplicacion: 'application', puertos: 'ports', adaptadores: 'adapters', compartido: 'shared',
  entradas: 'entrypoints', composicion: 'entrypoints',
};
// Nombres de producto que siempre lo son; los demas los dice el propio repo en adapters/<tech>/.
// Cada nube, con un solo nombre de carpeta en adapters/ (decision del usuario): aws/, cf/, google/, azure/.
// Los alias son una violacion con su renombrado (harness.js hexagonal --renombrar).
const NUBE_CANONICA = {
  aws: 'aws', amazon: 'aws', 'amazon-web-services': 'aws',
  cf: 'cf', cloudflare: 'cf',
  google: 'google', gcp: 'google', 'google-cloud': 'google', gcloud: 'google',
  azure: 'azure', 'microsoft-azure': 'azure',
};
const NUBES = Object.keys(NUBE_CANONICA);
// Tecnologias de adaptador que no son un producto (dobles de test, local).
const TECH_NEUTRA = new Set(['memory', 'in-memory', 'local', 'node', 'fake', 'stub', 'mock', 'test']);
const RE_CONTEXTO = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
// Separador de palabras segun el lenguaje (decision del usuario): Python no puede importar un paquete o
// modulo con guion, asi que va en snake_case (lead_scoring/, lead_qualified.py); JS/TS y el resto, en
// kebab-case (lead-scoring/, lead-qualified.ts, @scope/lead-scoring), lo estandar de su ecosistema.
const KEBAB = { re: RE_CONTEXTO, sep: '-', nombre: 'kebab-case', ej: 'lead-scoring' };
const SNAKE = { re: /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/, sep: '_', nombre: 'snake_case', ej: 'lead_scoring' };
const estiloDe = (lenguaje) => (lenguaje === 'py' ? SNAKE : KEBAB);
// El nombre con el separador de su estilo (lead_scoring → lead-scoring); solo cambia el separador.
const conEstilo = (nombre, est) => String(nombre).replace(/[-_]+/g, est.sep);
// Lo que otro contexto puede importar de uno: su raiz/index, sus contratos y sus eventos.
const PUBLICO = /^(?:$|index(?:\.\w+)?$|(?:contracts|events)(?:\/|$))/;
// Lo que ademas puede importar una app de composicion: los adaptadores, para cablearlos.
const PUBLICO_APP = /^(?:$|index(?:\.\w+)?$|(?:contracts|events|adapters)(?:\/|$))/;

const sinAcentos = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
const limpiarRuta = (s) => s.replace(/`/g, '').replace(/^\.\//, '').trim();
const declVacia = () => ({
  declarada: false, capas: { domain: [], application: [], ports: [], adapters: [], shared: [] },
  entrypoints: [], allowed: [], generic: [], modo: null, errores: [],
});

// La ruta con cada carpeta en espanol cambiada a su nombre estandar (o null si no tiene ninguna).
function rutaEnIngles(ruta) {
  let cambia = false;
  const out = String(ruta).split('/').map((seg) => {
    const en = CARPETA_ES[sinAcentos(seg.toLowerCase())];
    if (en) { cambia = true; return en; }
    return seg;
  }).join('/');
  return cambia ? out : null;
}

// ---------- la declaracion ----------

// Lee la seccion '## Hexagonal' (hasta el siguiente '## '). Cada linea '- clave: valor[, valor]'.
// Claves: domain, application, ports, adapters, shared, entrypoints (o composition), allowed, generic.
// Acepta backticks y un comentario tras ' — ' o ' # '. Las rutas admiten '*' como segmento: el
// bounded context (src/*/domain/).
function leerDeclaracion(texto) {
  const d = declVacia();
  const m = String(texto || '').match(/^##[ \t]+Hexagonal\b[^\n]*\n([\s\S]*?)(?=^##[ \t]|(?![\s\S]))/m);
  if (!m) return d;
  d.declarada = true;
  for (const linea of m[1].split(/\r?\n/)) {
    const kv = linea.match(/^\s*[-*]\s*`?([\wÀ-ÿ]+)`?\s*:\s*(.*)$/);
    if (!kv) continue;
    const original = sinAcentos(kv[1].toLowerCase());
    let clave = CLAVES[original];
    if (!clave && CLAVES_ES[original]) {
      clave = CLAVES_ES[original];
      d.errores.push(`clave en español: \`${kv[1]}\` → \`${clave}\` (renómbrala con harness.js hexagonal --renombrar)`);
    }
    if (!clave) continue;
    if (clave === 'mode') {
      const modo = sinAcentos(kv[2].split(/\s+(?:—|#)\s+/)[0].replace(/`/g, '').trim().toLowerCase());
      if (MODOS.includes(modo)) d.modo = modo;
      else d.errores.push(`modo desconocido: \`${modo || '(vacío)'}\` (admitido: ${MODOS.join(', ')})`);
      continue;
    }
    const valores = kv[2].split(/\s+(?:—|#)\s+/)[0].split(/[,\s]+/).map(limpiarRuta).filter(Boolean);
    if (CAPAS.includes(clave)) d.capas[clave].push(...valores.map((v) => (/\.\w+$/.test(v) || v.endsWith('/') ? v : `${v}/`)));
    else d[clave].push(...valores);
  }
  for (const ruta of [...CAPAS.flatMap((c) => d.capas[c]), ...d.entrypoints]) {
    const en = rutaEnIngles(ruta);
    if (en) d.errores.push(`carpeta en español: \`${ruta}\` → \`${en}\` (renómbrala con harness.js hexagonal --renombrar)`);
  }
  if (!d.capas.domain.length && !esComposicionPura(d)) d.errores.push("la sección '## Hexagonal' no declara 'domain' (- domain: src/*/domain/)");
  return d;
}

// Una app de composicion (monorepo): solo declara entrypoints; su negocio vive en los paquetes de contexto.
function esComposicionPura(decl) {
  return decl.entrypoints.length > 0 && CAPAS.every((c) => !decl.capas[c].length);
}

// ---------- rutas ----------

function normalizar(ruta) {
  const out = [];
  for (const seg of ruta.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') out.pop(); else out.push(seg);
  }
  return out.join('/');
}
const dirDe = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const escapar = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
// Una entrada declarada como expresion: '*' es un segmento (el contexto); casa la carpeta y lo de dentro.
const RE_ENTRADA = new Map();
function reEntrada(entrada) {
  if (!RE_ENTRADA.has(entrada)) {
    const cuerpo = entrada.replace(/\/$/, '').split('/').map((s) => (s === '*' ? '([^/]+)' : escapar(s))).join('/');
    RE_ENTRADA.set(entrada, new RegExp(`^${cuerpo}(?:/|$)`));
  }
  return RE_ENTRADA.get(entrada);
}
const bajo = (rel, entrada) => reEntrada(entrada).test(rel);

// La entrada declarada mas larga que contiene la ruta (una carpeta anidada gana):
// { capa, entrada, contexto, prefijo } o null.
function casar(rel, decl) {
  let mejor = null;
  for (const capa of CAPAS) {
    for (const e of decl.capas[capa]) {
      const m = rel.match(reEntrada(e));
      if (m && (!mejor || e.length > mejor.entrada.length)) mejor = { capa, entrada: e, contexto: m[1] || null, prefijo: m[0].replace(/\/$/, '') };
    }
  }
  return mejor;
}
function capaDe(rel, decl) { const c = casar(rel, decl); return c ? c.capa : null; }
function contextoDe(rel, decl) { const c = casar(rel, decl); return c ? c.contexto : null; }
const esComposicion = (rel, decl) => decl.entrypoints.some((e) => bajo(rel, e));

// La raiz del contexto que contiene una ruta, aunque no caiga en una capa (src/billing,
// src/billing/contracts/x): { contexto, raiz } o null. shared y entrypoints no son de ningun contexto.
function raizContexto(rel, decl) {
  if (esComposicion(rel, decl)) return null;
  const c = casar(rel, decl);
  if (c && !c.contexto) return null;
  for (const capa of CAPAS) {
    for (const e of decl.capas[capa]) {
      const segs = e.replace(/\/$/, '').split('/');
      const i = segs.indexOf('*');
      if (i < 0) continue;
      const m = rel.match(reEntrada(`${segs.slice(0, i + 1).join('/')}/`));
      if (m) return { contexto: m[1], raiz: segs.slice(0, i).concat(m[1]).join('/') };
    }
  }
  return null;
}
const esTest = (rel) => /(^|\/)(tests?|__tests__|spec)\//.test(rel) || /\.(test|spec)\.\w+$/.test(rel) || /(^|\/)test_[^/]+\.py$|_test\.py$/.test(rel);

// Que es un import: { tipo: 'interno', ruta } | { tipo: 'es' | 'puro' | 'externo', nombre } | { tipo: 'alias' }.
function clasificar(spec, rel, lenguaje, decl) {
  if (lenguaje === 'py') {
    if (spec.startsWith('.')) {
      const puntos = spec.match(/^\.+/)[0].length;
      let base = dirDe(rel);
      for (let i = 1; i < puntos; i++) base = dirDe(base);
      return { tipo: 'interno', ruta: normalizar(`${base}/${spec.slice(puntos).replace(/\./g, '/')}`) };
    }
    const ruta = spec.replace(/\./g, '/');
    for (const r of [ruta, `src/${ruta}`]) if (capaDe(r, decl) || esComposicion(r, decl)) return { tipo: 'interno', ruta: r };
    // La raiz de un contexto solo por ruta explicita (src.billing.contracts): con 'src/' delante,
    // 'import requests' pareceria el contexto 'requests'.
    if (ruta.includes('/') && raizContexto(ruta, decl)) return { tipo: 'interno', ruta };
    const nombre = spec.split('.')[0];
    if (PY_ES.has(nombre)) return { tipo: 'es', nombre };
    if (PY_PURO.has(nombre)) return { tipo: 'puro', nombre };
    return { tipo: 'externo', nombre };
  }
  if (spec.startsWith('.')) return { tipo: 'interno', ruta: normalizar(`${dirDe(rel)}/${spec}`) };
  // Alias internos (tsconfig paths, imports de package.json): fuera de alcance, no se juzgan.
  if (/^(@\/|~\/|#)/.test(spec)) return { tipo: 'alias' };
  const prot = spec.match(/^([a-z]+):(.*)$/);
  if (prot && prot[1] !== 'node') return { tipo: 'es', nombre: spec };
  const s = prot ? prot[2] : spec;
  const nombre = s.startsWith('@') ? s.split('/').slice(0, 2).join('/') : s.split('/')[0];
  if (JS_ES.has(nombre)) return { tipo: 'es', nombre };
  if (JS_PURO.has(nombre)) return { tipo: 'puro', nombre };
  if (prot) return { tipo: 'es', nombre: spec };
  return { tipo: 'externo', nombre };
}

// Import de otro paquete de contexto del monorepo: { contexto, resto } o null.
function paqueteDe(spec, paquetes) {
  for (const [nombre, contexto] of Object.entries(paquetes || {})) {
    if (spec === nombre) return { contexto, resto: '' };
    if (spec.startsWith(`${nombre}/`)) return { contexto, resto: spec.slice(nombre.length + 1).replace(/^src\//, '') };
  }
  return null;
}

// ---------- productos ----------

// Producto: cada <tech> de adapters/<tech>/ en el repo, mas las nubes conocidas. FARO no mantiene una
// lista. Lo declarado en 'allowed' no cuenta como producto (escape para un <tech> que es palabra comun).
function productosDe(decl, ficheros) {
  const p = new Set(NUBES);
  for (const f of ficheros || []) {
    const c = casar(f.rel, decl);
    if (!c || c.capa !== 'adapters') continue;
    const resto = f.rel.slice(c.prefijo.length + 1);
    if (!resto.includes('/')) continue;
    const tech = resto.split('/')[0].toLowerCase();
    if (!TECH_NEUTRA.has(tech)) p.add(tech);
  }
  for (const a of decl.allowed) p.delete(a.toLowerCase());
  return p;
}
// Los trozos de un segmento de ruta: el entero, y partido por - _ . y por camelCase.
function trozos(seg) {
  const base = seg.replace(/\.\w+$/, '');
  return [base.toLowerCase(), ...base.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[-_. ]+/).map((t) => t.toLowerCase())];
}
function productoEn(rel, productos) {
  for (const seg of rel.split('/')) for (const t of trozos(seg)) if (productos.has(t)) return t;
  return null;
}
// El primer nombre exportado que lleva un producto: { nombre, producto, linea } o null.
function exportaProducto(f, productos) {
  for (const e of f.exporta || []) for (const t of trozos(e.nombre)) if (productos.has(t)) return { ...e, producto: t };
  return null;
}

// La API publica de un contexto: 'contracts' o 'events' si el fichero esta en ella (en src/<context>/
// con comodin, o en la raiz/src/ de un paquete de contexto), o null.
function apiPublica(rel, decl, propio) {
  const r = raizContexto(rel, decl);
  const resto = r ? rel.slice(r.raiz.length + 1) : (propio ? rel.replace(/^src\//, '') : null);
  const m = resto && resto.match(/^(contracts|events)\//);
  return m ? m[1] : null;
}
// Un evento es un hecho de negocio ya ocurrido: en ingles, con el separador de su lenguaje (kebab-case;
// snake_case en Python) y la ultima palabra en pasado (lead-qualified, invoice-paid, order_shipped.py).
// Participios irregulares habituales, aparte.
const PASADO_IRREGULAR = new Set(['paid', 'sent', 'sold', 'bought', 'built', 'made', 'won', 'lost', 'held', 'set', 'read', 'done', 'given', 'taken', 'begun', 'written', 'chosen', 'kept', 'left', 'met', 'found', 'spent', 'shut', 'put', 'cut', 'hit', 'quit', 'reset', 'split', 'withdrawn', 'drawn', 'shown', 'known', 'grown', 'thrown', 'broken', 'spoken', 'frozen', 'stolen', 'forgotten', 'got', 'gotten', 'run', 'come', 'become', 'bound', 'dealt', 'led', 'lent', 'meant', 'overridden', 'ridden', 'rewritten', 'undone', 'upheld', 'withheld', 'sought', 'taught', 'thought', 'brought', 'caught', 'fought']);
const ES_INDICE = /^(index|types?|schemas?|registry|catalog)$/;
function eventoMalNombrado(rel, lenguaje) {
  const nombre = rel.split('/').pop().replace(/\.\w+$/, '');
  const est = estiloDe(lenguaje || (/\.py$/.test(rel) ? 'py' : null));
  if (ES_INDICE.test(nombre)) return null;
  if (!est.re.test(nombre)) return `no es ${est.nombre} en inglés`;
  const ultima = nombre.split(est.sep).pop();
  if (/(ed|en)$/.test(ultima) || PASADO_IRREGULAR.has(ultima)) return null;
  return 'no es un hecho en pasado';
}

// ---------- la comprobacion ----------

// ficheros: [{ rel, lenguaje, imports: [{ spec, linea }], es: [{ uso, linea }] }], rel relativo a la
// base (raiz del repo o carpeta de la app/paquete), igual que las rutas de la declaracion.
// opciones (las da el cableado, que sabe del monorepo):
//   generic: [contexto]            contextos genericos (se unen a los declarados)
//   paquetesContexto: {npm: ctx}    paquetes del monorepo que son un contexto
//   contextoPropio: ctx             si la base es un paquete de contexto, cual
//   paquete: { nombre, carpeta }    nombre npm y carpeta de la base (exige @<scope>/<carpeta>)
function comprobar(decl, ficheros, opciones = {}) {
  const violaciones = [];
  const viola = (f, linea, regla, detalle, arreglo) => violaciones.push({ rel: f.rel, linea, regla, detalle, arreglo });
  const sinCapa = [];
  const errores = decl.errores.slice();
  const genericos = new Set([...(decl.generic || []), ...(opciones.generic || [])]);
  const contextos = CAPAS.some((c) => decl.capas[c].some((e) => e.split('/').includes('*')));
  const composicionPura = esComposicionPura(decl);
  const propio = opciones.contextoPropio || null;
  const avisos = [];
  if (decl.declarada && !contextos && !composicionPura && !propio) {
    // Sugerencia insistente, nunca bloqueo: es hacia donde va la arquitectura, no una regla rota.
    const msg = 'sin bounded contexts — sugerencia: puedes mejorar la organización agrupando el código por contexto de negocio (src/<context>/domain/, application/, ports/, adapters/<tech>/; en monorepo, un paquete por contexto): cada pieza junto a lo suyo, y los productos solo en sus adaptadores. Propuesta de reparto y pasos: harness.js hexagonal --plan';
    avisos.push(decl.modo === 'incremental'
      ? `${msg} (mode: incremental — migración declarada en curso)`
      : `${msg}. Si la migración ya está en marcha, decláralo con «- mode: incremental» en la sección`);
  }
  if (opciones.paquete && opciones.paquete.nombre && propio) {
    const { nombre, carpeta } = opciones.paquete;
    if (nombre !== carpeta && !nombre.endsWith(`/${carpeta}`)) errores.push(`el paquete debe llamarse @<scope>/${carpeta} (se llama ${nombre}): un paquete de contexto lleva el nombre del contexto`);
  }
  const productos = productosDe(decl, ficheros);
  const vistos = new Map();
  const nubesVistas = new Set();
  const fronteraAjena = (f, linea, ctxO, ctxD, resto, spec, publico) => {
    if (!publico.test(resto)) {
      viola(f, linea, `${ctxO || 'app'} → interior de ${ctxD}`, spec,
        `de ${ctxD} importa solo su index, contracts/ o events/${publico === PUBLICO_APP ? ' (o adapters/, para cablearlos)' : ''}; si es un tipo puro común, llévalo a shared/`);
      return;
    }
    if (ctxO && genericos.has(ctxO) && !genericos.has(ctxD)) {
      viola(f, linea, `genérico ${ctxO} → nicho ${ctxD}`, spec,
        `un contexto genérico no depende de uno de nicho: que ${ctxD} se registre en ${ctxO} (con un puerto o un evento de ${ctxO})`);
    }
  };
  for (const f of ficheros || []) {
    if (!f.lenguaje || esTest(f.rel)) continue;
    if (esComposicion(f.rel, decl)) {
      if (composicionPura) for (const imp of f.imports || []) {
        const pq = paqueteDe(imp.spec, opciones.paquetesContexto);
        if (pq) fronteraAjena(f, imp.linea, null, pq.contexto, pq.resto, imp.spec, PUBLICO_APP);
      }
      continue;
    }
    const api = apiPublica(f.rel, decl, propio);
    if (api) {
      // Contratos y eventos se publican a otros contextos (y por un bus): nombre del negocio, sin marca.
      const que = api === 'events' ? 'evento' : 'contrato';
      const arregloApi = api === 'events'
        ? 'nombra el evento por el hecho de negocio que representa, en pasado (p. ej. lead-qualified, invoice-paid); el bus (Queues, SQS, EventBridge, Service Bus…) es un puerto ports/event-publisher con su adaptador en adapters/<tech>/'
        : 'nombra el contrato por el concepto de negocio (p. ej. invoice, lead-summary); la forma del producto se traduce en adapters/<tech>/';
      const p = productoEn(f.rel, productos);
      if (p) viola(f, 1, `${que} con nombre de producto`, p, arregloApi);
      const ex = !p && exportaProducto(f, productos);
      if (ex) viola(f, ex.linea, `${que} con nombre de producto`, `${ex.nombre} (${ex.producto})`, arregloApi);
      if (api === 'events') {
        const mal = eventoMalNombrado(f.rel, f.lenguaje);
        if (mal) {
          const est = estiloDe(f.lenguaje);
          const fich = f.rel.split('/').pop();
          const bien = conEstilo(fich.replace(/\.\w+$/, ''), est);
          viola(f, 1, `evento ${mal}`, est.re.test(bien) && bien !== fich.replace(/\.\w+$/, '') ? `${fich} → ${bien}${fich.match(/\.\w+$/)[0]}` : fich,
            `${arregloApi}${est === SNAKE ? ' (en Python, snake_case: lead_qualified.py)' : ''}`);
        }
      }
      for (const imp of f.imports || []) {
        if (esSdkNube(imp.spec)) viola(f, imp.linea, `${que} usa SDK de nube`, imp.spec, arregloApi);
      }
      continue;
    }
    const c = casar(f.rel, decl);
    if (!c) { sinCapa.push(f.rel); continue; }
    if (c.capa === 'adapters') {
      const resto = f.rel.slice(c.prefijo.length + 1);
      const tech = resto.includes('/') ? resto.split('/')[0] : null;
      const canon = tech && NUBE_CANONICA[tech.toLowerCase()];
      const carpeta = tech && `${c.prefijo}/${tech}`;
      if (canon && canon !== tech && !nubesVistas.has(carpeta)) {
        nubesVistas.add(carpeta);
        viola(f, 1, 'nube con nombre no estándar', `${carpeta}/ → ${c.prefijo}/${canon}/`,
          'cada nube va en adapters/aws/, adapters/cf/, adapters/google/ o adapters/azure/: renómbrala con harness.js hexagonal --renombrar --aplicar');
      }
    }
    const capa = c.capa;
    const ctxO = c.contexto || propio;
    if (c.contexto) {
      if (!vistos.has(c.contexto)) vistos.set(c.contexto, { f, py: false });
      if (f.lenguaje === 'py') vistos.get(c.contexto).py = true;
    }
    const pura = PURAS.includes(capa);
    if (NUCLEO.includes(capa)) {
      const arregloP = (x) => `nómbralo por su papel en el negocio (p. ej. lead-repository, job-queue) y deja «${x}» solo en adapters/${x}/`;
      const p = productoEn(f.rel, productos);
      if (p) viola(f, 1, `${capa} con nombre de producto`, p, arregloP(p));
      const ex = !p && exportaProducto(f, productos);
      if (ex) viola(f, ex.linea, `${capa} con nombre de producto`, `${ex.nombre} (${ex.producto})`, arregloP(ex.producto));
    }
    const arregloES = `define un puerto en ports/, impleméntalo en adapters/<tech>/ e inyéctalo desde entrypoints/ (${capa}/ no toca el mundo)`;
    if (pura) for (const u of f.es || []) viola(f, u.linea, `${capa} hace E/S`, u.uso, arregloES);
    for (const imp of f.imports || []) {
      if (NUCLEO.includes(capa) && esSdkNube(imp.spec)) {
        viola(f, imp.linea, `${capa} usa SDK de nube`, imp.spec, `define un puerto en ports/, impleméntalo en adapters/<tech>/ con ese SDK e inyéctalo desde entrypoints/; ${capa}/ no puede importarlo`);
        continue;
      }
      const pq = paqueteDe(imp.spec, opciones.paquetesContexto);
      if (pq) {
        if (pq.contexto !== ctxO) fronteraAjena(f, imp.linea, ctxO, pq.contexto, pq.resto, imp.spec, PUBLICO);
        continue;
      }
      const k = clasificar(imp.spec, f.rel, f.lenguaje, decl);
      if (k.tipo === 'interno') {
        if (esComposicion(k.ruta, decl)) continue;
        const rz = c.contexto ? raizContexto(k.ruta, decl) : null;
        if (rz && rz.contexto !== c.contexto) {
          fronteraAjena(f, imp.linea, c.contexto, rz.contexto, k.ruta.slice(rz.raiz.length + 1), imp.spec, PUBLICO);
          continue;
        }
        const destino = capaDe(k.ruta, decl);
        if (destino && !PERMITIDO[capa].includes(destino)) viola(f, imp.linea, `${capa} → ${destino}`, imp.spec,
          `${capa}/ solo puede depender de ${PERMITIDO[capa].map((x) => `${x}/`).join(', ')}; invierte la dependencia con un puerto en ports/ que implemente un adaptador en adapters/<tech>/`);
      } else if (pura && k.tipo === 'es' && !decl.allowed.includes(k.nombre)) {
        viola(f, imp.linea, `${capa} hace E/S`, imp.spec, arregloES);
      } else if (pura && k.tipo === 'externo' && !decl.allowed.includes(k.nombre)) {
        viola(f, imp.linea, `${capa} usa paquete externo`, imp.spec, 'declara el paquete en allowed (si es puro) o muévelo a un adaptador en adapters/<tech>/ detrás de un puerto en ports/');
      }
    }
  }
  // Un contexto con Python va en snake_case (su paquete tiene que poder importarse); si no, kebab-case.
  for (const [ctx, { f, py }] of vistos) {
    const est = py ? SNAKE : KEBAB;
    if (est.re.test(ctx)) continue;
    const bien = conEstilo(ctx, est);
    if (est.re.test(bien)) {
      viola(f, 1, 'contexto con nombre no estándar', `${ctx} → ${bien}`,
        `${py ? 'un contexto con Python va en snake_case: un paquete con guion no se puede importar' : 'un contexto va en kebab-case'}; renómbralo con harness.js hexagonal --renombrar --aplicar`);
    } else {
      viola(f, 1, 'contexto con nombre no estándar', ctx, `nombra el contexto por lo que hace el negocio, en inglés y ${est.nombre} (p. ej. ${est.ej})`);
    }
  }
  const conforme = decl.declarada && !errores.length && !violaciones.length;
  return { conforme, violaciones, errores, avisos, sinCapa, contextos, composicionPura };
}

// ---------- el trinquete: solo bloquea lo que la rama anade ----------

// Clave estable de una violacion: sin la linea (se mueve con cualquier edicion del fichero).
const claveViolacion = (v) => `${v.rel}\u0000${v.regla}\u0000${v.detalle}`;
// Reparte el resultado actual frente al de la base (main): lo que ya estaba es HEREDADO (aviso) y lo
// que la rama anade es NUEVO (bloquea). Cuenta repeticiones: un import mas igual a uno que ya habia es
// nuevo. Una declaracion que no existia en la base hace todo nuevo (quien la declara, la cumple).
// base: resultado de comprobar() en la base, o null si la base no declaraba la seccion.
function trinquete(actual, base) {
  const contar = (xs, clave) => xs.reduce((m, x) => m.set(clave(x), (m.get(clave(x)) || 0) + 1), new Map());
  const repartir = (xs, previos, clave) => {
    const quedan = contar(previos, clave);
    const nuevos = []; const heredados = [];
    for (const x of xs) {
      const k = clave(x);
      if (quedan.get(k) > 0) { quedan.set(k, quedan.get(k) - 1); heredados.push(x); } else nuevos.push(x);
    }
    return { nuevos, heredados };
  };
  const v = repartir(actual.violaciones || [], (base && base.violaciones) || [], claveViolacion);
  const e = repartir(actual.errores || [], (base && base.errores) || [], (x) => x);
  return { violaciones: v.nuevos, violacionesHeredadas: v.heredados, errores: e.nuevos, erroresHeredados: e.heredados };
}

// ---------- el plan de migracion ----------

const PUNTO_ENTRADA = /(^|\/)(index|main|app|server|worker|lambda|__main__)\.\w+$/;

// Clasifica el codigo actual: lo que hace E/S va a adapters, el punto de entrada a entrypoints y lo
// puro a domain. Es una PROPUESTA: no sabe de negocio (ni que fichero es de que contexto), asi que el
// equipo la revisa antes de mover.
function planMigracion(ficheros) {
  const vacia = declVacia();
  const domain = []; const adapters = []; const entrypoints = [];
  const codigo = (ficheros || []).filter((f) => f.lenguaje && !esTest(f.rel));
  for (const f of codigo) {
    const haceES = (f.es || []).length > 0
      || (f.imports || []).some((i) => clasificar(i.spec, f.rel, f.lenguaje, vacia).tipo === 'es');
    if (PUNTO_ENTRADA.test(f.rel) && f.rel.split('/').length <= 2) entrypoints.push(f.rel);
    else if (haceES) adapters.push(f.rel);
    else domain.push(f.rel);
  }
  const renombrar = Object.entries(CARPETA_ES).filter(([es]) => codigo.some((f) => f.rel.split('/').slice(0, -1).some((s) => sinAcentos(s.toLowerCase()) === es)));
  const raiz = codigo.length && codigo.filter((f) => f.rel.startsWith('src/')).length * 2 >= codigo.length ? 'src/' : '';
  const seccion = [
    '## Hexagonal',
    `- domain: ${raiz}*/domain/`,
    `- application: ${raiz}*/application/`,
    `- ports: ${raiz}*/ports/`,
    `- adapters: ${raiz}*/adapters/`,
    `- shared: ${raiz}shared/`,
    `- entrypoints: ${raiz}entrypoints/`,
    '- generic:',
    '- allowed:',
  ].join('\n');
  const lista = (xs) => (xs.length ? xs.join(', ') : '(ninguno)');
  const pasos = [
    `Parte el código por contexto de negocio: ${raiz}<context>/, en inglés y kebab-case (snake_case en Python) (billing, leads, identity). Nunca por capa técnica (api, db, utils) ni por producto (zoho, lusha).`,
    ...(renombrar.length ? [`Renombra las carpetas en español a los nombres estándar: ${renombrar.map(([es, en]) => `${es}/ → ${en}/`).join(', ')} (harness.js hexagonal --renombrar --aplicar).`] : []),
    `Dentro de cada contexto: domain/, application/, ports/ y adapters/<tech>/ (uno por tecnología: cloudflare, aws, postgres, memory…). Lo puro común a varios contextos va en ${raiz}shared/.`,
    `Mueve a <context>/domain/ lo que no hace E/S (revisa que sea regla de negocio): ${lista(domain)}.`,
    'Por cada E/S que el negocio necesita (datos, red, colas, entorno), define un puerto en <context>/ports/ nombrado por su papel (lead-repository, job-queue), nunca por el producto (d1-repository).',
    `Mueve a <context>/adapters/<tech>/ lo que hace E/S, implementando esos puertos: ${lista(adapters)}.`,
    `Deja la composición en ${raiz}entrypoints/ (${lista(entrypoints)}): es el único sitio que importa adaptadores y los inyecta. Una nube más es un entrypoint más (worker.ts, lambda.ts).`,
    'Lo que otro contexto puede usar de uno es su index, contracts/ y events/. Lista en «generic» los contextos genéricos (identity, messaging, billing…): no pueden depender de los de nicho.',
    'Pega la sección en ARCHITECTURE.md (lista en «allowed» los paquetes puros que use el dominio) y valida con harness.js hexagonal.',
  ];
  return { domain, adapters, entrypoints, seccion, pasos };
}

// ---------- informe ----------

function pintar(donde, decl, res) {
  const out = [];
  if (!decl.declarada) {
    out.push(`hexagonal ${donde}: sin declarar en ARCHITECTURE.md. Propuesta y pasos: harness.js hexagonal --plan`);
    return out;
  }
  for (const e of res.errores) out.push(`hexagonal ${donde}: declaración — ${e}`);
  for (const a of res.avisos || []) out.push(`hexagonal ${donde}: aviso — ${a}`);
  if (res.conforme) out.push(`hexagonal ${donde}: OK — las dependencias respetan las capas y los contextos declarados.`);
  else if (res.violaciones.length) {
    out.push(`hexagonal ${donde}: ${res.violaciones.length} violación(es):`);
    for (const v of res.violaciones) {
      out.push(`  - ${v.rel}:${v.linea} ${v.regla} (${v.detalle})`);
      if (v.arreglo) out.push(`      arreglo: ${v.arreglo}`);
    }
  }
  if (res.sinCapa.length) out.push(`  (fuera de las capas declaradas, no se juzgan: ${res.sinCapa.slice(0, 5).join(', ')}${res.sinCapa.length > 5 ? ' …' : ''})`);
  return out;
}

function pintarPlan(donde, plan) {
  return [
    `Plan de migración a hexagonal por bounded context (${donde}). Es una propuesta: no se mueve nada.`,
    '',
    plan.seccion,
    '',
    'Pasos:',
    ...plan.pasos.map((p, i) => `${i + 1}. ${p}`),
  ];
}

module.exports = {
  leerDeclaracion, comprobar, trinquete, planMigracion, reglaBloquea, avisoPrevio, versionMenor, ESCALADAS, MODOS, pintar, pintarPlan, capaDe, contextoDe, raizContexto, rutaEnIngles,
  esComposicionPura, CAPAS, CARPETA_ES, CLAVES_ES, NUBE_CANONICA, SDK_NUBE, esSdkNube, estiloDe, conEstilo,
};
