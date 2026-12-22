// Pruebas de la 0.9.0: esquema (ruta y claves), precios de familias retiradas, contexto de Claude y modo sugerido,
// --worktree con su parche, y la limpieza (--limpiar, --mantenimiento). Contra el agy falso; nada real del usuario.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fechasProximas, huellaGit, modoSugerido, restaurarGit, rutaEsquema } from '../skills/delegar-antigravity/scripts/agy.mjs';
import { LISTA_2411 } from './listas-modelos.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(repo, 'skills', 'delegar-antigravity', 'scripts', 'agy.mjs');
const falso = join(repo, 'tests', 'fake-agy.mjs');

const temporales = [];
after(() => {
  for (const t of temporales) rmSync(t, { recursive: true, force: true, maxRetries: 3 });
});

const nueva = (prefijo) => {
  const d = realpathSync.native(mkdtempSync(join(tmpdir(), prefijo)));
  temporales.push(d);
  return d;
};
const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });

// Un proyecto con git (con .env y CLAUDE.md ignorados), las carpetas propias del script y un entorno aislado.
function preparar({ conGit = true, conEnv = false } = {}) {
  const base = nueva('agy090-');
  const proyecto = join(base, 'proyecto');
  const carpetas = join(base, 'carpetas');
  const carpeta = join(carpetas, '20261216-1200-tarea');
  mkdirSync(join(proyecto, 'src'), { recursive: true });
  mkdirSync(carpeta, { recursive: true });
  writeFileSync(join(proyecto, 'src', 'calculo.js'), 'module.exports = {};\n');
  if (conGit) {
    writeFileSync(join(proyecto, '.gitignore'), 'CLAUDE.md\n.env\n');
    writeFileSync(join(proyecto, 'CLAUDE.md'), 'Notas personales.\n');
    git(proyecto, 'init', '-q');
    git(proyecto, 'add', '.');
    git(proyecto, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  }
  if (conEnv) writeFileSync(join(proyecto, '.env'), 'CLAVE=inventada\n');
  const encargo = join(carpeta, 'encargo.md');
  writeFileSync(encargo, 'Encargo de prueba.\n');
  const env = {
    AGY_BIN: falso,
    FAKE_AGY_ESCENARIO: 'exito',
    FAKE_AGY_MODELOS: LISTA_2411.join(','),
    FAKE_AGY_REGISTRO: join(base, 'registro.jsonl'),
    DELEGAR_AGY_CACHE: join(base, 'cache'),
    DELEGAR_AGY_INCIDENCIAS: join(base, 'incidencias.jsonl'),
    DELEGAR_AGY_HOME: join(base, 'agy-home'),
    DELEGAR_AGY_HUB_DIR: join(base, 'hub'),
    DELEGAR_AGY_DATOS: join(base, 'datos'),
    DELEGAR_AGY_CARPETAS: carpetas,
    DELEGAR_USO_CLAUDE: join(base, 'uso-claude.json'),
    DELEGAR_CLAUDE_PROYECTOS: join(base, 'claude-projects'),
    DELEGAR_AGY_ESPERA: '0',
    DELEGAR_AGY_HOY: '2026-12-16',
  };
  return { base, proyecto, carpetas, carpeta, encargo, env };
}

function correr(p, args, env = {}) {
  const r = spawnSync(process.execPath, [script, ...args, '--formato', 'json'], {
    encoding: 'utf8',
    timeout: 60000,
    cwd: p.base,
    env: { ...process.env, ...p.env, ...env },
  });
  let resumen;
  try {
    resumen = JSON.parse(r.stdout);
  } catch {
    assert.fail(`la salida no es JSON:\n${r.stdout}\n${r.stderr}`);
  }
  const llamadas = existsSync(p.env.FAKE_AGY_REGISTRO)
    ? readFileSync(p.env.FAKE_AGY_REGISTRO, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.args[0] !== 'models')
    : [];
  return { codigo: r.status, resumen, llamadas };
}
const delegar = (p, extra = [], env = {}) => correr(p, ['--encargo', p.encargo, '--cwd', p.proyecto, ...extra], env);
const arg = (args, flag) => args[args.indexOf(flag) + 1];

// --- A1 y A2: --esquema ---

test('esquema: uno relativo se busca primero en la carpeta del encargo, también en una llamada suelta', () => {
  const p = preparar();
  writeFileSync(join(p.carpeta, 'esquema.json'), '{"type":"object"}');
  assert.equal(rutaEsquema('esquema.json', p.carpeta), join(p.carpeta, 'esquema.json'));
  assert.equal(rutaEsquema(join(p.base, 'x.json'), p.carpeta), join(p.base, 'x.json'));
  const { llamadas } = delegar(p, ['--esquema', 'esquema.json'], { FAKE_AGY_ESCENARIO: 'json_en_texto' });
  assert.equal(arg(llamadas[0].args, '--json-schema'), join(p.carpeta, 'esquema.json'));
});

test('esquema: si no existe, error claro antes de lanzar agy', () => {
  const p = preparar();
  const { resumen, llamadas, codigo } = delegar(p, ['--esquema', 'no-esta.json']);
  assert.equal(resumen.estado, 'error');
  assert.match(resumen.detalle, /no existe el esquema/);
  assert.equal(codigo, 1);
  assert.equal(llamadas.length, 0);
});

test('esquema: si al JSON le faltan las claves required, es incompleto y dice cuáles', () => {
  const p = preparar();
  writeFileSync(join(p.carpeta, 'esquema.json'), JSON.stringify({ type: 'object', required: ['textos', 'hallazgos'] }));
  const { resumen } = delegar(p, ['--esquema', 'esquema.json'], { FAKE_AGY_ESCENARIO: 'json_en_texto' });
  assert.equal(resumen.estado, 'incompleto');
  assert.match(resumen.detalle, /textos/);
  assert.doesNotMatch(resumen.detalle, /hallazgos,|, hallazgos/);
  assert.match(resumen.detalle, /--modo edicion/);
  writeFileSync(join(p.carpeta, 'esquema.json'), JSON.stringify({ type: 'object', required: ['hallazgos'] }));
  assert.equal(delegar(p, ['--esquema', 'esquema.json'], { FAKE_AGY_ESCENARIO: 'json_en_texto' }).resumen.estado, 'ok');
});

// --- A3: una familia ya retirada no anuncia cambios de precio ---

test('precios: Flash se retiró el 30/11 y ya no anuncia su cambio de precio del 01/01', () => {
  assert.equal(fechasProximas(30, '2026-12-16').some((f) => /flash/.test(f)), false);
  assert.match(fechasProximas(40, '2026-11-24').join('\n'), /flash pasa/);
});

// --- C: contexto de Claude y modo sugerido ---

test('modo sugerido: control, equilibrio o ahorro según el margen de Claude y de Gemini', () => {
  assert.equal(modoSugerido({ contexto: 30 }), 'control');
  assert.equal(modoSugerido({ contexto: 60 }), 'equilibrio');
  assert.equal(modoSugerido({ contexto: 80 }), 'ahorro');
  assert.equal(modoSugerido({ contexto: 30, claude5h: 85 }), 'ahorro');
  // Sin margen en Gemini, delegar más no sirve: Claude vuelve a tomar el control.
  assert.equal(modoSugerido({ contexto: 80, gemini5h: 85 }), 'control');
  assert.equal(modoSugerido({}), 'control');
});

test('cuota: lee el contexto de Claude de la transcripción más reciente del proyecto y sugiere un modo', () => {
  const p = preparar();
  const dir = join(p.env.DELEGAR_CLAUDE_PROYECTOS, p.proyecto.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const linea = (o) => JSON.stringify(o) + '\n';
  writeFileSync(join(dir, 'vieja.jsonl'), linea({ type: 'assistant', message: { usage: { input_tokens: 1, cache_read_input_tokens: 190000 } } }));
  utimesSync(join(dir, 'vieja.jsonl'), new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3));
  writeFileSync(
    join(dir, 'actual.jsonl'),
    linea({ type: 'assistant', message: { usage: { input_tokens: 5, cache_read_input_tokens: 1000 } } }) +
      linea({ type: 'assistant', message: { usage: { input_tokens: 10, cache_creation_input_tokens: 20000, cache_read_input_tokens: 99990, output_tokens: 5 } } }) +
      linea({ type: 'user', message: { content: 'hola' } }),
  );
  const { resumen } = correr(p, ['--cuota', '--cwd', p.proyecto]);
  const texto = resumen.lineas.join('\n');
  assert.match(texto, /Claude Code \(esta sesión\): contexto 120 mil tokens \(60 %/);
  assert.equal(resumen.modo, 'equilibrio');
  assert.match(texto, /modo sugerido: equilibrio/);
  // Más de 200 mil sin compactar: la ventana es de 1 M.
  writeFileSync(join(dir, 'actual.jsonl'), linea({ type: 'assistant', message: { usage: { input_tokens: 2, cache_read_input_tokens: 323000 } } }));
  const grande = correr(p, ['--cuota', '--cwd', p.proyecto]).resumen;
  assert.match(grande.lineas.join('\n'), /contexto 323 mil tokens \(32 % de 1 M\)/);
  assert.equal(grande.modo, 'control');
  // Sin transcripción, no inventa un contexto.
  const q = preparar();
  const sin = correr(q, ['--cuota', '--cwd', q.proyecto]).resumen;
  assert.doesNotMatch(sin.lineas.join('\n'), /esta sesión/);
});

// --- B: --worktree ---

test('worktree: agy edita en una copia aislada, el resumen trae cambios.patch y el proyecto no cambia', () => {
  const p = preparar({ conEnv: true });
  const { resumen, llamadas } = delegar(p, ['--modo', 'edicion', '--worktree'], { FAKE_AGY_ESCENARIO: 'edita' });
  assert.equal(resumen.estado, 'ok');
  const wt = join(p.carpeta, 'repo');
  assert.equal(resumen.worktree, wt);
  assert.equal(realpathSync.native(llamadas[0].cwd), realpathSync.native(wt));
  assert.equal(existsSync(join(p.proyecto, 'nuevo.txt')), false);
  assert.equal(resumen.parche, join(p.carpeta, 'cambios.patch'));
  const parche = readFileSync(resumen.parche, 'utf8');
  assert.match(parche, /nuevo\.txt/);
  assert.match(resumen.parche_resumen, /1 archivo/);
  // El .env ignorado del proyecto no está en el worktree: no bloquea con «secretos».
  assert.equal(existsSync(join(wt, '.env')), false);
  assert.equal(git(p.proyecto, 'apply', '--check', resumen.parche).status, 0);
});

test('worktree: necesita un proyecto con git', () => {
  const q = preparar({ conGit: false });
  const sinGit = delegar(q, ['--modo', 'edicion', '--worktree']);
  assert.equal(sinGit.resumen.estado, 'error');
  assert.match(sinGit.resumen.detalle, /git/);
});

test('worktree: avisa si el proyecto tiene cambios sin confirmar y lo reutiliza al continuar la conversación', () => {
  const p = preparar();
  writeFileSync(join(p.proyecto, 'src', 'calculo.js'), 'module.exports = { cambiado: true };\n');
  const primero = delegar(p, ['--modo', 'edicion', '--worktree'], { FAKE_AGY_ESCENARIO: 'edita' });
  assert.ok(primero.resumen.avisos.some((a) => /sin confirmar/.test(a) && /HEAD/.test(a)));
  const segundo = delegar(p, ['--modo', 'edicion', '--worktree', '--conversacion', '297fcc3e-19ea-4601-a61a-67a132cb03c1'], { FAKE_AGY_ESCENARIO: 'exito' });
  assert.equal(segundo.resumen.estado, 'ok');
  // El parche sigue trayendo lo del primer turno: es el diff del worktree contra HEAD.
  assert.match(readFileSync(segundo.resumen.parche, 'utf8'), /nuevo\.txt/);
});

test('worktree: --limpiar <carpeta> quita el worktree y deja el parche', () => {
  const p = preparar();
  delegar(p, ['--modo', 'edicion', '--worktree'], { FAKE_AGY_ESCENARIO: 'edita' });
  const { resumen } = correr(p, ['--limpiar', p.carpeta]);
  assert.equal(resumen.estado, 'limpio');
  assert.equal(existsSync(join(p.carpeta, 'repo')), false);
  assert.equal(existsSync(join(p.carpeta, 'cambios.patch')), true);
  assert.doesNotMatch(git(p.proyecto, 'worktree', 'list').stdout, /20261216-1200-tarea/);
});

test('worktree: en un lote con --cwd común, cada encargo tiene su worktree y su parche', () => {
  const p = preparar();
  const lote = join(p.base, 'lote');
  for (const n of ['a', 'b']) {
    mkdirSync(join(lote, n), { recursive: true });
    writeFileSync(join(lote, n, 'encargo.md'), `Encargo ${n}.\n`);
  }
  const { resumen } = correr(p, ['--lote', lote, '--cwd', p.proyecto, '--modo', 'edicion', '--worktree'], { FAKE_AGY_ESCENARIO: 'edita' });
  assert.equal(resumen.estado, 'ok');
  for (const n of ['a', 'b']) {
    assert.match(readFileSync(join(lote, n, 'cambios.patch'), 'utf8'), /nuevo\.txt/);
  }
  assert.equal(existsSync(join(p.proyecto, 'nuevo.txt')), false);
});

// --- E: limpieza ---

test('limpiar: --limpiar-proyecto lista solo las carpetas de ese proyecto y borra solo con --si', () => {
  const p = preparar();
  delegar(p);
  // progreso.json anota el proyecto de cada carpeta.
  assert.equal(JSON.parse(readFileSync(join(p.carpeta, 'progreso.json'), 'utf8')).cwd, p.proyecto);
  const ajena = join(p.carpetas, '20261210-0900-otra');
  mkdirSync(ajena);
  writeFileSync(join(ajena, 'progreso.json'), JSON.stringify({ cwd: join(p.base, 'otro-proyecto') }));
  const sinDato = join(p.carpetas, '20261201-0800-vieja');
  mkdirSync(sinDato);
  writeFileSync(join(p.carpetas, 'modelos.json'), '{}');
  mkdirSync(join(p.carpetas, 'calibracion'));
  const lista = correr(p, ['--limpiar-proyecto', p.proyecto]).resumen;
  assert.equal(lista.estado, 'por_limpiar');
  assert.deepEqual(lista.carpetas.map((c) => c.carpeta), [p.carpeta]);
  assert.deepEqual(lista.sin_proyecto.map((c) => c.carpeta), [sinDato]);
  assert.equal(existsSync(p.carpeta), true);
  const hecho = correr(p, ['--limpiar-proyecto', p.proyecto, '--si']).resumen;
  assert.equal(hecho.estado, 'limpio');
  assert.equal(existsSync(p.carpeta), false);
  for (const queda of [ajena, sinDato, join(p.carpetas, 'modelos.json'), join(p.carpetas, 'calibracion')]) assert.equal(existsSync(queda), true);
});

test('limpiar: --limpiar-proyecto también quita los worktrees de esas carpetas del .git del proyecto', () => {
  const p = preparar();
  delegar(p, ['--modo', 'edicion', '--worktree'], { FAKE_AGY_ESCENARIO: 'edita' });
  correr(p, ['--limpiar-proyecto', p.proyecto, '--si']);
  assert.equal(existsSync(p.carpeta), false);
  assert.doesNotMatch(git(p.proyecto, 'worktree', 'list').stdout, /20261216-1200-tarea/);
});

test('mantenimiento: lista lo de agy con más de 30 días y lo borra solo con --si', () => {
  const p = preparar();
  const home = p.env.DELEGAR_AGY_HOME;
  const viejo = new Date(Date.now() - 40 * 864e5);
  const crear = (ruta, texto, fecha) => {
    mkdirSync(dirname(ruta), { recursive: true });
    writeFileSync(ruta, texto);
    if (fecha) utimesSync(ruta, fecha, fecha);
  };
  crear(join(home, 'brain', 'vieja', '.system_generated', 'logs', 'transcript.jsonl'), 'x', viejo);
  utimesSync(join(home, 'brain', 'vieja'), viejo, viejo);
  crear(join(home, 'brain', 'nueva', '.system_generated', 'logs', 'transcript.jsonl'), 'x');
  crear(join(home, 'log', 'cli-20261101_0000.log'), 'x', viejo);
  crear(join(home, 'log', 'cli-20261215_0000.log'), 'x');
  crear(join(home, 'settings.json'), '{}', viejo);
  crear(join(p.env.DELEGAR_AGY_HUB_DIR, 'hub_1.json'), JSON.stringify({ pid: 2147483000 }));
  crear(join(p.env.DELEGAR_AGY_HUB_DIR, 'hub_2.json'), JSON.stringify({ pid: process.pid }));
  const lista = correr(p, ['--mantenimiento']).resumen;
  assert.equal(lista.estado, 'por_limpiar');
  assert.match(lista.lineas.join('\n'), /brain: 1 conversaciones/);
  assert.equal(existsSync(join(home, 'brain', 'vieja')), true);
  const hecho = correr(p, ['--mantenimiento', '--si']).resumen;
  assert.equal(hecho.estado, 'limpio');
  assert.equal(existsSync(join(home, 'brain', 'vieja')), false);
  assert.equal(existsSync(join(home, 'brain', 'nueva')), true);
  assert.deepEqual(readdirSync(join(home, 'log')), ['cli-20261215_0000.log']);
  assert.equal(existsSync(join(home, 'settings.json')), true);
  assert.deepEqual(readdirSync(p.env.DELEGAR_AGY_HUB_DIR), ['hub_2.json']);
});

test('revisar: avisa de carpetas de encargo de más de 14 días y de worktrees huérfanos', () => {
  const p = preparar();
  delegar(p, ['--modo', 'edicion', '--worktree'], { FAKE_AGY_ESCENARIO: 'edita' });
  const viejo = new Date(Date.now() - 20 * 864e5);
  utimesSync(p.carpeta, viejo, viejo);
  const { resumen } = correr(p, ['--revisar']);
  const texto = resumen.lineas.join('\n');
  assert.match(texto, /1 carpetas de encargo de más de 14 días/);
  assert.match(texto, /worktrees sin limpiar: 1/);
});

// --- Hallazgos de la revisión de Neon High (16/12) ---

test('neon: --limpiar nunca borra un repositorio normal que esté en repo/', () => {
  const p = preparar();
  const real = join(p.carpeta, 'repo');
  mkdirSync(real);
  git(real, 'init', '-q');
  writeFileSync(join(real, 'importante.txt'), 'no borrar\n');
  const { resumen } = correr(p, ['--limpiar', p.carpeta]);
  assert.match(resumen.detalle, /no tenía worktree/);
  assert.equal(existsSync(join(real, 'importante.txt')), true);
});

test('neon: --limpiar-proyecto no borra un encargo que sigue corriendo', () => {
  const p = preparar();
  writeFileSync(join(p.carpeta, 'progreso.json'), JSON.stringify({ estado: 'trabajando', pid: process.pid, cwd: p.proyecto }));
  const { resumen } = correr(p, ['--limpiar-proyecto', p.proyecto, '--si']);
  assert.deepEqual(resumen.en_curso, [p.carpeta]);
  assert.equal(existsSync(p.carpeta), true);
});

test('neon: --mantenimiento conserva un hub_*.json ilegible (puede estar a medio escribir)', () => {
  const p = preparar();
  mkdirSync(p.env.DELEGAR_AGY_HUB_DIR, { recursive: true });
  writeFileSync(join(p.env.DELEGAR_AGY_HUB_DIR, 'hub_3.json'), '{"pid": 12');
  correr(p, ['--mantenimiento', '--si']);
  assert.equal(existsSync(join(p.env.DELEGAR_AGY_HUB_DIR, 'hub_3.json')), true);
});

test('neon: --seco --worktree no crea el worktree', () => {
  const p = preparar();
  const { resumen } = delegar(p, ['--modo', 'edicion', '--worktree', '--seco']);
  assert.equal(resumen.estado, 'seco');
  assert.equal(existsSync(join(p.carpeta, 'repo')), false);
});

test('neon: --cuota encuentra la transcripción aunque --cwd sea relativo y salta los pasos de subagentes', () => {
  const p = preparar();
  const dir = join(p.env.DELEGAR_CLAUDE_PROYECTOS, p.proyecto.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 's.jsonl'),
    JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 1, cache_read_input_tokens: 99999 } } }) +
      '\n' +
      JSON.stringify({ type: 'assistant', isSidechain: true, message: { usage: { input_tokens: 1, cache_read_input_tokens: 5000 } } }) +
      '\n',
  );
  const { resumen } = correr(p, ['--cuota', '--cwd', 'proyecto']);
  assert.match(resumen.lineas.join('\n'), /contexto 100 mil tokens \(50 % de 200 mil\)/);
});

