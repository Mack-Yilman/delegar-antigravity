#!/usr/bin/env node
// Delega un encargo a Antigravity CLI (agy) y devuelve un resumen breve.
// Node >= 22, sin dependencias. Uso:
//   node agy.mjs --encargo <archivo.md> [--modelo <alias|slug>] [--modo lectura|plan|edicion] [--cwd <proyecto>]
//                [--acceso sandbox] [--terminal "<comando>"]... [--web <dominio>]...
//                [--esfuerzo low|medium|high|xhigh|max] [--timeout <s>] [--sin-avance <s>] [--conversacion <id>]
//                [--esquema <archivo.json>] [--add-dir <carpeta>]... [--respaldo] [--permitir-secretos] [--worktree]
//                [--refrescar-modelos] [--max-respuesta <n>] [--formato texto|json] [--seco]
//   node agy.mjs --estado <carpeta del encargo>   (cómo va una ejecución, sin gastar tokens)
//   node agy.mjs --carpeta <tema>   (crea una carpeta de encargo nueva y única, e imprime su ruta)
//   node agy.mjs --lote <carpeta> [--paralelo <n≤5>] [--cwd <común>] [los mismos flags, salvo --encargo]
//   node agy.mjs --modelos [--refrescar-modelos] [--formato texto|json]
//   node agy.mjs --anotar "<lección: causa y solución>" [--cwd <proyecto>]
//   node agy.mjs --incidencias [--formato texto|json]
//   node agy.mjs --cuota     (% real de la cuota de agy, consumo registrado y uso de Claude Code, sin gastar tokens)
//   node agy.mjs --revisar   (¿hay que actualizar la skill? modelos nuevos, precios, retiros, versión de agy)
//   node agy.mjs --limpiar <carpeta>   (quita el worktree de un encargo; el parche se queda)
//   node agy.mjs --limpiar-proyecto <ruta> [--si]   (carpetas de encargo de un proyecto: lista, y con --si borra)
//   node agy.mjs --mantenimiento [--si]   (lo de agy con más de 30 días: lista, y con --si borra)
// Modelos: alias de gama (rapido-low, medio-medium… potente-high, maximo-high), orquestador, orquestador-maximo, de
// familia (hydrogen-high, neon-high, carbon-high) o nombre exacto.
// Datos propios (consumo.jsonl, cuota.json): ~/.delegar-antigravity (o DELEGAR_AGY_DATOS). Hub de Antigravity:
// ~/.gemini/antigravity/daemon (o DELEGAR_AGY_HUB_DIR). Fecha de hoy para retiros y precios: DELEGAR_AGY_HOY.
// Registro central: ~/.delegar-antigravity/incidencias.jsonl (o DELEGAR_AGY_INCIDENCIAS). Datos de agy (log/ y
// brain/): ~/.gemini/antigravity-cli (o DELEGAR_AGY_HOME). Espera antes de reintentar un fallo transitorio:
// DELEGAR_AGY_ESPERA segundos (60). Cada cuánto mira el avance: DELEGAR_AGY_SONDEO milisegundos (30000).
// Códigos de salida: 0 ok; 2 incompleto, parcial, edito_en_lectura, pide_permiso o un lote con fallos; 3 cuota
// agotada; 4 secretos en el espacio de trabajo; 5 permiso_rechazado; 1 otro error.
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

// --- Modelos ---
// Antigravity cambia los modelos sin aviso (el 12/10 quitó Gemini Pro y Flash 3.6–3.7). Por eso el script no
// fija versiones: lee `agy models` y resuelve alias como «flash-medium» a la versión más alta disponible.

// La gama media en Medium: Helium desde el 21/12 (Google: «For speed and efficiency in execution tasks»; mismo precio que
// Hydrogen con más de un 40 % menos de salida). Hydrogen queda de respaldo hasta que Google anuncie su retiro.
export const MODELO_POR_DEFECTO = 'medio-medium';
// xhigh («Extra») y max no están aquí: un alias sin nivel nunca los elige, porque son los más caros.
const PREFERENCIA_SIN_NIVEL = ['medium', 'high', 'low'];
const NIVELES = ['low', 'medium', 'high', 'xhigh', 'max'];
const NIVEL = '(low|medium|high|xhigh|max)';
// Gamas de Gemini: las familias cambian de nombre (Pro se fue y llegó Argon), así que la skill elige por gama.
// Una familia nueva entra sola: es rápida si su nombre lo dice, media si es Helium o Hydrogen, máxima si es Carbon y
// potente en cualquier otro caso.
const RAPIDA = /flash|lite|nano/;
const MEDIA = /helium|hydrogen/;
const MAXIMA = /carbon/;
export const gama = (familia) => (RAPIDA.test(familia) ? 'rapido' : MEDIA.test(familia) ? 'medio' : MAXIMA.test(familia) ? 'maximo' : 'potente');
const GAMAS = ['rapido', 'medio', 'potente', 'maximo'];
// rapido-* acepta también la gama media: sin un Flash vigente (se retiró el 30/11), lo rápido es Helium.
const GAMAS_DE_ALIAS = { rapido: ['rapido', 'medio'], medio: ['medio'], potente: ['potente'], maximo: ['maximo'] };
// Si una gama no tiene modelos, baja en este orden; al final, rapido-high.
const ABAJO = { maximo: ['potente', 'medio'], potente: ['medio'] };
// Desempate dentro de una gama con la misma versión (Neon y Argon son Gemini 4): gana la primera.
const ORDEN_FAMILIA = ['neon'];
// Familias Gemini que ya existieron: si desaparecen, su alias pasa a su gama (pro-high → potente-high).
const FAMILIAS_GEMINI = ['flash', 'pro', 'argon', 'hydrogen', 'helium', 'neon', 'carbon'];
// Orchestrator: Neon o Carbon planifican y Helium ejecuta lo rutinario, con un esfuerzo fijo y sin nivel en el nombre.
export const ORQUESTADORES = { orquestador: 'gemini-pro-orchestrator-neon', 'orquestador-maximo': 'gemini-pro-orchestrator' };
// Retiros anunciados por Google (insignia «Leaving Soon»). Desde la fecha, el script los quita de la lista aunque agy
// aún los liste; antes, ninguna gama los elige si hay otro modelo y solo valen por su nombre exacto. Los que Google
// anuncie después se leen del hub local (leerEtiquetas) y se suman solos.
export const RETIROS = {
  'gemini-3.8-flash-': '2026-11-30',
  'gemini-4-argon-': '2026-11-30',
  'gemini-pro-orchestrator-argon': '2026-11-30',
  'gpt-oss-': '2026-11-30',
};
let retirosVivos = {};
export const retiro = (slug) =>
  retirosVivos[slug] ?? Object.entries(RETIROS).find(([prefijo]) => slug === prefijo || slug.startsWith(prefijo))?.[1] ?? null;

// Fecha local AAAA-MM-DD (toISOString da UTC: en Lima, después de las 19:00 ya es mañana).
export function hoy() {
  if (process.env.DELEGAR_AGY_HOY) return process.env.DELEGAR_AGY_HOY;
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export const retirado = (slug, dia = hoy()) => {
  const fecha = retiro(slug);
  return Boolean(fecha) && dia >= fecha;
};

// USD por millón de tokens, tier estándar de la API de Gemini (aistudio.google.com/docs/pricing, leído el 24/11 y el 21/12/2026).
// La cuota de Antigravity se gasta en proporción a este costo («Quota is consumed proportionally to the cost of the
// tokens», RetrieveUserQuotaSummary). Un tramo con «hasta» vale hasta ese día incluido; el último, desde entonces.
// Un cambio de precio es una línea más aquí.
export const PRECIOS = {
  helium: [{ entrada: 1.5, salida: 7.5, cache: 0.075 }],
  hydrogen: [{ entrada: 1.5, salida: 7.5, cache: 0.075 }],
  neon: [{ entrada: 3, salida: 15, cache: 0.15 }],
  carbon: [{ hasta: '2026-11-30', entrada: 2, salida: 10, cache: 0.1 }, { entrada: 4, salida: 20, cache: 0.2 }],
  argon: [{ hasta: '2026-11-30', entrada: 2, salida: 10, cache: 0.1 }, { entrada: 4, salida: 20, cache: 0.2 }],
  flash: [{ hasta: '2026-12-31', entrada: 0.75, salida: 3.75, cache: 0.075 }, { entrada: 1.5, salida: 7.5, cache: 0.15 }],
};
// El Orchestrator mezcla su modelo con Helium: se cuenta al precio del que planifica (cota superior).
export function familiaDePrecio(slug) {
  const p = parsearModelo(slug);
  if (p) return p.proveedor === 'gemini' ? p.familia : null;
  const m = slug.match(/^gemini-pro-orchestrator(?:-([a-z]+))?$/);
  return m ? (m[1] ?? 'carbon') : null;
}
export function precio(slug, dia = hoy()) {
  const tramos = PRECIOS[familiaDePrecio(slug) ?? ''];
  return tramos?.find((t) => !t.hasta || dia <= t.hasta) ?? null;
}
// Costo equivalente de una ejecución según `usage` de agy. El razonamiento se cobra como salida.
export function costoUsd(slug, usage, dia = hoy()) {
  const p = precio(slug, dia);
  if (!p || !usage) return null;
  // agy da la caché aparte: input_tokens no la incluye (total_tokens = entrada + salida, y la caché suele ser mayor que
  // la entrada). Restarla dejaba la entrada en 0 (21/12). agy no informa la escritura en caché (1,25× desde el 12/01/2027).
  const cache = usage.cache_read_tokens ?? 0;
  const entrada = usage.input_tokens ?? 0;
  const salida = (usage.output_tokens ?? 0) + (usage.thinking_tokens ?? 0);
  return Math.round(((entrada * p.entrada + cache * p.cache + salida * p.salida) / 1e6) * 10000) / 10000;
}
// Cambios de precio y retiros de los próximos días, para avisar antes de que pasen.
export function fechasProximas(dias, dia = hoy()) {
  const limite = new Date(`${dia}T00:00:00`);
  limite.setDate(limite.getDate() + dias);
  const tope = `${limite.getFullYear()}-${String(limite.getMonth() + 1).padStart(2, '0')}-${String(limite.getDate()).padStart(2, '0')}`;
  const eventos = [];
  for (const [familia, tramos] of Object.entries(PRECIOS)) {
    // Una familia ya retirada no anuncia futuros cambios de precio.
    if (Object.entries(RETIROS).some(([clave, f]) => clave.includes(`-${familia}-`) && dia >= f)) continue;
    tramos.forEach((t, i) => {
      const siguiente = tramos[i + 1];
      if (!t.hasta || !siguiente) return;
      const desde = new Date(`${t.hasta}T00:00:00`);
      desde.setDate(desde.getDate() + 1);
      const fecha = `${desde.getFullYear()}-${String(desde.getMonth() + 1).padStart(2, '0')}-${String(desde.getDate()).padStart(2, '0')}`;
      if (fecha > dia && fecha <= tope) eventos.push(`${fecha}: ${familia} pasa de ${t.entrada}/${t.salida} a ${siguiente.entrada}/${siguiente.salida} USD por millón`);
    });
  }
  // Los anunciados por Google que ya cubre RETIROS no se repiten.
  const vivos = Object.entries(retirosVivos).filter(([slug]) => !Object.keys(RETIROS).some((p) => slug === p || slug.startsWith(p)));
  const retiros = [...Object.entries(RETIROS).map(([k, v]) => [k.replace(/-$/, ''), v]), ...vivos];
  const porFecha = {};
  for (const [nombre, fecha] of retiros) if (fecha >= dia && fecha <= tope) (porFecha[fecha] ??= new Set()).add(nombre.replace(/-(low|medium|high|xhigh|max)$/, ''));
  for (const [fecha, nombres] of Object.entries(porFecha)) eventos.push(`${fecha}: se retiran ${[...nombres].join(', ')}`);
  return eventos.sort();
}

// Respaldo ante modelo inexistente, mudo o fallo transitorio: primero las versiones anteriores de la misma gama y
// después, en orden, el mejor de cada gama y nivel vecinos. Nunca ante cuota: desde el 24/11 todos los Gemini comparten
// una cuota (RetrieveUserQuotaSummary), así que cambiar de Gemini no sirve. Nunca sube a Carbon. Solo Gemini: la cuota
// Claude de Antigravity es aparte y se reserva para cuando se pide.
export const VECINOS = {
  'maximo-high': ['potente-high', 'medio-high'],
  'maximo-medium': ['potente-medium', 'medio-high'],
  'maximo-low': ['potente-low', 'medio-medium'],
  'potente-xhigh': ['potente-high', 'medio-xhigh', 'rapido-high'],
  'potente-high': ['medio-high', 'rapido-high'],
  'potente-medium': ['medio-high', 'rapido-high'],
  'potente-low': ['medio-medium', 'rapido-high'],
  'medio-xhigh': ['medio-high', 'rapido-high'],
  // Sin Flash, rapido-high también es el High de la gama media: Medium es su respaldo de la misma cuota y costo.
  'medio-high': ['rapido-high', 'medio-medium'],
  'medio-medium': ['rapido-high'],
  'medio-low': ['rapido-medium'],
  'rapido-xhigh': ['rapido-high', 'rapido-medium'],
  'rapido-high': ['rapido-medium'],
  'rapido-medium': ['rapido-high', 'rapido-low'],
  'rapido-low': ['rapido-medium'],
};
const ALIAS_FIJOS = [
  ...['low', 'medium', 'high'].flatMap((n) => GAMAS.map((g) => `${g}-${n}`)),
  'medio-xhigh',
  'potente-xhigh',
  ...Object.keys(ORQUESTADORES),
  'pro-high',
  'sonnet-low',
  'sonnet-medium',
  'opus-medium',
  'gpt-oss',
];
const HORAS_CACHE = 6;

// gemini-3.8-flash-high, claude-sonnet-5-5-low, gpt-oss-120b-medium.
export function parsearModelo(slug) {
  let m = slug.match(new RegExp(`^gemini-(\\d+(?:\\.\\d+)*)-([a-z]+(?:-[a-z]+)*)-${NIVEL}$`));
  if (m) return { slug, proveedor: 'gemini', familia: m[2], version: m[1].split('.').map(Number), nivel: m[3] };
  // gemini-helium-high: desde Helium (18/12) Google no numera los modelos nuevos, así que sin versión es el más nuevo.
  // shortcut: si Google vuelve a numerar (gemini-5-x) un modelo sin número seguiría ganando; revisar entonces.
  m = slug.match(new RegExp(`^gemini-([a-z]+(?:-[a-z]+)*)-${NIVEL}$`));
  if (m) return { slug, proveedor: 'gemini', familia: m[1], version: [Infinity], nivel: m[2] };
  m = slug.match(new RegExp(`^claude-([a-z]+)-(\\d+(?:-\\d+)*)-${NIVEL}$`));
  if (m) return { slug, proveedor: 'claude', familia: m[1], version: m[2].split('-').map(Number), nivel: m[3] };
  m = slug.match(new RegExp(`^gpt-oss-(\\d+)b-${NIVEL}$`));
  if (m) return { slug, proveedor: 'gpt', familia: 'gpt-oss', version: [Number(m[1])], nivel: m[2] };
  return null;
}

// Un alias no lleva números: «flash-medium», «pro», «sonnet-low», «gpt-oss».
function parsearAlias(pedido) {
  // Un nombre exacto (gemini-pro-orchestrator-neon) no es un alias aunque no lleve números.
  if (/\d/.test(pedido) || /^(?:gemini|claude)-/.test(pedido)) return null;
  const m = pedido.match(new RegExp(`^([a-z]+(?:-[a-z]+)*?)(?:-${NIVEL})?$`));
  return m ? { familia: m[1], nivel: m[2] } : null;
}

function compararVersion(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

function mejor(alias, lista) {
  // rapido-xhigh no sube a Hydrogen xhigh: xhigh se usa solo si se pide por su alias.
  const gamas = alias.familia === 'rapido' && alias.nivel === 'xhigh' ? ['rapido'] : GAMAS_DE_ALIAS[alias.familia];
  const candidatos = lista
    .map(parsearModelo)
    .filter(
      (p) =>
        p &&
        (gamas ? p.proveedor === 'gemini' && gamas.includes(gama(p.familia)) : p.familia === alias.familia) &&
        (alias.nivel ? p.nivel === alias.nivel : PREFERENCIA_SIN_NIVEL.includes(p.nivel)),
    );
  const rango = (lista, x) => (lista.includes(x) ? lista.indexOf(x) : lista.length);
  // Una familia que se retira va al final: se usa solo si no hay otra. Dentro de una familia manda la versión.
  candidatos.sort(
    (a, b) =>
      (a.familia !== b.familia && Number(Boolean(retiro(a.slug))) - Number(Boolean(retiro(b.slug)))) ||
      (gamas ? gamas.indexOf(gama(a.familia)) - gamas.indexOf(gama(b.familia)) : 0) ||
      compararVersion(b.version, a.version) ||
      rango(ORDEN_FAMILIA, a.familia) - rango(ORDEN_FAMILIA, b.familia) ||
      PREFERENCIA_SIN_NIVEL.indexOf(a.nivel) - PREFERENCIA_SIN_NIVEL.indexOf(b.nivel),
  );
  return candidatos[0]?.slug ?? null;
}

export function resolverModelo(pedido, lista) {
  if (ORQUESTADORES[pedido]) {
    const slug = ORQUESTADORES[pedido];
    return lista ? { slug, disponible: lista.includes(slug) } : { slug };
  }
  const alias = parsearAlias(pedido);
  if (!alias) return lista ? { slug: pedido, disponible: lista.includes(pedido) } : { slug: pedido };
  if (!lista) return { slug: null };
  const nombre = alias.familia[0].toUpperCase() + alias.familia.slice(1);
  const nivel = alias.nivel ?? 'medium';
  const elegido = mejor(alias, lista);
  // Una familia que se retira (flash-*, argon-*) pasa a su gama si allí hay otro modelo (decisión de Mack, 2026-11-24).
  if (elegido && retiro(elegido) && FAMILIAS_GEMINI.includes(alias.familia)) {
    const otro = mejor({ familia: gama(alias.familia), nivel: alias.nivel }, lista);
    if (otro && !retiro(otro)) return { slug: otro, nota: `${nombre} se retira el ${retiro(elegido)}: uso ${gama(alias.familia)}-${nivel}` };
  }
  if (elegido) return { slug: elegido };
  // Una familia Gemini que desapareció pasa a su gama, con el mismo nivel.
  if (FAMILIAS_GEMINI.includes(alias.familia)) {
    const otro = mejor({ familia: gama(alias.familia), nivel: alias.nivel }, lista);
    if (otro) return { slug: otro, nota: `sin ${nombre} en agy models: uso ${gama(alias.familia)}-${nivel}` };
  }
  // Una gama sin modelos baja de gama: Carbon → Neon con el mismo nivel → la media (High si no se dio nivel) →
  // rapido-high. Sin gama media, medio-* usa el rápido del mismo nivel.
  const desde = GAMAS.includes(alias.familia) ? alias.familia : FAMILIAS_GEMINI.includes(alias.familia) ? gama(alias.familia) : null;
  if (desde && desde !== 'rapido') {
    const sin = GAMAS.includes(alias.familia) ? `modelos de gama ${alias.familia}` : nombre;
    const extremo = ['xhigh', 'max'].includes(alias.nivel);
    const pasos =
      desde === 'medio'
        ? [...(extremo ? [['medio', 'high']] : []), ['rapido', extremo ? 'high' : alias.nivel]]
        : [
            // Un nivel que la gama no tiene (Carbon no trae xhigh) baja primero a High en la misma gama.
            ...(extremo ? [[desde, 'high']] : []),
            ...ABAJO[desde].map((g) => [g, g === 'medio' ? (alias.nivel ?? 'high') : alias.nivel]),
            ['rapido', 'high'],
          ];
    for (const [otra, n] of pasos) {
      const s = mejor({ familia: otra, nivel: n }, lista);
      if (s) return { slug: s, nota: `sin ${sin} en agy models: uso ${otra}-${n ?? 'medium'}` };
    }
  }
  return { slug: null };
}

export function cadenaRespaldo(slug, lista) {
  const p = parsearModelo(slug);
  if (!p || p.proveedor !== 'gemini' || !lista) return [];
  const gemini = lista.filter((m) => parsearModelo(m)?.proveedor === 'gemini');
  // Las versiones anteriores de la misma gama y nivel: Helium High cae primero en Hydrogen High, su precursor.
  const cadena = gemini
    .map(parsearModelo)
    .filter((m) => gama(m.familia) === gama(p.familia) && m.nivel === p.nivel && compararVersion(m.version, p.version) < 0)
    .sort((a, b) => compararVersion(b.version, a.version))
    .map((m) => m.slug);
  for (const vecino of VECINOS[`${gama(p.familia)}-${p.nivel}`] ?? []) {
    const s = mejor(parsearAlias(vecino), gemini);
    if (s && s !== slug && !cadena.includes(s)) cadena.push(s);
  }
  return cadena;
}

export function leerListaModelos(texto) {
  return texto
    .split(/\r?\n/)
    .map((l) => l.match(/^([a-z0-9][a-z0-9.-]*[a-z0-9])\t/)?.[1])
    .filter(Boolean);
}

function fechaLocal(ms) {
  const d = new Date(ms);
  const dos = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())} ${dos(d.getHours())}:${dos(d.getMinutes())}`;
}

// La lista sin lo retirado a la fecha (aunque agy aún lo liste) y con los retiros que anunció Google.
async function obtenerModelos(bin, opciones) {
  const r = await listaDeAgy(bin, opciones);
  retirosVivos = Object.fromEntries(Object.entries(r.etiquetas ?? {}).flatMap(([slug, e]) => (e.retiro ? [[slug, e.retiro]] : [])));
  if (!r.modelos) return r;
  const retirados = r.modelos.filter((m) => retirado(m));
  return { ...r, modelos: r.modelos.filter((m) => !retirado(m)), retirados: retirados.length ? retirados : undefined };
}

// `agy models` tarda unos 12 s y no gasta tokens: se guarda unas horas y se refresca si agy rechaza un modelo.
// Junto con la lista se guardan las etiquetas de Google (rol y retiro de cada modelo), si el hub responde.
async function listaDeAgy(bin, { refrescar = false } = {}) {
  const carpeta = process.env.DELEGAR_AGY_CACHE || join(tmpdir(), 'delegar-antigravity');
  mkdirSync(carpeta, { recursive: true });
  const archivo = join(carpeta, 'modelos.json');
  let cache = null;
  try {
    cache = JSON.parse(readFileSync(archivo, 'utf8'));
    if (cache.bin !== bin || !Array.isArray(cache.modelos) || !cache.modelos.length) cache = null;
  } catch {}
  if (cache && !refrescar && Date.now() - cache.fecha < HORAS_CACHE * 3600e3) {
    return { modelos: cache.modelos, fecha: cache.fecha, origen: 'caché', etiquetas: cache.etiquetas };
  }
  const salida = join(carpeta, `agy-models-${process.pid}.txt`);
  const errores = join(carpeta, `agy-models-${process.pid}-errores.txt`);
  const r = await ejecutar(bin, ['models'], { cwd: carpeta, salida, errores, limiteMs: 30000 });
  const modelos = !r.vencido && r.codigo === 0 ? leerListaModelos(readFileSync(salida, 'utf8')) : [];
  const problema = r.vencido ? 'no respondió en 30 s' : readFileSync(errores, 'utf8').trim().split('\n')[0] || `código ${r.codigo}`;
  rmSync(salida, { force: true });
  rmSync(errores, { force: true });
  if (modelos.length) {
    const fecha = Date.now();
    const etiquetas = (await leerEtiquetas()) ?? cache?.etiquetas;
    const temporal = `${archivo}.${process.pid}`;
    // Con varias delegaciones en paralelo, Windows puede negar el reemplazo (EPERM, EBUSY): la caché es opcional.
    try {
      writeFileSync(temporal, JSON.stringify({ bin, fecha, modelos, etiquetas }));
      renameSync(temporal, archivo);
    } catch {
      rmSync(temporal, { force: true });
    }
    return { modelos, fecha, origen: 'agy models', etiquetas };
  }
  if (cache) {
    return {
      modelos: cache.modelos,
      fecha: cache.fecha,
      origen: 'caché',
      etiquetas: cache.etiquetas,
      aviso: `agy models falló (${problema}); uso la lista guardada del ${fechaLocal(cache.fecha)}.`,
    };
  }
  return { modelos: null, aviso: `agy models falló (${problema}): sin lista de modelos, solo valen nombres exactos.` };
}

// --- Cuota y etiquetas del hub de Antigravity ---
// La app y el IDE de Antigravity abren un hub de agy que responde en 127.0.0.1 con un token CSRF guardado en
// ~/.gemini/antigravity/daemon/hub_<puerto>.json (Mack autorizó leerlo, 2026-11-24). No está documentado: si cambia,
// estas funciones devuelven null y la skill sigue igual. El token nunca se imprime ni se guarda.
const carpetaHub = () => process.env.DELEGAR_AGY_HUB_DIR || join(homedir(), '.gemini', 'antigravity', 'daemon');
export const carpetaDatos = () => process.env.DELEGAR_AGY_DATOS || join(homedir(), '.delegar-antigravity');

function vivo(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

async function llamarHub(metodo, cuerpo = {}) {
  let archivos;
  try {
    const dir = carpetaHub();
    archivos = readdirSync(dir)
      .filter((n) => /^hub_\d+\.json$/.test(n))
      .map((n) => ({ ruta: join(dir, n), fecha: statSync(join(dir, n)).mtimeMs }))
      .sort((a, b) => b.fecha - a.fecha);
  } catch {
    return null;
  }
  // Quedan archivos de hubs cerrados (191 el 24/11) y el PID se reutiliza: se prueba del más nuevo al más viejo.
  for (const { ruta } of archivos.slice(0, 10)) {
    let hub;
    try {
      hub = JSON.parse(readFileSync(ruta, 'utf8'));
    } catch {
      continue;
    }
    if (!hub.httpPort || !hub.csrfToken || !vivo(hub.pid)) continue;
    try {
      const r = await fetch(`http://127.0.0.1:${hub.httpPort}/exa.language_server_pb.LanguageServerService/${metodo}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-codeium-csrf-token': hub.csrfToken },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(5000),
      });
      if (r.ok) return await r.json();
    } catch {}
  }
  return null;
}

