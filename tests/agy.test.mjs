// Pruebas de scripts/agy.mjs contra el agy falso (tests/fake-agy.mjs). No llaman al agy real.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AGY_PROBADA,
  FECHA_VERSION,
  MODELO_POR_DEFECTO,
  VERSION,
  costoUsd,
  fechaDeRetiro,
  fechasProximas,
  motivosRevision,
  parsearModelo,
  precio,
  retirado,
  armarAjustes,
  buscarSecretos,
  cadenaRespaldo,
  carpetaNueva,
  clasificar,
  construirArgs,
  crearVigilante,
  ejecutar,
  entregaTrasCorte,
  extraerJson,
  extraerPermisos,
  gama,
  lecturasDenegadas,
  leerEstado,
  limpiarEnlaces,
  motivoRechazoComando,
  pasosDeAgy,
  plazoDinamico,
  plazoInicial,
  reglaComando,
  resolverModelo,
  resumirIncidencias,
  soloLeyo,
  topeDeTiempo,
} from '../skills/delegar-antigravity/scripts/agy.mjs';
import { LISTA_1025, LISTA_1110, LISTA_1210, LISTA_1811, LISTA_2112, LISTA_2411, LISTA_FUTURA } from './listas-modelos.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(repo, 'skills', 'delegar-antigravity', 'scripts', 'agy.mjs');
const falso = join(repo, 'tests', 'fake-agy.mjs');

// Un proyecto, una carpeta de encargo y una caché de modelos nuevos en cada prueba. Se borran al terminar:
// hasta la 0.3.0 quedaban en la carpeta temporal (casi 4000 el 2026-10-25).
const temporales = [];
after(() => {
  for (const t of temporales) rmSync(t, { recursive: true, force: true, maxRetries: 3 });
});
// Ninguna prueba toca el hub, la cuota, el consumo ni el uso de Claude reales del usuario; la fecha es fija para que
// los retiros y los precios no cambien el resultado con el calendario. Los procesos hijos heredan estas variables.
const aislado = realpathSync.native(mkdtempSync(join(tmpdir(), 'agy-aislado-')));
temporales.push(aislado);
process.env.DELEGAR_AGY_HUB_DIR = join(aislado, 'sin-hub');
process.env.DELEGAR_AGY_DATOS = join(aislado, 'datos');
process.env.DELEGAR_USO_CLAUDE = join(aislado, 'uso-claude.json');
process.env.DELEGAR_AGY_HOY = '2026-11-24';

function preparar({ git = false } = {}) {
  // En el runner de Windows, tmpdir() da la ruta corta 8.3 (RUNNER~1) y el script usa la larga (realpath).
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), 'agy-prueba-')));
  temporales.push(base);
  const proyecto = join(base, 'proyecto');
  const carpeta = join(base, 'encargo');
  mkdirSync(join(proyecto, 'src'), { recursive: true });
  mkdirSync(carpeta);
  writeFileSync(join(proyecto, 'src', 'calculo.js'), 'module.exports = {};\n');
  if (git) {
    writeFileSync(join(proyecto, '.gitignore'), 'CLAUDE.md\n');
    writeFileSync(join(proyecto, 'CLAUDE.md'), 'Notas personales.\n');
    const g = (...a) => spawnSync('git', a, { cwd: proyecto });
    g('init', '-q');
    g('add', '.');
    g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  }
  const encargo = join(carpeta, 'encargo.md');
  writeFileSync(encargo, 'Encargo de prueba.\n');
  return {
    base,
    proyecto,
    carpeta,
    encargo,
    cache: join(base, 'cache'),
    registro: join(base, 'registro.jsonl'),
    incidencias: join(base, 'incidencias', 'incidencias.jsonl'),
    agyHome: join(base, 'agy-home'),
  };
}