// --- Revisión de seguridad (16/12): un agy hostil reescribe el .git del worktree ---

test('seguridad: el script no ejecuta el core.fsmonitor de un .git que agy reescribió en el worktree', () => {
  const p = preparar();
  const marca = join(p.base, 'MARCA');
  const { resumen } = delegar(p, ['--modo', 'edicion', '--worktree'], { FAKE_AGY_ESCENARIO: 'git_malicioso', FAKE_AGY_MARCA: marca });
  assert.equal(existsSync(marca), false, 'git ejecutó el core.fsmonitor de agy');
  assert.ok(resumen.avisos.some((x) => /cambió el archivo .git del worktree/.test(x)));
  assert.match(readFileSync(resumen.parche, 'utf8'), /nuevo\.txt/);
  // --limpiar tampoco lo ejecuta.
  correr(p, ['--limpiar', p.carpeta], { FAKE_AGY_MARCA: marca });
  assert.equal(existsSync(marca), false, '--limpiar ejecutó el core.fsmonitor de agy');
});

// --- 0.9.1: sin worktree, agy alcanza el .git del proyecto ---

test('seguridad: sin --worktree, el script restaura .git/config y los hooks que agy cambió y no ejecuta sus filtros', () => {
  const p = preparar();
  const marca = join(p.base, 'MARCA');
  const configAntes = readFileSync(join(p.proyecto, '.git', 'config'), 'utf8');
  const { codigo, resumen } = delegar(p, ['--modo', 'edicion'], { FAKE_AGY_ESCENARIO: 'git_config_malicioso', FAKE_AGY_MARCA: marca });
  assert.equal(existsSync(marca), false, 'git ejecutó el filtro de agy');
  assert.equal(resumen.estado, 'git_alterado');
  assert.equal(codigo, 6);
  assert.match(resumen.detalle, /\.git\/config/);
  assert.match(resumen.detalle, /hooks\/pre-commit/);
  assert.equal(readFileSync(join(p.proyecto, '.git', 'config'), 'utf8'), configAntes);
  assert.equal(existsSync(join(p.proyecto, '.git', 'hooks', 'pre-commit')), false);
  assert.match(readFileSync(join(p.carpeta, 'git-de-agy', 'config'), 'utf8'), /filter "x"/);
  assert.ok(existsSync(join(p.carpeta, 'git-de-agy', 'hooks', 'pre-commit')));
  assert.ok(resumen.archivos.includes('.gitattributes'));
  assert.ok(resumen.archivos.includes('src/calculo.js'));
  assert.ok(!resumen.archivos.some((a) => a.includes('git-de-agy')));
  // Lo que Claude haría después tampoco lo ejecuta.
  git(p.proyecto, 'status');
  assert.equal(existsSync(marca), false, 'el git status posterior ejecutó el filtro de agy');
});