// % usado de cada grupo y ventana. Desde el 24/11 hay dos grupos («Gemini Models», con todos los Gemini, y «Claude and
// GPT models»), cada uno con un límite de 5 h y uno semanal. forceRefresh: sin él, el hub devuelve una lectura vieja.
export async function leerCuota() {
  const j = await llamarHub('RetrieveUserQuotaSummary', { forceRefresh: true });
  const grupos = j?.response?.groups;
  if (!Array.isArray(grupos)) return null;
  const ventana = (w) => (w === 'weekly' ? 'semana' : w);
  const cuota = {
    fecha: Date.now(),
    grupos: grupos.map((g) => ({
      grupo: g.displayName,
      ventanas: Object.fromEntries(
        // proto3 omite los ceros: sin remainingFraction, la ventana está agotada.
        (g.buckets ?? []).map((b) => [ventana(b.window), { usado: Math.round((1 - (b.remainingFraction ?? 0)) * 1e6) / 1e4, reinicio: b.resetTime }]),
      ),
    })),
  };
  try {
    mkdirSync(carpetaDatos(), { recursive: true });
    writeFileSync(join(carpetaDatos(), 'cuota.json'), JSON.stringify(cuota) + '\n');
  } catch {}
  return cuota;
}

const MESES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// «Leaving on Nov 30.» o «will be removed from Antigravity on November 30, 2026.»
export function fechaDeRetiro(texto, dia = hoy()) {
  const m = (texto ?? '').match(/(?:leaving|removed)\b[^.]*?\bon\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,\s*(\d{4}))?/i);
  const mes = m && MESES.indexOf(m[1].toLowerCase());
  if (!m || mes < 0) return null;
  const fecha = (anio) => `${anio}-${String(mes + 1).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  if (m[3]) return fecha(m[3]);
  // Sin año: «Leaving on Jan 15» leído en diciembre es del año siguiente. Un retiro de hace menos de 60 días, de este.
  const esteAnio = fecha(dia.slice(0, 4));
  return diasEntre(esteAnio, dia) > 60 ? fecha(Number(dia.slice(0, 4)) + 1) : esteAnio;
}

// Rol y retiro de cada modelo, como los muestra Antigravity. GetUserStatus trae también el nombre y el correo del
// usuario: solo se toman estos tres campos de cada modelo y el resto se descarta.
export async function leerEtiquetas() {
  const j = await llamarHub('GetUserStatus');
  const configs = j?.userStatus?.cascadeModelConfigData?.clientModelConfigs;
  if (!Array.isArray(configs)) return null;
  return Object.fromEntries(
    configs
      .filter((c) => typeof c.modelId === 'string')
      .map((c) => [c.modelId, { titulo: c.tagTitle, descripcion: c.tagDescription, retiro: fechaDeRetiro(c.tagDescription) ?? undefined }]),
  );
}

const grupoDe = (cuota, modelo) =>
  cuota?.grupos.find((g) => (/^(claude|gpt)/.test(modelo ?? '') ? /claude/i : /gemini/i).test(g.grupo));

// Lo que gastó una ejecución: la diferencia del % usado antes y después, en el grupo de su modelo.
export function gastoCuota(antes, despues, modelo) {
  const a = grupoDe(antes, modelo)?.ventanas;
  const d = grupoDe(despues, modelo)?.ventanas;
  if (!d) return null;
  const r = { grupo: grupoDe(despues, modelo).grupo };
  for (const v of ['5h', 'semana']) {
    if (!d[v]) continue;
    // Si la ventana se reinició en medio (cambió su fecha de reinicio), la resta no dice nada.
    const misma = a?.[v] && (!a[v].reinicio || !d[v].reinicio || a[v].reinicio === d[v].reinicio);
    const gasto = misma ? Math.round((d[v].usado - a[v].usado) * 1e4) / 1e4 : undefined;
    r[v] = { usado: d[v].usado, gasto: gasto >= 0 ? gasto : undefined, reinicio: d[v].reinicio };
  }
  return r;
}

function agruparModelos(lista) {
  const grupos = {};
  for (const slug of lista) {
    const p = parsearModelo(slug);
    const clave = !p ? 'otros' : p.proveedor === 'gpt' ? 'gpt-oss' : `${p.proveedor} ${p.familia}`;
    (grupos[clave] ??= []).push(slug);
  }
  return grupos;
}

// --- Ejecución de agy ---

const MODOS = { lectura: 'plan', plan: 'plan', edicion: 'accept-edits' };
const CODIGOS = { ok: 0, seco: 0, modelos: 0, incompleto: 2, edito_en_lectura: 2, parcial: 2, pide_permiso: 2, cuota: 3, secretos: 4, permiso_rechazado: 5, git_alterado: 6 };

// Textos con los que agy (o el servicio detrás) avisa de cada problema. El de cuota aún no se ha visto en
// real: cuando aparezca, copia su texto en references/modelos.md y ajusta CUOTA si no coincide.
// Sin «limit exceeded» ni «exhausted» sueltos: un límite de contexto no es cuota y cambiar de modelo no lo arregla.
const CUOTA = /quota|rate.?limit|resource.?exhausted|\b429\b|too many requests|(?:usage|request) limit|(?:insufficient|no|out of) credits/i;
const AUTH = /authentication required|not authenticated|unauthenticated|log ?in required|please (?:log ?in|sign ?in)/i;
const DENEGADO = /auto-denied|soft[- ]?denied/i;
const PRINT_TIMEOUT = /print.?timeout/i;
// Fallos de la plataforma que pasan solos (vistos el 16/10 y el 20/10): reintentar suele bastar.
// Sin «internal» ni «unavailable» sueltos: con /i atraparían trazas de Node (node:internal/…) y errores permanentes.
// 20/11 y 21/11: cortes de red y un arranque fallido del backend, que pasan solos.
const TRANSITORIO =
  /stream was interrupted|no capacity available|\bcode 50[0234]\b|internal error encountered|network issue connecting|empty conversation id|no such host|wsasend/i;
const SALIDA_LARGA = /output token limit/i;
// En cli.log, el modelo abrió su llamada final y no devolvió nada en 5 min (Argon, 20/10 y 25/10).
const MUDO = /stream idle timeout/i;
const CONSEJO_SALIDA = ' Pide como máximo 6 hallazgos o puntos, en formato corto y sin razonamiento en la respuesta.';
const EXPLICA_DENEGADO = {
  command: 'la terminal, sin permiso para ese comando (decide tú: dale acceso con --acceso sandbox o --terminal "<comando>" al continuar con --conversacion, o córrelo tú)',
  mcp: 'una herramienta MCP (sin regla mcp(servidor/herramienta) en permissions.allow: quítala del encargo o pide al usuario que la permita)',
  read_file: 'leer un archivo (quizá fuera del espacio de trabajo: da rutas dentro de --cwd o agrega la carpeta con --add-dir)',
  read_url: 'abrir una URL (dale acceso con --web <dominio> o pásale el contenido en un archivo)',
};

// --- Permisos por encargo ---
// agy deniega la terminal en modo no interactivo salvo que una regla la permita. --settings da esas reglas solo para
// esta ejecución, sin tocar settings.json: el orquestador abre y cierra accesos en cada llamada, y agy no decide nada.
// Comprobado con agy 1.4.12 (2026-10-31): el sandbox de Windows no deja leer el perfil, no deja a los comandos escribir
// en ningún sitio (tampoco en el proyecto, aunque la documentación diga lo contrario) y no tiene red. Es el límite
// real: las reglas «deny» no ven un comando prohibido encadenado con «;».

const SHELLS = /^(?:powershell|pwsh|cmd|bash|sh|zsh|wsl)(?:\.exe)?(?:\s|$)/i;
// Un intérprete debe nombrar qué corre: con una opción delante, la regla le dejaría agregar -c o -e (node --test y
// python -m sí nombran qué corren).
const INTERPRETES = /^(?:node|python3?|py|ruby|perl|deno|bun)(?:$|\s+(?!--test(?:\s|$)|-m\s)-|\s+eval(?:\s|$))/i;
// Una herramienta sin subcomando, o con una opción antes de él (git -C . push), autorizaría los prohibidos.
const SIN_SUBCOMANDO = /^(?:git|npm|pnpm|yarn|npx|wrangler|docker|cargo|go)(?:$|\s+-)/i;
const PROHIBIDOS = [
  'git\\s+(?:push|commit|reset|clean)',
  'gh',
  '(?:npm|pnpm|yarn)\\s+publish',
  'wrangler\\s+(?:deploy|publish|delete|secret)',
  'cf',
  'rm',
  'rmdir',
  'rd',
  'del',
  'Remove-Item',
  'curl',
  'wget',
  'iwr',
  'irm',
  'Invoke-WebRequest',
  'Invoke-RestMethod',
  'sudo',
  'runas',
  'format',
];
const REGLAS_DENY = PROHIBIDOS.map((c) => `command(regex:(?i)^${c}(\\s.*)?$)`);
const ES_PROHIBIDO = new RegExp(`^(?:${PROHIBIDOS.join('|')})(?:\\s|$)`, 'i');

// Devuelve el motivo por el que no se autoriza un comando, o null.
export function motivoRechazoComando(comando) {
  if (!comando || comando === '*') return 'un comodín o un comando vacío autorizaría cualquier cosa';
  if (/[&|;$<>`\r\n]/.test(comando)) return 'no puede llevar operadores ni variables de la terminal (& | ; $ < > y comillas invertidas)';
  // curl.exe o C:\x\gh.exe son lo mismo que curl y gh.
  comando = comando.replace(/^\S*[\\/]/, '').replace(/^(\S+?)\.(?:exe|cmd|bat|ps1)(?=\s|$)/i, '$1');
  if (SHELLS.test(comando)) return 'una terminal dentro de la terminal ejecutaría cualquier cosa';
  if (INTERPRETES.test(comando)) return 'un intérprete suelto o con código en línea ejecutaría cualquier cosa: nombra el script o usa --acceso sandbox';
  if (SIN_SUBCOMANDO.test(comando)) return 'nombra el subcomando (por ejemplo, «git status» o «npm test»)';
  if (ES_PROHIBIDO.test(comando)) return 'publicar, borrar, confirmar o salir a la red lo hace el orquestador, con permiso del usuario';
  return null;
}

// Exacto, con argumentos, sin poder encadenar nada: en Windows, un comando con subcomandos también exige regex.
// Flash suele anteponer «Set-Location "<carpeta>"; »: sin este prefijo se le denegaba el comando que se le autorizó.
// Solo espacios y tabuladores: un salto de línea encadena comandos igual que «;», y \s y [^…] lo aceptarían.
const PREFIJO_CARPETA = `(?:(?:Set-Location|cd)(?:[ \\t]+-Path)?[ \\t]+[^&|;$<>\`\\r\\n]+;[ \\t]*)?`;
export const reglaComando = (comando) =>
  `command(regex:^${PREFIJO_CARPETA}${comando.replace(/[.*+?^()[\]{}\\/]/g, '\\$&').replace(/\s+/g, '[ \\t]+')}([ \\t][^&|;$<>\`\\r\\n]*)?$)`;

// Devuelve los ajustes de esta sesión, o null si no se dio ningún acceso (entonces no se pasa --settings).
// Con «permissions», --settings reemplaza las reglas de settings.json (2026-10-31: se perdieron las MCP del usuario):
// se copian para que sus allow, ask y, sobre todo, sus deny sigan vigentes.
export function armarAjustes({ sandbox = false, terminal = [], web = [], usuario = {} }) {
  if (!sandbox && !terminal.length && !web.length) return null;
  const lista = (clave) => (Array.isArray(usuario[clave]) ? usuario[clave] : []);
  const ajustes = {
    enableTerminalSandbox: true,
    permissions: {
      allow: [...lista('allow'), ...terminal.map(reglaComando), ...web.map((d) => `read_url(${d})`)],
      ask: lista('ask'),
      deny: [...lista('deny'), ...REGLAS_DENY],
    },
  };
  if (sandbox) ajustes.toolPermission = 'proceed-in-sandbox';
  return ajustes;
}

function permisosDelUsuario() {
  try {
    return JSON.parse(readFileSync(join(carpetaAgy(), 'settings.json'), 'utf8')).permissions ?? {};
  } catch {
    return {};
  }
}

// Con terminal, los comandos de agy heredan el entorno y su salida va a Google (2026-10-31: se veían los tokens de
// Claude Code). Se conservan solo las credenciales con las que agy mismo puede iniciar sesión.
const VARIABLE_SENSIBLE = /token|secret|passw|credential|key$|_key_|_pat$|_dsn$|^claude|^anthropic/i;
const URL_CON_CLAVE = /:\/\/[^/\s:@]*:[^/\s@]+@/;
const CREDENCIALES_DE_AGY = new Set(['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_APPLICATION_CREDENTIALS']);
export const entornoSinSecretos = (entorno) =>
  Object.fromEntries(Object.entries(entorno).filter(([k, v]) => CREDENCIALES_DE_AGY.has(k.toUpperCase()) || !(VARIABLE_SENSIBLE.test(k) || URL_CON_CLAVE.test(v))));

// Entorno de agy: sin tokens si tiene terminal, y siempre marcado como subagente para que los hooks que hablan con el
// usuario (como Thoth, que manda preguntas a Telegram) se queden callados: agy le pide todo a su orquestador.
export const entornoAgy = (ajustes, entorno = process.env) => ({
  ...(ajustes ? entornoSinSecretos(entorno) : entorno),
  THOTH_SUBAGENTE: 'delegar-antigravity',
});