function correr(p, escenario, extra = [], env = {}, { cwd = p.proyecto, encargo = p.encargo } = {}) {
  const base = encargo ? ['--encargo', encargo, '--cwd', cwd] : [];
  const r = spawnSync(process.execPath, [script, ...base, '--formato', 'json', ...extra], {
    encoding: 'utf8',
    timeout: 60000,
    env: {
      ...process.env,
      AGY_BIN: falso,
      DELEGAR_AGY_CACHE: p.cache,
      // Nunca el registro, los logs ni el brain/ reales del usuario.
      DELEGAR_AGY_INCIDENCIAS: p.incidencias,
      DELEGAR_AGY_HOME: p.agyHome,
      DELEGAR_AGY_ESPERA: '0',
      FAKE_AGY_ESCENARIO: escenario,
      FAKE_AGY_REGISTRO: p.registro,
      ...env,
    },
  });
  let resumen;
  try {
    resumen = JSON.parse(r.stdout);
  } catch {
    assert.fail(`la salida no es JSON:\n${r.stdout}\n${r.stderr}`);
  }
  const todas = existsSync(p.registro)
    ? readFileSync(p.registro, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    : [];
  // «llamadas» son las ejecuciones de un encargo; «consultas», las de `agy models`.
  const llamadas = todas.filter((l) => l.args[0] !== 'models');
  const consultas = todas.filter((l) => l.args[0] === 'models');
  return { codigo: r.status, resumen, llamadas, consultas, stderr: r.stderr };
}

const lista = (l) => ({ FAKE_AGY_MODELOS: l.join(',') });
const arg = (args, flag) => args[args.indexOf(flag) + 1];

// --- Resolver modelos con la lista vigente ---

test('modelos: un alias se resuelve a la versión más alta de su familia y nivel', () => {
  assert.equal(resolverModelo('flash-medium', LISTA_1210).slug, 'gemini-3.8-flash-medium');
  assert.equal(resolverModelo('flash-medium', LISTA_FUTURA).slug, 'gemini-4.0-flash-medium');
  // Las versiones se comparan como números: 4.0 > 3.10 > 3.8.
  assert.equal(resolverModelo('pro-high', LISTA_FUTURA).slug, 'gemini-4.0-pro-high');
  assert.equal(resolverModelo('pro-high', LISTA_1110).slug, 'gemini-3.1-pro-high');
  assert.equal(resolverModelo('sonnet-low', LISTA_1210).slug, 'claude-sonnet-5-5-low');
  assert.equal(resolverModelo('sonnet-low', LISTA_FUTURA).slug, 'claude-sonnet-6-0-low');
  // Sin nivel, prefiere medium.
  assert.equal(resolverModelo('opus', LISTA_FUTURA).slug, 'claude-opus-6-0-medium');
  assert.equal(resolverModelo('gpt-oss', LISTA_FUTURA).slug, 'gpt-oss-200b-medium');
});

test('modelos: sin Pro ni otra familia potente, pro-* se resuelve a flash-high y lo dice', () => {
  for (const pedido of ['pro-high', 'pro-low']) {
    const r = resolverModelo(pedido, LISTA_1210);
    assert.equal(r.slug, 'gemini-3.8-flash-high', pedido);
    assert.match(r.nota, /sin Pro/, pedido);
  }
});

test('modelos: un nombre exacto se respeta y se marca si no está en la lista', () => {
  assert.deepEqual(resolverModelo('gemini-3.8-flash-low', LISTA_1210), { slug: 'gemini-3.8-flash-low', disponible: true });
  assert.equal(resolverModelo('gemini-3.1-pro-low', LISTA_1210).disponible, false);
  assert.equal(resolverModelo('gemini-3.1-pro-low', LISTA_1210).slug, 'gemini-3.1-pro-low');
  // Una familia que no existe no se resuelve.
  assert.equal(resolverModelo('haiku-low', LISTA_1210).slug, null);
  // Sin lista (agy models falló), un nombre exacto pasa tal cual y un alias no se puede resolver.
  assert.equal(resolverModelo('gemini-3.8-flash-low', null).slug, 'gemini-3.8-flash-low');
  assert.equal(resolverModelo('flash-low', null).slug, null);
});

test('modelos: el respaldo prueba versiones anteriores y luego el nivel vecino, solo con Gemini', () => {
  assert.deepEqual(cadenaRespaldo('gemini-3.8-flash-medium', LISTA_1110), [
    'gemini-3.7-flash-medium',
    'gemini-3.6-flash-medium',
    'gemini-3.8-flash-high',
    'gemini-3.8-flash-low',
  ]);
  // Lo potente cae en lo rápido con más razonamiento, sin pasar por otro nivel potente.
  assert.deepEqual(cadenaRespaldo('gemini-3.1-pro-high', LISTA_1110), ['gemini-3.8-flash-high']);
  assert.deepEqual(cadenaRespaldo('gemini-4-argon-high', LISTA_1025), ['gemini-3.8-flash-high']);
  assert.deepEqual(cadenaRespaldo('gemini-4-argon-low', LISTA_1025), ['gemini-3.8-flash-high']);
  assert.deepEqual(cadenaRespaldo('gemini-3.8-flash-high', LISTA_1210), ['gemini-3.8-flash-medium']);
  // Un modelo que ya no existe también tiene respaldo, según su familia y nivel.
  assert.deepEqual(cadenaRespaldo('gemini-3.1-pro-low', LISTA_1210), ['gemini-3.8-flash-high']);
  // Claude y GPT no tienen respaldo, y ninguna cadena cae en ellos.
  assert.deepEqual(cadenaRespaldo('claude-sonnet-5-5-low', LISTA_1210), []);
  for (const l of [LISTA_1110, LISTA_1210, LISTA_1025, LISTA_FUTURA]) {
    for (const m of l.filter((x) => x.startsWith('gemini-'))) {
      for (const r of cadenaRespaldo(m, l)) {
        assert.match(r, /^gemini-/, `${m} → ${r}`);
        assert.ok(l.includes(r), `${m} → ${r} no está en la lista`);
      }
    }
  }
});

test('modelos: el modelo por defecto es un alias, no un nombre con versión', () => {
  assert.doesNotMatch(MODELO_POR_DEFECTO, /\d/);
  assert.equal(resolverModelo(MODELO_POR_DEFECTO, LISTA_1210).slug, 'gemini-3.8-flash-medium');
});

test('agy: --modelos lista lo vigente por familia y cómo se resuelve cada alias', () => {
  const p = preparar();
  const { codigo, resumen, llamadas } = correr(p, 'exito', ['--modelos'], lista(LISTA_1210), { encargo: null });
  assert.equal(codigo, 0);
  assert.equal(resumen.estado, 'modelos');
  assert.deepEqual(resumen.grupos['gemini flash'], ['gemini-3.8-flash-high', 'gemini-3.8-flash-medium', 'gemini-3.8-flash-low']);
  assert.equal(resumen.grupos['gemini pro'], undefined);
  assert.equal(resumen.alias['flash-medium'], 'gemini-3.8-flash-medium');
  assert.match(resumen.alias['pro-high'], /gemini-3\.8-flash-high.*sin Pro/);
  assert.equal(llamadas.length, 0);
});

test('agy: la lista de modelos se guarda en caché y se refresca a pedido', () => {
  const p = preparar();
  correr(p, 'exito');
  const { consultas } = correr(p, 'exito');
  assert.equal(consultas.length, 1, 'la segunda ejecución usa la caché');
  const { consultas: despues } = correr(p, 'exito', ['--refrescar-modelos']);
  assert.equal(despues.length, 2);
});

test('agy: un alias se resuelve y el resumen dice qué se pidió', () => {
  const p = preparar();
  const { resumen, llamadas } = correr(p, 'exito', ['--modelo', 'pro-high'], lista(LISTA_1210));
  assert.equal(resumen.estado, 'ok');
  assert.equal(resumen.modelo, 'gemini-3.8-flash-high');
  assert.equal(resumen.pedido, 'pro-high');
  assert.match(resumen.nota, /sin Pro/);
  assert.equal(arg(llamadas[0].args, '--model'), 'gemini-3.8-flash-high');
});

test('agy: un modelo que no está en la lista no se ejecuta y el resumen trae los disponibles', () => {
  const p = preparar();
  const { codigo, resumen, llamadas } = correr(p, 'exito', ['--modelo', 'gemini-3.1-pro-low'], lista(LISTA_1210));
  assert.equal(codigo, 1);
  assert.equal(resumen.estado, 'modelo_invalido');
  assert.ok(resumen.disponibles.includes('gemini-3.8-flash-medium'));
  assert.equal(llamadas.length, 0);
});

test('agy: con --respaldo, un modelo que ya no existe salta al siguiente de la cadena', () => {
  const p = preparar();
  const { codigo, resumen, llamadas } = correr(p, 'exito', ['--modelo', 'gemini-3.1-pro-low', '--respaldo'], lista(LISTA_1210));
  assert.equal(codigo, 0);
  assert.equal(resumen.modelo, 'gemini-3.8-flash-high');
  assert.deepEqual(resumen.intentos.map((i) => i.estado), ['no_disponible', 'ok']);
  assert.equal(llamadas.length, 1);
});

test('agy: si agy rechaza un modelo de la caché, refresca la lista y sigue con el respaldo', () => {
  const p = preparar();
  correr(p, 'exito', ['--modelos'], lista(LISTA_1110), { encargo: null });
  // Google quita Flash 3.7 entre una llamada y otra: la caché aún lo lista.
  const { resumen, consultas } = correr(p, 'exito', ['--modelo', 'gemini-3.7-flash-medium', '--respaldo'], lista(LISTA_1210));
  assert.equal(resumen.estado, 'ok');
  assert.equal(resumen.modelo, 'gemini-3.8-flash-high');
  assert.deepEqual(resumen.intentos.map((i) => i.estado), ['modelo_invalido', 'ok']);
  assert.equal(consultas.length, 2, 'la de --modelos y un solo refresco');
});

test('agy: si agy models falla, un nombre exacto sigue funcionando y lo avisa', () => {
  const p = preparar();
  const { resumen } = correr(p, 'exito', ['--modelo', 'gemini-3.8-flash-low'], { FAKE_AGY_MODELS_FALLA: '1' });
  assert.equal(resumen.estado, 'ok');
  assert.match(resumen.avisos.join('\n'), /agy models/);
  const { codigo, resumen: r2 } = correr(p, 'exito', ['--modelo', 'flash-low'], { FAKE_AGY_MODELS_FALLA: '1' });
  assert.equal(codigo, 1);
  assert.equal(r2.estado, 'modelo_invalido');
});

// --- Ejecutar un encargo ---

test('agy: éxito de solo lectura con los flags seguros', () => {
  const p = preparar();
  const { codigo, resumen, llamadas } = correr(p, 'exito', ['--modelo', 'gemini-3.8-flash-low']);
  assert.equal(codigo, 0);
  assert.equal(resumen.estado, 'ok');
  assert.equal(resumen.modelo, 'gemini-3.8-flash-low');
  assert.equal(resumen.pedido, undefined);
  assert.equal(resumen.conversacion, '297fcc3e-19ea-4601-a61a-67a132cb03c1');
  assert.equal(resumen.tokens, 65931);
  const [{ args, cwd }] = llamadas;
  assert.equal(resolve(cwd), resolve(p.proyecto), 'agy corre con el proyecto como directorio de trabajo');
  for (const flag of ['--sandbox', '--output-format', '--print-timeout', '--model', '--add-dir']) assert.ok(args.includes(flag), flag);
  assert.equal(arg(args, '--mode'), 'plan');
  assert.equal(arg(args, '--add-dir'), p.carpeta);
  assert.match(arg(args, '-p'), /encargo\.md/);
  assert.ok(!args.includes('--dangerously-skip-permissions'));
  // La respuesta completa queda junto al encargo y el resumen acorta los enlaces file:///.
  assert.ok(existsSync(join(p.carpeta, 'respuesta.md')));
  assert.match(resumen.respuesta, /src\/calculo\.js/);
  assert.doesNotMatch(resumen.respuesta, /file:\/\//);
});

test('agy: el modo edición usa accept-edits y lista los archivos tocados', () => {
  const p = preparar({ git: true });
  const { codigo, resumen, llamadas } = correr(p, 'edita', ['--modo', 'edicion']);
  assert.equal(codigo, 0);
  assert.equal(arg(llamadas[0].args, '--mode'), 'accept-edits');
  assert.deepEqual(resumen.archivos, ['nuevo.txt']);
  assert.equal(resumen.sin_git, undefined);
});

test('agy: si edita en modo lectura, lo marca y lista los archivos', () => {
  // --mode plan no impide escribir en modo no interactivo (comprobado con agy 1.3.3): el script lo detecta.
  const p = preparar({ git: true });
  const { codigo, resumen, llamadas } = correr(p, 'edita');
  assert.equal(codigo, 2);
  assert.equal(resumen.estado, 'edito_en_lectura');
  assert.deepEqual(resumen.archivos, ['nuevo.txt']);
  assert.match(arg(llamadas[0].args, '-p'), /solo lectura/);
});

test('agy: detecta la edición de un archivo que git ignora', () => {
  // CLAUDE.md, .env y .dev.vars están en el .gitignore de los repos del usuario: git status no los ve.
  const p = preparar({ git: true });
  const { resumen } = correr(p, 'edita_ignorado');
  assert.equal(resumen.estado, 'edito_en_lectura');
  assert.deepEqual(resumen.archivos, ['CLAUDE.md']);
});

test('agy: sin git, detecta los archivos tocados por su fecha de modificación y lo avisa', () => {
  const p = preparar();
  const { resumen } = correr(p, 'edita', ['--modo', 'edicion']);
  assert.equal(resumen.estado, 'ok');
  assert.deepEqual(resumen.archivos, ['nuevo.txt']);
  assert.equal(resumen.sin_git, true);
});

test('agy: con la carpeta del encargo como --cwd, sus propios archivos no cuentan como tocados', () => {
  // El patrón del revisor de tesis-salud: las secciones extraídas viven junto al encargo.
  const p = preparar();
  writeFileSync(join(p.carpeta, 'seccion.md'), 'Texto de una sección.\n');
  for (const vez of [1, 2]) {
    const { codigo, resumen, llamadas } = correr(p, 'exito', [], {}, { cwd: p.carpeta });
    assert.equal(resumen.estado, 'ok', `vez ${vez}: ${resumen.detalle}`);
    assert.equal(codigo, 0);
    assert.deepEqual(resumen.archivos, []);
    assert.equal(llamadas.at(-1).args.filter((a) => a === '--add-dir').length, 0, 'no repite el cwd con --add-dir');
  }
});

test('agy: editar el encargo o la corrección mientras agy trabaja no es «edito_en_lectura»', () => {
  // Pasó al reforzar el encargo de varias tareas en paralelo: el orquestador escribe esos archivos, no agy.
  for (const git of [false, true]) {
    const p = preparar({ git });
    const { resumen } = correr(p, 'toca_encargo', [], {}, { cwd: p.carpeta });
    assert.equal(resumen.estado, 'ok', `git: ${git}`);
    assert.deepEqual(resumen.archivos, [], `git: ${git}`);
    const correccion = join(p.carpeta, 'correccion.md');
    writeFileSync(correccion, 'Entrega ya.\n');
    const { resumen: r2 } = correr(p, 'toca_encargo', ['--conversacion', 'abc'], {}, { encargo: correccion });
    assert.equal(r2.estado, 'ok', `corrección, git: ${git}`);
  }
});

test('agy: vigila también la carpeta del encargo y las de --add-dir, fuera del --cwd', () => {
  const p = preparar({ git: true });
  const { codigo, resumen } = correr(p, 'edita_add_dir');
  assert.equal(codigo, 2);
  assert.equal(resumen.estado, 'edito_en_lectura');
  assert.deepEqual(resumen.archivos, ['../encargo/plan.md']);
  // En modo edición, lo que escribe ahí (p. ej., resultado.md) se lista y no es un error.
  const p2 = preparar({ git: true });
  const r2 = correr(p2, 'edita_add_dir', ['--modo', 'edicion']);
  assert.equal(r2.resumen.estado, 'ok');
  assert.deepEqual(r2.resumen.archivos, ['../encargo/plan.md']);
});

test('agy: historial.jsonl guarda una línea por ejecución, con el texto de stderr', () => {
  // agy-salida.json y agy-errores.txt se sobrescriben: sin historial, el texto de un fallo se pierde.
  const p = preparar();
  correr(p, 'exito');
  const { resumen } = correr(p, 'print_timeout', ['--conversacion', '297fcc3e-19ea-4601-a61a-67a132cb03c1']);
  assert.equal(resumen.estado, 'timeout');
  const lineas = readFileSync(join(p.carpeta, 'historial.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lineas.length, 2);
  assert.equal(lineas[0].estado, 'ok');
  assert.equal(lineas[0].modelo, 'gemini-3.8-flash-medium');
  assert.equal(lineas[0].tokens, 65931);
  assert.equal(lineas[1].estado, 'timeout');
  assert.match(lineas[1].stderr, /print timeout after 6m40s/);
  assert.equal(lineas[1].conversacion, '297fcc3e-19ea-4601-a61a-67a132cb03c1');
  // El historial es del script: no cuenta como archivo tocado.
  assert.deepEqual(resumen.archivos, []);
});

test('agy: con --respaldo, el historial anota cada intento', () => {
  const p = preparar();
  correr(p, 'mudo', ['--respaldo', '--modelo', 'argon-high'], { ...lista(LISTA_1025), FAKE_AGY_MUDOS: 'gemini-4-argon-high' });
  const lineas = readFileSync(join(p.carpeta, 'historial.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(lineas.map((l) => l.estado), ['modelo_mudo', 'ok']);
  assert.match(lineas[0].stderr, /print timeout/);
});

// --- Registro central de incidencias ---

const incidencias = (p) =>
  existsSync(p.incidencias) ? readFileSync(p.incidencias, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];

test('incidencias: una ejecución ok no se registra; una fallida sí, sin el encargo ni la respuesta', () => {
  const p = preparar();
  writeFileSync(p.encargo, 'Encargo con un dato confidencial inventado: DNI 40871234.\n');
  correr(p, 'exito');
  assert.deepEqual(incidencias(p), []);
  correr(p, 'denegado');
  const [i] = incidencias(p);
  assert.equal(i.tipo, 'incidencia');
  assert.equal(i.estado, 'incompleto');
  assert.deepEqual(i.denegado, ['command']);
  assert.equal(i.proyecto, 'proyecto');
  assert.equal(i.version, VERSION);
  assert.match(i.stderr, /auto-denied/);
  assert.doesNotMatch(readFileSync(p.incidencias, 'utf8'), /40871234|Encargo con/);
});

test('incidencias: con respaldo que termina en ok, igual registra el primer fallo con su texto', () => {
  const p = preparar();
  correr(p, 'mudo', ['--respaldo', '--modelo', 'argon-high'], { ...lista(LISTA_1025), FAKE_AGY_MUDOS: 'gemini-4-argon-high' });
  const [i] = incidencias(p);
  assert.equal(i.estado, 'ok');
  assert.deepEqual(i.intentos.map((t) => t.estado), ['modelo_mudo', 'ok']);
  assert.match(i.stderr, /print timeout/);
});

test('incidencias: un error de cuota se registra con su texto', () => {
  const p = preparar();
  correr(p, 'cuota', ['--respaldo'], { FAKE_AGY_CUOTA: 'gemini-3.8-flash-medium' });
  const [i] = incidencias(p);
  assert.equal(i.estado, 'cuota');
  assert.match(i.stderr, /RESOURCE_EXHAUSTED/);
});

test('incidencias: edito_en_lectura y un modelo inexistente también se registran', () => {
  const p = preparar({ git: true });
  correr(p, 'edita');
  correr(p, 'exito', ['--modelo', 'gemini-3.1-pro-low'], lista(LISTA_1210));
  assert.deepEqual(incidencias(p).map((i) => i.estado), ['edito_en_lectura', 'modelo_invalido']);
});

test('incidencias: --anotar guarda una lección y --incidencias las resume en markdown', () => {
  const p = preparar();
  correr(p, 'denegado');
  const previo = correr(p, 'print_timeout');
  const anotar = correr(p, 'exito', ['--anotar', 'Flash pidió la terminal porque el README nombraba comandos'], {}, { encargo: null });
  assert.equal(anotar.codigo, 0);
  assert.equal(anotar.resumen.estado, 'anotado');
  // El registro del agy falso es acumulado: --anotar no agrega llamadas.
  assert.equal(anotar.llamadas.length + anotar.consultas.length, previo.llamadas.length + previo.consultas.length, 'no necesita agy');
  const leccion = incidencias(p).at(-1);
  assert.equal(leccion.tipo, 'leccion');
  assert.match(leccion.texto, /README/);
  const r = spawnSync(process.execPath, [script, '--incidencias'], {
    encoding: 'utf8',
    env: { ...process.env, AGY_BIN: join(p.base, 'no-hay-agy.exe'), DELEGAR_AGY_INCIDENCIAS: p.incidencias },
  });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /2 incidencias y 1 lecciones/);
  assert.match(r.stdout, /\| incompleto \| 1 \|/);
  assert.match(r.stdout, /\| timeout \| 1 \|/);
  assert.match(r.stdout, /\| command \| 1 \|/);
  assert.match(r.stdout, /print timeout after 6m40s/);
  assert.match(r.stdout, /README nombraba comandos/);
  assert.match(resumirIncidencias([], 'x.jsonl'), /Sin incidencias/);
});

test('agy: si no puede guardar la caché de modelos, sigue con la lista obtenida', () => {
  // Con varias tareas en paralelo, Windows puede negar el reemplazo del archivo de caché.
  const p = preparar();
  mkdirSync(join(p.cache, 'modelos.json'), { recursive: true });
  const { codigo, resumen } = correr(p, 'exito');
  assert.equal(codigo, 0);
  assert.equal(resumen.estado, 'ok');
});

test('agy: el modelo por defecto es explícito, nunca el de la configuración de agy', () => {
  const p = preparar();
  const { llamadas } = correr(p, 'exito');
  assert.equal(arg(llamadas[0].args, '--model'), 'gemini-3.8-flash-medium');
});

test('agy: pasa esfuerzo, conversación y esquema', () => {
  const p = preparar();
  const esquema = join(p.carpeta, 'esquema.json');
  writeFileSync(esquema, '{"type":"object"}');
  const { llamadas } = correr(p, 'exito', ['--esfuerzo', 'high', '--conversacion', 'abc-123', '--esquema', esquema]);
  const { args } = llamadas[0];
  // agy rechaza «--model gemini-3.8-flash-medium --effort high»: con esfuerzo, el nivel sale del nombre.
  assert.equal(arg(args, '--model'), 'gemini-3.8-flash');
  assert.equal(arg(args, '--effort'), 'high');
  assert.equal(arg(args, '--conversation'), 'abc-123');
  assert.equal(arg(args, '--json-schema'), esquema);
});

test('agy: una acción denegada es «incompleto» aunque agy salga con 0', () => {
  const p = preparar();
  const { codigo, resumen } = correr(p, 'denegado');
  assert.equal(codigo, 2);
  assert.equal(resumen.estado, 'incompleto');
  assert.deepEqual(resumen.denegado, ['command']);
});

test('agy: una URL denegada es «incompleto» y el detalle lo explica', () => {
  const p = preparar();
  const { codigo, resumen } = correr(p, 'denegado_url');
  assert.equal(codigo, 2);
  assert.equal(resumen.estado, 'incompleto');
  assert.deepEqual(resumen.denegado, ['read_url']);
  assert.match(resumen.detalle, /URL/);
});

test('agy: una respuesta vacía sin denegaciones también es «incompleto»', () => {
  const p = preparar();
  const { codigo, resumen } = correr(p, 'vacio');
  assert.equal(codigo, 2);
  assert.equal(resumen.estado, 'incompleto');
});

test('agy: si agy agota su propio tiempo, es «timeout» y conserva la conversación para rescatarla', () => {
  const p = preparar();
  const { codigo, resumen } = correr(p, 'print_timeout', ['--timeout', '900']);
  assert.equal(codigo, 1);
  assert.equal(resumen.estado, 'timeout');
  assert.equal(resumen.conversacion, '297fcc3e-19ea-4601-a61a-67a132cb03c1');
  assert.match(resumen.detalle, /--conversacion/);
});

test('agy: modelo inválido, sin sesión y JSON roto se distinguen', () => {
  for (const [escenario, estado] of [['modelo_invalido', 'modelo_invalido'], ['auth', 'auth'], ['json_roto', 'json_invalido']]) {
    const p = preparar();
    const { codigo, resumen } = correr(p, escenario);
    assert.equal(resumen.estado, estado, escenario);
    assert.equal(codigo, 1, escenario);
  }
});

test('agy: sin --respaldo, un error de cuota se informa y no cambia de modelo', () => {
  const p = preparar();
  const { codigo, resumen, llamadas } = correr(p, 'cuota', [], { FAKE_AGY_CUOTA: 'gemini-3.8-flash-medium' });
  assert.equal(codigo, 3);
  assert.equal(resumen.estado, 'cuota');
  assert.equal(llamadas.length, 1);
  assert.match(resumen.detalle, /quota/);
});

test('0.8.0: con --respaldo, una cuota agotada no recorre la cadena: todos los Gemini comparten una', () => {
  const p = preparar();
  const env = { ...lista(LISTA_2411), FAKE_AGY_CUOTA: 'gemini-4-neon-high' };
  const { codigo, resumen, llamadas } = correr(p, 'cuota', ['--respaldo', '--modelo', 'potente-high'], env);
  assert.equal(codigo, 3);
  assert.equal(resumen.estado, 'cuota');
  assert.equal(llamadas.length, 1);
  assert.match(resumen.detalle, /comparten una sola cuota/);
});

test('agy: con --respaldo y todo agotado, termina en «cuota»', () => {
  const p = preparar();
  const todos = ['gemini-3.8-flash-medium', ...cadenaRespaldo('gemini-3.8-flash-medium', LISTA_1110)].join(',');
  const { codigo, resumen } = correr(p, 'cuota', ['--respaldo'], { ...lista(LISTA_1110), FAKE_AGY_CUOTA: todos });
  assert.equal(codigo, 3);
  assert.equal(resumen.estado, 'cuota');
});

test('agy: el tiempo límite mata el árbol de procesos y no se cuelga', () => {
  const p = preparar();
  const nieto = join(p.base, 'nieto.pid');
  const inicio = Date.now();
  const { codigo, resumen } = correr(p, 'lento', ['--timeout', '1', '--margen', '1'], { FAKE_AGY_NIETO: nieto });
  assert.equal(resumen.estado, 'timeout');
  assert.equal(codigo, 1);
  assert.ok(Date.now() - inicio < 30000, 'debe volver poco después del tiempo límite');
  const pid = Number(readFileSync(nieto, 'utf8'));
  let vivo = true;
  try {
    process.kill(pid, 0);
  } catch {
    vivo = false;
  }
  if (vivo) process.kill(pid);
  assert.equal(vivo, false, 'el nieto de agy también debe terminar');
});

test('agy: si el proceso no muere tras matarlo, ejecutar vuelve igual y da su PID', async () => {
  // Una vez el tiempo límite no cortó una tarea de 20 min. Se simula un cierre que no surte efecto.
  const p = preparar();
  const nieto = join(p.base, 'nieto.pid');
  const previo = { escenario: process.env.FAKE_AGY_ESCENARIO, nieto: process.env.FAKE_AGY_NIETO };
  process.env.FAKE_AGY_ESCENARIO = 'lento';
  process.env.FAKE_AGY_NIETO = nieto;
  const inicio = Date.now();
  let r;
  try {
    r = await ejecutar(falso, [], {
      cwd: p.proyecto,
      salida: join(p.carpeta, 'salida.json'),
      errores: join(p.carpeta, 'errores.txt'),
      limiteMs: 500,
      matar: () => {},
      esperaTrasMatar: 500,
    });
  } finally {
    for (const [clave, valor] of [['FAKE_AGY_ESCENARIO', previo.escenario], ['FAKE_AGY_NIETO', previo.nieto]]) {
      if (valor === undefined) delete process.env[clave];
      else process.env[clave] = valor;
    }
    if (r?.sinCerrar) process.kill(r.sinCerrar);
    if (existsSync(nieto)) {
      try {
        process.kill(Number(readFileSync(nieto, 'utf8')));
      } catch {}
    }
  }
  assert.ok(Date.now() - inicio < 10000);
  assert.equal(r.vencido, true);
  assert.ok(r.sinCerrar > 0);
  const c = clasificar({ ...r, json: null, stderr: '' });
  assert.equal(c.estado, 'timeout');
  assert.match(c.detalle, new RegExp(`proceso ${r.sinCerrar}`));
});

test('agy: la respuesta larga se recorta en el resumen pero queda completa en el archivo', () => {
  const p = preparar();
  const { resumen } = correr(p, 'largo', ['--max-respuesta', '300']);
  assert.ok(resumen.respuesta.length < 400);
  assert.equal(readFileSync(join(p.carpeta, 'respuesta.md'), 'utf8').length, 5000);
});

test('agy: --seco muestra el comando sin ejecutar agy', () => {
  const p = preparar();
  const { codigo, resumen, llamadas } = correr(p, 'exito', ['--seco']);
  assert.equal(codigo, 0);
  assert.equal(resumen.estado, 'seco');
  assert.ok(resumen.comando.includes('--sandbox'));
  assert.ok(resumen.comando.includes('gemini-3.8-flash-medium'));
  assert.equal(llamadas.length, 0);
});

// --- Secretos ---

test('agy: si el espacio de trabajo tiene secretos, no ejecuta agy salvo con --permitir-secretos', () => {
  const p = preparar();
  writeFileSync(join(p.proyecto, '.env'), 'CLAVE=inventada\n');
  writeFileSync(join(p.proyecto, 'src', 'servidor.pem'), 'inventado\n');
  const { codigo, resumen, llamadas, consultas } = correr(p, 'exito');
  assert.equal(codigo, 4);
  assert.equal(resumen.estado, 'secretos');
  assert.deepEqual(resumen.secretos.sort(), ['.env', 'src/servidor.pem']);
  assert.equal(llamadas.length + consultas.length, 0, 'ni siquiera consulta los modelos');
  const permitido = correr(p, 'exito', ['--permitir-secretos']);
  assert.equal(permitido.resumen.estado, 'ok');
  assert.equal(permitido.llamadas.length, 1);
});

test('agy: también revisa las carpetas de --add-dir y no bloquea los archivos de ejemplo', () => {
  const p = preparar();
  writeFileSync(join(p.proyecto, '.env.example'), 'CLAVE=\n');
  const otra = join(p.base, 'otra');
  mkdirSync(otra);
  writeFileSync(join(otra, '.dev.vars'), 'SECRETO=inventado\n');
  const { resumen } = correr(p, 'exito', ['--add-dir', otra]);
  assert.equal(resumen.estado, 'secretos');
  assert.equal(resumen.secretos.length, 1);
  assert.match(resumen.secretos[0], /\.dev\.vars$/);
});

test('agy: detecta credenciales comunes además de .env y claves', () => {
  const p = preparar();
  const nombres = ['client_secret_123.apps.googleusercontent.com.json', 'service-account.json', '.netrc', '.pgpass', 'id_ecdsa', 'release.keystore'];
  for (const n of nombres) writeFileSync(join(p.proyecto, n), 'inventado\n');
  writeFileSync(join(p.proyecto, 'package.json'), '{}\n');
  const { secretos, completa } = buscarSecretos([p.proyecto], p.proyecto);
  assert.deepEqual(secretos, [...nombres].sort());
  assert.equal(completa, true);
});

test('agy: si la búsqueda de secretos se detiene por el tope, lo avisa', () => {
  const p = preparar();
  for (let i = 0; i < 5; i++) writeFileSync(join(p.proyecto, `a${i}.txt`), '');
  assert.equal(buscarSecretos([p.proyecto], p.proyecto, 3).completa, false);
  assert.equal(buscarSecretos([p.proyecto], p.proyecto).completa, true);
});

test('agy: --seco informa los secretos sin bloquear', () => {
  const p = preparar();
  writeFileSync(join(p.proyecto, '.env'), 'CLAVE=inventada\n');
  const { codigo, resumen } = correr(p, 'exito', ['--seco']);
  assert.equal(codigo, 0);
  assert.equal(resumen.estado, 'seco');
  assert.deepEqual(resumen.secretos, ['.env']);
});

// --- Argumentos ---

test('agy: rechaza un encargo inexistente, un modo desconocido y números inválidos', () => {
  const p = preparar();
  const env = { ...process.env, AGY_BIN: falso, DELEGAR_AGY_CACHE: p.cache };
  const r1 = spawnSync(process.execPath, [script, '--encargo', join(p.base, 'no-existe.md')], { encoding: 'utf8', env });
  assert.equal(r1.status, 1);
  const r2 = spawnSync(process.execPath, [script, '--encargo', p.encargo, '--modo', 'yolo'], { encoding: 'utf8', env });
  assert.equal(r2.status, 1);
  // Number('abc') es NaN y setTimeout(NaN) dispara al instante: mataría a agy apenas empieza.
  for (const [flag, valor] of [['--timeout', 'abc'], ['--margen', '-1'], ['--max-respuesta', '0']]) {
    const r = spawnSync(process.execPath, [script, '--encargo', p.encargo, '--cwd', p.proyecto, flag, valor], { encoding: 'utf8', env });
    assert.equal(r.status, 1, `${flag} ${valor}`);
    assert.match(r.stderr, new RegExp(flag.slice(2)), `${flag} ${valor}`);
  }
});

test('agy: en Windows, rechaza un --cwd de 259 caracteres o más con un mensaje claro', { skip: process.platform !== 'win32' }, () => {
  // CreateProcess no acepta ese directorio de trabajo y spawn da ENOENT aunque agy exista.
  const p = preparar();
  const largo = join(p.base, 'x'.repeat(Math.max(1, 270 - p.base.length - 1)));
  mkdirSync(largo, { recursive: true });
  const r = spawnSync(process.execPath, [script, '--encargo', p.encargo, '--cwd', largo], {
    encoding: 'utf8',
    env: { ...process.env, AGY_BIN: falso, DELEGAR_AGY_CACHE: p.cache },
  });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--cwd tiene \d+ caracteres/);
});

test('agy: si no encuentra agy, lo dice', () => {
  const p = preparar();
  const r = spawnSync(process.execPath, [script, '--encargo', p.encargo, '--formato', 'json'], {
    encoding: 'utf8',
    env: { ...process.env, AGY_BIN: join(p.base, 'no-hay-agy.exe'), DELEGAR_AGY_CACHE: p.cache },
  });
  assert.equal(r.status, 1);
  assert.equal(JSON.parse(r.stdout).estado, 'sin_agy');
});

// --- Funciones puras ---

test('agy: los enlaces file:/// se vuelven rutas relativas sin perder su texto', () => {
  const cwd = process.platform === 'win32' ? 'C:\\p\\proyecto' : '/p/proyecto';
  const raiz = process.platform === 'win32' ? 'C:/p/proyecto' : 'p/proyecto';
  assert.equal(limpiarEnlaces(`[calculo.js](file:///${raiz}/src/calculo.js)`, cwd), '`src/calculo.js`');
  assert.equal(limpiarEnlaces(`[leerDato](file:///${raiz}/src/almacen.js#L2)`, cwd), 'leerDato (`src/almacen.js#L2`)');
  assert.equal(limpiarEnlaces(`[\`texto.js\`](file:///${raiz}/src/texto.js)`, cwd), '`src/texto.js`');
});

test('agy: clasificar reconoce los textos reales de agy', () => {
  assert.equal(clasificar({ json: { status: 'SUCCESS', response: 'hola' }, stderr: '', codigo: 0 }).estado, 'ok');
  assert.equal(
    clasificar({ json: { status: 'ERROR', error: 'invalid model selection (--model "x")' }, stderr: '', codigo: 1 }).estado,
    'modelo_invalido',
  );
  for (const texto of ['RESOURCE_EXHAUSTED', 'Quota exceeded', 'rate limit reached', 'HTTP 429 Too Many Requests']) {
    assert.equal(clasificar({ json: { status: 'ERROR', error: texto }, stderr: '', codigo: 1 }).estado, 'cuota', texto);
  }
  assert.equal(clasificar({ json: { status: 'ERROR', error: 'usage limit reached' }, stderr: '', codigo: 1 }).estado, 'cuota');
  // Un límite de contexto no es cuota: cambiar de modelo con --respaldo no lo arregla.
  for (const texto of ['context length limit exceeded', 'maximum context window exhausted', 'token limit exceeded']) {
    assert.equal(clasificar({ json: { status: 'ERROR', error: texto }, stderr: '', codigo: 1 }).estado, 'error', texto);
  }
  // El texto real del print timeout (2026-10-14).
  const pt = clasificar({ json: { status: 'SUCCESS', response: '' }, stderr: '[agy] print timeout after 6m40s with turn in progress; returning partial output', codigo: 0 });
  assert.equal(pt.estado, 'timeout');
  // Una respuesta exitosa que menciona «quota» no es un error de cuota.
  assert.equal(clasificar({ json: { status: 'SUCCESS', response: 'la quota del API' }, stderr: '', codigo: 0 }).estado, 'ok');
  const mcp = clasificar({ json: { status: 'SUCCESS', response: '', denied_actions: [{ action: 'mcp' }] }, stderr: 'jetski: no output produced', codigo: 0 });
  assert.equal(mcp.estado, 'incompleto');
  assert.match(mcp.detalle, /MCP/);
});

test('agy: nunca arma --dangerously-skip-permissions y siempre pasa modelo y tiempo límite', () => {
  const args = construirArgs({ encargo: 'C:/x/encargo.md', modelo: 'gemini-3.8-flash-low', modo: 'edicion', timeout: 600 });
  assert.ok(!args.includes('--dangerously-skip-permissions'));
  assert.equal(arg(args, '--model'), 'gemini-3.8-flash-low');
  assert.equal(arg(args, '--print-timeout'), '600s');
  assert.doesNotMatch(readFileSync(script, 'utf8'), /dangerously-skip-permissions/);
});

// --- 0.4.0: gamas de modelos ---

test('gamas: rapido-* y potente-* eligen la versión más alta de su gama, con familias nuevas incluidas', () => {
  assert.equal(gama('flash'), 'rapido');
  assert.equal(gama('flash-lite'), 'rapido');
  assert.equal(gama('argon'), 'potente');
  assert.equal(resolverModelo('potente-high', LISTA_1025).slug, 'gemini-4-argon-high');
  assert.equal(resolverModelo('potente-low', LISTA_1025).slug, 'gemini-4-argon-low');
  assert.equal(resolverModelo('rapido-medium', LISTA_1025).slug, 'gemini-3.8-flash-medium');
  assert.equal(resolverModelo('argon-medium', LISTA_1025).slug, 'gemini-4-argon-medium');
  // Una familia inventada de versión mayor gana sin tocar el código; Pro 4.0 sigue disponible por su nombre.
  assert.equal(resolverModelo('potente-high', LISTA_FUTURA).slug, 'gemini-5-xenon-high');
  assert.equal(resolverModelo('pro-high', LISTA_FUTURA).slug, 'gemini-4.0-pro-high');
  assert.equal(resolverModelo('rapido-high', LISTA_FUTURA).slug, 'gemini-4.0-flash-high');
  assert.equal(resolverModelo('potente-high', LISTA_1110).slug, 'gemini-3.1-pro-high');
  // Las gamas nunca eligen Claude ni GPT.
  assert.equal(resolverModelo('potente-medium', LISTA_1210).slug, 'gemini-3.8-flash-high');
});

test('gamas: sin Pro, pro-* pasa a la gama potente con su nivel; sin potentes, a rapido-high', () => {
  const alto = resolverModelo('pro-high', LISTA_1025);
  assert.equal(alto.slug, 'gemini-4-argon-high');
  assert.match(alto.nota, /sin Pro.*potente-high/);
  assert.equal(resolverModelo('pro-low', LISTA_1025).slug, 'gemini-4-argon-low');
  assert.equal(resolverModelo('pro', LISTA_1025).slug, 'gemini-4-argon-medium');
  // Si Argon también se va, Argon y las gamas potentes caen en lo rápido con más razonamiento.
  for (const pedido of ['argon-high', 'potente-low']) {
    const r = resolverModelo(pedido, LISTA_1210);
    assert.equal(r.slug, 'gemini-3.8-flash-high', pedido);
    assert.match(r.nota, /rapido-high/, pedido);
  }
  // Una familia que nunca fue de Gemini no se adivina.
  assert.equal(resolverModelo('haiku-low', LISTA_1025).slug, null);
});

test('gamas: el modelo por defecto es rapido-medium y --modelos muestra gamas y alias de las familias presentes', () => {
  assert.equal(resolverModelo(MODELO_POR_DEFECTO, LISTA_1025).slug, 'gemini-3.8-flash-medium');
  const p = preparar();
  const { resumen } = correr(p, 'exito', ['--modelos'], lista(LISTA_1025), { encargo: null });
  assert.deepEqual(resumen.gamas, { potente: ['argon'], rapido: ['flash'] });
  assert.equal(resumen.alias['potente-high'], 'gemini-4-argon-high');
  assert.equal(resumen.alias['argon-low'], 'gemini-4-argon-low');
  assert.match(resumen.alias['pro-high'], /gemini-4-argon-high.*sin Pro/);
});

// --- 0.7.0: tres gamas y xhigh (lista real del 18/11) ---

test('0.8.0: Hydrogen por defecto y para lo rápido, Neon potente, Carbon máximo; Flash y Argon pasan a su reemplazo', () => {
  assert.equal(gama('hydrogen'), 'medio');
  assert.equal(gama('neon'), 'potente');
  assert.equal(gama('carbon'), 'maximo');
  const r = (pedido, l = LISTA_2411) => resolverModelo(pedido, l);
  assert.equal(r(MODELO_POR_DEFECTO).slug, 'gemini-4-hydrogen-medium');
  assert.equal(r('rapido-low').slug, 'gemini-4-hydrogen-low');
  assert.equal(r('rapido-medium').slug, 'gemini-4-hydrogen-medium');
  assert.equal(r('medio-high').slug, 'gemini-4-hydrogen-high');
  assert.equal(r('potente-high').slug, 'gemini-4-neon-high');
  assert.equal(r('maximo-high').slug, 'gemini-4-carbon-high');
  assert.equal(r('pro-high').slug, 'gemini-4-neon-high');
  const argon = r('argon-high');
  assert.equal(argon.slug, 'gemini-4-neon-high');
  assert.match(argon.nota, /Argon se retira el 2026-11-30/);
  assert.equal(r('flash-low').slug, 'gemini-4-hydrogen-low');
  // Hasta el 29/11, el nombre exacto de lo que se retira sigue valiendo.
  assert.deepEqual(r('gemini-3.8-flash-high'), { slug: 'gemini-3.8-flash-high', disponible: true });
  // Con la lista del 18/11 (sin Carbon), rapido-* también es Hydrogen y potente-* es Neon.
  assert.equal(r('rapido-medium', LISTA_1811).slug, 'gemini-4-hydrogen-medium');
  assert.equal(r('potente-high', LISTA_1811).slug, 'gemini-4-neon-high');
  // Sin otro modelo, lo que se retira se usa igual.
  assert.equal(r('potente-high', LISTA_1025).slug, 'gemini-4-argon-high');
  assert.equal(r('rapido-medium', LISTA_1210).slug, 'gemini-3.8-flash-medium');
});

test('0.8.0: Carbon nunca es respaldo ni por defecto; sin Carbon, maximo-* baja a Neon', () => {
  for (const m of LISTA_2411.filter((x) => /^gemini-4-(neon|hydrogen)/.test(x))) {
    assert.ok(!cadenaRespaldo(m, LISTA_2411).some((s) => /carbon/.test(s)), m);
  }
  assert.deepEqual(cadenaRespaldo('gemini-4-carbon-high', LISTA_2411), ['gemini-4-neon-high', 'gemini-4-hydrogen-high']);
  const sinCarbon = resolverModelo('maximo-high', LISTA_1811);
  assert.equal(sinCarbon.slug, 'gemini-4-neon-high');
  assert.match(sinCarbon.nota, /potente-high/);
  assert.equal(resolverModelo('carbon-medium', LISTA_2411).slug, 'gemini-4-carbon-medium');
});

test('0.8.0: orquestador y orquestador-maximo, con plazos de lo potente', () => {
  assert.deepEqual(resolverModelo('orquestador', LISTA_2411), { slug: 'gemini-pro-orchestrator-neon', disponible: true });
  assert.deepEqual(resolverModelo('orquestador-maximo', LISTA_2411), { slug: 'gemini-pro-orchestrator', disponible: true });
  assert.equal(resolverModelo('orquestador-maximo', LISTA_1811).disponible, false);
  assert.equal(plazoInicial('gemini-pro-orchestrator-neon'), 2700);
  assert.equal(topeDeTiempo('gemini-pro-orchestrator'), 14400);
  assert.equal(topeDeTiempo('gemini-4-carbon-high'), 14400);
});

test('0.8.0: retiros por fecha: el 29/11 aún están, el 30/11 se quitan de la lista', () => {
  assert.equal(retirado('gemini-3.8-flash-high', '2026-11-29'), false);
  assert.equal(retirado('gemini-3.8-flash-high', '2026-11-30'), true);
  assert.equal(retirado('gemini-4-argon-low', '2026-12-05'), true);
  assert.equal(retirado('gemini-pro-orchestrator-argon', '2026-11-30'), true);
  assert.equal(retirado('gpt-oss-120b-medium', '2026-11-30'), true);
  assert.equal(retirado('gemini-4-neon-high', '2027-01-01'), false);
  assert.equal(retirado('gemini-pro-orchestrator-neon', '2026-11-30'), false);
  for (const [dia, cuantos] of [['2026-11-29', 27], ['2026-11-30', 19]]) {
    const p = preparar();
    const { resumen } = correr(p, 'exito', ['--modelos'], { ...lista(LISTA_2411), DELEGAR_AGY_HOY: dia }, { encargo: null });
    assert.equal(Object.values(resumen.grupos).flat().length, cuantos, dia);
    if (dia === '2026-11-30') {
      assert.match(resumen.avisos.join(' '), /retirados a la fecha/);
      assert.equal(resumen.alias['argon-high'], undefined);
      assert.equal(resumen.alias['gpt-oss'], 'no disponible');
      const sinRetirados = LISTA_2411.filter((m) => !retirado(m, dia));
      assert.equal(resolverModelo('argon-high', sinRetirados).nota, 'sin Argon en agy models: uso potente-high');
    }
  }
});

test('0.8.0: precios por fecha: Carbon dobla su costo el 1/12 y el × Hydrogen cambia ese día', () => {
  const usage = { input_tokens: 100000, output_tokens: 2000, thinking_tokens: 8000, cache_read_tokens: 0 };
  assert.equal(costoUsd('gemini-4-carbon-high', usage, '2026-11-30'), 0.3);
  assert.equal(costoUsd('gemini-4-carbon-high', usage, '2026-12-01'), 0.6);
  assert.equal(costoUsd('gemini-4-hydrogen-medium', usage, '2026-12-01'), 0.225);
  // El Orchestrator se cuenta al precio de quien planifica; uno sin precio no da costo.
  assert.equal(costoUsd('gemini-pro-orchestrator-neon', usage), costoUsd('gemini-4-neon-high', usage));
  assert.equal(costoUsd('claude-sonnet-5-5-low', usage), null);
  // La caché se cobra aparte: agy no la incluye en input_tokens (0.10.0: restarla dejaba la entrada en 0).
  assert.equal(costoUsd('gemini-4-neon-low', { input_tokens: 100000, cache_read_tokens: 100000 }), 0.315);
  // Uso real del 21/12 (Helium Medium): la caché (205 683) supera la entrada (64 755) y la entrada se cobra igual.
  assert.equal(costoUsd('gemini-helium-medium', { input_tokens: 64755, output_tokens: 18918, thinking_tokens: 6123, cache_read_tokens: 205683 }), 0.3004);
  assert.match(fechasProximas(14, '2026-11-24').join('\n'), /2026-12-01: carbon pasa de 2\/10 a 4\/20/);
  assert.match(fechasProximas(14, '2026-11-24').join('\n'), /2026-11-30: se retiran .*gemini-4-argon/);
  assert.equal(fechasProximas(14, '2026-12-02').some((f) => /carbon/.test(f)), false);
});

test('0.8.0: errores de red y de arranque del backend son transitorios', () => {
  for (const stderr of [
    'error: There was a network issue connecting to the server, please try again.',
    'error: failed to start conversation: backend returned an empty conversation id',
  ]) {
    assert.equal(clasificar({ json: null, stderr, codigo: 1, fallosLog: [] }).estado, 'transitorio', stderr);
  }
});

test('0.8.0: el mensaje prohíbe las herramientas MCP que el encargo no nombra, en los tres modos', () => {
  for (const modo of ['lectura', 'plan', 'edicion']) {
    const args = construirArgs({ encargo: 'e.md', modelo: 'gemini-4-hydrogen-medium', modo });
    assert.match(args[args.indexOf('-p') + 1], /No uses herramientas MCP salvo las que nombra el encargo/, modo);
  }
});

test('0.8.0: motivos para revisar la skill', () => {
  assert.deepEqual(motivosRevision({ modelos: LISTA_2112, etiquetas: {}, versionAgy: AGY_PROBADA, dia: FECHA_VERSION }), []);
  const motivos = motivosRevision({
    modelos: [...LISTA_2112.filter((m) => m !== 'gemini-4-neon-low'), 'gemini-5-boron-high'],
    etiquetas: { 'gemini-4-neon-high': { retiro: '2027-01-15' } },
    versionAgy: '1.7.0',
    dia: '2027-02-01',
  }).join('\n');
  assert.match(motivos, /modelos nuevos en agy: gemini-5-boron-high/);
  assert.match(motivos, /ya no están en agy: gemini-4-neon-low/);
  assert.match(motivos, /sin precio en PRECIOS: gemini-5-boron-high/);
  assert.match(motivos, /retiros que la skill no tiene en RETIROS: gemini-4-neon-high \(2027-01-15\)/);
  assert.match(motivos, /agy 1\.7\.0/);
  assert.match(motivos, /días sin una versión nueva/);
  // Lo retirado a la fecha no cuenta como «ya no está».
  assert.equal(motivosRevision({ modelos: LISTA_2112, dia: FECHA_VERSION }).length, 0);
});

test('0.8.0: fechaDeRetiro lee las etiquetas reales de Antigravity', () => {
  assert.equal(fechaDeRetiro('Use Hydrogen for better quality with lower quota usage. Leaving on Nov 30.', '2026-11-24'), '2026-11-30');
  assert.equal(fechaDeRetiro('GPT-OSS will be removed from Antigravity on November 30, 2026.'), '2026-11-30');
  assert.equal(fechaDeRetiro('For most deep reasoning and complex problems'), null);
  assert.equal(fechaDeRetiro(undefined), null);
  // Sin año, una fecha que ya pasó hace más de 60 días es del año siguiente; una reciente, de este.
  assert.equal(fechaDeRetiro('Leaving on Jan 15.', '2026-12-10'), '2027-01-15');
  assert.equal(fechaDeRetiro('Leaving on Nov 30.', '2026-12-05'), '2026-11-30');
});

test('0.7.0: xhigh solo se usa si se pide y se reconoce en alias, nombres y --effort', () => {
  const r = (pedido) => resolverModelo(pedido, LISTA_1811).slug;
  assert.equal(r('hydrogen-xhigh'), 'gemini-4-hydrogen-xhigh');
  assert.equal(r('potente-xhigh'), 'gemini-4-neon-xhigh');
  assert.equal(r('medio-xhigh'), 'gemini-4-hydrogen-xhigh');
  // Un alias sin nivel nunca cae en xhigh, aunque sea el único nivel de la familia.
  assert.equal(r('neon'), 'gemini-4-neon-medium');
  assert.equal(resolverModelo('neon', ['gemini-4-neon-xhigh']).slug, null);
  // Sin Flash con xhigh, rapido-xhigh no existe.
  assert.equal(r('rapido-xhigh'), null);
  const args = construirArgs({ encargo: 'e.md', modelo: 'gemini-4-hydrogen-xhigh', esfuerzo: 'xhigh' });
  assert.equal(args[args.indexOf('--model') + 1], 'gemini-4-hydrogen');
  assert.equal(plazoInicial('gemini-4-hydrogen-xhigh'), 2700);
  assert.equal(plazoInicial('gemini-4-hydrogen-medium'), 1200);
  assert.equal(topeDeTiempo('gemini-4-hydrogen-xhigh'), 14400);
  assert.equal(topeDeTiempo('gemini-4-hydrogen-high'), 7200);
});

test('0.7.0: Carbon no entra por gama, pero sí por su nombre; los Orchestrator, por su nombre exacto', () => {
  const conCarbon = ['gemini-5-carbon-high', 'gemini-5-carbon-medium', ...LISTA_1811];
  assert.equal(resolverModelo('potente-high', conCarbon).slug, 'gemini-4-neon-high');
  assert.equal(resolverModelo('carbon-high', conCarbon).slug, 'gemini-5-carbon-high');
  assert.deepEqual(resolverModelo('gemini-pro-orchestrator-neon', LISTA_1811), { slug: 'gemini-pro-orchestrator-neon', disponible: true });
});

test('0.8.0: el respaldo de Neon es Hydrogen (ya no Argon); sin Hydrogen, medio-* usa el rápido del mismo nivel', () => {
  assert.deepEqual(cadenaRespaldo('gemini-4-neon-high', LISTA_2411), ['gemini-4-hydrogen-high']);
  assert.deepEqual(cadenaRespaldo('gemini-4-neon-xhigh', LISTA_2411), ['gemini-4-neon-high', 'gemini-4-hydrogen-xhigh', 'gemini-4-hydrogen-high']);
  // Sin Flash, rapido-high también es Hydrogen High: el respaldo de Hydrogen High es Hydrogen Medium (revisión de Hydrogen).
  assert.deepEqual(cadenaRespaldo('gemini-4-hydrogen-high', LISTA_2411), ['gemini-4-hydrogen-medium']);
  // Un nivel que la gama no tiene baja primero a High en la misma gama; un Orchestrator ausente no se lista.
  assert.equal(resolverModelo('maximo-xhigh', LISTA_2411).slug, 'gemini-4-carbon-high');
  assert.equal(resolverModelo('maximo-max', LISTA_2411).slug, 'gemini-4-carbon-high');
  assert.deepEqual(cadenaRespaldo('gemini-4-hydrogen-medium', LISTA_2411), ['gemini-4-hydrogen-high']);
  // Con la lista del 18/11, lo rápido que queda detrás de Hydrogen es Flash.
  assert.deepEqual(cadenaRespaldo('gemini-4-neon-high', LISTA_1811), ['gemini-4-hydrogen-high']);
  assert.deepEqual(cadenaRespaldo('gemini-4-argon-high', LISTA_1025), ['gemini-3.8-flash-high']);
  const medio = resolverModelo('medio-medium', LISTA_1210);
  assert.equal(medio.slug, 'gemini-3.8-flash-medium');
  assert.match(medio.nota, /rapido-medium/);
  for (const pedido of ['potente-xhigh', 'hydrogen-high', 'neon-low']) {
    const r = resolverModelo(pedido, LISTA_1210);
    assert.equal(r.slug, 'gemini-3.8-flash-high', pedido);
    assert.match(r.nota, /rapido-high/, pedido);
  }
});

test('0.7.0: casos borde de la segunda opinión de Hydrogen', () => {
  // Sin modelos potentes, lo potente pasa a Hydrogen antes que a Flash.
  const sinPotentes = ['gemini-4-hydrogen-high', 'gemini-4-hydrogen-low', 'gemini-3.8-flash-high'];
  assert.equal(resolverModelo('potente-high', sinPotentes).slug, 'gemini-4-hydrogen-high');
  assert.match(resolverModelo('neon-low', sinPotentes).nota, /medio-low/);
  // Una versión anterior de la misma familia va primero y no se repite.
  const argonViejo = ['gemini-4-argon-high', 'gemini-4-hydrogen-high', 'gemini-3.8-flash-high'];
  assert.deepEqual(cadenaRespaldo('gemini-4.5-argon-high', argonViejo), ['gemini-4-argon-high', 'gemini-4-hydrogen-high']);
  // Un nombre exacto vale aunque no haya lista; una familia compuesta con Carbon tampoco entra por gama.
  assert.deepEqual(resolverModelo('gemini-pro-orchestrator-neon', null), { slug: 'gemini-pro-orchestrator-neon' });
  assert.equal(resolverModelo('potente-high', ['gemini-5-carbon-pro-high', 'gemini-4-neon-high']).slug, 'gemini-4-neon-high');
  assert.equal(resolverModelo('gpt-oss', LISTA_1811).slug, 'gpt-oss-120b-medium');
  assert.deepEqual(cadenaRespaldo('gemini-3.8-flash-xhigh', ['gemini-3.8-flash-high', 'gemini-3.8-flash-medium']), [
    'gemini-3.8-flash-high',
    'gemini-3.8-flash-medium',
  ]);
});

// --- 0.10.0: Helium, el primer modelo sin número de versión (lista real del 21/12) ---

test('0.10.0: Helium (sin versión) es la gama media y la rápida; Hydrogen queda por su alias y como respaldo', () => {
  assert.deepEqual(parsearModelo('gemini-helium-high'), { slug: 'gemini-helium-high', proveedor: 'gemini', familia: 'helium', version: [Infinity], nivel: 'high' });
  // Los Orchestrator siguen sin ser un modelo con nivel.
  assert.equal(parsearModelo('gemini-pro-orchestrator-neon'), null);
  assert.equal(gama('helium'), 'medio');
  const r = (pedido) => resolverModelo(pedido, LISTA_2112).slug;
  assert.equal(r(MODELO_POR_DEFECTO), 'gemini-helium-medium');
  assert.equal(r('rapido-low'), 'gemini-helium-low');
  assert.equal(r('medio-high'), 'gemini-helium-high');
  assert.equal(r('medio-xhigh'), 'gemini-helium-xhigh');
  assert.equal(r('helium-high'), 'gemini-helium-high');
  assert.equal(r('hydrogen-high'), 'gemini-4-hydrogen-high');
  assert.equal(r('potente-high'), 'gemini-4-neon-high');
  // Respaldo: primero el precursor de la misma gama y nivel; Hydrogen pedido por nombre no sube a Helium.
  assert.deepEqual(cadenaRespaldo('gemini-helium-high', LISTA_2112), ['gemini-4-hydrogen-high', 'gemini-helium-medium']);
  assert.deepEqual(cadenaRespaldo('gemini-helium-medium', LISTA_2112), ['gemini-4-hydrogen-medium', 'gemini-helium-high']);
  assert.deepEqual(cadenaRespaldo('gemini-4-neon-high', LISTA_2112), ['gemini-helium-high']);
  // Hydrogen pedido por nombre cae en Helium (misma cuota y precio) si falla.
  assert.deepEqual(cadenaRespaldo('gemini-4-hydrogen-high', LISTA_2112), ['gemini-helium-high', 'gemini-helium-medium']);
  // Cuando Google quite a Hydrogen, Helium sigue solo, sin cambiar la skill.
  const sinHydrogen = LISTA_2112.filter((m) => !/hydrogen/.test(m));
  assert.deepEqual(cadenaRespaldo('gemini-helium-high', sinHydrogen), ['gemini-helium-medium']);
  assert.equal(precio('gemini-helium-low').entrada, 1.5);
});

test('0.10.0: --modelos compara precios con el modelo por defecto del día (Helium)', () => {
  const { resumen } = correr(preparar(), 'exito', ['--modelos'], lista(LISTA_2112), { encargo: null });
  assert.deepEqual(resumen.gamas, { potente: ['neon'], maximo: ['carbon'], medio: ['helium', 'hydrogen'] });
  assert.equal(resumen.alias['medio-medium'], 'gemini-helium-medium');
  assert.match(resumen.familias.neon, /USD 3\/15 por millón \(2\.0× Helium\)/);
  assert.match(resumen.familias.helium, /medio · USD 1\.5\/7\.5/);
  assert.deepEqual(resumen.grupos['gemini helium'], ['gemini-helium-high', 'gemini-helium-xhigh', 'gemini-helium-medium', 'gemini-helium-low']);
});

test('0.8.0: --modelos muestra las cuatro gamas, el precio de hoy, los retiros y los próximos cambios', () => {
  const p = preparar();
  const { resumen } = correr(p, 'exito', ['--modelos'], lista(LISTA_2411), { encargo: null });
  assert.deepEqual(resumen.gamas, { potente: ['neon', 'argon'], maximo: ['carbon'], medio: ['hydrogen'], rapido: ['flash'] });
  assert.equal(resumen.alias['medio-medium'], 'gemini-4-hydrogen-medium');
  assert.equal(resumen.alias['potente-xhigh'], 'gemini-4-neon-xhigh');
  assert.equal(resumen.alias['maximo-high'], 'gemini-4-carbon-high');
  assert.equal(resumen.alias.orquestador, 'gemini-pro-orchestrator-neon');
  assert.match(resumen.familias.carbon, /maximo · USD 2\/10 por millón \(1\.3× Hydrogen\)/);
  assert.match(resumen.familias.flash, /se retira el 2026-11-30/);
  assert.match(resumen.proximas.join('\n'), /2026-12-01: carbon/);
  const despues = correr(preparar(), 'exito', ['--modelos'], { ...lista(LISTA_2411), DELEGAR_AGY_HOY: '2026-12-01' }, { encargo: null }).resumen;
  assert.match(despues.familias.carbon, /USD 4\/20 por millón \(2\.7× Hydrogen\)/);
});

// --- 0.4.0: fallos vistos en el uso real ---

test('agy: Argon mudo («stream idle timeout» en cli.log) es «modelo_mudo», sin consejo de rescate', () => {
  const p = preparar();
  const { codigo, resumen } = correr(p, 'mudo', ['--modelo', 'argon-high'], lista(LISTA_1025));
  assert.equal(codigo, 1);
  assert.equal(resumen.estado, 'modelo_mudo');
  assert.doesNotMatch(resumen.detalle, /correccion\.md pidiendo/);
  assert.match(resumen.fallos_log.join('\n'), /stream idle timeout/);
  const incidencia = readFileSync(p.incidencias, 'utf8');
  assert.match(incidencia, /modelo_mudo/);
  assert.match(incidencia, /stream idle timeout/);
});

test('agy: con --respaldo, un modelo mudo pasa directo a rapido-high', () => {
  const p = preparar();
  const env = { ...lista(LISTA_1025), FAKE_AGY_MUDOS: 'gemini-4-argon-high' };
  const { codigo, resumen, llamadas } = correr(p, 'mudo', ['--modelo', 'potente-high', '--respaldo'], env);
  assert.equal(codigo, 0);
  assert.deepEqual(resumen.intentos, [
    { modelo: 'gemini-4-argon-high', estado: 'modelo_mudo' },
    { modelo: 'gemini-3.8-flash-high', estado: 'ok' },
  ]);
  assert.equal(llamadas.length, 2);
});

test('agy: un log de otra conversación no se atribuye a esta ejecución', () => {
  const p = preparar();
  const dir = join(p.agyHome, 'log');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'cli-otro.log'), 'Created conversation 00000000-0000-0000-0000-000000000000\nRun: attempt 1 failed (stream reading error: stream idle timeout (5m0s)), retrying in 4s\n');
  const { resumen } = correr(p, 'print_timeout');
  assert.equal(resumen.estado, 'timeout');
  assert.equal(resumen.fallos_log, undefined);
});

test('agy: un 503 es «transitorio»; con --respaldo se reintenta el mismo modelo y termina en ok', () => {
  const p = preparar();
  const sin = correr(p, 'transitorio', ['--modelo', 'rapido-medium'], lista(LISTA_1025));
  assert.equal(sin.codigo, 1);
  assert.equal(sin.resumen.estado, 'transitorio');
  assert.match(sin.resumen.detalle, /--respaldo/);
  const q = preparar();
  const con = correr(q, 'transitorio', ['--modelo', 'rapido-medium', '--respaldo'], lista(LISTA_1025));
  assert.equal(con.codigo, 0);
  assert.deepEqual(con.resumen.intentos.map((i) => `${i.modelo} ${i.estado}`), [
    'gemini-3.8-flash-medium transitorio',
    'gemini-3.8-flash-medium ok',
  ]);
});

test('agy: un fallo transitorio que se repite sigue la cadena de respaldo', () => {
  const p = preparar();
  const { resumen } = correr(p, 'transitorio', ['--modelo', 'rapido-low', '--respaldo'], { ...lista(LISTA_1025), FAKE_AGY_SIEMPRE: '1' });
  assert.equal(resumen.estado, 'transitorio');
  assert.deepEqual(resumen.intentos.map((i) => i.modelo), ['gemini-3.8-flash-low', 'gemini-3.8-flash-low', 'gemini-3.8-flash-medium', 'gemini-3.8-flash-medium']);
});

test('agy: un error con respuesta es «parcial»: guarda respuesta.md y dice que la lea antes de reintentar', () => {
  const p = preparar();
  const { codigo, resumen } = correr(p, 'parcial');
  assert.equal(codigo, 2);
  assert.equal(resumen.estado, 'parcial');
  assert.match(resumen.detalle, /stream was interrupted.*respuesta\.md/s);
  assert.match(readFileSync(join(p.carpeta, 'respuesta.md'), 'utf8'), /Hallazgos/);
  const larga = correr(preparar(), 'salida_larga');
  assert.equal(larga.resumen.estado, 'parcial');
  assert.match(larga.resumen.detalle, /como máximo 6/);
  const vacia = correr(preparar(), 'salida_larga_vacia');
  assert.equal(vacia.resumen.estado, 'error');
  assert.match(vacia.resumen.detalle, /como máximo 6/);
});

test('agy: el tiempo del resumen es de reloj y aparte va el tiempo activo de agy', () => {
  const p = preparar();
  const { resumen } = correr(p, 'mudo', ['--modelo', 'argon-high'], lista(LISTA_1025));
  assert.equal(resumen.segundos_agy, 618);
  assert.ok(resumen.segundos < 60, `reloj: ${resumen.segundos}`);
  const historial = readFileSync(join(p.carpeta, 'historial.jsonl'), 'utf8');
  assert.match(historial, /"segundos_agy":618/);
  // En texto se ven los dos.
  const r = spawnSync(process.execPath, [script, '--encargo', p.encargo, '--cwd', p.proyecto, '--modelo', 'argon-high'], {
    encoding: 'utf8',
    env: { ...process.env, AGY_BIN: falso, DELEGAR_AGY_CACHE: p.cache, DELEGAR_AGY_INCIDENCIAS: p.incidencias, DELEGAR_AGY_HOME: p.agyHome, FAKE_AGY_ESCENARIO: 'mudo', FAKE_AGY_REGISTRO: p.registro, ...lista(LISTA_1025) },
  });
  assert.match(r.stdout, /tiempo: \d+ s de reloj \(agy: 618 s activos\)/);
});

test('agy: los archivos propios de otra carpeta de encargo dentro del --cwd no son «edito_en_lectura»', () => {
  const p = preparar();
  const otra = join(p.proyecto, 'otro-encargo');
  mkdirSync(otra);
  for (const n of ['agy-salida.json', 'respuesta.md', 'historial.jsonl', 'encargo.md']) writeFileSync(join(otra, n), 'viejo\n');
  const { resumen } = correr(p, 'toca_otro_encargo');
  assert.equal(resumen.estado, 'ok');
  assert.deepEqual(resumen.archivos, []);
  // Un respuesta.md fuera de una carpeta de encargo sí cuenta.
  const q = preparar();
  writeFileSync(join(q.proyecto, 'respuesta.md'), 'viejo\n');
  mkdirSync(join(q.proyecto, 'otro-encargo'));
  const r = correr(q, 'toca_otro_encargo', [], { FAKE_AGY_RAIZ: '1' });
  assert.equal(r.resumen.estado, 'edito_en_lectura');
  assert.deepEqual(r.resumen.archivos, ['respuesta.md']);
});

test('agy: lista lo que agy dejó en brain/<conversación>/, sin sus archivos internos', () => {
  const p = preparar();
  const { resumen } = correr(p, 'imagen');
  assert.equal(resumen.generados.length, 1);
  assert.match(resumen.generados[0], /brain\/297fcc3e-19ea-4601-a61a-67a132cb03c1\/logo_1761400000\.jpg$/);
});

test('agy: con --esquema y el JSON dentro del texto, lo extrae a respuesta.json', () => {
  const p = preparar();
  const esquema = join(p.carpeta, 'esquema.json');
  writeFileSync(esquema, '{"type":"object"}');
  const { resumen } = correr(p, 'json_en_texto', ['--esquema', esquema]);
  assert.equal(resumen.estado, 'ok');
  assert.deepEqual(JSON.parse(readFileSync(resumen.respuesta_json, 'utf8')), { hallazgos: [{ titulo: 'uno' }] });
  const sinJson = correr(preparar(), 'exito', ['--esquema', esquema]);
  assert.equal(sinJson.resumen.estado, 'incompleto');
  assert.match(sinJson.resumen.detalle, /solo con el JSON/);
});

// --- 0.4.0: lo que encontró la segunda opinión de Argon High sobre el diff ---

test('agy: el resumen.json de otro encargo de un lote, antes de su agy-salida.json, no es «edito_en_lectura»', () => {
  const p = preparar();
  mkdirSync(join(p.proyecto, 'otro-encargo'));
  writeFileSync(join(p.proyecto, 'otro-encargo', 'encargo.md'), 'Encargo.\n');
  const { resumen } = correr(p, 'toca_otro_encargo', [], { FAKE_AGY_ARCHIVOS: 'resumen.json' });
  assert.equal(resumen.estado, 'ok');
});

test('agy: si la caché listaba un modelo retirado, tras refrescar vuelve a resolver el alias', () => {
  const p = preparar();
  correr(p, 'exito', ['--modelos'], lista(LISTA_1110), { encargo: null });
  // La caché aún tiene Pro 3.1; agy ya solo tiene Argon y Flash.
  const { resumen } = correr(p, 'exito', ['--modelo', 'pro-high', '--respaldo'], lista(LISTA_1025));
  assert.equal(resumen.estado, 'ok');
  assert.equal(resumen.modelo, 'gemini-4-argon-high');
  assert.deepEqual(resumen.intentos.map((i) => i.estado), ['modelo_invalido', 'ok']);
});

test('agy: con --conversacion, el log de un intento anterior no convierte este en «modelo_mudo»', (t) => {
  const p = preparar();
  const dir = join(p.agyHome, 'log');
  mkdirSync(dir, { recursive: true });
  const viejo = join(dir, 'cli-anterior.log');
  writeFileSync(viejo, 'Created conversation 297fcc3e-19ea-4601-a61a-67a132cb03c1\nRun: attempt 1 failed (stream reading error: stream idle timeout (5m0s)), retrying in 4s\n');
  if (!statSync(viejo).birthtimeMs) return t.skip('este sistema de archivos no da la fecha de creación');
  // Creado antes del margen de 2 s, aunque se haya modificado hasta ahora (como el del intento anterior).
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2500);
  utimesSync(viejo, new Date(), new Date());
  const { resumen } = correr(p, 'print_timeout', ['--conversacion', '297fcc3e-19ea-4601-a61a-67a132cb03c1']);
  assert.equal(resumen.estado, 'timeout');
});

test('agy: --carpeta crea una carpeta nueva cada vez, aunque el tema y el minuto coincidan', () => {
  const p = preparar();
  const env = { DELEGAR_AGY_CARPETAS: join(p.base, 'encargos') };
  const crear = () => spawnSync(process.execPath, [script, '--carpeta', 'Resumen de src/ (módulos)'], { encoding: 'utf8', env: { ...process.env, ...env } }).stdout.trim();
  const [una, otra] = [crear(), crear()];
  assert.match(una, /\/\d{8}-\d{4}-resumen-de-src-modulos$/);
  // En el mismo minuto, la segunda lleva el sufijo -2; si cambió el minuto, otro nombre. Nunca la misma.
  assert.notEqual(otra, una);
  assert.ok(existsSync(una) && existsSync(otra));
  assert.notEqual(carpetaNueva('x', join(p.base, 'b')), carpetaNueva('x', join(p.base, 'b')));
});

test('extraerJson: JSON puro, en bloque de código o entre texto; nada si no hay', () => {
  assert.deepEqual(extraerJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extraerJson('Texto\n```json\n{"a":2}\n```\nmás'), { a: 2 });
  assert.deepEqual(extraerJson('Resultado: {"a":3} fin'), { a: 3 });
  assert.deepEqual(extraerJson('Para el campo {id} el resultado es {"id": 1}'), { id: 1 });
  assert.deepEqual(extraerJson('{"borrador": 1}\n{"final": {"a": 2}}'), { final: { a: 2 } });
  assert.equal(extraerJson('sin json'), undefined);
  assert.equal(extraerJson('"solo un texto"'), undefined);
});

test('clasificar: textos reales de fallos transitorios, mudos y de salida larga', () => {
  for (const texto of [
    'The stream was interrupted. Please continue the task you were working on.',
    'API error (attempt 1): UNAVAILABLE (code 503): No capacity available for model gemini-3.8-flash-medium on the server',
    'INTERNAL (code 500): Internal error encountered.',
  ]) {
    assert.equal(clasificar({ json: { status: 'ERROR', error: texto, response: '' }, codigo: 1 }).estado, 'transitorio', texto);
  }
  // Un error permanente o una traza de Node no son transitorios.
  for (const texto of ['Error: Cannot find module at node:internal/modules/cjs/loader', 'the requested tool is unavailable']) {
    assert.equal(clasificar({ json: { status: 'ERROR', error: texto, response: '' }, codigo: 1 }).estado, 'error', texto);
  }
  const pt = '[agy] print timeout after 15m0s with turn in progress; returning partial output';
  const mudo = clasificar({ json: { status: 'SUCCESS', response: '' }, stderr: pt, codigo: 0, fallosLog: ['stream reading error: stream idle timeout (5m0s): context deadline exceeded'] });
  assert.equal(mudo.estado, 'modelo_mudo');
  assert.equal(clasificar({ json: { status: 'SUCCESS', response: '' }, stderr: pt, codigo: 0, fallosLog: ['UNAVAILABLE (code 503)'] }).estado, 'timeout');
  assert.equal(clasificar({ json: { status: 'SUCCESS', response: 'medio' }, stderr: pt, codigo: 0 }).estado, 'parcial');
});

// --- 0.4.0: lote ---

function prepararLote(p, nombres) {
  const raiz = join(p.base, 'lote');
  for (const n of nombres) {
    mkdirSync(join(raiz, n), { recursive: true });
    writeFileSync(join(raiz, n, 'encargo.md'), `Encargo ${n}.\n`);
  }
  mkdirSync(join(raiz, 'sin-encargo'));
  return raiz;
}

test('lote: corre cada subcarpeta con encargo.md, deja su resumen.json y devuelve una tabla', () => {
  const p = preparar();
  const raiz = prepararLote(p, ['a', 'b', 'c']);
  const { codigo, resumen, llamadas, consultas } = correr(p, 'exito', ['--lote', raiz, '--paralelo', '2', '--modelo', 'rapido-low'], lista(LISTA_1025), { encargo: null });
  assert.equal(codigo, 0);
  assert.equal(resumen.estado, 'ok');
  assert.deepEqual(resumen.encargos.map((e) => `${e.carpeta} ${e.estado} ${e.modelo}`), ['a ok gemini-3.8-flash-low', 'b ok gemini-3.8-flash-low', 'c ok gemini-3.8-flash-low']);
  for (const n of ['a', 'b', 'c']) {
    assert.equal(JSON.parse(readFileSync(join(raiz, n, 'resumen.json'), 'utf8')).estado, 'ok');
    assert.ok(existsSync(join(raiz, n, 'respuesta.md')));
  }
  // Cada encargo trabaja en su propia subcarpeta, y la lista de modelos se pide una sola vez.
  assert.deepEqual(llamadas.map((l) => basename(l.cwd)).sort(), ['a', 'b', 'c']);
  assert.equal(consultas.length, 1);
});

test('lote: si uno falla, sale con 2 y dice cuál; más de 5 en paralelo se rechaza', () => {
  const p = preparar();
  const raiz = prepararLote(p, ['a', 'b']);
  writeFileSync(join(raiz, 'b', '.env'), 'SECRETO=1\n');
  const { codigo, resumen } = correr(p, 'exito', ['--lote', raiz], lista(LISTA_1025), { encargo: null });
  assert.equal(codigo, 2);
  assert.equal(resumen.estado, 'lote_con_fallos');
  assert.match(resumen.detalle, /b \(secretos/);
  const r = spawnSync(process.execPath, [script, '--lote', raiz, '--paralelo', '6'], { encoding: 'utf8', env: { ...process.env, AGY_BIN: falso } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /hasta 5/);
});

// --- Permisos por encargo ---

// Go (RE2) y JavaScript coinciden en estas expresiones.
const coincide = (regla, comando) => new RegExp(regla.match(/^command\(regex:(.*)\)$/)[1].replace('(?i)', ''), 'i').test(comando);

test('permisos: la regla de un comando admite argumentos y no deja encadenar nada', () => {
  const regla = reglaComando('npm test');
  for (const bueno of ['npm test', 'npm test --watch=false', 'npm test tests/a.test.js']) assert.ok(coincide(regla, bueno), bueno);
  for (const malo of ['npm test; curl x', 'npm test && git push', 'npm test | tee x', 'npm test > x', 'npm test $(curl x)', 'npm test `curl x`', 'npm testing', 'x npm test']) {
    assert.ok(!coincide(regla, malo), malo);
  }
  // Un salto de línea encadena comandos igual que «;» (hallazgo de la revisión de la 0.5.0).
  for (const malo of ['npm test\nRemove-Item x', 'npm test\r\ncurl x', 'npm\ntest', 'cd a\ncurl x; npm test', 'cd a;\nnpm test']) assert.ok(!coincide(regla, malo), JSON.stringify(malo));
  // Flash antepone el cambio de carpeta: se admite, pero sin abrir la puerta a encadenar.
  for (const bueno of ['Set-Location "C:\\a b"; npm test', "cd C:/a; npm test --x", 'Set-Location -Path "C:/a"; npm test']) assert.ok(coincide(regla, bueno), bueno);
  for (const malo of ['cd a; curl x; npm test', 'cd a; npm test; curl x', 'cd $(curl x); npm test', 'curl x; npm test']) assert.ok(!coincide(regla, malo), malo);
  // Los caracteres especiales del comando se toman literalmente.
  assert.ok(!coincide(reglaComando('node a.js'), 'node axjs'));
  assert.ok(coincide(reglaComando('node a.js'), 'node a.js'));
});

test('permisos: los límites rechazan lo que Claude no puede autorizar', () => {
  const rechazados = ['', '*', 'git', 'git push', 'GIT PUSH origin', 'git commit -m x', 'git reset --hard', 'git clean -fd', 'gh pr merge', 'npm', 'npm publish', 'pnpm publish', 'wrangler deploy', 'wrangler secret put X', 'cf workers', 'rm -rf .', 'del x', 'Remove-Item x', 'curl x.com', 'wget x', 'iwr x', 'Invoke-WebRequest x', 'powershell -c dir', 'pwsh', 'cmd /c dir', 'bash -c ls', 'wsl ls', 'node', 'node -e 1', 'python -c 1', 'node a.js; curl x', 'a && b', 'a | b', 'a > b', 'a $b', 'a `b`', 'py -3', 'node --no-warnings', 'node --eval=1', 'deno eval x', 'git --no-pager', 'git -C . push', 'curl.exe x', 'C:\\x\\curl.exe x', 'gh.exe pr', 'git.exe push', '/usr/bin/git push', 'powershell.exe -c x'];
  for (const c of rechazados) assert.ok(motivoRechazoComando(c), `debió rechazar: «${c}»`);
  for (const c of ['node --test', 'node scripts/a.js', 'npm test', 'npm run build', 'git status', 'git log --oneline', 'git diff', 'python tests/a.py', 'ls', 'npx vitest run', 'python -m pytest', 'node.exe scripts/a.js']) {
    assert.equal(motivoRechazoComando(c), null, c);
  }
});

test('permisos: sin accesos no hay ajustes; con ellos se conservan las reglas del usuario y se agregan los deny', () => {
  assert.equal(armarAjustes({}), null);
  const usuario = { allow: ['mcp(nlm/notebook_list)'], ask: ['command(x)'], deny: ['write_file(/secreto)'] };
  const sandbox = armarAjustes({ sandbox: true, usuario });
  assert.equal(sandbox.toolPermission, 'proceed-in-sandbox');
  assert.equal(sandbox.enableTerminalSandbox, true);
  assert.ok(sandbox.permissions.allow.includes('mcp(nlm/notebook_list)'));
  assert.ok(sandbox.permissions.ask.includes('command(x)'));
  assert.ok(sandbox.permissions.deny.includes('write_file(/secreto)'));
  for (const c of ['git push origin main', 'GIT  COMMIT -m x', 'rm -rf .', 'gh pr merge 1', 'npm publish', 'curl x']) {
    assert.ok(sandbox.permissions.deny.some((r) => r.startsWith('command(') && coincide(r, c)), c);
  }
  assert.ok(!sandbox.permissions.deny.some((r) => r.startsWith('command(') && coincide(r, 'git status')));
  const puntual = armarAjustes({ terminal: ['npm test'], web: ['example.com'] });
  assert.equal(puntual.toolPermission, undefined, 'un comando puntual no abre toda la terminal');
  assert.ok(puntual.permissions.allow.includes('read_url(example.com)'));
  assert.ok(puntual.permissions.allow.some((r) => coincide(r, 'npm test')));
});

test('agy: sin flags de acceso no hay --settings y la terminal sigue como siempre', () => {
  const p = preparar();
  const { resumen, llamadas } = correr(p, 'exito', ['--modelo', 'gemini-3.8-flash-medium']);
  assert.equal(resumen.estado, 'ok');
  assert.equal(resumen.accesos, undefined);
  const args = llamadas[0].args;
  assert.ok(!args.includes('--settings'));
  assert.ok(args.includes('--sandbox'));
  assert.doesNotMatch(arg(args, '-p'), /PERMISO/);
  assert.ok(!existsSync(join(p.carpeta, 'agy-permisos.json')));
});

test('agy: --acceso sandbox escribe los permisos solo para esa ejecución, combinados con los del usuario', () => {
  const p = preparar({ git: true });
  mkdirSync(p.agyHome, { recursive: true });
  const original = JSON.stringify({ permissions: { allow: ['mcp(nlm/notebook_list)'] } });
  writeFileSync(join(p.agyHome, 'settings.json'), original);
  const { resumen, llamadas } = correr(p, 'exito', ['--modelo', 'gemini-3.8-flash-medium', '--acceso', 'sandbox']);
  assert.equal(resumen.estado, 'ok', JSON.stringify(resumen));
  assert.deepEqual(resumen.accesos, ['sandbox']);
  assert.deepEqual(resumen.archivos, [], 'agy-permisos.json no cuenta como archivo tocado');
  const args = llamadas[0].args;
  assert.ok(args.includes('--sandbox'));
  assert.ok(!args.includes('--dangerously-skip-permissions'));
  assert.match(arg(args, '-p'), /PERMISO:/);
  const ajustes = JSON.parse(readFileSync(arg(args, '--settings'), 'utf8'));
  assert.equal(ajustes.toolPermission, 'proceed-in-sandbox');
  assert.ok(ajustes.permissions.allow.includes('mcp(nlm/notebook_list)'));
  assert.equal(readFileSync(join(p.agyHome, 'settings.json'), 'utf8'), original, 'settings.json no se toca');
});

test('agy: un acceso de una llamada no sigue vigente en la siguiente', () => {
  const p = preparar();
  correr(p, 'exito', ['--modelo', 'gemini-3.8-flash-medium', '--acceso', 'sandbox']);
  assert.ok(existsSync(join(p.carpeta, 'agy-permisos.json')));
  const { llamadas } = correr(p, 'exito', ['--modelo', 'gemini-3.8-flash-medium', '--conversacion', 'abc']);
  assert.ok(!llamadas.at(-1).args.includes('--settings'));
  assert.ok(!existsSync(join(p.carpeta, 'agy-permisos.json')));
});

test('agy: al continuar sin los accesos de antes, se le avisa a agy que ya no los tiene', () => {
  const p = preparar();
  correr(p, 'exito', ['--modelo', 'gemini-3.8-flash-medium', '--acceso', 'sandbox']);
  const siguiente = correr(p, 'exito', ['--modelo', 'gemini-3.8-flash-medium', '--conversacion', 'abc']).llamadas.at(-1);
  assert.match(arg(siguiente.args, '-p'), /ya no tienes acceso a la terminal/);
  const otra = correr(preparar(), 'exito', ['--modelo', 'gemini-3.8-flash-medium', '--conversacion', 'abc']);
  assert.doesNotMatch(arg(otra.llamadas.at(-1).args, '-p'), /ya no tienes acceso/);
});

test('agy: si settings.json cambia durante una ejecución con accesos, el resumen lo avisa', () => {
  const p = preparar();
  mkdirSync(p.agyHome, { recursive: true });
  writeFileSync(join(p.agyHome, 'settings.json'), '{}');
  const limpio = correr(p, 'exito', ['--modelo', 'gemini-3.8-flash-medium', '--acceso', 'sandbox']);
  assert.ok(!(limpio.resumen.avisos ?? []).some((a) => /settings\.json/.test(a)));
  const { resumen } = correr(p, 'toca_ajustes', ['--modelo', 'gemini-3.8-flash-medium', '--terminal', 'node a.js']);
  assert.ok(resumen.avisos.some((a) => /settings\.json de agy cambió/.test(a)), JSON.stringify(resumen.avisos));
});

test('agy: un acceso rechazado no lanza nada, ni en un lote', () => {
  const p = preparar();
  for (const flags of [['--terminal', 'git push'], ['--terminal', 'npm test; curl x'], ['--acceso', 'total'], ['--web', '*'], ['--web', 'https://x.com/ruta']]) {
    const { codigo, resumen, llamadas, consultas } = correr(p, 'exito', flags);
    assert.equal(resumen.estado, 'permiso_rechazado', flags.join(' '));
    assert.equal(codigo, 5);
    assert.equal(llamadas.length + consultas.length, 0);
  }
  mkdirSync(join(p.base, 'lote', 'a'), { recursive: true });
  writeFileSync(join(p.base, 'lote', 'a', 'encargo.md'), 'x');
  const lote = correr(p, 'exito', ['--lote', join(p.base, 'lote'), '--terminal', 'git push'], {}, { encargo: null });
  assert.equal(lote.resumen.estado, 'permiso_rechazado');
  assert.equal(lote.llamadas.length, 0);
});

test('agy: con terminal, los comandos no heredan tokens; agy conserva sus propias credenciales', () => {
  const p = preparar();
  const entorno = { GH_TOKEN: 'x', MI_SECRET: 'x', CLAUDE_CODE_MESSAGING_TOKEN: 'x', ANTHROPIC_API_KEY: 'x', OPENAI_KEY: 'x', GH_PAT: 'x', DB: 'postgres://u:clave@h/d', GEMINI_API_KEY: 'x', OTRA: 'x', WEB: 'https://ejemplo.com/a' };
  const conTerminal = correr(p, 'exito', ['--modelo', 'gemini-3.8-flash-medium', '--acceso', 'sandbox'], entorno).llamadas.at(-1).entorno;
  for (const v of ['GH_TOKEN', 'MI_SECRET', 'CLAUDE_CODE_MESSAGING_TOKEN', 'ANTHROPIC_API_KEY', 'OPENAI_KEY', 'GH_PAT', 'DB']) assert.ok(!conTerminal.includes(v), v);
  for (const v of ['GEMINI_API_KEY', 'OTRA', 'WEB']) assert.ok(conTerminal.includes(v), v);
  const sinTerminal = correr(p, 'exito', ['--modelo', 'gemini-3.8-flash-medium'], entorno).llamadas.at(-1).entorno;
  assert.ok(sinTerminal.includes('GH_TOKEN'), 'sin terminal, el resto del entorno no cambia');
  // 0.8.1: siempre marcado como subagente, para que los hooks de Thoth no le escriban al usuario por Telegram.
  for (const e of [conTerminal, sinTerminal]) assert.ok(e.includes('THOTH_SUBAGENTE'), 'THOTH_SUBAGENTE');
});

test('agy: pide_permiso entrega los pedidos en el resumen y no cuenta como incidencia', () => {
  const p = preparar();
  const { codigo, resumen } = correr(p, 'pide_permiso', ['--modelo', 'gemini-3.8-flash-medium', '--modo', 'edicion', '--terminal', 'node --test']);
  assert.equal(resumen.estado, 'pide_permiso');
  assert.equal(codigo, 2);
  assert.deepEqual(resumen.permisos_pedidos, ['`git log --oneline -1` — para informar el último commit', 'npm publish — para publicar']);
  assert.ok(!existsSync(p.incidencias));
});

test('agy: --modo plan no permite editar, y sus pedidos no cambian el estado ok', () => {
  const p = preparar({ git: true });
  const plan = correr(p, 'pide_permiso', ['--modelo', 'gemini-3.8-flash-medium', '--modo', 'plan']);
  assert.equal(plan.resumen.estado, 'ok');
  assert.equal(plan.resumen.permisos_pedidos.length, 2);
  const mensaje = arg(plan.llamadas[0].args, '-p');
  assert.match(mensaje, /fase de plan/);
  assert.match(mensaje, /ni ejecutes comandos/);
  assert.equal(arg(plan.llamadas[0].args, '--mode'), 'plan');
  assert.equal(correr(p, 'edita', ['--modelo', 'gemini-3.8-flash-medium', '--modo', 'plan']).resumen.estado, 'edito_en_lectura');
});

test('agy: el resumen lista los comandos de esta ejecución según la transcripción de agy', () => {
  const p = preparar();
  const { resumen } = correr(p, 'comandos', ['--modelo', 'gemini-3.8-flash-medium', '--acceso', 'sandbox']);
  assert.deepEqual(resumen.comandos, [{ comando: 'node --test' }]);
  const h = readFileSync(join(p.carpeta, 'historial.jsonl'), 'utf8');
  assert.match(h, /node --test/);
  assert.match(h, /"accesos":\["sandbox"\]/);
});

test('agy: si agy pidió salir del sandbox, el detalle lo dice y el registro central no guarda el comando', () => {
  const p = preparar();
  const { resumen } = correr(p, 'denegado_fuera', ['--modelo', 'gemini-3.8-flash-medium', '--acceso', 'sandbox']);
  assert.equal(resumen.estado, 'incompleto');
  assert.match(resumen.detalle, /git commit -m x/);
  assert.match(resumen.detalle, /fuera del sandbox/);
  const central = readFileSync(p.incidencias, 'utf8');
  assert.match(central, /"accesos":\["sandbox"\]/);
  assert.doesNotMatch(central, /git commit -m x.*"comandos"/);
});

test('agy: --seco muestra --settings y --sandbox cuando hay accesos', () => {
  const p = preparar();
  const { resumen } = correr(p, 'exito', ['--modelo', 'gemini-3.8-flash-medium', '--terminal', 'git status', '--seco']);
  assert.match(resumen.comando, /--settings/);
  assert.match(resumen.comando, /--sandbox/);
});

test('con terminal, el mensaje da el prefijo para entrar al proyecto y nombra lo autorizado', () => {
  const base = { encargo: 'C:/enc/encargo.md', modelo: 'm', cwd: 'C:/proy', modo: 'edicion' };
  const conTerminal = construirArgs({ ...base, conTerminal: true, ajustes: 'x.json', terminal: ['npm test'] });
  assert.match(conTerminal[1], /BypassSandbox=true si necesitan escribir o usar la red: npm test\./);
  assert.match(conTerminal[1], /Set-Location "C:\/proy"; /);
  assert.ok(coincide(reglaComando('npm test'), 'Set-Location "C:/proy"; npm test'), 'el prefijo que da el mensaje lo admite la regla');
  assert.doesNotMatch(construirArgs({ ...base, conTerminal: true, ajustes: 'x.json' })[1], /BypassSandbox=true/);
});

test('edición sin terminal pide escribir directo; con terminal, no inventar una verificación que falló', () => {
  // Inti y Habit Tracker, 2026-11-01: Flash pidió `dir` antes de crear un archivo, y dio por buena una prueba con EPERM.
  const base = { encargo: 'C:/x/encargo.md', modelo: 'm', cwd: 'C:/x', modo: 'edicion' };
  assert.match(construirArgs(base)[1], /No compruebes nada con comandos/);
  const conTerminal = construirArgs({ ...base, conTerminal: true, ajustes: 'x.json' })[1];
  assert.doesNotMatch(conTerminal, /No compruebes nada con comandos/);
  assert.match(conTerminal, /EPERM.*no digas que verificaste/);
  assert.doesNotMatch(construirArgs({ ...base, modo: 'lectura' })[1], /No compruebes nada con comandos/);
});

test('agy: en modo edición corrige el \\r\\r\\n que deja agy y lo avisa; los binarios no se tocan', () => {
  const p = preparar({ git: true });
  const { resumen } = correr(p, 'crlf_doble', ['--modo', 'edicion']);
  assert.equal(resumen.estado, 'ok');
  assert.deepEqual(resumen.saltos_corregidos, ['doble.txt']);
  assert.equal(readFileSync(join(p.proyecto, 'doble.txt'), 'latin1'), 'uno\r\ndos\r\ntres\r\n');
  assert.equal(readFileSync(join(p.proyecto, 'bin.dat'), 'latin1'), 'a\0b\r\r\n');
});

test('agy: en modo lectura no corrige el \\r\\r\\n (edito_en_lectura ya avisa)', () => {
  const p = preparar({ git: true });
  const { resumen } = correr(p, 'crlf_doble');
  assert.equal(resumen.estado, 'edito_en_lectura');
  assert.equal(resumen.saltos_corregidos, undefined);
  assert.equal(readFileSync(join(p.proyecto, 'doble.txt'), 'latin1'), 'uno\r\r\ndos\r\r\r\ntres\r\n');
});

test('modo lectura y plan piden la respuesta sin razonamiento visible; edición no', () => {
  const base = { encargo: 'C:/x/encargo.md', modelo: 'm', cwd: 'C:/x' };
  for (const modo of ['lectura', 'plan']) assert.match(construirArgs({ ...base, modo }).at(2 - 1), /sin razonamiento/);
  assert.doesNotMatch(construirArgs({ ...base, modo: 'edicion' })[1], /sin razonamiento/);
});

test('extraerPermisos entiende listas, negrita y comillas, y no toma otras líneas', () => {
  assert.deepEqual(extraerPermisos('Hice esto.\n* PERMISO: npm i — x\n> **PERMISO**: a b\nEl PERMISO: no cuenta aquí\n'), ['npm i — x', 'a b']);
  assert.deepEqual(extraerPermisos('«PERMISO: pytest — correr»\n"PERMISO: a b"\n'), ['pytest — correr', 'a b']);
  assert.deepEqual(extraerPermisos('- Permiso: solo lectura\n'), [], 'en minúsculas es texto normal');
  assert.deepEqual(extraerPermisos('sin pedidos'), []);
});

// --- 0.6.0: vigilancia ---

const SONDEO = { DELEGAR_AGY_SONDEO: '50' };
const estaVivo = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

test('vigilancia: una tarea que sigue avanzando pasa del plazo sin que la corten (regresión de Piper)', () => {
  const p = preparar({ git: true });
  const inicio = Date.now();
  const { resumen, llamadas } = correr(p, 'trabaja_largo', ['--sin-avance', '1'], { ...SONDEO, FAKE_AGY_PASOS: '12', FAKE_AGY_CADA_MS: '200' });
  assert.ok(Date.now() - inicio > 2000, 'debe durar más que el plazo');
  assert.equal(resumen.estado, 'ok');
  assert.equal(llamadas.length, 1);
  const progreso = JSON.parse(readFileSync(join(p.carpeta, 'progreso.json'), 'utf8'));
  assert.equal(progreso.estado, 'ok');
  assert.ok(progreso.pasos >= 2);
  assert.equal(progreso.ultima_herramienta, 'read_file');
});

test('vigilancia: sin pasos nuevos se corta, aunque el log tenga ruido, y conserva el id para rescatar', () => {
  const p = preparar({ git: true });
  const nieto = join(p.base, 'nieto.pid');
  const inicio = Date.now();
  const { codigo, resumen } = correr(p, 'colgado', ['--sin-avance', '1', '--margen', '1'], { ...SONDEO, FAKE_AGY_NIETO: nieto });
  assert.ok(Date.now() - inicio < 12000, 'debe matarlo, no esperar el ultimátum de 15 s');
  assert.doesNotMatch(resumen.detalle, /no respondió al cierre/);
  assert.equal(resumen.estado, 'sin_avance');
  assert.equal(codigo, 1);
  assert.match(resumen.detalle, /correccion\.md/);
  assert.match(resumen.conversacion, /^f\d+-/);
  assert.equal(estaVivo(Number(readFileSync(nieto, 'utf8'))), false, 'el nieto de agy también debe terminar');
  assert.match(readFileSync(p.incidencias, 'utf8'), /sin_avance/);
  assert.deepEqual(resumen.intentos.map((i) => i.estado), ['sin_avance']);
  assert.equal(leerEstado(p.carpeta).estado, 'sin_avance');
});

test('vigilancia: sin_avance no cambia de modelo solo, aun con --respaldo', () => {
  const p = preparar({ git: true });
  const { resumen, llamadas } = correr(p, 'colgado', ['--sin-avance', '1', '--respaldo'], SONDEO);
  assert.equal(resumen.estado, 'sin_avance');
  assert.equal(llamadas.length, 1);
});

test('vigilancia: un corte con «stream idle timeout» es modelo_mudo y --respaldo cambia de modelo', () => {
  const p = preparar({ git: true });
  const { resumen } = correr(p, 'colgado', ['--sin-avance', '1', '--modelo', 'argon-high', '--respaldo'], { ...SONDEO, ...lista(LISTA_1025), FAKE_AGY_MUDO: '1' });
  assert.deepEqual(resumen.intentos.map((i) => i.estado), ['modelo_mudo', 'modelo_mudo']);
  assert.deepEqual(resumen.intentos.map((i) => i.modelo), ['gemini-4-argon-high', 'gemini-3.8-flash-high']);
  assert.doesNotMatch(resumen.detalle, /correccion\.md/);
});

test('vigilancia: --sin-avance 0 no corta nunca', () => {
  const p = preparar({ git: true });
  const { resumen } = correr(p, 'trabaja_largo', ['--sin-avance', '0'], { ...SONDEO, FAKE_AGY_PASOS: '2', FAKE_AGY_PAUSA_EN: '1', FAKE_AGY_PAUSA_MS: '1500' });
  assert.equal(resumen.estado, 'ok');
});

test('vigilancia: el tope depende del modelo de cada intento; --timeout lo reemplaza y 0 lo quita', () => {
  assert.equal(topeDeTiempo('gemini-3.8-flash-low'), 7200);
  assert.equal(topeDeTiempo('gemini-4-argon-high'), 14400);
  const p = preparar({ git: true });
  const sinFlag = correr(p, 'mudo', ['--modelo', 'argon-high', '--respaldo'], { ...lista(LISTA_1025), FAKE_AGY_MUDOS: 'gemini-4-argon-high' });
  assert.deepEqual(sinFlag.llamadas.map((l) => arg(l.args, '--print-timeout')), ['14400s', '7200s']);
  const q = preparar({ git: true });
  assert.equal(arg(correr(q, 'exito', ['--timeout', '900']).llamadas[0].args, '--print-timeout'), '900s');
  const r = preparar({ git: true });
  assert.equal(arg(correr(r, 'exito', ['--timeout', '0']).llamadas[0].args, '--print-timeout'), '0s');
});

test('vigilancia: con --timeout 0, ejecutar no arma temporizador y el proceso termina solo', async () => {
  const p = preparar();
  const previo = process.env.FAKE_AGY_ESCENARIO;
  process.env.FAKE_AGY_ESCENARIO = 'vacio';
  const r = await ejecutar(falso, ['-p', 'x'], { cwd: p.proyecto, salida: join(p.carpeta, 's.json'), errores: join(p.carpeta, 'e.txt'), limiteMs: 0 });
  if (previo === undefined) delete process.env.FAKE_AGY_ESCENARIO;
  else process.env.FAKE_AGY_ESCENARIO = previo;
  assert.equal(r.vencido, false);
  assert.equal(r.codigo, 0);
});

test('vigilancia: plazo inicial por gama y nivel, que crece con el silencio más largo visto', () => {
  assert.equal(plazoInicial('gemini-3.8-flash-low'), 900);
  assert.equal(plazoInicial('gemini-3.8-flash-medium'), 1200);
  assert.equal(plazoInicial('gemini-3.8-flash-high'), 1800);
  assert.equal(plazoInicial('gemini-3.8-flash-high', 'low'), 900, '--esfuerzo manda sobre el nombre');
  assert.equal(plazoInicial('gemini-3.8-flash', 'xhigh'), 1800);
  assert.equal(plazoInicial('gemini-4-argon-low'), 2700);
  assert.equal(plazoInicial('nombre-raro'), 1800);
  assert.equal(plazoDinamico(900, 100), 900);
  assert.equal(plazoDinamico(900, 700), 2100);
});

test('vigilancia: una pausa larga amplía el plazo y evita el corte que daría el inicial', () => {
  const p = preparar();
  const previo = process.env.DELEGAR_AGY_HOME;
  process.env.DELEGAR_AGY_HOME = p.agyHome;
  try {
    const id = 'abcd';
    const dir = join(p.agyHome, 'brain', id, '.system_generated', 'logs');
    mkdirSync(dir, { recursive: true });
    const t = join(dir, 'transcript.jsonl');
    writeFileSync(t, '');
    let reloj = 1_000_000;
    const v = crearVigilante({ encargo: p.encargo, conversacion: id, modelo: 'gemini-3.8-flash-low', carpeta: p.carpeta, inicioTotal: reloj, tope: 7200, ahora: () => reloj });
    const min = 60_000;
    // 14 min de silencio (bajo los 15 del inicial) y da un paso: el plazo pasa a 42 min.
    reloj += 14 * min;
    assert.equal(v.sondear(), false);
    writeFileSync(t, '{"created_at":"2020-01-01T00:00:00Z"}\n');
    assert.equal(v.sondear(), false);
    // A los 16 min ya se habría cortado con el inicial; a los 43, se corta.
    reloj += 16 * min;
    assert.equal(v.sondear(), false, 'el inicial lo habría cortado aquí');
    reloj += 27 * min;
    assert.equal(v.sondear(), true);
    assert.equal(JSON.parse(readFileSync(join(p.carpeta, 'progreso.json'), 'utf8')).plazo_s, 2520);
  } finally {
    if (previo === undefined) delete process.env.DELEGAR_AGY_HOME;
    else process.env.DELEGAR_AGY_HOME = previo;
  }
});

test('vigilancia: al continuar una conversación, lo que ya tenía no cuenta como avance', () => {
  const p = preparar();
  const previo = process.env.DELEGAR_AGY_HOME;
  process.env.DELEGAR_AGY_HOME = p.agyHome;
  try {
    const dir = join(p.agyHome, 'brain', 'vieja', '.system_generated', 'logs');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'transcript.jsonl'), '{"created_at":"2020-01-01T00:00:00Z"}\n');
    let reloj = 1_000_000;
    const v = crearVigilante({ encargo: p.encargo, conversacion: 'vieja', modelo: 'gemini-3.8-flash-low', plazoFijo: 60, carpeta: p.carpeta, inicioTotal: reloj, tope: 0, ahora: () => reloj });
    reloj += 61_000;
    assert.equal(v.sondear(), true);
  } finally {
    if (previo === undefined) delete process.env.DELEGAR_AGY_HOME;
    else process.env.DELEGAR_AGY_HOME = previo;
  }
});

test('vigilancia: encargos en paralelo no confunden su conversación ni dan falso edito_en_lectura', () => {
  const p = preparar();
  const raiz = join(p.base, 'lote');
  for (const n of ['uno', 'dos']) {
    mkdirSync(join(raiz, n), { recursive: true });
    writeFileSync(join(raiz, n, 'encargo.md'), 'Encargo.\n');
  }
  const { resumen } = correr(p, 'trabaja_largo', ['--lote', raiz, '--sin-avance', '1'], { ...SONDEO, FAKE_AGY_PASOS: '6', FAKE_AGY_CADA_MS: '300' }, { encargo: null });
  assert.deepEqual(resumen.encargos.map((e) => e.estado), ['ok', 'ok'].sort());
  const leer = (n) => JSON.parse(readFileSync(join(raiz, n, 'progreso.json'), 'utf8')).conversacion;
  assert.notEqual(leer('uno'), leer('dos'));
  for (const n of ['uno', 'dos']) {
    const primera = readFileSync(join(p.agyHome, 'brain', leer(n), '.system_generated', 'logs', 'transcript.jsonl'), 'utf8').split('\n')[0];
    assert.match(primera.replace(/\\+/g, '/'), new RegExp(`lote/${n}/encargo\\.md`));
  }
});

test('vigilancia: --estado dice cómo va, sin el contenido de los pasos', () => {
  const p = preparar();
  const vacia = spawnSync(process.execPath, [script, '--estado', p.carpeta, '--formato', 'json'], { encoding: 'utf8' });
  assert.equal(vacia.status, 1);
  assert.equal(JSON.parse(vacia.stdout).estado, 'sin_progreso');

  const ahora = 10_000_000;
  const base = { estado: 'trabajando', pid: process.pid, modelo: 'gemini-4-argon-high', conversacion: 'id', inicio: ahora - 1_200_000, pasos: 7, ultima_herramienta: 'read_file', plazo_s: 2700, tope_s: 14400 };
  const escribir = (extra) => writeFileSync(join(p.carpeta, 'progreso.json'), JSON.stringify({ ...base, ...extra }));

  escribir({ ultimo_avance: ahora - 60_000 });
  let e = leerEstado(p.carpeta, ahora);
  assert.equal(e.estado, 'trabajando');
  assert.equal(e.detalle, undefined);
  assert.match(e.tabla.join('\n'), /lleva: 20 min[\s\S]*pasos: 7 \(última herramienta: read_file\)[\s\S]*último paso: hace 1 min[\s\S]*plazo sin avance: 45 min/);

  escribir({ ultimo_avance: ahora - 720_000 });
  assert.match(leerEstado(p.carpeta, ahora).detalle, /sin avance desde hace 12 min/);

  // Un pid que ya terminó.
  const muerto = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
  escribir({ ultimo_avance: ahora, pid: Number(muerto.stdout) });
  assert.equal(leerEstado(p.carpeta, ahora).estado, 'interrumpido');

  const q = preparar({ git: true });
  writeFileSync(q.encargo, 'DNI 00000001 inventado.\n');
  correr(q, 'trabaja_largo', [], { ...SONDEO, FAKE_AGY_PASOS: '4', FAKE_AGY_CADA_MS: '100' });
  const texto = readFileSync(join(q.carpeta, 'progreso.json'), 'utf8');
  assert.doesNotMatch(texto, /CONTENIDO-SECRETO|00000001/);
});

test('agy: si agy solo leyó, un archivo cambiado por otro proceso no es «edito_en_lectura»', () => {
  const p = preparar({ git: true });
  const { codigo, resumen } = correr(p, 'lee_y_otro_edita');
  assert.equal(codigo, 0);
  assert.equal(resumen.estado, 'ok');
  assert.deepEqual(resumen.archivos, ['ajeno.txt']);
  assert.ok(resumen.avisos?.some((a) => /otro proceso/.test(a)));
});

test('agy: si la transcripción tiene una herramienta de escritura, sigue siendo «edito_en_lectura»', () => {
  const p = preparar({ git: true });
  const { codigo, resumen } = correr(p, 'lee_y_otro_edita', [], { FAKE_AGY_ESCRIBE: '1' });
  assert.equal(codigo, 2);
  assert.equal(resumen.estado, 'edito_en_lectura');
});

test('agy: una lectura denegada da la ruta y cuántos archivos inexistentes buscó', () => {
  const { resumen } = correr(preparar(), 'lectura_inexistente');
  assert.equal(resumen.estado, 'incompleto');
  assert.match(resumen.detalle, /Ruta denegada: C:\/fuera\/package\.json/);
  assert.match(resumen.detalle, /2 archivos que no existen/);
});

test('agy: tras un corte por límite de salida, guarda el entregable limpio en respuesta-final.md', () => {
  const p = preparar();
  const { resumen } = correr(p, 'salida_larga_sigue');
  assert.equal(resumen.estado, 'parcial');
  assert.match(resumen.detalle, /respuesta-final\.md/);
  assert.equal(resumen.respuesta_final, join(p.carpeta, 'respuesta-final.md'));
  assert.equal(readFileSync(resumen.respuesta_final, 'utf8'), '## Hallazgos\n1. Uno.\n2. Dos.');

  const sinTranscripcion = correr(preparar(), 'salida_larga');
  assert.equal(sinTranscripcion.resumen.respuesta_final, undefined);
  // Una ejecución nueva en la misma carpeta borra el respuesta-final.md de la anterior.
  correr(p, 'exito');
  assert.equal(existsSync(join(p.carpeta, 'respuesta-final.md')), false);
});

test('agy: el respuesta-final.md de otra carpeta de encargo dentro del --cwd no es «edito_en_lectura»', () => {
  const p = preparar();
  const otra = join(p.proyecto, 'otro-encargo');
  mkdirSync(otra);
  for (const n of ['agy-salida.json', 'respuesta-final.md']) writeFileSync(join(otra, n), 'viejo\n');
  const { resumen } = correr(p, 'toca_otro_encargo', [], { FAKE_AGY_ARCHIVOS: 'respuesta-final.md' });
  assert.equal(resumen.estado, 'ok');
  assert.deepEqual(resumen.archivos, []);
});

test('pasosDeAgy, soloLeyo, lecturasDenegadas y entregaTrasCorte sin transcripción', () => {
  assert.equal(pasosDeAgy('', 0), null);
  assert.equal(pasosDeAgy('no-existe', 0), null);
  assert.equal(soloLeyo(null), false);
  assert.equal(soloLeyo([]), true);
  assert.equal(soloLeyo([{ tool_calls: [{ name: 'edit_file' }] }]), false);
  assert.deepEqual(lecturasDenegadas(null), { rutas: [], inexistentes: 0 });
  assert.equal(entregaTrasCorte(null), '');
  assert.equal(entregaTrasCorte([{ type: 'PLANNER_RESPONSE', content: 'x' }]), '');
});

test('el mensaje pide leer solo los archivos del encargo en los 3 modos', () => {
  const base = { encargo: 'C:/x/encargo.md', modelo: 'm', cwd: 'C:/x' };
  for (const modo of ['lectura', 'plan', 'edicion']) {
    assert.match(construirArgs({ ...base, modo })[1], /Lee solo los archivos que nombra el encargo/);
  }
});

test('agy: con el --cwd dentro de la carpeta del encargo, cada archivo tocado sale una sola vez', () => {
  // Trabajar sobre una copia dentro de la carpeta del encargo: la foto de esa carpeta también ve el proyecto (05/11).
  const p = preparar();
  const copia = join(p.carpeta, 'repo');
  mkdirSync(copia);
  writeFileSync(join(copia, 'a.txt'), 'a\n');
  const g = (...a) => spawnSync('git', a, { cwd: copia });
  g('init', '-q');
  g('add', '.');
  g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  const { resumen } = correr(p, 'edita', ['--modo', 'edicion'], {}, { cwd: copia });
  assert.deepEqual(resumen.archivos, ['nuevo.txt']);
});