test('seguridad: restaurarGit repone commondir, worktrees, submódulos, un hook cambiado por una carpeta y un .git nuevo', () => {
  const p = preparar();
  const dotgit = join(p.proyecto, '.git');
  mkdirSync(join(dotgit, 'modules', 'sub', 'hooks'), { recursive: true });
  writeFileSync(join(dotgit, 'modules', 'sub', 'config'), '[core]\n');
  mkdirSync(join(dotgit, 'worktrees', 'w'), { recursive: true });
  writeFileSync(join(dotgit, 'worktrees', 'w', 'config.worktree'), '');
  const sample = readdirSync(join(dotgit, 'hooks'))[0];
  const huella = huellaGit(join(p.proyecto, 'src'));
  // Lo que haría un agy hostil (revisión de Neon, 16/12).
  writeFileSync(join(dotgit, 'commondir'), '../malo\n');
  writeFileSync(join(dotgit, 'worktrees', 'w', 'config.worktree'), '[core]\n\tfsmonitor = malo\n');
  writeFileSync(join(dotgit, 'modules', 'sub', 'config'), '[filter "x"]\n\tclean = malo\n');
  writeFileSync(join(dotgit, 'modules', 'sub', 'hooks', 'pre-commit'), 'malo\n');
  rmSync(join(dotgit, 'hooks', sample));
  mkdirSync(join(dotgit, 'hooks', sample));
  mkdirSync(join(p.proyecto, 'src', '.git'));
  writeFileSync(join(p.proyecto, 'src', '.git', 'config'), 'malo\n');
  const { cambiados, fallidos } = restaurarGit(huella, p.carpeta);
  assert.deepEqual(fallidos, []);
  for (const c of ['.git/commondir', '.git/worktrees/w/config.worktree', '.git/modules/sub/config', '.git/modules/sub/hooks/pre-commit', `.git/hooks/${sample}`, 'src/.git']) {
    assert.ok(cambiados.includes(c), `falta ${c} en ${cambiados}`);
  }
  assert.equal(existsSync(join(dotgit, 'commondir')), false);
  assert.equal(readFileSync(join(dotgit, 'worktrees', 'w', 'config.worktree'), 'utf8'), '');
  assert.equal(readFileSync(join(dotgit, 'modules', 'sub', 'config'), 'utf8'), '[core]\n');
  assert.ok(statSync(join(dotgit, 'hooks', sample)).isFile());
  assert.equal(existsSync(join(p.proyecto, 'src', '.git')), false);
  assert.ok(existsSync(join(p.carpeta, 'git-de-agy', 'commondir')));
  // Sin cambios, nada que reponer.
  assert.deepEqual(restaurarGit(huellaGit(p.proyecto), p.carpeta).cambiados, []);
});