// Los pedidos de agy, una línea «PERMISO: <comando> — <por qué>», aunque venga en una lista, en negrita o con comillas.
// En mayúsculas, como se le pide: «Permiso: solo lectura» es texto normal de una respuesta.
export function extraerPermisos(texto) {
  const pedidos = [...texto.matchAll(/^[\s>*_`«"'-]*PERMISO\b[*_]*:[*_]*\s*(.+?)[\s»"]*$/gm)].map((m) => m[1].replace(/\*\*/g, ''));
  return [...new Set(pedidos)];
}

const rutaTranscripcion = (conversacion) => join(carpetaAgy(), 'brain', conversacion, '.system_generated', 'logs', 'transcript.jsonl');

// Los pasos de esta ejecución, según la transcripción de agy; null si no se puede leer (no se sabe qué hizo).
export function pasosDeAgy(conversacion, desde) {
  if (!conversacion) return null;
  let texto;
  try {
    texto = readFileSync(rutaTranscripcion(conversacion), 'utf8');
  } catch {
    return null;
  }
  const pasos = [];
  for (const linea of texto.split('\n')) {
    let paso;
    try {
      paso = JSON.parse(linea);
    } catch {
      continue;
    }
    if (Date.parse(paso.created_at) < desde - 2000) continue;
    pasos.push(paso);
  }
  return pasos;
}

// Herramientas que no escriben en el proyecto: con solo estas, un cambio de archivos es de otro proceso (05/11: Argon solo leyó y salió «edito_en_lectura»).
const SOLO_LECTURA = new Set(['read_file', 'view_file', 'finish', 'list_resources', 'read_url_content', 'search_web', 'mcp_sequential-thinking_sequentialthinking']);
export const soloLeyo = (pasos) => pasos !== null && pasos.every((p) => (p.tool_calls ?? []).every((l) => SOLO_LECTURA.has(l.name)));

export function lecturasDenegadas(pasos) {
  if (!pasos) return { rutas: [], inexistentes: 0 };
  const rutas = new Set();
  let inexistentes = 0;
  for (const paso of pasos) {
    if (paso.error === 'file does not exist') inexistentes++;
    const m = typeof paso.error === 'string' && paso.error.match(/permission check failed for (?:read_file|read_url) "([^"]+)"/);
    if (m) rutas.add(m[1]);
  }
  return { rutas: [...rutas], inexistentes };
}

export function entregaTrasCorte(pasos) {
  if (!pasos) return '';
  let corteIdx = -1;
  for (let i = 0; i < pasos.length; i++) {
    const p = pasos[i];
    if (p.type === 'ERROR_MESSAGE' && (SALIDA_LARGA.test(p.error ?? '') || SALIDA_LARGA.test(p.content ?? ''))) {
      corteIdx = i;
    }
  }
  if (corteIdx === -1) return '';
  let posterior = '';
  for (let i = corteIdx + 1; i < pasos.length; i++) {
    const p = pasos[i];
    if (p.type === 'PLANNER_RESPONSE' && p.content?.trim() && (!p.tool_calls || p.tool_calls.length === 0)) {
      posterior = p.content.trim();
    }
  }
  return posterior;
}

// Lo que agy pidió ejecutar, según su transcripción: el resumen no se fía de lo que dice su respuesta.
export function comandosDeAgy(conversacion, desde) {
  const comandos = [];
  for (const paso of pasosDeAgy(conversacion, desde) ?? []) {
    for (const llamada of paso.tool_calls ?? []) {
      if (llamada.name !== 'run_command' || !llamada.args?.CommandLine) continue;
      let comando = llamada.args.CommandLine;
      try {
        comando = JSON.parse(comando);
      } catch {}
      comandos.push({ comando: String(comando).slice(0, 200), fuera_del_sandbox: String(llamada.args.BypassSandbox) === 'true' || undefined });
    }
  }
  return comandos.slice(-20);
}

// --- Vigilancia ---
// Un límite fijo cortó trabajo sano (Piper, 2026-10-31): Flash daba un paso cada 4 s y Argon salía de una llamada de
// 11,5 min. Lo que indica un problema es que no avance, no cuánto lleva. agy escribe transcript.jsonl en vivo, paso
// a paso (sonda real, agy 1.4.12): leerlo no gasta tokens ni lo interrumpe. Al modelo no se le puede preguntar:
// una llamada sin terminal no recibe mensajes mientras corre, y mientras razona no puede escribir.

// Plazos sin ningún paso nuevo, en segundos. Mayor silencio sano medido: 11,5 min (Argon); Flash High razonó 15 min.
// La gama media usa los plazos de la rápida en su nivel; xhigh, los de la potente (Hydrogen xhigh: 28 min activos, 14/11).
const PLAZOS = { low: 900, medium: 1200, high: 1800 };
const PLAZO_POTENTE = 2700;
const PLAZO_DESCONOCIDO = 1800;
const TOPES = { rapido: 7200, medio: 7200, potente: 14400, maximo: 14400 };
const SILENCIOS_DE_MARGEN = 3;

// El Orchestrator no lleva nivel: se vigila como lo potente.
const nivelGama = (slug) => {
  if (/^gemini-pro-orchestrator/.test(slug)) return { gama: 'potente', nivel: 'high' };
  const p = parsearModelo(slug);
  return p && { gama: gama(p.familia), nivel: p.nivel };
};

export function plazoInicial(slug, esfuerzo) {
  const p = nivelGama(slug);
  if (!p) return PLAZO_DESCONOCIDO;
  const nivel = esfuerzo ?? p.nivel;
  return ['potente', 'maximo'].includes(p.gama) || ['xhigh', 'max'].includes(nivel) ? PLAZO_POTENTE : PLAZOS[nivel] ?? PLAZO_DESCONOCIDO;
}

// Una tarea con pausas largas (archivos grandes) gana margen sola; una de pasos rápidos conserva el inicial.
export const plazoDinamico = (inicial, silencioMaximo) => Math.max(inicial, SILENCIOS_DE_MARGEN * silencioMaximo);

// Solo contra un modelo en bucle que gaste cuota: mientras no llegue aquí, una tarea que avanza no se corta.
export const topeDeTiempo = (slug) => {
  const p = nivelGama(slug);
  return TOPES[['xhigh', 'max'].includes(p?.nivel) ? 'potente' : p?.gama ?? 'rapido'];
};

// agy solo da el id al final. Su primer paso trae el mensaje, que nombra el encargo: la carpeta es única, así que
// sirve también con encargos en paralelo.
export function buscarConversacion(encargo, desde) {
  const base = join(carpetaAgy(), 'brain');
  const buscada = encargo.replace(/\\/g, '/').toLowerCase();
  let nombres;
  try {
    nombres = readdirSync(base);
  } catch {
    return undefined;
  }
  for (const nombre of nombres) {
    try {
      const s = statSync(join(base, nombre));
      // Por creación: la conversación del intento anterior de --respaldo se modificó hasta justo antes.
      if ((s.birthtimeMs || s.mtimeMs) < desde - 2000) continue;
      const primera = readFileSync(rutaTranscripcion(nombre), 'utf8').split('\n', 1)[0];
      if (primera.replace(/\\+/g, '/').toLowerCase().includes(buscada)) return nombre;
    } catch {}
  }
  return undefined;
}

// Pasos y última herramienta: solo metadatos, nunca el contenido de los pasos, que puede tener datos del usuario.
function medirTranscripcion(conversacion, desde) {
  let pasos = 0;
  let herramienta;
  for (const linea of readFileSync(rutaTranscripcion(conversacion), 'utf8').split('\n')) {
    try {
      const paso = JSON.parse(linea);
      if (Date.parse(paso.created_at) < desde - 2000) continue;
      pasos++;
      herramienta = paso.tool_calls?.at(-1)?.name ?? herramienta;
    } catch {}
  }
  return { pasos, herramienta };
}

const tamano = (archivo) => {
  try {
    return statSync(archivo).size;
  } catch {
    return 0;
  }
};

// Devuelve sondear(): true si se venció el plazo sin avance. plazoFijo 0 desactiva el corte, no la observación.
export function crearVigilante({ encargo, conversacion, modelo, esfuerzo, plazoFijo, tope, carpeta, inicioTotal, proyecto, ahora = Date.now }) {
  const desde = ahora();
  const inicial = plazoFijo ?? plazoInicial(modelo, esfuerzo);
  let id = conversacion;
  // Al continuar una conversación, lo que ya tenía no es avance de esta llamada.
  let tam = id ? tamano(rutaTranscripcion(id)) : 0;
  let ultimo = desde;
  let silencioMaximo = 0;
  let medida = { pasos: 0 };
  const plazo = () => (plazoFijo === undefined ? plazoDinamico(inicial, silencioMaximo) : plazoFijo);
  const archivo = join(carpeta, 'progreso.json');
  const escribir = (extra) => {
    // Es informativo: un fallo al escribirlo no debe tumbar una tarea larga.
    try {
      writeFileSync(
        archivo,
        JSON.stringify({
          estado: 'trabajando',
          pid: process.pid,
          cwd: proyecto,
          modelo,
          conversacion: id,
          inicio: inicioTotal,
          actualizado: ahora(),
          ultimo_avance: ultimo,
          pasos: medida.pasos,
          ultima_herramienta: medida.herramienta,
          silencio_maximo_s: Math.round(silencioMaximo),
          plazo_s: plazo(),
          tope_s: tope,
          ...extra,
        }),
      );
    } catch {}
  };
  escribir();
  return {
    conversacion: () => id,
    escribir,
    sondear() {
      id ??= buscarConversacion(encargo, desde);
      const reloj = ahora();
      if (id) {
        const actual = tamano(rutaTranscripcion(id));
        if (actual !== tam) {
          tam = actual;
          silencioMaximo = Math.max(silencioMaximo, (reloj - ultimo) / 1000);
          ultimo = reloj;
          try {
            medida = medirTranscripcion(id, desde);
          } catch {}
        }
      }
      escribir();
      return plazo() > 0 && (reloj - ultimo) / 1000 > plazo();
    },
  };
}

// Lo que imprime --estado. «Cuánto falta» no se puede saber: dice qué lleva hecho y hace cuánto fue su último paso.
export function leerEstado(carpeta, ahora = Date.now()) {
  let p;
  try {
    p = JSON.parse(readFileSync(join(carpeta, 'progreso.json'), 'utf8'));
  } catch {
    return { estado: 'sin_progreso', detalle: `no hay progreso.json legible en ${carpeta}: aún no empieza, o reintenta en unos segundos.` };
  }
  const min = (ms) => Math.round(ms / 60000);
  const lineas = [`lleva: ${min((p.fin ?? ahora) - p.inicio)} min`, `pasos: ${p.pasos}${p.ultima_herramienta ? ` (última herramienta: ${p.ultima_herramienta})` : ''}`];
  const resumen = { estado: p.estado, modelo: p.modelo, conversacion: p.conversacion, pasos: p.pasos, tabla: lineas };
  if (p.estado !== 'trabajando') return resumen;
  let vivo = true;
  try {
    process.kill(p.pid, 0);
  } catch (e) {
    vivo = e.code === 'EPERM';
  }
  if (!vivo) {
    resumen.estado = 'interrumpido';
    resumen.detalle = 'el script ya no corre y no dejó un estado final (se cerró su terminal o su sesión). Repite el encargo; si hay conversación, continúa con --conversacion.';
    return resumen;
  }
  const silencio = ahora - p.ultimo_avance;
  lineas.push(`último paso: hace ${min(silencio)} min`, `plazo sin avance: ${p.plazo_s ? `${min(p.plazo_s * 1000)} min` : 'sin plazo'}`, `tope: ${p.tope_s ? `${min(p.tope_s * 1000)} min` : 'sin tope'}`);
  if (silencio > 300000) {
    resumen.detalle = `sin avance desde hace ${min(silencio)} min. Una llamada larga de razonamiento es normal: no hagas nada, el script la corta si pasa del plazo.`;
  }
  return resumen;
}

const PIDE_PERMISO =
  ' Si necesitas un comando o un acceso que no tienes, no lo intentes: una sola petición denegada vacía tu respuesta y pierdes todo el trabajo. Termina lo que puedas, entrégalo y agrega una línea por pedido: «PERMISO: <comando exacto> — <por qué>». Tu orquestador decide y te responde.';
const CON_TERMINAL =
  ' Tu orquestador te da acceso a la terminal para esta tarea. Los comandos corren en un sandbox: pueden leer el proyecto y correr pruebas, pero no escribir archivos ni usar la red. Edita los archivos con tus herramientas de edición, no con comandos. Si un comando falla por el sandbox, no lo reintentes fuera de él (BypassSandbox): se denegará.' +
  // Habit Tracker, 2026-11-01: vitest dio EPERM en .vite-temp y Flash dijo igual que había verificado.
  ' Si un comando falla por el sandbox (EPERM, acceso denegado), no digas que verificaste: di qué falló y pide PERMISO.';
// Con --add-dir, los comandos arrancan en una carpeta que no se controla (ni el orden ni el directorio de lanzamiento
// la fijaron el 2026-10-31), casi nunca el proyecto. El prefijo es determinista y la regla de --terminal lo admite.
const ENTRAR_AL_PROYECTO = (cwd) => ` Tus comandos arrancan en otra carpeta: empieza cada uno exactamente con Set-Location "${cwd}"; y luego el comando, sin git -C ni rutas relativas a otra carpeta.`;
// Según la documentación, una regla allow deja salir del sandbox; comprobado el 2026-10-31: sin BypassSandbox sigue dentro.
const POR_NOMBRE = (comandos) =>
  ` Excepción: estos comandos, y solo estos, puedes correrlos con BypassSandbox=true si necesitan escribir o usar la red: ${comandos.join(', ')}. Tras el Set-Location, escríbelos tal cual, sin rutas absolutas, y uno por llamada.`;
// El historial de la conversación aún dice que tenía terminal: sin este aviso, la pide y vacía su respuesta.
const SIN_ACCESO_AHORA = ' En esta llamada ya no tienes acceso a la terminal: no ejecutes comandos.';
// Inti, 2026-11-01: Flash pidió `dir` para comprobar una carpeta antes de crear un archivo y vació su respuesta.
const ESCRIBE_DIRECTO = ' Crea y edita los archivos directamente con tus herramientas de archivos: las carpetas existen o se crean al escribir. No compruebes nada con comandos.';
const SIN_RAZONAMIENTO = ' Tu respuesta final es solo el entregable: sin razonamiento, borradores ni notas de lo que vas pensando.';
// tesis-salud, 05/11: Flash buscó 5 archivos que no existían y al final uno fuera del espacio de trabajo; la denegación vació su respuesta.
const SOLO_SUS_ARCHIVOS = ' Lee solo los archivos que nombra el encargo, dentro de estas carpetas. Si uno no existe, sigue sin él y dilo en tu respuesta; no busques otros.';
// 19/11: Flash pidió una herramienta MCP que el encargo no nombraba y la denegación vació su respuesta (dos veces).
const SIN_MCP_AJENO = ' No uses herramientas MCP salvo las que nombra el encargo.';

export function construirArgs({ encargo, modelo, modo = 'lectura', timeout = 0, esfuerzo, conversacion, esquema, addDirs = [], cwd, ajustes, conTerminal = false, terminal = [], accesoRetirado = false }) {
  // --mode plan no impide escribir en modo no interactivo, y a veces prepara un plan en lugar de responder:
  // el mensaje lo deja explícito y el script detecta después cualquier archivo tocado.
  const POR_MODO = {
    lectura:
      ' Es una tarea de solo lectura: no crees, modifiques ni borres archivos, y responde directamente con el resultado en tu respuesta final, sin preparar un plan ni pedir confirmación.' +
      SIN_RAZONAMIENTO,
    plan:
      ` Es la fase de plan: no crees, modifiques ni borres archivos${conTerminal ? '' : ', ni ejecutes comandos'}. Responde directamente, sin pedir confirmación, con los pasos, los archivos que tocarás y una línea por cada comando o acceso que vas a necesitar: «PERMISO: <comando exacto> — <por qué>».` +
      SIN_RAZONAMIENTO,
    edicion: conTerminal ? '' : ESCRIBE_DIRECTO,
  };
  const mensaje =
    `Lee el archivo ${encargo} y cumple el encargo que contiene.` +
    POR_MODO[modo] +
    SOLO_SUS_ARCHIVOS +
    SIN_MCP_AJENO +
    (conTerminal ? CON_TERMINAL + (cwd ? ENTRAR_AL_PROYECTO(cwd) : '') : '') +
    (terminal.length ? POR_NOMBRE(terminal) : '') +
    (accesoRetirado && !conTerminal ? SIN_ACCESO_AHORA : '') +
    (conTerminal || ajustes ? PIDE_PERMISO : '');
  // agy rechaza un nivel en el nombre más --effort («conflicts with --effort»): con esfuerzo, va el nombre base.
  const nombre = esfuerzo ? modelo.replace(new RegExp(`-${NIVEL}$`), '') : modelo;
  const args = ['-p', mensaje, '--model', nombre, '--mode', MODOS[modo], '--sandbox'];
  args.push('--output-format', 'json', '--print-timeout', `${timeout}s`);
  // El cwd ya es parte del espacio de trabajo: no se repite con --add-dir.
  const dirs = [dirname(encargo), ...addDirs].filter((d, i, todos) => (!cwd || relative(cwd, d) !== '') && todos.indexOf(d) === i);
  for (const dir of dirs) args.push('--add-dir', dir);
  if (esfuerzo) args.push('--effort', esfuerzo);
  if (conversacion) args.push('--conversation', conversacion);
  if (esquema) args.push('--json-schema', esquema);
  if (ajustes) args.push('--settings', ajustes);
  return args;
}

export function clasificar({ json, stderr = '', codigo, vencido = false, sinAvance = false, fallo, sinCerrar, fallosLog = [] }) {
  const cierre = sinCerrar
    ? `no respondió al cierre: el proceso ${sinCerrar} puede seguir vivo, ciérralo a mano`
    : 'se cerró su árbol de procesos';
  if (sinAvance) {
    if (fallosLog.some((f) => MUDO.test(f))) {
      return { estado: 'modelo_mudo', detalle: `el modelo no dio ningún paso en todo el plazo y agy registró «stream idle timeout»; ${cierre}. El rescate no sirve en este fallo: cambia de modelo (con --respaldo el script ya lo hace) o acota el encargo.` };
    }
    return { estado: 'sin_avance', detalle: `agy no dio ningún paso en todo el plazo; ${cierre}. Rescate: escribe correccion.md pidiendo que entregue ya lo que tenga, sin leer más, y continúa con --conversacion <id>. Sin id, aún no había empezado: repite el encargo.` };
  }
  if (vencido) {
    return { estado: 'timeout', detalle: `agy llegó al tope de tiempo; ${cierre}. Mira los pasos en progreso.json: si avanzaba, continúa con --conversacion y un --timeout mayor; si repetía lo mismo, divide la tarea.` };
  }
  if (fallo) return { estado: 'error', detalle: fallo };
  // Con un error o un corte, agy a veces deja la respuesta completa o casi (20/10 y 22/10).
  const largo = json?.response?.trim().length ?? 0;
  const parcial = (motivo, texto = '') => ({
    estado: 'parcial',
    detalle:
      `agy terminó con «${motivo.split('\n')[0].slice(0, 160)}», pero dejó ${largo} caracteres en respuesta.md: puede estar completa. ` +
      'Léela antes de reintentar; si está cortada, continúa con --conversacion pidiendo solo lo que falta.' +
      (SALIDA_LARGA.test(texto) ? CONSEJO_SALIDA : ''),
  });
  if (PRINT_TIMEOUT.test(stderr)) {
    if (largo) return parcial('print timeout');
    if (fallosLog.some((f) => MUDO.test(f))) {
      return {
        estado: 'modelo_mudo',
        detalle:
          'el modelo leyó los archivos pero su llamada final no devolvió nada («stream idle timeout» en cli.log) hasta agotar --print-timeout. El rescate con correccion.md no sirve en este fallo: cambia de modelo (con --respaldo el script ya lo hace) o acota mucho el encargo.',
      };
    }
    return {
      estado: 'timeout',
      detalle:
        'agy agotó su --print-timeout. Rescate: escribe correccion.md pidiendo que entregue ya lo que tenga, sin leer más, y continúa con --conversacion <id>.',
    };
  }
  if (!json) {
    const detalle = stderr.trim().slice(0, 400) || `agy salió con código ${codigo} sin JSON.`;
    if (AUTH.test(stderr)) return { estado: 'auth', detalle };
    if (CUOTA.test(stderr)) return { estado: 'cuota', detalle };
    if (TRANSITORIO.test(stderr)) return { estado: 'transitorio', detalle };
    return { estado: stderr.trim() ? 'error' : 'json_invalido', detalle };
  }
  if (json.status !== 'SUCCESS') {
    const texto = `${json.error ?? ''}\n${stderr}`.trim();
    const detalle = (texto || `status ${json.status}`).slice(0, 400);
    if (/invalid model selection/i.test(texto)) return { estado: 'modelo_invalido', detalle };
    if (AUTH.test(texto)) return { estado: 'auth', detalle };
    if (CUOTA.test(texto)) return { estado: 'cuota', detalle };
    if (largo) return parcial(texto || `status ${json.status}`, texto);
    if (TRANSITORIO.test(texto)) {
      return { estado: 'transitorio', detalle: `${detalle}\nFallo pasajero de la plataforma: reintenta en un minuto o usa --respaldo, que reintenta solo.` };
    }
    return { estado: 'error', detalle: detalle + (SALIDA_LARGA.test(texto) ? CONSEJO_SALIDA : '') };
  }
  const denegado = (json.denied_actions ?? []).map((a) => a.action);
  if (denegado.length || DENEGADO.test(stderr)) {
    const que = denegado.length ? [...new Set(denegado)].map((a) => EXPLICA_DENEGADO[a] ?? a).join('; ') : 'una acción';
    const aviso = stderr.trim() ? ` stderr: ${stderr.trim().slice(0, 200)}` : '';
    return { estado: 'incompleto', denegado, detalle: `agy pidió ${que}. Una sola denegación deja vacía toda la respuesta.${aviso}` };
  }
  if (!json.response?.trim() && json.structured_output === undefined) {
    return { estado: 'incompleto', denegado, detalle: 'agy terminó sin respuesta.' };
  }
  return { estado: 'ok', denegado };
}

function ubicarAgy() {
  if (process.env.AGY_BIN) return existsSync(process.env.AGY_BIN) ? process.env.AGY_BIN : null;
  const nombre = process.platform === 'win32' ? 'agy.exe' : 'agy';
  const candidatos = (process.env.PATH ?? '').split(delimiter).filter(Boolean).map((d) => join(d.replace(/^"|"$/g, ''), nombre));
  candidatos.push(
    process.platform === 'win32' ? join(process.env.LOCALAPPDATA ?? '', 'agy', 'bin', nombre) : join(homedir(), '.local', 'bin', nombre),
  );
  return candidatos.find((c) => existsSync(c)) ?? null;
}

// Carpeta de datos de agy: log/ tiene un cli-<fecha>.log por ejecución y brain/<conversación>/ lo que genera.
const carpetaAgy = () => process.env.DELEGAR_AGY_HOME || join(homedir(), '.gemini', 'antigravity-cli');

// Los reintentos internos de agy («attempt 1 failed (…)») solo quedan en su log, no en stderr ni en el JSON.
// Sin id de conversación, solo se usa el log si hubo uno en esa ventana: con tareas en paralelo no se adivina.
export function leerLogAgy({ desde, conversacion }) {
  const dir = join(carpetaAgy(), 'log');
  let candidatos;
  try {
    candidatos = readdirSync(dir)
      .filter((n) => /^cli-.*\.log$/.test(n))
      .map((n) => join(dir, n))
      // Por creación, no por modificación: agy crea un log por proceso, y el del intento anterior de --respaldo
      // (misma conversación con --conversacion) se modificó hasta justo antes de este intento.
      .filter((f) => {
        const s = statSync(f);
        return (s.birthtimeMs || s.mtimeMs) >= desde - 2000;
      });
  } catch {
    return [];
  }
  const textos = candidatos.map((f) => {
    try {
      return readFileSync(f, 'utf8');
    } catch {
      return '';
    }
  });
  const propios = conversacion ? textos.filter((t) => t.includes(conversacion)) : textos.length === 1 ? textos : [];
  return propios.flatMap((t) => [...t.matchAll(/attempt \d+ failed \((.+)\), retrying/g)].map((m) => m[1].slice(0, 200)));
}

// agy guarda imágenes y planes en brain/<conversación>/ y a veces responde como si no los hubiera hecho.
function generadosEnBrain(conversacion, desde) {
  if (!conversacion) return [];
  const base = join(carpetaAgy(), 'brain', conversacion);
  const hallados = [];
  recorrer(base, (ruta, e) => {
    if (e.isDirectory()) return e.name !== '.system_generated';
    try {
      if (statSync(join(base, ruta)).mtimeMs >= desde - 2000) hallados.push(join(base, ruta).replace(/\\/g, '/'));
    } catch {}
  });
  return hallados.sort();
}

function matarArbol(pid) {
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  }
}

// stdin cerrado (agy se cuelga si queda abierto) y salida a archivos, nunca a una tubería:
// un nieto de agy que sobreviva podría retenerla y bloquear al orquestador.
// Si el proceso no muere tras matarlo (pasó una vez que el tiempo límite no cortó una tarea de 20 min),
// se vuelve igual a los `esperaTrasMatar` ms: el orquestador nunca espera para siempre.
// limiteMs 0 no pone tope. `vigilar`, si se da, corre cada `sondeoMs` y corta al devolver true.
export function ejecutar(bin, args, { cwd, salida, errores, limiteMs, matar = matarArbol, esperaTrasMatar = 15000, env = process.env, vigilar, sondeoMs = 30000 }) {
  return new Promise((listo) => {
    const out = openSync(salida, 'w');
    const err = openSync(errores, 'w');
    const [comando, previos] = /\.m?js$/i.test(bin) ? [process.execPath, [bin]] : [bin, []];
    let vencido = false;
    let sinAvance = false;
    let cerrado = false;
    let temporizador;
    let ultimatum;
    let sondeo;
    // Node puede emitir «error» y luego «exit»: cerrar dos veces los descriptores lanzaría EBADF.
    const cerrar = (resultado) => {
      if (cerrado) return;
      cerrado = true;
      clearTimeout(temporizador);
      clearTimeout(ultimatum);
      clearInterval(sondeo);
      closeSync(out);
      closeSync(err);
      listo({ vencido, sinAvance, ...resultado });
    };
    const hijo = spawn(comando, [...previos, ...args], {
      cwd,
      env,
      stdio: ['ignore', out, err],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    const cortar = () => {
      clearTimeout(temporizador);
      clearInterval(sondeo);
      matar(hijo.pid);
      ultimatum = setTimeout(() => cerrar({ sinCerrar: hijo.pid }), esperaTrasMatar);
    };
    if (limiteMs) {
      temporizador = setTimeout(() => {
        vencido = true;
        cortar();
      }, limiteMs);
    }
    if (vigilar) {
      sondeo = setInterval(() => {
        if (!vigilar()) return;
        sinAvance = true;
        cortar();
      }, sondeoMs);
    }
    hijo.on('error', (e) => cerrar({ fallo: e.message }));
    hijo.on('exit', (codigo) => cerrar({ codigo }));
  });
}

// --- Archivos del espacio de trabajo ---

const IGNORADAS = new Set(['.git', 'node_modules', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next']);
const TOPE_ARCHIVOS = 20000;
// Lo que el script escribe junto al encargo: no son cambios de agy.
const PROPIOS = ['agy-salida.json', 'agy-errores.txt', 'respuesta.md', 'respuesta-final.md', 'respuesta.json', 'historial.jsonl', 'resumen.json', 'lote-errores.txt', 'agy-permisos.json', 'progreso.json', 'cambios.patch'];
// Lo que escribe el orquestador para agy. Editarlo mientras agy trabaja (p. ej., reforzar el encargo de varias
// tareas en paralelo) daba un falso edito_en_lectura.
const ENTRADAS = ['encargo.md', 'correccion.md'];

// Recorre una carpeta sin entrar en IGNORADAS. `visitar` devuelve false en una carpeta para no entrar en ella.
// Devuelve false si se pasó del tope de archivos.
function recorrer(base, visitar, tope = TOPE_ARCHIVOS) {
  const pendientes = [''];
  let archivos = 0;
  while (pendientes.length) {
    const rel = pendientes.pop();
    let entradas;
    try {
      entradas = readdirSync(join(base, rel), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entradas) {
      const ruta = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!IGNORADAS.has(e.name) && visitar(ruta, e) !== false) pendientes.push(ruta);
      } else if (e.isFile()) {
        if (++archivos > tope) return false;
        visitar(ruta, e);
      }
    }
  }
  return true;
}

// agy lee cualquier archivo del espacio de trabajo aunque el encargo lo prohíba (leyó un .dev.vars el 12/10).
const SECRETO =
  /^(?:\.env(?:\..+)?|\.dev\.vars(?:\..+)?|.+\.(?:key|pem|p12|pfx|token|jks|keystore)|credenciales.*|credentials.*|client_secret.*\.json|service[-_]?account.*\.json|\.netrc|\.pgpass|id_(?:rsa|dsa|ecdsa|ed25519))$/i;
const CARPETA_SECRETA = /^(?:secrets|secretos)$/i;
const EJEMPLO = /\.(?:example|sample|template|ejemplo)$/i;

// Devuelve los secretos hallados y si la búsqueda recorrió todo (se detiene en TOPE_ARCHIVOS por carpeta).
export function buscarSecretos(carpetas, cwd, tope = TOPE_ARCHIVOS) {
  const hallados = new Set();
  let completa = true;
  for (const carpeta of carpetas) {
    const entera = recorrer(carpeta, (ruta, e) => {
      const relativa = () => relative(cwd, join(carpeta, ruta)).replace(/\\/g, '/');
      if (e.isDirectory()) {
        if (!CARPETA_SECRETA.test(e.name)) return true;
        hallados.add(relativa() + '/');
        return false;
      }
      if (SECRETO.test(e.name) && !EJEMPLO.test(e.name)) hallados.add(relativa());
    }, tope);
    if (!entera) completa = false;
  }
  return { secretos: [...hallados].sort(), completa };
}

const dentroDe = (base, ruta) => {
  const rel = relative(base, ruta);
  return !rel.startsWith('..') && !isAbsolute(rel);
};

// Fecha de modificación de cada archivo, para saber qué tocó agy. En el --cwd: con git, los archivos con cambios
// y los ignorados (CLAUDE.md, .env); sin git, todo el árbol hasta un tope (si lo supera, no se sabe). Además,
// el árbol de cada carpeta extra (la del encargo y las de --add-dir) que quede fuera: agy también escribe ahí.
function fotoArchivos(cwd, extras = [], sinGit = false) {
  const principal = (sinGit ? null : fotoGit(cwd)) ?? fotoArbol(cwd);
  if (!principal) return null;
  const fotos = [principal];
  for (const dir of extras) {
    if (fotos.some((f) => dentroDe(f.base, dir))) continue;
    const foto = fotoArbol(dir);
    if (foto) fotos.push(foto);
  }
  return fotos;
}

function fotoArbol(cwd) {
  const mapa = new Map();
  const completo = recorrer(cwd, (ruta, e) => {
    if (!e.isFile()) return;
    try {
      mapa.set(ruta, statSync(join(cwd, ruta)).mtimeMs);
    } catch {}
  });
  return completo ? { base: cwd, git: false, mapa } : null;
}

function fotoGit(cwd) {
  const raiz = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd, encoding: 'utf8' });
  if (raiz.status !== 0) return null;
  const base = resolve(raiz.stdout.trim());
  const git = (...args) => spawnSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: base, encoding: 'utf8' });
  // ls-files no lee el contenido de los archivos: no ejecuta filtros (que agy pudo definir) ni entra en submódulos.
  // Los versionados y los nuevos con su fecha; los que no cambiaron tienen la misma antes y después.
  const estado = git('ls-files', '--cached', '--others', '--exclude-standard');
  if (estado.status !== 0) return null;
  const rutas = estado.stdout.split('\n').filter(Boolean);
  // Las carpetas ignoradas enteras (node_modules/) salen con «/» final y se omiten.
  const ignorados = git('ls-files', '--others', '--ignored', '--exclude-standard', '--directory');
  if (ignorados.status === 0) rutas.push(...ignorados.stdout.split('\n').filter((l) => l && !l.endsWith('/')));
  const mapa = new Map();
  for (const ruta of rutas.map((r) => r.replace(/^"|"$/g, ''))) {
    let fecha = -1;
    try {
      fecha = statSync(join(base, ruta)).mtimeMs;
    } catch {}
    mapa.set(ruta, fecha);
  }
  return { base, git: true, mapa };
}

// Rutas relativas a la base del --cwd; las de carpetas extra salen como «../encargo/resultado.md».
function archivosTocados(antes, despues, excluir) {
  if (!antes || !despues || antes.length !== despues.length) return null;
  const clave = (ruta) => (process.platform === 'win32' ? resolve(ruta).toLowerCase() : resolve(ruta));
  const excluidos = new Set(excluir.map(clave));
  // Otra carpeta de encargo dentro del espacio de trabajo (una ejecución anterior o una en paralelo): sus archivos
  // los escribe el script o el orquestador, no agy (falso edito_en_lectura del 19/10).
  // En un lote, resumen.json aparece antes que agy-salida.json: también cuenta la carpeta que tiene encargo.md.
  const deOtroEncargo = (absoluta) =>
    [...PROPIOS, ...ENTRADAS].includes(basename(absoluta)) &&
    ['agy-salida.json', 'encargo.md'].some((n) => existsSync(join(dirname(absoluta), n)));
  const tocados = [];
  antes.forEach((a, i) => {
    const d = despues[i];
    for (const r of new Set([...a.mapa.keys(), ...d.mapa.keys()])) {
      const absoluta = join(a.base, r);
      if (excluidos.has(clave(absoluta)) || a.mapa.get(r) === d.mapa.get(r) || deOtroEncargo(absoluta)) continue;
      tocados.push(relative(antes[0].base, absoluta).replace(/\\/g, '/'));
    }
  });
  // Con el --cwd dentro de la carpeta del encargo (una copia de trabajo), las dos fotos ven el mismo archivo (05/11).
  return [...new Set(tocados)].sort();
}

// Flash, al editar un archivo CRLF, a veces escribe \r\r\n (Inti, 2026-11-01: el diff marcó 1088 líneas).
// Solo texto (sin NUL) y archivos razonables: un binario puede tener esos bytes a propósito.
function corregirCrlfDoble(base, tocados) {
  const corregidos = [];
  for (const r of tocados ?? []) {
    const ruta = join(base, r);
    try {
      if (statSync(ruta).size > 5 * 1024 * 1024) continue;
      const datos = readFileSync(ruta);
      if (datos.includes(0)) continue;
      const texto = datos.toString('latin1');
      if (!texto.includes('\r\r\n')) continue;
      writeFileSync(ruta, Buffer.from(texto.replace(/\r+\n/g, '\r\n'), 'latin1'));
      corregidos.push(r);
    } catch {}
  }
  return corregidos;
}

// --- Salida ---

// agy enlaza los archivos como [nombre](file:///C:/ruta/absoluta#L2): se reemplazan por la ruta relativa,
// y el texto del enlace se conserva cuando no es el nombre del archivo (p. ej., una función).
export function limpiarEnlaces(texto, cwd) {
  return texto.replace(/\[([^\]]*)\]\(file:\/\/\/?([^)\s]+)\)/g, (_, nombre, ruta) => {
    const [archivo, ancla = ''] = decodeURIComponent(ruta).split('#');
    let absoluta = archivo;
    if (process.platform !== 'win32' && !absoluta.startsWith('/')) absoluta = '/' + absoluta;
    const rel = relative(cwd, absoluta);
    const corta = (rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : absoluta).replace(/\\/g, '/');
    const enlace = '`' + corta + (ancla ? `#${ancla}` : '') + '`';
    const texto = nombre.replace(/`/g, '').trim();
    return !texto || texto === basename(absoluta) || texto === corta ? enlace : `${texto} (${enlace})`;
  });
}

function leerJson(archivo) {
  let texto;
  try {
    texto = readFileSync(archivo, 'utf8').trim();
  } catch {
    return null;
  }
  for (const candidato of [texto, texto.split('\n').filter(Boolean).at(-1)]) {
    try {
      if (candidato) return JSON.parse(candidato);
    } catch {}
  }
  return null;
}

// Con --esquema, agy no siempre llena structured_output: a veces el JSON viene en la respuesta, solo, en un bloque
// de código o entre texto (visto en tesis-salud). Devuelve el último objeto JSON válido, o undefined.
export function extraerJson(texto) {
  const candidatos = [texto.trim(), ...[...texto.matchAll(/```(?:json)?\s*\n([\s\S]*?)```/g)].map((m) => m[1]).reverse()];
  // Entre texto: desde cada «{», empezando por el último, hasta la última «}». Así una llave suelta antes del
  // JSON («el campo {id}») o un borrador anterior no lo arruinan.
  const fin = texto.lastIndexOf('}');
  for (let i = texto.lastIndexOf('{', fin); i !== -1; i = i ? texto.lastIndexOf('{', i - 1) : -1) {
    candidatos.push(texto.slice(i, fin + 1));
  }
  for (const c of candidatos) {
    try {
      const valor = JSON.parse(c);
      if (valor && typeof valor === 'object') return valor;
    } catch {}
  }
  return undefined;
}

// Un esquema relativo se busca primero junto al encargo; si no está ahí, respecto al directorio actual.
export function rutaEsquema(esquema, carpeta) {
  if (isAbsolute(esquema)) return esquema;
  const propio = join(carpeta, esquema);
  return existsSync(propio) ? propio : resolve(esquema);
}

function imprimir(resumen, formato) {
  if (formato === 'json') {
    process.stdout.write(JSON.stringify(resumen, null, 2) + '\n');
    return;
  }
  const lineas = [`estado: ${resumen.estado}`];
  if (resumen.lista) lineas.push(`lista: ${resumen.lista}`);
  for (const [grupo, modelos] of Object.entries(resumen.grupos ?? {})) lineas.push(`${grupo}: ${modelos.join(', ')}`);
  for (const [g, familias] of Object.entries(resumen.gamas ?? {})) lineas.push(`gama ${g}: ${familias.join(', ')}`);
  for (const [f, texto] of Object.entries(resumen.familias ?? {})) lineas.push(`${f}: ${texto}`);
  if (resumen.proximas?.length) lineas.push(`próximos cambios: ${resumen.proximas.join('; ')}`);
  if (resumen.lineas) lineas.push(...resumen.lineas);
  if (resumen.alias) {
    lineas.push('alias:');
    for (const [alias, slug] of Object.entries(resumen.alias)) lineas.push(`  ${alias} → ${slug}`);
  }
  if (resumen.comando) lineas.push(`comando: ${resumen.comando}`);
  if (resumen.modelo) {
    const origen = [resumen.pedido && `pedido: ${resumen.pedido}`, resumen.nota].filter(Boolean).join('; ');
    lineas.push(`modelo: ${resumen.modelo}${origen ? ` (${origen})` : ''}`);
  }
  if (resumen.intentos?.length > 1) lineas.push(`intentos: ${resumen.intentos.map((i) => `${i.modelo} (${i.estado})`).join(' → ')}`);
  if (resumen.segundos !== undefined) {
    // duration_seconds es tiempo activo del modelo: el 25/10 dio 617 s en una corrida de 20 min de reloj.
    const agy = resumen.segundos_agy !== undefined && resumen.segundos_agy !== resumen.segundos ? ` (agy: ${resumen.segundos_agy} s activos)` : '';
    lineas.push(`tiempo: ${duracion(resumen.segundos)} de reloj${agy} · tokens de agy: ${resumen.tokens ?? '?'}`);
  }
  if (resumen.cuota || resumen.costo_usd !== undefined) {
    const costo =
      resumen.costo_usd !== undefined ? `costo ${resumen.costo_acumulado ? 'de toda la conversación ' : ''}≈ USD ${resumen.costo_usd.toFixed(2)}` : '';
    lineas.push(resumen.cuota ? `${lineaCuota(resumen.cuota)}${costo ? ` · ${costo}` : ''}` : `${costo} (sin % real de cuota: abre Antigravity para verlo)`);
  }
  if (resumen.revisar?.length) lineas.push(`revisar skill (díselo al usuario): ${resumen.revisar.join('; ')}`);
  if (resumen.tabla) lineas.push(...resumen.tabla);
  if (resumen.conversacion) lineas.push(`conversación: ${resumen.conversacion}`);
  if (resumen.archivos !== undefined) {
    const lista = resumen.archivos === null ? 'no se sabe (proyecto sin git y demasiado grande)' : resumen.archivos.join(', ') || 'ninguno';
    lineas.push(`archivos tocados: ${lista}${resumen.sin_git ? ' (sin git: incluye cambios de cualquier proceso)' : ''}`);
  }
  if (resumen.parche) lineas.push(`parche: ${resumen.parche} · ${resumen.parche_resumen} (worktree: ${resumen.worktree}; aplícalo con git apply --3way y luego --limpiar <carpeta>)`);
  if (resumen.carpetas) lineas.push(...resumen.carpetas.map((c) => `  ${c.carpeta} · ${c.tamano} · ${c.fecha}`));
  if (resumen.sin_proyecto) lineas.push('sin proyecto anotado (no se borran):', ...resumen.sin_proyecto.map((c) => `  ${c.carpeta} · ${c.tamano} · ${c.fecha}`));
  if (resumen.en_curso) lineas.push('siguen corriendo (no se borran):', ...resumen.en_curso.map((c) => `  ${c}`));
  if (resumen.parche_error) lineas.push(`parche: ${resumen.parche_error}`);
  if (resumen.borradas) lineas.push(`borradas: ${resumen.borradas.length}`, ...resumen.borradas.map((c) => `  ${c}`));
  if (resumen.saltos_corregidos?.length) lineas.push(`saltos de línea corregidos (\\r\\r\\n → \\r\\n): ${resumen.saltos_corregidos.join(', ')}`);
  if (resumen.accesos) lineas.push(`accesos dados: ${resumen.accesos.join(', ')}`);
  if (resumen.comandos?.length) {
    lineas.push(`comandos de agy: ${resumen.comandos.map((c) => c.comando + (c.fuera_del_sandbox ? ' (pidió salir del sandbox)' : '')).join(' | ')}`);
  }
  if (resumen.permisos_pedidos?.length) {
    lineas.push('permisos que pide agy:', ...resumen.permisos_pedidos.map((p) => `  - ${p}`));
  }
  if (resumen.fallos_log?.length) lineas.push(`reintentos internos de agy: ${resumen.fallos_log.join(' | ')}`);
  if (resumen.generados?.length) lineas.push(`generados por agy fuera del proyecto: ${resumen.generados.join(', ')}`);
  if (resumen.respuesta_json) lineas.push(`json: ${resumen.respuesta_json}`);
  if (resumen.respuesta_final) lineas.push(`respuesta final tras el corte: ${resumen.respuesta_final}`);
  if (resumen.denegado?.length) lineas.push(`denegado: ${resumen.denegado.join(', ')}`);
  if (resumen.secretos?.length) lineas.push(`secretos: ${resumen.secretos.join(', ')}`);
  if (resumen.disponibles?.length) lineas.push(`disponibles: ${resumen.disponibles.join(', ')}`);
  if (resumen.detalle) lineas.push(`detalle: ${resumen.detalle}`);
  for (const aviso of resumen.avisos ?? []) lineas.push(`aviso: ${aviso}`);
  if (resumen.respuesta !== undefined) lineas.push(`respuesta (completa en ${resumen.respuesta_completa}):`, resumen.respuesta);
  process.stdout.write(lineas.join('\n') + '\n');
}