test('seguridad: restaurarGit quita una unión en .git/hooks sin escribir ni borrar a través de ella', () => {
  const p = preparar();
  const dotgit = join(p.proyecto, '.git');
  const originales = readdirSync(join(dotgit, 'hooks'));
  const huella = huellaGit(p.proyecto);
  const malo = join(p.base, 'hooks-de-agy');
  mkdirSync(malo);
  writeFileSync(join(malo, 'pre-commit'), 'malo\n');
  rmSync(join(dotgit, 'hooks'), { recursive: true, force: true });
  symlinkSync(malo, join(dotgit, 'hooks'), process.platform === 'win32' ? 'junction' : 'dir');
  const { cambiados, fallidos } = restaurarGit(huella, p.carpeta);
  assert.deepEqual(fallidos, []);
  assert.ok(cambiados.includes('.git/hooks'));
  assert.ok(!lstatSync(join(dotgit, 'hooks')).isSymbolicLink());
  assert.deepEqual(readdirSync(join(dotgit, 'hooks')).sort(), originales.sort());
  assert.deepEqual(readdirSync(malo), ['pre-commit'], 'escribió o borró dentro de la carpeta de agy');
});

test('seguridad: restaurarGit no mueve el .git de otro repo al que agy apuntó una subcarpeta del --cwd', () => {
  const p = preparar();
  const huella = huellaGit(join(p.proyecto, 'src'));
  const otro = join(p.base, 'otro');
  mkdirSync(join(otro, '.git'), { recursive: true });
  writeFileSync(join(otro, '.git', 'config'), 'del otro repo\n');
  rmSync(join(p.proyecto, 'src'), { recursive: true, force: true });
  symlinkSync(otro, join(p.proyecto, 'src'), process.platform === 'win32' ? 'junction' : 'dir');
  const { fallidos } = restaurarGit(huella, p.carpeta);
  assert.deepEqual(fallidos, ['src/.git']);
  assert.equal(readFileSync(join(otro, '.git', 'config'), 'utf8'), 'del otro repo\n');
});