const duracion = (s) => (s < 120 ? `${s} s` : `${Math.round(s / 60)} min`);

function entero(nombre, valor, minimo = 1) {
  const n = Number(valor);
  if (!Number.isInteger(n) || n < minimo) throw new Error(`--${nombre} debe ser un entero ${minimo ? 'positivo' : 'de 0 en adelante'}, no «${valor}»`);
  return n;
}

const LARGO_MAXIMO_CWD = 258;

function rutaReal(ruta) {
  try {
    return realpathSync.native(ruta);
  } catch {
    return resolve(ruta);
  }
}

// --- Registro central de incidencias ---
// Los fallos de agy quedaban repartidos en los CLAUDE.md de cada proyecto y algunos se perdían. El script anota
// solo cada ejecución que no termina en ok, y el orquestador agrega lecciones con --anotar; --incidencias las
// resume para mejorar la skill. Nunca guarda el encargo ni la respuesta: pueden tener datos del usuario.

export const VERSION = '0.10.0';
// Para el protocolo de actualización (--revisar): fecha de esta versión, versión de agy con la que se probó y la
// lista de `agy models` que conocía. Lo que se salga de esto es motivo para revisar la skill.
export const FECHA_VERSION = '2026-12-21';
export const AGY_PROBADA = '1.6.1';
// agy 1.6.1, 21/12/2026 (Flash, Argon y GPT-OSS ya se retiraron).
export const MODELOS_CONOCIDOS = [
  'gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-4-neon-medium', 'gemini-4-neon-low',
  'gemini-4-carbon-medium', 'gemini-4-carbon-high', 'gemini-4-carbon-low',
  'gemini-helium-high', 'gemini-helium-xhigh', 'gemini-helium-medium', 'gemini-helium-low',
  'gemini-pro-orchestrator-neon', 'gemini-pro-orchestrator',
  'gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-low',
  'claude-opus-5-5-low', 'claude-opus-5-5-medium', 'claude-opus-5-5-high',
  'claude-sonnet-5-5-low', 'claude-sonnet-5-5-medium', 'claude-sonnet-5-5-high',
];
const DIAS_SIN_REVISAR = 30;

const diasEntre = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 864e5);

// Motivos para revisar la skill, sin gastar tokens. Va en cada resumen y en --revisar.
export function motivosRevision({ modelos, etiquetas, versionAgy, dia = hoy() }) {
  const motivos = [];
  if (modelos) {
    const nuevos = modelos.filter((m) => !MODELOS_CONOCIDOS.includes(m));
    const quitados = MODELOS_CONOCIDOS.filter((m) => !modelos.includes(m) && !retirado(m, dia));
    if (nuevos.length) motivos.push(`modelos nuevos en agy: ${nuevos.join(', ')}`);
    if (quitados.length) motivos.push(`modelos que ya no están en agy: ${quitados.join(', ')}`);
    const sinPrecio = modelos.filter((m) => /^gemini-/.test(m) && !precio(m, dia));
    if (sinPrecio.length) motivos.push(`modelos Gemini sin precio en PRECIOS: ${sinPrecio.join(', ')}`);
  }
  const anunciados = Object.entries(etiquetas ?? {}).filter(([slug, e]) => e.retiro && !Object.keys(RETIROS).some((p) => slug === p || slug.startsWith(p)));
  if (anunciados.length) motivos.push(`Google anunció retiros que la skill no tiene en RETIROS: ${anunciados.map(([s, e]) => `${s} (${e.retiro})`).join(', ')}`);
  if (versionAgy) {
    const menor = (v) => v.split('.').slice(0, 2).join('.');
    if (menor(versionAgy) !== menor(AGY_PROBADA)) motivos.push(`agy ${versionAgy}: la skill se probó con ${AGY_PROBADA}`);
  }
  if (diasEntre(FECHA_VERSION, dia) > DIAS_SIN_REVISAR) motivos.push(`${diasEntre(FECHA_VERSION, dia)} días sin una versión nueva de la skill`);
  return motivos;
}

// Una línea por ejecución, solo con metadatos (sin encargo ni respuesta): el gasto real de cada modelo y tarea.
const archivoConsumo = () => join(carpetaDatos(), 'consumo.jsonl');
function registrarConsumo(entrada) {
  try {
    mkdirSync(carpetaDatos(), { recursive: true });
    appendFileSync(archivoConsumo(), JSON.stringify({ fecha: fechaLocal(Date.now()), ms: Date.now(), version: VERSION, ...entrada }) + '\n');
  } catch {}
}

const leerJsonl = (archivo) => {
  try {
    return readFileSync(archivo, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .flatMap((l) => {
        try {
          return [JSON.parse(l)];
        } catch {
          return [];
        }
      });
  } catch {
    return [];
  }
};

const hora = (iso) => {
  if (!iso) return '?';
  const d = new Date(iso);
  const dos = (n) => String(n).padStart(2, '0');
  const mismoDia = d.toDateString() === new Date().toDateString();
  return `${mismoDia ? '' : `${dos(d.getDate())}/${dos(d.getMonth() + 1)} `}${dos(d.getHours())}:${dos(d.getMinutes())}`;
};
const pct = (n) => (n === undefined ? '?' : `${n < 1 ? n.toFixed(2) : n.toFixed(1)} %`);

export function lineaCuota(c) {
  if (!c) return null;
  const v = (k, nombre) =>
    c[k] && `${nombre} ${pct(c[k].usado)}${c[k].gasto !== undefined ? ` (+${pct(c[k].gasto)})` : ''}${c[k].reinicio ? `, reinicia ${hora(c[k].reinicio)}` : ''}`;
  return [`${c.grupo ?? 'cuota'}:`, [v('5h', '5 h'), v('semana', 'semana')].filter(Boolean).join(' · ')].join(' ');
}

// Modo de delegación sugerido según el margen de Gemini y la presión de contexto o cuota en Claude.
export function modoSugerido({ contexto, claude5h, gemini5h } = {}) {
  // Sin margen en Gemini, delegar más agotaría agy: Claude vuelve a tomar el control.
  if (gemini5h >= 80) return 'control';
  // Contexto o cuota de 5 h de Claude casi llenos: delegar más para ahorrar tokens propios.
  if (contexto >= 75 || claude5h >= 80) return 'ahorro';
  // Contexto pasado de la mitad: equilibrar el trabajo entre Claude y agy.
  if (contexto >= 50) return 'equilibrio';
  // Con margen amplio, Claude mantiene el control directo.
  return 'control';
}

const TOPE_TRANSCRIPT_CLAUDE = 4 * 1024 * 1024;

// Tokens de contexto de la última sesión de Claude Code en este proyecto, o null si no hay transcripción.
// shortcut: con dos sesiones en el mismo proyecto lee la más reciente.
export function contextoDeClaude(cwd) {
  if (!cwd) return null;
  const base = process.env.DELEGAR_CLAUDE_PROYECTOS || join(homedir(), '.claude', 'projects');
  const buscado = rutaReal(cwd).replace(/[\\/]+$/, '').replace(/[^A-Za-z0-9]/g, '-').toLowerCase();
  let carpeta;
  try {
    const nombre = readdirSync(base, { withFileTypes: true }).find((e) => e.isDirectory() && e.name.toLowerCase() === buscado)?.name;
    if (!nombre) return null;
    carpeta = join(base, nombre);
  } catch {
    return null;
  }
  let archivos;
  try {
    archivos = readdirSync(carpeta)
      .filter((n) => n.endsWith('.jsonl'))
      .flatMap((n) => {
        try {
          const ruta = join(carpeta, n);
          return [{ ruta, mtimeMs: statSync(ruta).mtimeMs }];
        } catch {
          return [];
        }
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
  } catch {
    return null;
  }
  if (!archivos.length) return null;
  const elegido = archivos[0];
  let texto;
  let fd;
  try {
    const tam = statSync(elegido.ruta).size;
    const inicio = Math.max(0, tam - TOPE_TRANSCRIPT_CLAUDE);
    const largo = tam - inicio;
    if (!largo) return null;
    const buf = Buffer.allocUnsafe(largo);
    fd = openSync(elegido.ruta, 'r');
    const leidos = readSync(fd, buf, 0, largo, inicio);
    texto = buf.subarray(0, leidos).toString('utf8');
    // Al cortar a mitad de archivo la primera línea queda truncada: se descarta.
    if (inicio > 0) {
      const salto = texto.indexOf('\n');
      if (salto !== -1) texto = texto.slice(salto + 1);
    }
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  const lineas = texto.split(/\r?\n/);
  for (let i = lineas.length - 1; i >= 0; i--) {
    const l = lineas[i].trim();
    if (!l) continue;
    let paso;
    try {
      paso = JSON.parse(l);
    } catch {
      continue;
    }
    const u = paso?.message?.usage;
    // Los pasos de un subagente (sidechain) o sin tokens no son el contexto de la sesión.
    if (!u || typeof u !== 'object' || paso.isSidechain) continue;
    const tokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    // La transcripción no dice el tamaño de la ventana. Pasar de 200 mil sin compactar delata la de 1 M.
    // shortcut: una sesión de 1 M con menos de 200 mil se mide contra 200 mil; DELEGAR_CONTEXTO_MAX la fija.
    const maximo = Number(process.env.DELEGAR_CONTEXTO_MAX) || (tokens > 200000 ? 1000000 : 200000);
    return { tokens, maximo, pct: (tokens / maximo) * 100, fecha: elegido.mtimeMs };
  }
  return null;
}

// Uso de Claude Code, si la statusline lo guarda (extras/statusline-uso.mjs del repo).
function leerUsoClaude() {
  const archivo = process.env.DELEGAR_USO_CLAUDE || join(homedir(), '.claude', 'uso-claude.json');
  try {
    return JSON.parse(readFileSync(archivo, 'utf8'));
  } catch {
    return null;
  }
}

export async function informeCuota(cwd) {
  const lineas = [];
  let cuota = await leerCuota();
  let vieja = '';
  if (!cuota) {
    try {
      cuota = JSON.parse(readFileSync(join(carpetaDatos(), 'cuota.json'), 'utf8'));
      vieja = ` (lectura del ${fechaLocal(cuota.fecha)}: abre Antigravity para el % de ahora)`;
    } catch {
      lineas.push('Antigravity: sin dato real (abre la app o el IDE de Antigravity, que levantan el hub local).');
    }
  }
  for (const g of cuota?.grupos ?? []) lineas.push(lineaCuota({ grupo: g.grupo, ...g.ventanas }) + vieja);
  const ahora = Date.now();
  const consumo = leerJsonl(archivoConsumo());
  for (const [nombre, horas] of [['últimas 5 h', 5], ['últimos 7 días', 168]]) {
    const filas = consumo.filter((c) => c.ms && ahora - c.ms <= horas * 3600e3);
    if (!filas.length) continue;
    const porModelo = {};
    // tokens y usd de una conversación continuada son acumulados: solo cuenta la última línea de cada una.
    const ultima = new Map(filas.filter((f) => f.conversacion).map((f) => [f.conversacion, f]));
    for (const f of filas) {
      const m = (porModelo[f.modelo] ??= { veces: 0, tokens: 0, usd: 0, semana: 0 });
      m.veces++;
      m.semana += f.gasto_semana ?? 0;
      if (f.conversacion && ultima.get(f.conversacion) !== f) continue;
      m.tokens += f.tokens ?? 0;
      m.usd += f.usd ?? 0;
    }
    lineas.push(
      `delegaciones de las ${nombre}: ` +
        Object.entries(porModelo)
          .map(([m, x]) => `${m} ×${x.veces}, ${Math.round(x.tokens / 1000)} mil tokens, ≈ USD ${x.usd.toFixed(2)}${x.semana ? `, ${pct(x.semana)} de la semana` : ''}`)
          .join(' | '),
    );
  }
  const sesion = contextoDeClaude(cwd);
  if (sesion) {
    lineas.push(
      `Claude Code (esta sesión): contexto ${Math.round(sesion.tokens / 1000)} mil tokens (${Math.round(sesion.pct)} % de ${sesion.maximo >= 1e6 ? `${sesion.maximo / 1e6} M` : `${Math.round(sesion.maximo / 1000)} mil`})`,
    );
  }
  const claude = leerUsoClaude();
  if (claude) {
    const edad = Math.round((ahora - (claude.fecha ?? 0)) / 60000);
    const v = (x, n) => x && `${n} ${pct(x.usado)}${x.reinicio ? `, reinicia ${hora(x.reinicio)}` : ''}`;
    lineas.push(
      `Claude Code (hace ${edad} min): ` +
        [claude.contexto !== undefined && `contexto ${pct(claude.contexto)}`, v(claude['5h'], '5 h'), v(claude.semana, 'semana')].filter(Boolean).join(' · '),
    );
  }
  // Una lectura vieja de cuota.json pudo reiniciarse ya: no decide el modo.
  const gemini5h = vieja ? undefined : cuota?.grupos?.find((g) => /gemini/i.test(g.grupo))?.ventanas?.['5h']?.usado;
  const modo = modoSugerido({
    contexto: sesion?.pct ?? claude?.contexto,
    claude5h: claude?.['5h']?.usado,
    gemini5h,
  });
  lineas.push(`modo sugerido: ${modo}`);
  return { lineas, modo };
}

function archivoIncidencias() {
  return process.env.DELEGAR_AGY_INCIDENCIAS || join(homedir(), '.delegar-antigravity', 'incidencias.jsonl');
}

function registrarIncidencia(entrada) {
  const archivo = archivoIncidencias();
  try {
    mkdirSync(dirname(archivo), { recursive: true });
    appendFileSync(archivo, JSON.stringify({ fecha: fechaLocal(Date.now()), version: VERSION, ...entrada }) + '\n');
  } catch {}
}

export function leerIncidencias(archivo = archivoIncidencias()) {
  let texto;
  try {
    texto = readFileSync(archivo, 'utf8');
  } catch {
    return [];
  }
  return texto
    .split(/\r?\n/)
    .filter(Boolean)
    .flatMap((l) => {
      try {
        return [JSON.parse(l)];
      } catch {
        return [];
      }
    });
}

const contar = (valores) => {
  const cuenta = {};
  for (const v of valores) cuenta[v] = (cuenta[v] ?? 0) + 1;
  return Object.entries(cuenta).sort((a, b) => b[1] - a[1]);
};

// Resumen en markdown para revisar qué falla y qué se aprendió.
export function resumirIncidencias(entradas, archivo) {
  const incidencias = entradas.filter((e) => e.tipo === 'incidencia');
  const lecciones = entradas.filter((e) => e.tipo === 'leccion');
  if (!entradas.length) return `Sin incidencias registradas en ${archivo}.`;
  const lineas = [`## Incidencias de agy (${archivo})`, ''];
  const fechas = entradas.map((e) => e.fecha).filter(Boolean).sort();
  lineas.push(`${incidencias.length} incidencias y ${lecciones.length} lecciones, del ${fechas[0]} al ${fechas.at(-1)}.`, '');
  const tabla = (titulo, filas) => {
    if (!filas.length) return;
    lineas.push(`| ${titulo} | Veces |`, '|---|---|', ...filas.map(([k, n]) => `| ${k} | ${n} |`), '');
  };
  tabla('Estado', contar(incidencias.flatMap((i) => (i.intentos ?? [{ estado: i.estado }]).map((t) => t.estado).filter((e) => e !== 'ok'))));
  tabla('Modelo', contar(incidencias.map((i) => i.modelo).filter(Boolean)));
  tabla('Acción denegada', contar(incidencias.flatMap((i) => i.denegado ?? [])));
  tabla('Versión', contar(incidencias.map((i) => i.version).filter(Boolean)));
  if (incidencias.length) {
    lineas.push('### Últimas incidencias', '');
    for (const i of incidencias.slice(-10)) {
      const error = i.stderr ? ` · stderr: ${i.stderr.split('\n')[0].slice(0, 160)}` : '';
      lineas.push(`- ${i.fecha} · ${i.proyecto ?? '?'} · ${i.estado} · ${i.modelo ?? '?'}${error}`);
    }
    lineas.push('');
  }
  if (lecciones.length) {
    lineas.push('### Lecciones', '');
    for (const l of lecciones) lineas.push(`- ${l.fecha} · ${l.proyecto ?? '?'}: ${l.texto}`);
  }
  return lineas.join('\n').trim();
}

// --- Programa ---

async function listarModelos(bin, o) {
  const lista = await obtenerModelos(bin, { refrescar: o['refrescar-modelos'] });
  const resumen = { estado: lista.modelos ? 'modelos' : 'error', avisos: lista.aviso ? [lista.aviso] : undefined };
  if (lista.modelos) {
    resumen.lista = `${lista.origen}, ${fechaLocal(lista.fecha)}`;
    resumen.grupos = agruparModelos(lista.modelos);
    const gemini = lista.modelos.map(parsearModelo).filter((p) => p?.proveedor === 'gemini');
    resumen.gamas = {};
    for (const p of gemini) {
      const familias = (resumen.gamas[gama(p.familia)] ??= []);
      if (!familias.includes(p.familia)) familias.push(p.familia);
    }
    // Los alias de gama primero; luego los de cada familia Gemini presente, aunque sea nueva.
    const deFamilias = gemini.map((p) => `${p.familia}-${p.nivel}`);
    resumen.alias = {};
    for (const alias of [...new Set([...ALIAS_FIJOS, ...deFamilias])]) {
      const r = resolverModelo(alias, lista.modelos);
      resumen.alias[alias] = r.slug && r.disponible !== false ? `${r.slug}${r.nota ? ` (${r.nota})` : ''}` : 'no disponible';
    }
    // Precio de hoy y rol según Google, una línea por familia: para elegir por costo y no solo por nombre.
    // La referencia es el modelo por defecto del día (Helium desde el 21/12), sea cual sea.
    const slugBase = resolverModelo(MODELO_POR_DEFECTO, lista.modelos).slug;
    const base = slugBase && precio(slugBase);
    const nombreBase = slugBase && familiaDePrecio(slugBase).replace(/^./, (c) => c.toUpperCase());
    resumen.familias = {};
    for (const slug of lista.modelos.filter((m) => familiaDePrecio(m))) {
      const familia = /orchestrator/.test(slug) ? slug : familiaDePrecio(slug);
      if (resumen.familias[familia]) continue;
      const p = precio(slug);
      const e = lista.etiquetas?.[slug];
      resumen.familias[familia] = [
        nivelGama(slug)?.gama,
        p ? `USD ${p.entrada}/${p.salida} por millón${base ? ` (${(p.entrada / base.entrada).toFixed(1)}× ${nombreBase})` : ''}` : 'sin precio',
        retiro(slug) && `se retira el ${retiro(slug)}`,
        e?.descripcion && `«${e.descripcion}»`,
      ]
        .filter(Boolean)
        .join(' · ');
    }
    if (lista.retirados) resumen.avisos = [...(resumen.avisos ?? []), `retirados a la fecha (no se usan): ${lista.retirados.join(', ')}`];
    const proximas = fechasProximas(30);
    if (proximas.length) resumen.proximas = proximas;
  }
  imprimir(resumen, o.formato);
  return CODIGOS[resumen.estado] ?? 1;
}

// Carpeta nueva y única para un encargo. En la evaluación de la 0.4.0, dos sesiones en paralelo eligieron el mismo
// nombre (fecha y tema) y una pisó el encargo de la otra; otra reutilizó una carpeta vieja aunque la skill lo
// prohibía. mkdirSync sin recursive falla si ya existe: así ninguna carpeta se comparte.
export function carpetaNueva(tema, base = process.env.DELEGAR_AGY_CARPETAS || join(tmpdir(), 'delegar-antigravity')) {
  const limpio = tema.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'encargo';
  const d = new Date();
  const dos = (n) => String(n).padStart(2, '0');
  const nombre = `${d.getFullYear()}${dos(d.getMonth() + 1)}${dos(d.getDate())}-${dos(d.getHours())}${dos(d.getMinutes())}-${limpio}`;
  mkdirSync(base, { recursive: true });
  for (let i = 1; ; i++) {
    const ruta = join(base, i === 1 ? nombre : `${nombre}-${i}`);
    try {
      mkdirSync(ruta);
      return ruta;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
}

// --- Worktree (modo implementador) y limpieza ---
// Con --worktree, agy edita en una copia git de HEAD dentro de la carpeta del encargo: no toca el proyecto, no ve los
// .env ni los archivos ignorados (no se copian) y varios encargos en paralelo no chocan. El orquestador recibe un
// parche, lo revisa y lo aplica. Antes, cada proyecto armaba el worktree y apartaba los secretos a mano.
const git = (cwd, args, opciones = {}) =>
  spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024, ...opciones });
const carpetaWorktree = (carpeta) => join(carpeta, 'repo');
const raizCarpetas = () => process.env.DELEGAR_AGY_CARPETAS || join(tmpdir(), 'delegar-antigravity');
// Carpetas de la raíz que no son encargos: la caché de modelos y la calibración de costos.
const NO_ENCARGOS = new Set(['calibracion']);

// Crea (o reutiliza, al continuar una conversación) el worktree. Devuelve { worktree, raiz, aviso } o { error }.
export function prepararWorktree(cwd, carpeta) {
  const raiz = git(cwd, ['rev-parse', '--show-toplevel']);
  if (raiz.status !== 0) return { error: `--worktree necesita un proyecto con git, y ${cwd} no lo es. Haz git init y un commit, o delega sin --worktree.` };
  const proyecto = rutaReal(raiz.stdout.trim());
  const worktree = carpetaWorktree(carpeta);
  if (!existsSync(join(worktree, '.git'))) {
    const r = git(proyecto, ['worktree', 'add', '--detach', worktree, 'HEAD']);
    if (r.status !== 0) return { error: `no se pudo crear el worktree: ${(r.stderr || r.stdout).trim().slice(0, 300)}` };
  }
  const admin = adminDesdeProyecto(proyecto, rutaReal(worktree));
  if (!admin) return { error: `${worktree} no es un worktree de ${proyecto}: usa una carpeta de encargo nueva (--carpeta).` };
  // Los cambios sin confirmar del usuario no están en HEAD: agy no los ve y el parche no los trae.
  const sucio = git(proyecto, ['status', '--porcelain', '--untracked-files=no']).stdout.trim();
  return {
    worktree: rutaReal(worktree),
    admin,
    proyecto,
    // Si --cwd era una subcarpeta del proyecto, agy trabaja en la misma subcarpeta del worktree.
    cwd: join(rutaReal(worktree), relative(proyecto, cwd)),
    aviso: sucio ? 'el proyecto tiene cambios sin confirmar: agy trabajó sobre HEAD, sin ellos; al aplicar el parche usa git apply --3way.' : undefined,
  };
}

// La carpeta administrativa del worktree según el .git del proyecto, que agy no alcanza; nunca según el archivo .git
// del worktree: agy puede reescribirlo para que apunte a un repo suyo con core.fsmonitor, y el git del script lo
// ejecutaría fuera del sandbox con el acceso del usuario (revisión de seguridad, 16/12; reproducido en las pruebas).
function adminDesdeProyecto(proyecto, worktree) {
  const comun = git(proyecto, ['rev-parse', '--path-format=absolute', '--git-common-dir']).stdout.trim();
  const dir = join(comun, 'worktrees');
  let nombres;
  try {
    nombres = readdirSync(dir);
  } catch {
    return null;
  }
  for (const n of nombres) {
    try {
      const destino = readFileSync(join(dir, n, 'gitdir'), 'utf8').trim();
      if (relative(rutaReal(dirname(resolve(destino))), worktree) === '') return join(dir, n);
    } catch {}
  }
  return null;
}

// Después de agy, todo git del script usa la carpeta administrativa real y no ejecuta core.fsmonitor (tampoco en el
// modo normal, donde agy puede tocar .git/config del proyecto). Las variables valen para este proceso y sus hijos.
function blindarGit(worktree, huella) {
  Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'false' });
  if (worktree) Object.assign(process.env, { GIT_DIR: worktree.admin, GIT_WORK_TREE: worktree.worktree });
  else if (huella?.gitDir && huella.raiz) Object.assign(process.env, { GIT_DIR: huella.gitDir, GIT_WORK_TREE: huella.raiz });
  if (worktree && adminDeWorktree(worktree.worktree) !== worktree.admin) {
    return 'agy cambió el archivo .git del worktree: el script lo ignoró y usó el registro del proyecto. Revisa el parche con cuidado y no corras git dentro del worktree.';
  }
}

// Lo que agy (que edita en cualquier modo) puede dejar en el .git del proyecto para que el git del orquestador, después,
// ejecute un comando suyo fuera del sandbox: configuración (filtros, include.path, core.hooksPath, core.fsmonitor),
// commondir (que lleva a git a otro .git), atributos y hooks, en cualquier nivel (worktrees/<n>/, modules/<sub>/).
// También un .git nuevo entre el --cwd y la raíz del repo, que git encontraría antes que el real. Se lee antes de
// lanzar agy y, al terminar, se compara y se repone sin ejecutar git (pendiente de la 0.9.0; revisión de Neon, 16/12).
// shortcut: no vigila el archivo .git dentro de cada submódulo ni lo que esté fuera de .git (un core.hooksPath o un
// include.path que el usuario ya tenía hacia el árbol): eso sale en «archivos tocados» como cualquier código de agy.
const esVigilado = (rel) => /(^|[\\/])(config|config\.worktree|commondir|attributes)$/.test(rel) || /(^|[\\/])hooks[\\/]/.test(rel);
const SIN_RECORRER = new Set(['objects', 'refs', 'logs', 'lfs', 'rr-cache']);
function vigiladosEn(dir) {
  const salida = [];
  const visitar = (rel) => {
    let entradas;
    try {
      entradas = readdirSync(join(dir, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entradas) {
      const r = rel ? join(rel, e.name) : e.name;
      if (e.isDirectory()) {
        if (!SIN_RECORRER.has(e.name)) visitar(r);
      } else if (e.isSymbolicLink() || esVigilado(r)) salida.push(r);
    }
  };
  visitar('');
  return salida;
}
// Un archivo (con su contenido y su modo), una carpeta o nada. Sin seguir enlaces.
function leerEntrada(ruta) {
  try {
    const st = lstatSync(ruta);
    if (st.isDirectory()) return { carpeta: true };
    return { datos: st.isSymbolicLink() ? Buffer.from(`enlace a ${readlinkSync(ruta)}`) : readFileSync(ruta), modo: st.mode };
  } catch {
    return null;
  }
}
function sinEnlaces(base, ruta) {
  const rel = relative(base, dirname(ruta));
  if (rel.startsWith('..') || isAbsolute(rel)) return false;
  let actual = base;
  for (const parte of rel ? rel.split(/[\\/]/) : []) {
    actual = join(actual, parte);
    try {
      const st = lstatSync(actual);
      if (st.isSymbolicLink() || !st.isDirectory()) return false;
    } catch {
      return true; // no existe: se crea como carpeta real
    }
  }
  return true;
}
const igual = (a, b) => (!a && !b) || (a && b && (a.carpeta ? b.carpeta : !b.carpeta && a.datos.equals(b.datos)));
// Las carpetas desde el --cwd hasta la raíz del repo (o solo el --cwd, sin git): en cada una, git buscaría un .git.
function carpetasHastaRaiz(cwd, raiz) {
  const salida = [resolve(cwd)];
  while (raiz && dentroDe(raiz, salida.at(-1)) && relative(raiz, salida.at(-1)) !== '') salida.push(dirname(salida.at(-1)));
  return salida;
}
export function huellaGit(cwd) {
  const r = git(cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir', '--git-dir', '--show-toplevel']);
  const [comun, gitDir, raiz] = r.status === 0 ? r.stdout.trim().split('\n') : [];
  const archivos = new Map(comun ? vigiladosEn(comun).map((n) => [n, leerEntrada(join(comun, n))]) : []);
  const puntos = new Map(carpetasHastaRaiz(cwd, raiz).map((c) => [join(c, '.git'), leerEntrada(join(c, '.git'))]));
  return { comun, gitDir, raiz, archivos, puntos };
}
// El worktree enlazado al que pertenece una ruta vigilada (worktrees/<n>/…), o null.
const worktreeDe = (rel) => rel.match(/^worktrees[\\/]([^\\/]+)[\\/]/)?.[1] ?? null;
// Los worktrees de otros encargos que nacieron o se quitaron mientras agy trabajaba (gym-coach-bot, 18–19/12: el script
// tomó su commondir por una alteración, lo borró y dejó cojo al otro encargo). No son de agy: es el ciclo de vida de un
// worktree. Uno nuevo cuenta solo si trae lo mismo que crea git worktree add (commondir «../..» y nada más vigilado).
// Lo que cambie dentro de un worktree que ya existía, y el propio, se sigue reponiendo. El git del script usa su propio
// admin (blindarGit), así que nunca lee el de otro worktree.
function worktreesAjenos(huella, ahora) {
  const propio = huella.gitDir && worktreeDe(relative(huella.comun, huella.gitDir) + '/');
  const antes = new Set([...huella.archivos.keys()].map(worktreeDe).filter(Boolean));
  const despues = new Map();
  for (const n of ahora) {
    const w = worktreeDe(n);
    if (w) despues.set(w, [...(despues.get(w) ?? []), n]);
  }
  const ajenos = new Set();
  for (const w of antes) if (!despues.has(w) && w !== propio) ajenos.add(w);
  for (const [w, archivos] of despues) {
    if (antes.has(w) || w === propio) continue;
    const comun = archivos.length === 1 && /[\\/]commondir$/.test(archivos[0]) && leerEntrada(join(huella.comun, archivos[0]));
    if (comun?.datos && comun.datos.toString('utf8').trim() === '../..') ajenos.add(w);
  }
  return ajenos;
}
// Repone lo que agy cambió y deja su versión en <carpeta>/git-de-agy/ para revisarla. Cada archivo va por separado:
// uno que no se puede reponer no impide reponer los demás, y queda en «fallidos».
export function restaurarGit(huella, carpeta) {
  const cambiados = [];
  const fallidos = [];
  const copia = join(carpeta, 'git-de-agy');
  const reponer = (ruta, antes, ahora, nombre, destino, base) => {
    if (igual(antes, ahora)) return;
    cambiados.push(nombre);
    try {
      if (!sinEnlaces(base, ruta)) throw new Error('hay un enlace en el camino');
      if (ahora) {
        mkdirSync(dirname(destino), { recursive: true });
        if (ahora.carpeta) renameSync(ruta, destino);
        else writeFileSync(destino, ahora.datos);
      }
      if (antes?.carpeta) {
        if (!lstatSync(ruta).isDirectory()) throw new Error('era una carpeta');
        return;
      }
      rmSync(ruta, { recursive: true, force: true });
      if (antes) {
        mkdirSync(dirname(ruta), { recursive: true });
        writeFileSync(ruta, antes.datos, { mode: antes.modo });
      }
    } catch {
      fallidos.push(nombre);
    }
  };
  if (huella.comun) {
    const profundidad = (n) => n.split(/[\\/]/).length;
    const ahora = vigiladosEn(huella.comun);
    const otros = worktreesAjenos(huella, ahora);
    const nombres = [...new Set([...huella.archivos.keys(), ...ahora])]
      .filter((n) => !otros.has(worktreeDe(n)))
      .sort((a, b) => profundidad(a) - profundidad(b));
    for (const n of nombres) {
      const ruta = join(huella.comun, n);
      reponer(ruta, huella.archivos.get(n) ?? null, leerEntrada(ruta), `.git/${n.replace(/\\/g, '/')}`, join(copia, n), dirname(huella.comun));
    }
  }
  let i = 0;
  for (const [ruta, antes] of huella.puntos) {
    reponer(ruta, antes, leerEntrada(ruta), relative(huella.raiz ?? dirname(ruta), ruta).replace(/\\/g, '/') || '.git', join(copia, `punto-${++i}`, '.git'), huella.raiz ?? dirname(ruta));
  }
  return { cambiados, fallidos };
}

// Diff del worktree contra HEAD, con los archivos nuevos (add -N) y binarios. Lo aplica el orquestador.
// Sin la configuración del usuario que cambie el formato (diff externo, sin prefijos) y en bytes: un archivo que no
// es UTF-8 se corrompería al decodificarlo. El resumen sale de --numstat, que no depende del idioma de git.
const DIFF_LIMPIO = ['-c', 'diff.noprefix=false', '-c', 'diff.mnemonicPrefix=false', '-c', 'color.diff=never', 'diff', '--no-ext-diff', '--no-textconv', 'HEAD'];
export function generarParche(worktree, carpeta) {
  git(worktree, ['add', '-A', '-N']);
  const archivo = join(carpeta, 'cambios.patch');
  const diff = git(worktree, [...DIFF_LIMPIO, '--binary'], { encoding: 'buffer' });
  if (diff.status !== 0 || diff.error) {
    return { parche_error: `git diff falló en el worktree: ${String(diff.error?.message ?? diff.stderr).trim().slice(0, 200)}. Revisa los cambios en ${worktree}.` };
  }
  writeFileSync(archivo, diff.stdout);
  const filas = git(worktree, [...DIFF_LIMPIO, '--numstat']).stdout.trim().split('\n').filter(Boolean);
  const suma = (i) => filas.reduce((s, f) => s + (Number(f.split('\t')[i]) || 0), 0);
  return {
    parche: archivo,
    parche_resumen: filas.length ? `${filas.length} archivo${filas.length === 1 ? '' : 's'}, +${suma(0)} −${suma(1)}` : 'sin cambios',
  };
}

// El directorio administrativo (…/.git/worktrees/<nombre>) si `repo` es un worktree enlazado, o null. Un repositorio
// normal tiene una carpeta .git, no un archivo: nunca se borra (Neon, 16/12: --limpiar sobre un repo real lo borraba).
function adminDeWorktree(repo) {
  try {
    if (!statSync(join(repo, '.git')).isFile()) return null;
    const destino = readFileSync(join(repo, '.git'), 'utf8').match(/^gitdir:\s*(.+?)\s*$/m)?.[1];
    return destino && /[\\/]worktrees[\\/][^\\/]+$/.test(destino) ? resolve(repo, destino) : null;
  } catch {
    return null;
  }
}

// Quita el worktree de una carpeta de encargo (y de sus subcarpetas, si es un lote) y poda su registro en el .git
// del proyecto. rmSync no sigue enlaces ni uniones (thoth, 25/11: un borrado que las sigue vació un node_modules
// real); git worktree remove no se usa porque no está claro que no las siga en Windows. Devuelve cuántos quitó.
export function quitarWorktrees(carpeta) {
  const candidatos = [carpeta];
  try {
    for (const e of readdirSync(carpeta, { withFileTypes: true })) if (e.isDirectory() && e.name !== 'repo') candidatos.push(join(carpeta, e.name));
  } catch {}
  let quitados = 0;
  for (const c of candidatos) {
    const worktree = carpetaWorktree(c);
    const admin = adminDeWorktree(worktree);
    if (!admin) continue;
    rmSync(worktree, { recursive: true, force: true, maxRetries: 3 });
    spawnSync('git', ['-c', 'core.fsmonitor=false', '--git-dir', dirname(dirname(admin)), 'worktree', 'prune'], { windowsHide: true });
    quitados++;
  }
  return quitados;
}

function tamanoDe(ruta) {
  let total = 0;
  try {
    const s = statSync(ruta);
    if (!s.isDirectory()) return s.size;
  } catch {
    return 0;
  }
  const pendientes = [ruta];
  while (pendientes.length) {
    const dir = pendientes.pop();
    let entradas;
    try {
      entradas = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entradas) {
      const r = join(dir, e.name);
      if (e.isDirectory()) pendientes.push(r);
      else if (e.isFile()) {
        try {
          total += statSync(r).size;
        } catch {}
      }
    }
  }
  return total;
}
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

// El proyecto de una carpeta de encargo, según su progreso.json (o el de sus subcarpetas, si es un lote).
function proyectoDe(carpeta) {
  const leer = (c) => {
    try {
      return JSON.parse(readFileSync(join(c, 'progreso.json'), 'utf8')).cwd;
    } catch {
      return undefined;
    }
  };
  const propio = leer(carpeta);
  if (propio) return propio;
  try {
    for (const e of readdirSync(carpeta, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const hijo = leer(join(carpeta, e.name));
      if (hijo) return hijo;
    }
  } catch {}
  return undefined;
}

export function carpetasDeEncargo(base = raizCarpetas()) {
  let entradas;
  try {
    entradas = readdirSync(base, { withFileTypes: true });
  } catch {
    return [];
  }
  return entradas
    .filter((e) => e.isDirectory() && !NO_ENCARGOS.has(e.name))
    .flatMap((e) => {
      const carpeta = join(base, e.name);
      try {
        return [{ carpeta, proyecto: proyectoDe(carpeta), fecha: statSync(carpeta).mtimeMs, corriendo: corriendo(carpeta) }];
      } catch {
        return [];
      }
    });
}

// Un encargo que sigue corriendo (o un lote con alguno corriendo) no se borra: Neon, 16/12.
function corriendo(carpeta) {
  const vivoEn = (c) => {
    try {
      const p = JSON.parse(readFileSync(join(c, 'progreso.json'), 'utf8'));
      return p.estado === 'trabajando' && vivo(p.pid);
    } catch {
      return false;
    }
  };
  if (vivoEn(carpeta)) return true;
  try {
    return readdirSync(carpeta, { withFileTypes: true }).some((e) => e.isDirectory() && vivoEn(join(carpeta, e.name)));
  } catch {
    return false;
  }
}

// Otros encargos vivos sobre el mismo proyecto, fuera de la carpeta (o el lote) de este (gym-coach-bot, 19/12: varios
// --worktree lanzados por separado a la vez). No se impide: se avisa para que la próxima vez vayan en un --lote.
function enCursoSobre(proyecto, carpeta) {
  const ruta = rutaReal(proyecto);
  const propia = rutaReal(carpeta);
  return carpetasDeEncargo()
    .filter((c) => c.corriendo && c.proyecto && !dentroDe(rutaReal(c.carpeta), propia))
    .filter((c) => dentroDe(ruta, rutaReal(c.proyecto)) || dentroDe(rutaReal(c.proyecto), ruta))
    .map((c) => c.carpeta);
}

// --limpiar-proyecto: lista las carpetas de encargo de un proyecto y solo con --si las borra (decisión de Mack,
// 2026-12-16: al cerrar, con confirmación). Nunca toca las de otros proyectos, las que no dicen de qué proyecto
// son, modelos.json ni calibracion/.
export function limpiarProyecto(proyecto, si) {
  const ruta = rutaReal(proyecto);
  const todas = carpetasDeEncargo();
  const delProyecto = todas.filter((c) => c.proyecto && dentroDe(ruta, rutaReal(c.proyecto)));
  const propias = delProyecto.filter((c) => !c.corriendo);
  const enCurso = delProyecto.filter((c) => c.corriendo).map((c) => c.carpeta);
  const ficha = (c) => ({ carpeta: c.carpeta, tamano: mb(tamanoDe(c.carpeta)), fecha: fechaLocal(c.fecha) });
  const sinProyecto = todas.filter((c) => !c.proyecto).map(ficha);
  if (!si) {
    return {
      estado: propias.length ? 'por_limpiar' : 'limpio',
      carpetas: propias.map(ficha),
      sin_proyecto: sinProyecto.length ? sinProyecto : undefined,
      en_curso: enCurso.length ? enCurso : undefined,
      detalle: propias.length
        ? `${propias.length} carpetas de encargo de este proyecto. Muéstraselas al usuario y, si acepta, repite con --si para borrarlas (quita también sus worktrees).`
        : 'ninguna carpeta de encargo de este proyecto.',
    };
  }
  let worktrees = 0;
  for (const c of propias) {
    worktrees += quitarWorktrees(c.carpeta);
    rmSync(c.carpeta, { recursive: true, force: true, maxRetries: 3 });
  }
  return { estado: 'limpio', borradas: propias.map((c) => c.carpeta), worktrees_quitados: worktrees || undefined, en_curso: enCurso.length ? enCurso : undefined, sin_proyecto: sinProyecto.length ? sinProyecto : undefined };
}

// --mantenimiento: lo que agy acumula sin límite (brain/ pesaba 419 MB con 897 conversaciones el 16/12). Solo lo de
// más de 30 días y los hub_*.json de procesos cerrados; nunca settings.json, config/ ni plugins.
const DIAS_MANTENIMIENTO = 30;
export function mantenimiento(si, ahora = Date.now()) {
  const limite = ahora - DIAS_MANTENIMIENTO * 864e5;
  // Ante la duda se conserva: una fecha ilegible no cuenta como vieja (salvo una transcripción que no existe).
  const fecha = (ruta, siFalta = Infinity) => {
    try {
      return statSync(ruta).mtimeMs;
    } catch (e) {
      return e.code === 'ENOENT' ? siFalta : Infinity;
    }
  };
  const listar = (dir) => {
    try {
      return readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }
  };
  const brain = join(carpetaAgy(), 'brain');
  const viejas = listar(brain)
    .filter((e) => e.isDirectory())
    .map((e) => join(brain, e.name))
    // La carpeta cambia de fecha solo al crear entradas: cuenta también su transcripción, que crece en cada paso.
    .filter((d) => Math.max(fecha(d), fecha(join(d, '.system_generated', 'logs', 'transcript.jsonl'), 0)) < limite);
  const log = join(carpetaAgy(), 'log');
  const logs = listar(log)
    .filter((e) => e.isFile() && /^cli-.*\.log$/.test(e.name))
    .map((e) => join(log, e.name))
    .filter((f) => fecha(f) < limite);
  const hubs = listar(carpetaHub())
    .filter((e) => e.isFile() && /^hub_\d+\.json$/.test(e.name))
    .map((e) => join(carpetaHub(), e.name))
    .filter((f) => {
      try {
        return !vivo(JSON.parse(readFileSync(f, 'utf8')).pid);
      } catch {
        // Ilegible: quizá Antigravity lo está escribiendo al arrancar.
        return false;
      }
    });
  const pesoBrain = viejas.reduce((s, d) => s + tamanoDe(d), 0);
  const pesoLogs = logs.reduce((s, f) => s + tamanoDe(f), 0);
  const lineas = [
    `brain: ${viejas.length} conversaciones de más de ${DIAS_MANTENIMIENTO} días (${mb(pesoBrain)})`,
    `log: ${logs.length} archivos de más de ${DIAS_MANTENIMIENTO} días (${mb(pesoLogs)})`,
    `daemon: ${hubs.length} hub_*.json de procesos cerrados`,
  ];
  const total = viejas.length + logs.length + hubs.length;
  if (!si) {
    return {
      estado: total ? 'por_limpiar' : 'limpio',
      lineas,
      detalle: total
        ? 'Muéstraselo al usuario y, si acepta, repite con --si. No toca las conversaciones recientes, settings.json, config/ ni los plugins.'
        : 'nada que borrar.',
    };
  }
  for (const d of viejas) rmSync(d, { recursive: true, force: true, maxRetries: 3 });
  for (const f of [...logs, ...hubs]) rmSync(f, { force: true });
  return { estado: 'limpio', lineas: lineas.map((l) => `borrado: ${l}`) };
}

// Avisos de limpieza para --revisar: carpetas de encargo viejas, worktrees sin quitar y un brain/ que pasa de 1 GB.
export function avisosDeLimpieza(ahora = Date.now()) {
  const avisos = [];
  const carpetas = carpetasDeEncargo();
  const viejas = carpetas.filter((c) => c.fecha < ahora - 14 * 864e5);
  if (viejas.length) avisos.push(`limpieza: ${viejas.length} carpetas de encargo de más de 14 días en ${raizCarpetas()} (--limpiar-proyecto <ruta> por proyecto, con el sí del usuario)`);
  const conWorktree = carpetas.filter((c) => {
    if (existsSync(join(carpetaWorktree(c.carpeta), '.git'))) return true;
    try {
      return readdirSync(c.carpeta, { withFileTypes: true }).some((e) => e.isDirectory() && existsSync(join(c.carpeta, e.name, 'repo', '.git')));
    } catch {
      return false;
    }
  });
  if (conWorktree.length) avisos.push(`limpieza: worktrees sin limpiar: ${conWorktree.length} (--limpiar <carpeta> tras aplicar el parche)`);
  const brain = tamanoDe(join(carpetaAgy(), 'brain'));
  if (brain > 1024 ** 3) avisos.push(`limpieza: brain/ de agy ocupa ${mb(brain)} (--mantenimiento, con el sí del usuario)`);
  return avisos;
}

// Varios encargos independientes con una sola llamada del orquestador: cada subcarpeta con encargo.md se ejecuta
// como un proceso hijo de este script (con todas sus protecciones), hasta 5 a la vez, y solo vuelve una tabla.
const PARALELO_MAXIMO = 5;

async function correrLote(o, cwdComun) {
  const raiz = rutaReal(o.lote);
  const paralelo = entero('paralelo', o.paralelo);
  if (paralelo > PARALELO_MAXIMO) throw new Error(`--paralelo admite hasta ${PARALELO_MAXIMO} encargos a la vez (lo probado sin agotar la cuota)`);
  let carpetas;
  try {
    carpetas = readdirSync(raiz, { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(join(raiz, e.name, 'encargo.md')))
      .map((e) => join(raiz, e.name))
      .sort();
  } catch {
    throw new Error(`no existe --lote: ${raiz}`);
  }
  if (!carpetas.length) throw new Error(`--lote: ninguna subcarpeta de ${raiz} tiene encargo.md`);
  const comunes = ['--modelo', o.modelo, '--modo', o.modo, '--margen', o.margen, '--max-respuesta', o['max-respuesta'], '--formato', 'json'];
  if (o.timeout !== undefined) comunes.push('--timeout', o.timeout);
  if (o['sin-avance'] !== undefined) comunes.push('--sin-avance', o['sin-avance']);
  if (o.esfuerzo) comunes.push('--esfuerzo', o.esfuerzo);
  for (const flag of ['respaldo', 'permitir-secretos', 'seco', 'worktree']) if (o[flag]) comunes.push(`--${flag}`);
  if (o.acceso) comunes.push('--acceso', o.acceso);
  for (const c of o.terminal) comunes.push('--terminal', c);
  for (const d of o.web) comunes.push('--web', d);
  for (const dir of o['add-dir']) comunes.push('--add-dir', resolve(dir));
  // Una sola consulta de modelos antes de lanzar: así los hijos usan la caché en lugar de pedirla 5 veces.
  const bin = ubicarAgy();
  if (bin) await obtenerModelos(bin, { refrescar: o['refrescar-modelos'] });

  const uno = (carpeta) =>
    new Promise((listo) => {
      const args = [fileURLToPath(import.meta.url), '--encargo', join(carpeta, 'encargo.md'), '--cwd', cwdComun ? resolve(cwdComun) : carpeta, ...comunes];
      if (o.esquema) args.push('--esquema', rutaEsquema(o.esquema, carpeta));
      // Salida a archivos, como con agy: nada retiene una tubería.
      const salida = join(carpeta, 'resumen.json');
      const errores = join(carpeta, 'lote-errores.txt');
      const [out, err] = [openSync(salida, 'w'), openSync(errores, 'w')];
      const hijo = spawn(process.execPath, args, { stdio: ['ignore', out, err], windowsHide: true });
      let cerrado = false;
      // Node puede emitir «error» y luego «exit»: cerrar dos veces lanzaría EBADF y tumbaría el lote.
      const cerrar = (codigo) => {
        if (cerrado) return;
        cerrado = true;
        closeSync(out);
        closeSync(err);
        let resumen;
        try {
          resumen = JSON.parse(readFileSync(salida, 'utf8'));
          rmSync(errores, { force: true });
        } catch {
          resumen = { estado: 'error', detalle: readFileSync(errores, 'utf8').trim().slice(0, 300) || `código ${codigo}` };
        }
        listo({ carpeta: basename(carpeta), ...resumen });
      };
      hijo.once('error', () => cerrar(null));
      hijo.once('exit', cerrar);
    });

  // Un hijo que arranca tarde podría tomar como base lo que el agy de otro hijo dejó en .git: el padre toma la huella
  // antes de lanzar a todos y repone al final.
  const huellaLote = cwdComun && !o.worktree ? huellaGit(resolve(cwdComun)) : null;
  const resultados = new Array(carpetas.length);
  let siguiente = 0;
  const trabajador = async () => {
    while (siguiente < carpetas.length) {
      const i = siguiente++;
      resultados[i] = await uno(carpetas[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(paralelo, carpetas.length) }, trabajador));

  const alteradoLote = huellaLote ? restaurarGit(huellaLote, raiz) : { cambiados: [], fallidos: [] };
  const buenos = new Set(['ok', 'seco']);
  const tabla = ['| Encargo | Estado | Modelo | Tiempo |', '|---|---|---|---|'];
  for (const r of resultados) tabla.push(`| ${r.carpeta} | ${r.estado} | ${r.modelo ?? '?'} | ${r.segundos !== undefined ? duracion(r.segundos) : '?'} |`);
  const fallidos = resultados.filter((r) => !buenos.has(r.estado));
  const gitLote = alteradoLote.cambiados.length || resultados.some((r) => r.estado === 'git_alterado');
  const resumen = {
    estado: gitLote ? 'git_alterado' : fallidos.length ? 'lote_con_fallos' : 'ok',
    lote: raiz,
    encargos: resultados.map(({ carpeta, estado, modelo, segundos, detalle, respuesta_completa }) => ({ carpeta, estado, modelo, segundos, detalle, respuesta_completa })),
    tabla: o.formato === 'json' ? undefined : tabla,
    detalle: fallidos.length
      ? `${fallidos.length} de ${resultados.length} sin ok: ${fallidos.map((r) => `${r.carpeta} (${r.estado}: ${(r.detalle ?? '').slice(0, 120)})`).join('; ')}. El resumen completo de cada uno está en su resumen.json.`
      : `las respuestas están en <subcarpeta>/respuesta.md; el resumen de cada una, en su resumen.json.`,
  };
  if (alteradoLote.cambiados.length) {
    resumen.detalle = `agy modificó ${alteradoLote.cambiados.join(', ')} del repositorio común. ${alteradoLote.fallidos.length ? `NO SE PUDO REPONER ${alteradoLote.fallidos.join(', ')}: no corras git en el proyecto hasta revisarlo a mano.` : 'El script repuso lo que había antes del lote, sin correr git.'} La versión de agy está en ${join(raiz, 'git-de-agy')}. ${resumen.detalle}`;
  }
  imprimir(resumen, o.formato);
  return gitLote ? CODIGOS.git_alterado : fallidos.length ? 2 : 0;
}

async function principal() {
  const { values: o } = parseArgs({
    options: {
      encargo: { type: 'string' },
      modelo: { type: 'string', default: MODELO_POR_DEFECTO },
      modo: { type: 'string', default: 'lectura' },
      cwd: { type: 'string' },
      lote: { type: 'string' },
      carpeta: { type: 'string' },
      paralelo: { type: 'string', default: '5' },
      esfuerzo: { type: 'string' },
      timeout: { type: 'string' },
      'sin-avance': { type: 'string' },
      estado: { type: 'string' },
      margen: { type: 'string', default: '30' },
      conversacion: { type: 'string' },
      esquema: { type: 'string' },
      'add-dir': { type: 'string', multiple: true, default: [] },
      acceso: { type: 'string' },
      terminal: { type: 'string', multiple: true, default: [] },
      web: { type: 'string', multiple: true, default: [] },
      respaldo: { type: 'boolean', default: false },
      'permitir-secretos': { type: 'boolean', default: false },
      modelos: { type: 'boolean', default: false },
      'refrescar-modelos': { type: 'boolean', default: false },
      'max-respuesta': { type: 'string', default: '2000' },
      formato: { type: 'string', default: 'texto' },
      seco: { type: 'boolean', default: false },
      anotar: { type: 'string' },
      incidencias: { type: 'boolean', default: false },
      cuota: { type: 'boolean', default: false },
      revisar: { type: 'boolean', default: false },
      worktree: { type: 'boolean', default: false },
      limpiar: { type: 'string' },
      'limpiar-proyecto': { type: 'string' },
      mantenimiento: { type: 'boolean', default: false },
      si: { type: 'boolean', default: false },
    },
  });
  // En un lote, cada encargo trabaja en su subcarpeta salvo que se pida un --cwd común.
  const cwdComun = o.cwd;
  o.cwd ??= process.cwd();
  if (o.anotar !== undefined) {
    const texto = o.anotar.trim();
    if (!texto) throw new Error('--anotar necesita el texto de la lección');
    registrarIncidencia({ tipo: 'leccion', proyecto: basename(rutaReal(o.cwd)), texto: texto.slice(0, 1000) });
    imprimir({ estado: 'anotado', detalle: `lección guardada en ${archivoIncidencias()}` }, o.formato);
    return 0;
  }
  if (o.incidencias) {
    const entradas = leerIncidencias();
    if (o.formato === 'json') process.stdout.write(JSON.stringify(entradas, null, 2) + '\n');
    else process.stdout.write(resumirIncidencias(entradas, archivoIncidencias()) + '\n');
    return 0;
  }
  if (o.cuota) {
    const { lineas, modo } = await informeCuota(o.cwd);
    imprimir({ estado: 'cuota_actual', lineas, modo }, o.formato);
    return 0;
  }
  if (o.revisar) {
    const bin = ubicarAgy();
    const lista = bin ? await obtenerModelos(bin, { refrescar: true }) : { modelos: null };
    const version = bin && spawnSync(bin, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, windowsHide: true });
    const versionAgy = version?.stdout?.trim().match(/\d+\.\d+\.\d+/)?.[0];
    const motivos = motivosRevision({ modelos: lista.modelos, etiquetas: lista.etiquetas, versionAgy });
    const desde = leerIncidencias().filter((i) => i.tipo === 'incidencia' && i.fecha >= FECHA_VERSION);
    const porEstado = contar(desde.map((i) => i.estado));
    const lineas = [
      `skill ${VERSION} del ${FECHA_VERSION} (hace ${diasEntre(FECHA_VERSION, hoy())} días) · agy ${versionAgy ?? '?'} (probada: ${AGY_PROBADA})`,
      motivos.length ? `motivos para revisar: ${motivos.join('; ')}` : 'sin motivos automáticos para revisar',
      `incidencias desde esta versión: ${porEstado.length ? porEstado.map(([e, n]) => `${e} ×${n}`).join(', ') : 'ninguna'}${porEstado.some(([, n]) => n >= 3) ? ' (3 o más del mismo tipo: revisar)' : ''}`,
      ...fechasProximas(30).map((f) => `próximo: ${f}`),
      ...avisosDeLimpieza(),
      'siguiente paso: --incidencias para el detalle; luego corregir, probar, PR, etiqueta y reinstalar (CLAUDE.md del repo).',
    ];
    imprimir({ estado: 'revision', lineas, avisos: lista.aviso ? [lista.aviso] : undefined }, o.formato);
    return 0;
  }
  if (o.estado !== undefined) {
    const resumen = leerEstado(o.estado);
    imprimir(resumen, o.formato);
    return resumen.estado === 'sin_progreso' ? 1 : 0;
  }
  if (o.carpeta !== undefined) {
    const ruta = carpetaNueva(o.carpeta);
    if (o.formato === 'json') imprimir({ estado: 'carpeta', carpeta: ruta }, 'json');
    else process.stdout.write(ruta.replace(/\\/g, '/') + '\n');
    return 0;
  }
  if (o.limpiar !== undefined) {
    const carpeta = rutaReal(o.limpiar);
    if (!existsSync(carpeta)) throw new Error(`no existe la carpeta: ${carpeta}`);
    // Solo carpetas de encargo: un worktree legítimo del usuario llamado repo/ en otra ruta no se toca.
    if (!dentroDe(rutaReal(raizCarpetas()), carpeta)) throw new Error(`--limpiar solo actúa dentro de ${raizCarpetas()}: ${carpeta} no es una carpeta de encargo`);
    const quitados = quitarWorktrees(carpeta);
    imprimir({ estado: 'limpio', detalle: quitados ? `${quitados} worktree${quitados === 1 ? '' : 's'} quitado${quitados === 1 ? '' : 's'}; los cambios.patch se quedan en sus carpetas.` : 'la carpeta no tenía worktree.' }, o.formato);
    return 0;
  }
  if (o['limpiar-proyecto'] !== undefined) {
    imprimir(limpiarProyecto(o['limpiar-proyecto'], o.si), o.formato);
    return 0;
  }
  if (o.mantenimiento) {
    imprimir(mantenimiento(o.si), o.formato);
    return 0;
  }
  // Antes de nada: un acceso rechazado no debe lanzar ni un solo encargo.
  o.terminal = o.terminal.map((c) => c.trim().replace(/\s+/g, ' '));
  o.web = o.web.map((d) => d.trim().toLowerCase());
  const rechazos = [
    ...(o.acceso !== undefined && o.acceso !== 'sandbox' ? [`--acceso «${o.acceso}»: el único valor es sandbox`] : []),
    ...o.terminal.flatMap((c) => {
      const motivo = motivoRechazoComando(c);
      return motivo ? [`--terminal «${c}»: ${motivo}`] : [];
    }),
    ...o.web.filter((d) => !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/.test(d)).map((d) => `--web «${d}»: da un dominio concreto, sin comodines ni rutas`),
  ];
  if (rechazos.length) {
    imprimir({ estado: 'permiso_rechazado', detalle: `No se ejecutó nada. ${rechazos.join('; ')}.` }, o.formato);
    return CODIGOS.permiso_rechazado;
  }
  if (o.lote !== undefined) return correrLote(o, cwdComun);
  let encargo, cwd, timeoutPedido, plazoFijo, margen, maxRespuesta;
  if (!o.modelos) {
    if (!o.encargo) throw new Error('falta --encargo <archivo>');
    if (!existsSync(o.encargo)) throw new Error(`no existe el encargo: ${resolve(o.encargo)}`);
    if (!MODOS[o.modo]) throw new Error(`--modo debe ser lectura, plan o edicion, no «${o.modo}»`);
    if (!existsSync(o.cwd)) throw new Error(`no existe --cwd: ${resolve(o.cwd)}`);
    // Sin flag, los dos dependen del modelo de cada intento. 0 quita el tope o el plazo.
    if (o.timeout !== undefined) timeoutPedido = entero('timeout', o.timeout, 0);
    if (o['sin-avance'] !== undefined) plazoFijo = entero('sin-avance', o['sin-avance'], 0);
    margen = entero('margen', o.margen);
    maxRespuesta = entero('max-respuesta', o['max-respuesta']);
    encargo = rutaReal(o.encargo);
    cwd = rutaReal(o.cwd);
    // En Windows, CreateProcess no acepta un directorio de trabajo de 259 caracteres o más: spawn daría ENOENT
    // aunque agy exista (pasó con una carpeta del encargo dentro de un directorio temporal anidado).
    if (process.platform === 'win32' && cwd.length > LARGO_MAXIMO_CWD) {
      throw new Error(
        `--cwd tiene ${cwd.length} caracteres y Windows no ejecuta procesos en una carpeta de más de ${LARGO_MAXIMO_CWD}: usa una ruta más corta, como %TEMP%\\delegar-antigravity\\<tema>`,
      );
    }
  }

  const bin = ubicarAgy();
  if (!bin) {
    imprimir({ estado: 'sin_agy', detalle: 'No se encontró agy en el PATH ni en la carpeta de instalación. Instálalo o define AGY_BIN.' }, o.formato);
    return 1;
  }
  if (o.modelos) return listarModelos(bin, o);

  const carpeta = dirname(encargo);
  const error = (detalle) => {
    imprimir({ estado: 'error', detalle }, o.formato);
    return 1;
  };
  const esquema = o.esquema && rutaEsquema(o.esquema, carpeta);
  if (esquema && !existsSync(esquema)) return error(`no existe el esquema: ${esquema}`);
  // El proyecto real, aunque agy trabaje en un worktree: lo anota progreso.json para --limpiar-proyecto.
  const proyecto = cwd;
  let worktree, avisoGit;
  if (o.worktree) {
    // En lectura y plan también sirve: agy lee una copia de HEAD sin los secretos sin versionar (.env, .dev.vars), que
    // antes había que armar a mano con git archive (gym-coach-bot, 19/12). Sin parche: el worktree se quita al terminar.
    // Con --seco no se crea nada: el comando se muestra con el proyecto como carpeta de trabajo.
    if (!o.seco) {
      worktree = prepararWorktree(cwd, carpeta);
      if (worktree.error) return error(worktree.error);
      cwd = worktree.cwd;
      if (process.platform === 'win32' && cwd.length > LARGO_MAXIMO_CWD) return error(`el worktree queda en una ruta de ${cwd.length} caracteres y Windows no ejecuta procesos ahí: usa una carpeta de encargo más corta.`);
    }
  }
  const addDirs = o['add-dir'].map((d) => rutaReal(d));
  const conTerminal = o.acceso === 'sandbox' || o.terminal.length > 0;
  const ajustes = armarAjustes({ sandbox: o.acceso === 'sandbox', terminal: o.terminal, web: o.web, usuario: permisosDelUsuario() });
  const archivoPermisos = join(carpeta, 'agy-permisos.json');
  // Cada llamada da sus propios accesos: al continuar sin flags, no queda ninguno de la anterior.
  const accesoRetirado = Boolean(o.conversacion) && existsSync(archivoPermisos);
  rmSync(archivoPermisos, { force: true });
  if (ajustes) writeFileSync(archivoPermisos, JSON.stringify(ajustes, null, 2) + '\n');
  const accesos = ajustes
    ? [...(o.acceso === 'sandbox' ? ['sandbox'] : []), ...o.terminal.map((c) => `terminal: ${c}`), ...o.web.map((d) => `web: ${d}`)]
    : undefined;
  const opciones = {
    ajustes: ajustes ? archivoPermisos : undefined,
    conTerminal,
    terminal: o.terminal,
    accesoRetirado,
    encargo,
    modo: o.modo,
    esfuerzo: o.esfuerzo,
    conversacion: o.conversacion,
    esquema,
    addDirs,
    cwd,
  };

  // Antes de gastar nada: agy podría leer los secretos aunque el encargo lo prohíba.
  const { secretos, completa: busquedaCompleta } = buscarSecretos([...new Set([cwd, carpeta, ...addDirs])], cwd);
  const avisoBusqueda = busquedaCompleta
    ? null
    : `la búsqueda de secretos se detuvo en ${TOPE_ARCHIVOS} archivos por carpeta: puede haber secretos sin detectar; revisa tú el espacio de trabajo o delega desde una carpeta más pequeña`;
  if (secretos.length && !o['permitir-secretos'] && !o.seco) {
    imprimir(
      {
        estado: 'secretos',
        secretos,
        detalle:
          'agy puede leer cualquier archivo del espacio de trabajo aunque el encargo lo prohíba, y lo que lee sale a los servidores de Google. ' +
          (!o.worktree && git(cwd, ['rev-parse', '--show-toplevel']).status === 0
            ? 'Si los secretos no están versionados, repite con --worktree (también en lectura): agy trabaja en una copia de HEAD sin ellos. Si no, pregunta al usuario: si acepta, repite con --permitir-secretos; si no, hazlo tú.'
            : 'Pregunta al usuario: si acepta, repite con --permitir-secretos; si no, delega desde una carpeta sin esos archivos o hazlo tú.'),
      },
      o.formato,
    );
    return CODIGOS.secretos;
  }

  let lista = await obtenerModelos(bin, { refrescar: o['refrescar-modelos'] });
  let refrescada = lista.origen !== 'caché';
  const refrescar = async () => {
    if (refrescada) return;
    lista = await obtenerModelos(bin, { refrescar: true });
    refrescada = true;
  };
  let pedido = resolverModelo(o.modelo, lista.modelos);
  if (!pedido.slug || pedido.disponible === false) {
    await refrescar();
    pedido = resolverModelo(o.modelo, lista.modelos);
  }
  const otrosEncargos = o.seco ? [] : enCursoSobre(proyecto, carpeta);
  const avisoParalelo = otrosEncargos.length
    ? `otro encargo corre sobre este proyecto (${otrosEncargos.join(', ')}): para varios a la vez usa un solo --lote, sobre todo con --worktree.`
    : null;
  const avisos = () =>
    [lista.aviso, avisoBusqueda, secretos.length && 'el espacio de trabajo tiene secretos y se permitió delegar igual', worktree?.aviso, avisoGit, avisoParalelo].filter(Boolean);
  const sinModelo = (detalle) => {
    registrarIncidencia({ tipo: 'incidencia', proyecto: basename(proyecto), modo: o.modo, pedido: o.modelo, estado: 'modelo_invalido', detalle });
    imprimir({ estado: 'modelo_invalido', detalle, disponibles: lista.modelos ?? undefined, avisos: avisos() }, o.formato);
    return 1;
  };
  if (!pedido.slug) return sinModelo(`«${o.modelo}» no corresponde a ningún modelo de agy models. Elige uno de los disponibles.`);
  if (pedido.disponible === false && !o.respaldo) return sinModelo(`${pedido.slug} no está en agy models. Elige uno de los disponibles o usa --respaldo.`);
  const extra = { pedido: o.modelo !== pedido.slug ? o.modelo : undefined, nota: pedido.nota };

  if (o.seco) {
    const args = construirArgs({ ...opciones, modelo: pedido.slug, timeout: timeoutPedido ?? topeDeTiempo(pedido.slug) });
    const avisosSeco = [lista.aviso, avisoBusqueda].filter(Boolean);
    imprimir(
      {
        estado: 'seco',
        comando: [bin, ...args].map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' '),
        modelo: pedido.slug,
        ...extra,
        secretos: secretos.length ? secretos : undefined,
        avisos: avisosSeco.length ? avisosSeco : undefined,
      },
      o.formato,
    );
    return 0;
  }

  const extras = [carpeta, ...addDirs];
  const huella = huellaGit(cwd);
  const antes = fotoArchivos(cwd, extras);
  // Un comando autorizado con --terminal corre fuera del sandbox y podría darse permisos permanentes.
  const fechaAjustes = () => {
    try {
      return statSync(join(carpetaAgy(), 'settings.json')).mtimeMs;
    } catch {
      return null;
    }
  };
  const ajustesAntes = fechaAjustes();
  const intentos = [];
  const registros = [];
  const probados = new Set();
  let pendientes = [pedido.slug, ...(o.respaldo ? cadenaRespaldo(pedido.slug, lista.modelos) : [])];
  const reintentados = new Set();
  const inicioTotal = Date.now();
  const espera = Number(process.env.DELEGAR_AGY_ESPERA ?? 60) * 1000;
  let final;
  let vigilante;
  while (pendientes.length) {
    const modelo = pendientes.shift();
    probados.add(modelo);
    if (lista.modelos && !lista.modelos.includes(modelo)) {
      intentos.push({ modelo, estado: 'no_disponible' });
      continue;
    }
    const salida = join(carpeta, 'agy-salida.json');
    const errores = join(carpeta, 'agy-errores.txt');
    // El % real antes y después dice cuánta cuota gastó esta ejecución (con otras tareas en paralelo, también las suyas).
    const cuotaAntes = await leerCuota();
    const inicio = Date.now();
    const timeout = timeoutPedido ?? topeDeTiempo(modelo);
    vigilante = crearVigilante({ encargo, conversacion: opciones.conversacion, modelo, esfuerzo: o.esfuerzo, plazoFijo, tope: timeout, carpeta, inicioTotal, proyecto });
    const r = await ejecutar(bin, construirArgs({ ...opciones, modelo, timeout }), {
      cwd,
      salida,
      errores,
      // agy corta primero con --print-timeout y devuelve lo que tenga; el margen es por si no lo hace.
      limiteMs: timeout ? (timeout + margen) * 1000 : 0,
      env: entornoAgy(ajustes),
      vigilar: vigilante.sondear,
      sondeoMs: Number(process.env.DELEGAR_AGY_SONDEO ?? 30000),
    });
    const json = leerJson(salida);
    const stderr = readFileSync(errores, 'utf8');
    // Si se cortó el proceso no hay JSON: el id sale de lo que encontró el vigilante, para poder rescatarlo.
    vigilante.sondear();
    const idIntento = json?.conversation_id || vigilante.conversacion();
    const fallosLog = leerLogAgy({ desde: inicio, conversacion: idIntento });
    final = { modelo, json, inicio, fin: Date.now(), fallosLog, idIntento, ...clasificar({ json, stderr, fallosLog, ...r }) };
    final.cuota = gastoCuota(cuotaAntes, await leerCuota(), modelo);
    final.usd = costoUsd(modelo, json?.usage) ?? undefined;
    intentos.push({ modelo, estado: final.estado });
    registrarConsumo({
      proyecto: basename(proyecto),
      // Con --conversacion, tokens y usd son acumulados: --cuota cuenta una vez cada conversación (su último valor).
      conversacion: idIntento || undefined,
      modelo,
      estado: final.estado,
      segundos: Math.round((final.fin - inicio) / 1000),
      tokens: json?.usage?.total_tokens,
      usage: json?.usage,
      usd: final.usd,
      gasto_5h: final.cuota?.['5h']?.gasto,
      gasto_semana: final.cuota?.semana?.gasto,
    });
    registros.push({
      fecha: fechaLocal(inicio),
      modelo,
      estado: final.estado,
      segundos: Math.round((final.fin - inicio) / 1000),
      segundos_agy: json?.duration_seconds !== undefined ? Math.round(json.duration_seconds) : undefined,
      tokens: json?.usage?.total_tokens,
      conversacion: final.idIntento || undefined,
      denegado: final.denegado?.length ? final.denegado : undefined,
      fallos_log: fallosLog.length ? fallosLog : undefined,
      stderr: stderr.trim().slice(0, 500) || undefined,
    });
    if (!o.respaldo) break;
    if (final.estado === 'modelo_invalido') {
      // La caché listaba un modelo que agy ya no tiene: se refresca, se vuelve a resolver el alias (quizá ya hay
      // un reemplazo, como Argon en lugar de Pro) y se rehace la cadena.
      if (!refrescada) {
        await refrescar();
        const nuevo = resolverModelo(o.modelo, lista.modelos).slug ?? pedido.slug;
        pendientes = [nuevo, ...cadenaRespaldo(nuevo, lista.modelos)].filter((m, i, todos) => !probados.has(m) && todos.indexOf(m) === i);
      }
      continue;
    }
    // Un fallo pasajero se reintenta una vez con el mismo modelo tras una espera (lo que funcionó en los arneses
    // de transcriptor y clinical-logic-mentor); si se repite, sigue la cadena.
    if (final.estado === 'transitorio' && !reintentados.has(modelo)) {
      reintentados.add(modelo);
      pendientes.unshift(modelo);
      await new Promise((listo) => setTimeout(listo, espera));
      continue;
    }
    // Ante cuota no se cambia de modelo: todos los Gemini comparten una sola (24/11).
    if (!['modelo_mudo', 'transitorio'].includes(final.estado)) break;
  }
  if (!final) return sinModelo('Ningún modelo de la cadena de respaldo está en agy models.');
  avisoGit = blindarGit(worktree, huella);
  // Antes de cualquier git: si agy tocó el .git del proyecto, se repone el original.
  const gitAlterado = restaurarGit(huella, carpeta);

  const { json } = final;
  if (final.estado === 'cuota') {
    final.detalle +=
      ' Todos los Gemini comparten una sola cuota (5 h y semanal): cambiar de modelo Gemini no sirve. Espera al reinicio o hazlo tú; el uso de Claude o GPT dentro de agy va en otra cuota, solo si el usuario lo pide.';
  }
  const marcar = (estado, detalle) => {
    final.estado = estado;
    final.detalle = detalle;
    intentos.at(-1).estado = estado;
    registros.at(-1).estado = estado;
  };
  let estructurado = json?.structured_output;
  if (opciones.esquema && estructurado === undefined && final.estado === 'ok') {
    estructurado = extraerJson(json.response);
    if (estructurado === undefined) {
      marcar('incompleto', 'pediste --esquema y la respuesta no trae un JSON válido: continúa con --conversacion pidiendo «responde solo con el JSON, sin texto alrededor».');
    }
  }
  if (opciones.esquema && final.estado === 'ok' && estructurado && typeof estructurado === 'object') {
    let req;
    try {
      req = JSON.parse(readFileSync(opciones.esquema, 'utf8')).required;
    } catch {}
    if (Array.isArray(req)) {
      const faltan = req.filter((k) => !Object.hasOwn(estructurado, k));
      if (faltan.length) {
        marcar(
          'incompleto',
          `el JSON no trae las claves que pide el esquema: ${faltan.join(', ')}. Suele ser un resumen de su propio trabajo en vez del entregable: repite en --modo edicion pidiendo escribir resultado.json en la carpeta del encargo.`,
        );
      }
    }
  }
  // Sin git antes de agy, no se usa uno que agy haya creado.
  const despues = fotoArchivos(cwd, extras, !huella.comun);
  const excluir = [...PROPIOS, ...ENTRADAS].map((n) => join(carpeta, n)).concat(encargo);
  const archivos = archivosTocados(antes, despues, excluir)?.filter((a) => !/(^|\/)git-de-agy\//.test(a));
  let avisoAjenos;
  const idConversacion = final.idIntento || opciones.conversacion;
  const pasos = pasosDeAgy(idConversacion, final.inicio);
  if (o.modo !== 'edicion' && archivos?.length) {
    if (soloLeyo(pasos)) {
      avisoAjenos = `los archivos tocados cambiaron, pero agy no usó herramientas de escritura: los cambió otro proceso (tú, el usuario u otra tarea). Revisa el diff igual.`;
    } else {
      marcar('edito_en_lectura', 'agy modificó archivos aunque era una tarea de solo lectura: revisa el diff y revierte lo que no se pidió.');
    }
  }
  // En lectura y plan no se toca nada: edito_en_lectura ya avisa.
  const saltos = o.modo === 'edicion' && antes ? corregirCrlfDoble(antes[0].base, archivos) : [];
  const comandos = comandosDeAgy(idConversacion, final.inicio);
  registros.at(-1).comandos = comandos.length ? comandos : undefined;
  registros.at(-1).accesos = accesos;
  const permisosPedidos = extraerPermisos(json?.response ?? '');
  if (permisosPedidos.length && final.estado === 'ok' && o.modo !== 'plan') {
    marcar('pide_permiso', 'agy entregó lo que pudo y pide más acceso. Decide cada pedido: continúa con --conversacion y los --terminal o --web que apruebes, o responde en correccion.md por qué no.');
  }
  if (final.denegado?.includes('command') && comandos.length) {
    const ultimo = comandos.at(-1);
    final.detalle += ` Último comando pedido: «${ultimo.comando}»${ultimo.fuera_del_sandbox ? ', fuera del sandbox: reintentó así porque dentro falló; mira por qué falló antes de darle más acceso' : ''}.`;
  }
  const { rutas, inexistentes } = lecturasDenegadas(pasos);
  if ((final.denegado?.includes('read_file') || final.denegado?.includes('read_url')) && rutas.length) {
    final.detalle += ` Ruta denegada: ${rutas.join(', ')}.`;
    if (inexistentes > 0) {
      final.detalle += ` Antes buscó ${inexistentes} archivos que no existen: dile en el encargo cuáles existen y que no busque otros.`;
    }
  }
  // Va al final: tiene prioridad sobre cualquier otro estado.
  if (gitAlterado.cambiados.length) {
    marcar(
      'git_alterado',
      `agy modificó ${gitAlterado.cambiados.join(', ')} del repositorio: pudo intentar que git ejecutara un comando suyo fuera del sandbox. ${gitAlterado.fallidos.length ? `NO SE PUDO REPONER ${gitAlterado.fallidos.join(', ')}: no corras git en el proyecto hasta revisarlo a mano.` : 'El script repuso el original sin correr git.'} La versión de agy está en ${join(carpeta, 'git-de-agy')} (revísala, no la ejecutes). No uses su trabajo sin revisar el diff y avisa al usuario.`,
    );
  }
  // Una línea por ejecución: agy-salida.json y agy-errores.txt se sobrescriben en cada intento y en cada
  // continuación, y un fallo raro (cuota, cuelgue) no se repite a pedido.
  try {
    appendFileSync(join(carpeta, 'historial.jsonl'), registros.map((r) => JSON.stringify(r) + '\n').join(''));
  } catch {}
  // Al registro central va toda ejecución con algún intento fallido, aunque el respaldo haya terminado en ok
  // (así se captura el texto real de un error de cuota).
  // Pedir permiso no es un fallo: es el flujo normal.
  const fallido = registros.find((r) => !['ok', 'pide_permiso'].includes(r.estado));
  if (fallido) {
    registrarIncidencia({
      tipo: 'incidencia',
      proyecto: basename(proyecto),
      modo: o.modo,
      pedido: o.modelo,
      modelo: final.modelo,
      estado: final.estado,
      intentos: intentos.length > 1 ? intentos : undefined,
      segundos: registros.at(-1).segundos,
      segundos_agy: registros.at(-1).segundos_agy,
      tokens: registros.at(-1).tokens,
      denegado: fallido.denegado,
      // El detalle se recorta a 300 caracteres y el comando quedaba fuera (14/11: Set-Location a otra carpeta).
      comando_denegado: final.denegado?.includes('command') ? comandos.at(-1)?.comando : undefined,
      accesos,
      fallos_log: registros.flatMap((r) => r.fallos_log ?? []).slice(0, 5).join(' | ') || undefined,
      detalle: final.estado === 'ok' ? undefined : final.detalle?.slice(0, 300),
      stderr: fallido.stderr?.slice(0, 300),
    });
  }
  if (final.estado === 'modelo_invalido') await refrescar();
  const generados = generadosEnBrain(idConversacion, final.inicio);
  let parche = {};
  if (worktree && o.modo === 'edicion') parche = generarParche(worktree.worktree, carpeta);
  else if (worktree && !['edito_en_lectura', 'git_alterado'].includes(final.estado) && !avisoGit) {
    // En lectura no hay nada que aplicar. Se borra con el registro del proyecto, nunca con el .git del worktree (agy
    // puede reescribirlo); si agy editó o tocó git, el worktree queda como evidencia y se quita con --limpiar.
    rmSync(worktree.worktree, { recursive: true, force: true, maxRetries: 3 });
    const { GIT_WORK_TREE, ...entorno } = process.env;
    spawnSync('git', ['worktree', 'prune'], { windowsHide: true, env: { ...entorno, GIT_DIR: dirname(dirname(worktree.admin)) } });
    parche = { worktree_quitado: true };
  }
  if (ajustes && fechaAjustes() !== ajustesAntes) {
    lista.aviso = [lista.aviso, 'settings.json de agy cambió durante esta ejecución: revísalo, puede haberse dado permisos permanentes.'].filter(Boolean).join(' ');
  }
  const resumen = {
    estado: final.estado,
    modelo: final.modelo,
    ...(final.modelo === pedido.slug ? extra : {}),
    intentos,
    // De reloj y desde el primer intento: duration_seconds de agy es solo el tiempo activo del modelo.
    segundos: Math.round((final.fin - inicioTotal) / 1000),
    segundos_agy: registros.at(-1).segundos_agy,
    tokens: json?.usage?.total_tokens,
    cuota: final.cuota ?? undefined,
    costo_usd: final.usd,
    // Al continuar una conversación, el usage de agy es acumulado: el costo también.
    costo_acumulado: opciones.conversacion && final.usd !== undefined ? true : undefined,
    revisar: (() => {
      const m = motivosRevision({ modelos: lista.modelos, etiquetas: lista.etiquetas });
      return m.length ? m : undefined;
    })(),
    conversacion: final.idIntento || undefined,
    archivos,
    worktree: worktree?.worktree,
    ...parche,
    saltos_corregidos: saltos.length ? saltos : undefined,
    accesos,
    comandos: comandos.length ? comandos : undefined,
    permisos_pedidos: permisosPedidos.length ? permisosPedidos : undefined,
    sin_git: antes && !antes[0].git ? true : undefined,
    fallos_log: final.fallosLog.length ? final.fallosLog : undefined,
    generados: generados.length ? generados : undefined,
    denegado: final.denegado,
    detalle: final.detalle,
    disponibles: final.estado === 'modelo_invalido' ? lista.modelos ?? undefined : undefined,
    avisos: avisoAjenos || avisos().length ? [...avisos(), avisoAjenos].filter(Boolean) : undefined,
  };
  const texto = json?.structured_output !== undefined ? JSON.stringify(json.structured_output, null, 2) : json?.response ?? '';
  const completa = join(carpeta, 'respuesta.md');
  const archivoJson = join(carpeta, 'respuesta.json');
  const respuestaFinal = join(carpeta, 'respuesta-final.md');
  // Una respuesta vieja de otra ejecución no debe pasar por la de esta.
  rmSync(completa, { force: true });
  rmSync(archivoJson, { force: true });
  rmSync(respuestaFinal, { force: true });
  if (final.estado === 'parcial') {
    const tras = entregaTrasCorte(pasos);
    if (tras) {
      writeFileSync(respuestaFinal, tras);
      final.detalle += ' agy siguió tras el corte: el entregable limpio está en respuesta-final.md; respuesta.md mezcla el razonamiento cortado.';
      resumen.detalle = final.detalle;
      resumen.respuesta_final = respuestaFinal;
    }
  }
  if (opciones.esquema && estructurado !== undefined) {
    writeFileSync(archivoJson, JSON.stringify(estructurado, null, 2) + '\n');
    resumen.respuesta_json = archivoJson;
  }
  if (texto) {
    writeFileSync(completa, texto);
    const limpia = limpiarEnlaces(texto, cwd).trim();
    resumen.respuesta = limpia.length > maxRespuesta ? limpia.slice(0, maxRespuesta) + `\n… [recortada: ${limpia.length} caracteres en total]` : limpia;
    resumen.respuesta_completa = completa;
  }
  vigilante?.escribir({ estado: final.estado, modelo: final.modelo, fin: final.fin });
  imprimir(resumen, o.formato);
  return CODIGOS[final.estado] ?? 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  principal().then(
    (codigo) => process.exit(codigo),
    (e) => {
      process.stderr.write(`agy.mjs: ${e.message}\n`);
      process.exit(1);
    },
  );
}