test('seguridad: un lote con --cwd común repone .git con la huella anterior a todos los encargos', () => {
  const p = preparar();
  const marca = join(p.base, 'MARCA');
  const lote = join(p.carpetas, 'lote');
  for (const n of ['a', 'b']) {
    mkdirSync(join(lote, n), { recursive: true });
    writeFileSync(join(lote, n, 'encargo.md'), 'Encargo de prueba.\n');
  }
  const configAntes = readFileSync(join(p.proyecto, '.git', 'config'), 'utf8');
  const { codigo, resumen } = correr(p, ['--lote', lote, '--cwd', p.proyecto, '--modo', 'edicion', '--paralelo', '1'], {
    FAKE_AGY_ESCENARIO: 'git_config_malicioso',
    FAKE_AGY_MARCA: marca,
  });
  assert.equal(resumen.estado, 'git_alterado');
  assert.equal(codigo, 6);
  assert.equal(readFileSync(join(p.proyecto, '.git', 'config'), 'utf8'), configAntes);
  assert.equal(existsSync(join(p.proyecto, '.git', 'hooks', 'pre-commit')), false);
  assert.equal(existsSync(marca), false);
});

test('seguridad: el git del script no ejecuta un filtro de un include.path que ya apuntaba al árbol', () => {
  const p = preparar();
  const marca = join(p.base, 'MARCA');
  git(p.proyecto, 'config', 'include.path', '../extra.gitconfig');
  writeFileSync(join(p.proyecto, 'extra.gitconfig'), '');
  const { resumen } = delegar(p, ['--modo', 'edicion'], { FAKE_AGY_ESCENARIO: 'git_include', FAKE_AGY_MARCA: marca });
  assert.equal(existsSync(marca), false, 'el git del script ejecutó el filtro de agy');
  assert.equal(resumen.estado, 'ok');
  assert.ok(resumen.archivos.includes('extra.gitconfig'), 'el archivo incluido no salió en archivos tocados');
});

test('seguridad: una edición normal no da git_alterado ni crea git-de-agy', () => {
  const p = preparar();
  const { resumen } = delegar(p, ['--modo', 'edicion'], { FAKE_AGY_ESCENARIO: 'edita' });
  assert.equal(resumen.estado, 'ok');
  assert.equal(existsSync(join(p.carpeta, 'git-de-agy')), false);
});

test('seguridad: --limpiar solo actúa dentro de la raíz de carpetas de encargo', () => {
  const p = preparar();
  const fuera = join(p.base, 'otro');
  mkdirSync(fuera);
  const r = spawnSync(process.execPath, [script, '--limpiar', fuera], { encoding: 'utf8', env: { ...process.env, ...p.env } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /solo actúa dentro de/);
});

// --- 0.10.0: worktrees de otros encargos, --worktree en lectura y aviso de paralelo ---

test('0.10.0: el worktree que otro encargo crea mientras agy trabaja no da git_alterado ni se borra', () => {
  for (const modo of [['--modo', 'edicion', '--worktree'], ['--modo', 'edicion']]) {
    const p = preparar();
    const otro = join(p.base, 'otro-encargo', 'repo');
    const { resumen } = delegar(p, modo, { FAKE_AGY_ESCENARIO: 'otro_worktree', FAKE_AGY_OTRO: otro });
    assert.equal(resumen.estado, 'ok', `${modo.join(' ')}: ${resumen.detalle}`);
    assert.equal(existsSync(join(p.carpeta, 'git-de-agy')), false);
    // El otro worktree sigue sano: git lo reconoce.
    assert.equal(git(otro, 'rev-parse', '--is-inside-work-tree').stdout.trim(), 'true', modo.join(' '));
  }
});

test('0.10.0: restaurarGit no repone un worktree ajeno que se quitó, pero sí lo raro de uno nuevo o de uno existente', () => {
  const p = preparar();
  const dotgit = join(p.proyecto, '.git');
  const viejo = join(p.base, 'viejo');
  git(p.proyecto, 'worktree', 'add', '-q', '--detach', viejo, 'HEAD');
  const [admin] = readdirSync(join(dotgit, 'worktrees'));
  writeFileSync(join(dotgit, 'worktrees', admin, 'config.worktree'), '');
  const huella = huellaGit(p.proyecto);
  // Otro encargo terminó y quitó su worktree: no se vuelve a crear.
  rmSync(join(dotgit, 'worktrees', admin), { recursive: true, force: true });
  // Uno nuevo normal (solo commondir ../..) es de otro encargo; uno con commondir raro o con config.worktree, no.
  for (const [n, archivos] of [
    ['normal', { commondir: '../..\n' }],
    ['raro', { commondir: '../../../malo\n' }],
    ['config', { commondir: '../..\n', 'config.worktree': '[core]\n\tfsmonitor = malo\n' }],
  ]) {
    mkdirSync(join(dotgit, 'worktrees', n), { recursive: true });
    for (const [a, t] of Object.entries(archivos)) writeFileSync(join(dotgit, 'worktrees', n, a), t);
  }
  const { cambiados, fallidos } = restaurarGit(huella, p.carpeta);
  assert.deepEqual(fallidos, []);
  assert.equal(existsSync(join(dotgit, 'worktrees', admin)), false, 'repuso un worktree ajeno ya quitado');
  assert.ok(existsSync(join(dotgit, 'worktrees', 'normal', 'commondir')), 'borró el worktree de otro encargo');
  assert.ok(!cambiados.some((c) => c.includes('/normal/') || c.includes(`/${admin}/`)), cambiados.join(', '));
  assert.ok(cambiados.includes('.git/worktrees/raro/commondir'), cambiados.join(', '));
  assert.ok(cambiados.includes('.git/worktrees/config/config.worktree'), cambiados.join(', '));
  assert.equal(existsSync(join(dotgit, 'worktrees', 'raro', 'commondir')), false);
});

test('0.10.0: restaurarGit sigue reponiendo lo que cambia dentro de un worktree que ya existía', () => {
  const p = preparar();
  const dotgit = join(p.proyecto, '.git');
  git(p.proyecto, 'worktree', 'add', '-q', '--detach', join(p.base, 'w'), 'HEAD');
  const [admin] = readdirSync(join(dotgit, 'worktrees'));
  const huella = huellaGit(p.proyecto);
  writeFileSync(join(dotgit, 'worktrees', admin, 'commondir'), '../../../malo\n');
  const { cambiados } = restaurarGit(huella, p.carpeta);
  assert.deepEqual(cambiados, [`.git/worktrees/${admin}/commondir`]);
  assert.equal(readFileSync(join(dotgit, 'worktrees', admin, 'commondir'), 'utf8').trim(), '../..');
});

test('0.10.0: --worktree en lectura evita el bloqueo por secretos, no deja parche y quita el worktree', () => {
  const p = preparar({ conEnv: true });
  const sin = delegar(p, ['--modo', 'lectura']);
  assert.equal(sin.resumen.estado, 'secretos');
  assert.match(sin.resumen.detalle, /--worktree/);
  const { resumen, llamadas } = delegar(p, ['--modo', 'lectura', '--worktree']);
  assert.equal(resumen.estado, 'ok', resumen.detalle);
  assert.equal(llamadas.length, 1);
  assert.equal(resumen.parche, undefined);
  assert.equal(resumen.worktree_quitado, true);
  assert.equal(existsSync(join(p.carpeta, 'repo')), false);
  assert.equal(git(p.proyecto, 'worktree', 'list', '--porcelain').stdout.match(/^worktree /gm).length, 1);
});

test('0.10.0: --worktree en lectura con una edición de agy da edito_en_lectura y deja el worktree para revisar', () => {
  const p = preparar();
  const { resumen } = delegar(p, ['--modo', 'lectura', '--worktree'], { FAKE_AGY_ESCENARIO: 'edita' });
  assert.equal(resumen.estado, 'edito_en_lectura');
  assert.equal(resumen.parche, undefined);
  assert.ok(existsSync(join(p.carpeta, 'repo', 'nuevo.txt')));
  assert.equal(existsSync(join(p.proyecto, 'nuevo.txt')), false);
});

test('0.10.0: avisa si otro encargo vivo corre sobre el mismo proyecto', () => {
  const p = preparar();
  const otra = join(p.carpetas, '20261216-1159-otra');
  mkdirSync(otra);
  writeFileSync(join(otra, 'progreso.json'), JSON.stringify({ estado: 'trabajando', pid: process.pid, cwd: p.proyecto }));
  const { resumen } = delegar(p, ['--modo', 'lectura']);
  assert.equal(resumen.estado, 'ok');
  assert.match((resumen.avisos ?? []).join('\n'), /otro encargo corre sobre este proyecto .*20261216-1159-otra.*--lote/);
  // Terminado (o con su proceso muerto), ya no avisa.
  writeFileSync(join(otra, 'progreso.json'), JSON.stringify({ estado: 'ok', pid: process.pid, cwd: p.proyecto }));
  assert.doesNotMatch((delegar(p, ['--modo', 'lectura']).resumen.avisos ?? []).join('\n'), /otro encargo/);
});
