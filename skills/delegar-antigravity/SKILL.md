---
name: delegar-antigravity
description: "Delega subtareas pesadas a Antigravity CLI (agy) para ahorrar tus propios tokens: decides si conviene, eliges el modelo Gemini, escribes el encargo en un archivo, lo ejecutas con un script que devuelve un resumen breve y verificas el resultado. Úsala cuando el usuario diga «delega esto», «usa Antigravity», «usa agy», «que lo haga Gemini», «ahorra tokens», «pásaselo a otro agente» o «hazlo en paralelo con otro agente». Propón usarla por tu cuenta cuando la tarea sea grande y mecánica: leer o resumir muchos archivos, redactar borradores largos, refactorizaciones repetitivas en varios archivos, búsquedas amplias en un repositorio o una segunda opinión sobre un diff o un documento, y cuando tu conversación ya va larga, para implementar en un worktree aislado y aplicar su parche. También para que agy cree o arregle un proyecto corriendo sus comandos en un sandbox, con los accesos que tú le das en cada llamada («dale terminal a agy», «que agy pruebe lo que hace»)."
license: CC BY-NC-ND 4.0
---

## Qué es

Tú eres el agente principal y Antigravity CLI (`agy`) es tu subagente, con su propia cuota de modelos. Tú decides qué delegar, redactas el encargo, revisas su plan, le abres o cierras accesos en cada llamada, respondes sus pedidos de permiso y verificas. agy hace el trabajo pesado: leer muchos archivos, generar texto largo, editar código y correr sus comandos. Nunca decide sus propios permisos.

Delegar ahorra cuando lo que agy va a leer o escribir es mucho mayor que lo que te cuesta escribir el encargo (unas 20 líneas) y leer el resumen (unas 10). Una llamada tarda desde 15 s hasta lo que necesite la tarea (el script la vigila), y gasta entre 30 y 500 mil tokens de la cuota de Antigravity, no de la tuya: lo más caro son las revisiones de muchos archivos con un modelo de razonamiento alto.

## ¿Conviene delegar?

| Si la tarea es… | Decide |
|---|---|
| Leer, resumir o comparar muchos archivos o documentos largos | Delega en modo lectura |
| Un borrador largo (documentación, informe, pruebas) con instrucciones claras | Delega; pide el borrador en un archivo |
| Un cambio mecánico repetido en varios archivos (renombrar, migrar una API, formato) | Delega en modo edición |
| Crear o arreglar algo que hay que probar mientras se hace (un proyecto, una función con sus pruebas) | Delega con plan y terminal (ver «Trabajar con agy como subagente») |
| Buscar en todo un repositorio dónde se usa algo y explicarlo | Delega en modo lectura |
| Una segunda opinión o una revisión de un diff, un plan o un texto | Delega en modo lectura, con otro modelo que el tuyo (ver «Revisiones y auditorías») |
| Varias subtareas independientes a la vez | Un encargo por subcarpeta y una sola llamada con `--lote` (ver «Varios encargos a la vez»); como máximo 5 a la vez |
| Comparar textos palabra por palabra, o datos campo por campo, sin que falte nada | No delegues: un script determinista (un diff, una comparación por campo) es más rápido y fiable. Un modelo de razonamiento puede agotar el tiempo en esto |
| Pequeña: menos de unos 3 archivos o una edición puntual | Hazla tú: el encargo costaría más que la tarea. En modo ahorro (ver «¿Quién hace qué?»), delégala igual si no es trivial |
| Depende de lo hablado en esta conversación o de tu criterio fino | Hazla tú, o resume ese contexto en el encargo si es corto |
| Incluye datos de pacientes, datos clínicos, datos personales, secretos, `.env`, claves o credenciales | No delegues sin permiso explícito del usuario: lo que lee agy sale a los servidores de Google |
| Requiere autorización del usuario: push, publicar, borrar, enviar correos, tocar Drive o servicios externos | Nunca la delegues; agy solo prepara, tú pides permiso y ejecutas |

La tabla sirve para decidir por tu cuenta. **Si el usuario pide delegar** («delega esto», «usa agy»), delega aunque la tarea sea pequeña o dependa de la conversación: él decidió gastar la cuota de Antigravity en lugar de la tuya. Como mucho, coméntale en una línea que habría salido más barato hacerlo tú. Las dos últimas filas son la excepción: datos sensibles y acciones que requieren autorización.

## ¿Quién hace qué?

Si la tarea encaja en las filas de arriba, delega sin preguntar y avisa en una línea («Delego a Helium el borrador del README; yo reviso»). Cuánto delegas depende del margen que te quede a ti y a agy. **Antes de repartir una tarea que no sea trivial, corre `--cuota`** (tarda un segundo y no gasta tokens), y otra vez cada tanto en un trabajo largo: mide el contexto de tu sesión (lo lee de la transcripción de Claude Code) y sugiere un modo. Tú no sabes cuánto contexto llevas sin medirlo.

| Modo | Cuándo | Tú | agy |
|---|---|---|---|
| Control | Tu contexto está por debajo del 50 %, o el usuario dice «toma el control» | Diseño, pruebas, código delicado e integración | Solo lo grande y mecánico, lecturas amplias y segundas opiniones |
| Equilibrio | Tu contexto está entre el 50 y el 75 % | Especificas, escribes las pruebas primero, verificas y haces git | Implementa en un worktree, redacta borradores (README, CHANGELOG) y revisa |
| Ahorro | Tu contexto pasa del 75 %, tu ventana de 5 h pasa del 80 % o el usuario dice «ahorra tokens» | Encargos cortos; lees solo el resumen, el `git diff --stat` y las pruebas | Casi todo, también investigar y leer por ti |

- **Si la ventana de 5 h de Gemini pasa el 80 %, vuelve al modo control:** delegar más agotaría la cuota de agy.
- **Siempre son tuyos,** en cualquier modo: las decisiones con el usuario, los permisos, los datos sensibles, git, push y deploy, y la verificación final.
- Sin transcripción legible, `--cuota` no da tu contexto: decide por lo larga que va la conversación.

**Reparto probado en varios proyectos:**

- **Pruebas primero:** escribes las pruebas (agy no las ve hasta implementar) y agy implementa contra ellas en un worktree (`medio-high`).
- **Neon revisa** el diseño antes de codificar y el diff completo al final (`potente-medium` o `potente-high`, en modo lectura).
- **Al integrar,** revisa las constantes de dominio que trae su código (valores, umbrales, nombres) contra el proyecto: agy inventó valores y sus pruebas los fijaban.
- **Datos largos y exactos** (un SVG, IDs, hashes) no se le dan a copiar: los pega un script tuyo. Hydrogen alteró un QR aunque se le pidió no cambiar un carácter.
- **Un CHANGELOG o un README corto** escríbelo tú si el encargo cuesta más que el texto.

**Datos sensibles, aunque el usuario pida usar agy.** agy puede leer **cualquier** archivo de su espacio de trabajo (la carpeta `--cwd` y cada `--add-dir`), aunque el encargo se lo prohíba. Antes de ejecutar, mira qué hay ahí, no solo los archivos del encargo. Si hay datos de pacientes o datos personales (nombres con DNI, diagnósticos, historias clínicas), no ejecutes todavía: dile qué datos son, que saldrán a los servidores de Google, y pregunta si quiere enviarlos igual, anonimizarlos antes o que lo hagas tú. Que el usuario diga «usa agy» no basta: quizá no sabe qué contiene el archivo. Tampoco decidas por tu cuenta que los datos son ficticios o de prueba: pregúntalo.

Con secretos (`.env`, `.dev.vars`, claves, credenciales), el script se detiene solo con el estado `secretos` y la lista. Pregunta al usuario; pasa `--permitir-secretos` solo si dice que sí para esa tarea. Si los secretos no están versionados (lo normal con `.env`), no hace falta preguntar: usa `--worktree`, también para leer o revisar (`--modo lectura --worktree`); agy trabaja en una copia de HEAD sin ellos. Si no, delega desde una carpeta sin esos archivos (por ejemplo, copia ahí solo lo que agy debe leer) o hazlo tú.

## Elegir modelo

Antigravity cambia los modelos sin aviso: un día desaparece Gemini Pro y otro llega una familia nueva, y lo mismo pasa con Claude y GPT. Por eso no elijas por nombre ni por versión: elige por **gama** y **nivel de esfuerzo**, y el script los traduce al mejor modelo que haya hoy. Lo que Google anuncia que se retira deja de elegirse solo, y desde su fecha el script lo quita de la lista.

**La cuota es una sola y se gasta por costo.** Todos los modelos Gemini comparten un límite de 5 h y uno semanal (los de Claude y GPT tienen otros), y cada tarea consume en proporción al precio de sus tokens. Por eso el modelo correcto es el más barato **por tarea** que la haga bien, no el más barato por token: uno que gasta pocos tokens y acierta a la primera sale mejor que uno barato que da vueltas.

**Antes de cualquier modelo, el nivel 0:** si lo mecánico se resuelve con un script determinista (contar, comparar, renombrar con un patrón, convertir formatos), escríbelo tú. No gasta cuota y no se equivoca.

| Si la tarea es… | Alias | Gama |
|---|---|---|
| Mecánica y corta: extraer, listar, formatear | `rapido-low` | Helium Low |
| Editar, correr pruebas, resumir, renombrar con criterio (la mayoría) | `medio-medium` (por defecto) | Helium Medium |
| Revisión de criterio de un diff o un plan, depuración de varios pasos | `medio-high` | Helium High |
| Compleja pero acotada: un error sutil en pocos archivos, una decisión de diseño | `potente-medium` | Neon |
| Difícil: arquitectura, auditoría, revisión profunda de un diff grande | `potente-high` | Neon |
| Larga y de varios pasos con terminal: construir algo con sus pruebas, una migración | `orquestador` | Neon planifica, Helium ejecuta |
| La más difícil y larga, o algo que `potente-high` ya no resolvió | `maximo-medium` o `maximo-high` | Carbon |
| Lo anterior, larga y con terminal | `orquestador-maximo` | Carbon planifica, Helium ejecuta |
| El usuario pide un modelo Claude dentro de agy, o Gemini falló dos veces | `sonnet-low` o `sonnet-medium`, y avisa: van en otra cuota, más limitada | — |
| Solo si el usuario lo pide | `opus` | — |

- **Precio de hoy:** `--modelos` muestra, por familia, la gama, el precio por millón de tokens, cuántas veces cuesta frente al modelo por defecto (Helium), lo que dice Google de cada modelo y las fechas de retiro y cambio de precio de los próximos 30 días. Míralo antes de elegir entre dos gamas: los precios cambian con la fecha (Carbon dobla el suyo el 1 de diciembre de 2026) y la skill no los fija en este texto.
- **Carbon (`maximo-*`):** el más capaz y el que más cuota gasta: en una misma revisión gastó 6 veces lo de Hydrogen High y 2,3 veces lo de Neon High, y los cuatro modelos encontraron los mismos errores. Úsalo por tu cuenta solo si la tarea es larga y difícil de verdad, o si Neon High ya falló en ella; nunca para lo mecánico ni como primera opción. El script nunca lo elige por defecto ni como respaldo.
- **Orchestrator (`orquestador`, `orquestador-maximo`):** rinde en tareas largas con terminal, porque deja lo rutinario a Helium; en una lectura o una revisión de una sola pasada no aporta. Tiene un esfuerzo fijo: no lleva nivel.
- **`xhigh` y `max`, solo si el usuario los pide** (`medio-xhigh`, `potente-xhigh`). Son los niveles más caros y una tarea puede gastar en un rato la cuota de una cuenta Pro. Un alias sin nivel nunca los elige, ni el respaldo sube a ellos.
- **Helium y Hydrogen:** Helium (desde el 18/12/2026) es la gama media y la rápida: cuesta lo mismo que Hydrogen y usa menos tokens de salida. Hydrogen sigue disponible y, con `--respaldo`, es lo primero que se prueba si Helium falla; cuando Google anuncie su retiro, el script lo deja solo.
- Los alias de familia también valen (`helium-high`, `hydrogen-high`, `neon-high`, `carbon-high`), igual que un nombre exacto de la lista. Los de familias que se retiran (`flash-*`, `argon-*`, `pro-*`) pasan a su gama con el mismo nivel y el resumen lo dice. Pasa siempre `--modelo`: sin él, el script usa `medio-medium`, nunca el modelo por defecto de agy (que puede ser un modelo Claude).

```bash
node <carpeta de esta skill>/scripts/agy.mjs --modelos
```

**Regula el esfuerzo:**

- Empieza por el nivel más bajo que alcance. Un nivel alto no compensa un encargo vago: primero aclara el encargo.
- Si la respuesta quedó superficial (no vio el error, resumió en vez de analizar), sube un nivel o de gama (`medio-high` → `potente-medium` → `potente-high`), en una tarea nueva con el encargo corregido.
- Si dio `sin_avance` o `modelo_mudo`, no subas: acota (menos archivos, funciones nombradas, un máximo de hallazgos) o baja de gama.
- Las gamas potente y máxima tardan de 5 a más de 20 min: úsalas cuando el criterio importa más que el tiempo, y con `--respaldo`.

**Vigila la cuota.** Al empezar un trabajo con varias delegaciones, y si el usuario pregunta cómo va:

```bash
node <carpeta de esta skill>/scripts/agy.mjs --cuota
```

Da el % usado de cada ventana de Antigravity y cuándo se reinicia (si la app o el IDE de Antigravity están abiertos), lo gastado por modelo en las últimas 5 h y 7 días y, si el usuario lo configuró, el uso de Claude Code (contexto, 5 h y semana). Cada resumen trae además lo que gastó esa delegación. Con eso decide:

- Si la ventana de 5 h de Gemini pasa el 80 %, o la semanal va más rápido que los días de la semana, baja de gama, agrupa encargos o hazlo tú.
- Si la cuota de Claude Code es la que está alta, delega más; si la de Gemini es la alta, delega menos. La semana alcanza para unas 4 ventanas de 5 h llenas: no gastes una ventana entera en una sola tarea si no lo vale.

La regla de respaldo, los precios con sus fechas, los tiempos y el costo medidos, los textos de error reales y la lista observada en cada fecha están en [references/modelos.md](references/modelos.md). Léelo si un modelo falla o si dudas entre dos.

## Flujo

### 1. Escribir el encargo en un archivo

Crea una carpeta nueva por encargo **fuera del repositorio** con el script, que la hace única y devuelve su ruta:

```bash
node <carpeta de esta skill>/scripts/agy.mjs --carpeta <tema>
```

La crea en `%TEMP%/delegar-antigravity/<AAAAMMDD-HHMM>-<tema>/` (en Linux y macOS, `/tmp/…`) y agrega un sufijo si ese nombre ya existe. No armes el nombre a mano ni reutilices una carpeta existente: otra sesión en paralelo pudo elegir el mismo nombre, y escribir en su carpeta pisa su encargo. Escribe ahí `encargo.md`; para una corrección de la misma tarea, usa la misma carpeta. Un archivo evita los límites de longitud y los problemas de comillas de la terminal, y la carpeta guarda la salida y la respuesta completas.

Si agy debe trabajar con documentos que no están en un proyecto (secciones extraídas de un documento, textos sueltos), guárdalos en esa misma carpeta y úsala también como `--cwd`: así su espacio de trabajo no incluye nada más. En Windows, la ruta de `--cwd` debe tener menos de 259 caracteres (si no, el script la rechaza): si el directorio temporal de tu sesión es muy profundo, usa `%TEMP%/delegar-antigravity/…`.

Usa esta plantilla y quita lo que no aplique:

```markdown
# Encargo

## Contexto
Proyecto: <ruta absoluta>. Las rutas de abajo son relativas a ella.
<Solo si la tarea toca código del proyecto: «Antes de empezar, lee CLAUDE.md o
AGENTS.md de la raíz, si existen, para seguir sus convenciones.» (y ponlo en Archivos)>
<2–4 líneas de contexto que agy no puede deducir de los archivos>

## Objetivo
<qué hay que lograr, en una o dos frases>

## Archivos
<cada ruta, relativa a la carpeta del proyecto, que debe leer o editar.
Sin comodines como src/*.js: agy intentaría expandirlos con la terminal,
que está denegada, y la tarea queda incompleta>

## Restricciones
- **Terminal: PROHIBIDA.** No ejecutes ningún comando (ni node, ls, cat, git ni
  scripts): una sola petición deja VACÍA tu respuesta y se pierde todo el trabajo.
  <Si los archivos nombran comandos: «Sus resultados ya están en: <archivos>».>
  <Si le das acceso con --acceso o --terminal, reemplaza esta línea por: «Terminal:
  puedes usarla para <qué>. El script te dice cómo pedir lo que no tengas».>
- **Web: PROHIBIDA.** No abras URL ni busques en internet: una URL denegada también
  deja vacía tu respuesta. Trabaja solo con los archivos de la lista.
- **MCP: PROHIBIDO.** No uses ninguna herramienta MCP <salvo: las que nombre la tarea>:
  una sola sin permiso deja vacía tu respuesta.
- Lee solo los archivos de la lista; no busques otros.
- No toques archivos fuera de la lista, ni .env, claves, credenciales o datos personales.
<Si debe crear archivos: «Las carpetas existen: crea los archivos directamente, sin comprobarlas».>
- No hagas commit, push ni borres archivos.
<restricciones propias de la tarea>

## Entregable
<Modo lectura: tu respuesta final ES el entregable, completo y sin preámbulo.
Modo edición: los archivos editados y, si hay un texto largo, <ruta absoluta de la
carpeta del encargo>/resultado.md (con «esta carpeta», agy elige por su cuenta).
Si es una lista de hallazgos o puntos, pon un máximo y un formato corto: «como máximo
6, los más importantes primero, cada uno en 3 líneas»>

## Terminado cuando
<criterio verificable: «las 12 funciones renombradas», «un resumen por archivo»>

## Respuesta final
<Solo en modo edición: «Responde en menos de 120 palabras: qué hiciste, qué archivos
tocaste y qué dudas quedan». En modo lectura, quita esta sección: un límite de palabras
recortaría el entregable.>
```

Sin los flags de acceso, la terminal y la web están denegadas para agy, y basta una petición para vaciar la respuesta. Si la tarea es de solo leer, déjalas así. Si necesita correr pruebas o comandos, dale acceso (ver «Trabajar con agy como subagente»). Cualquier archivo que nombre comandos (un README, un CLAUDE.md, una guía) tienta al modelo a pedir la terminal: por eso la restricción va en mayúsculas y dice dónde están los resultados.

### 2. Ejecutar con el script

```bash
node <carpeta de esta skill>/scripts/agy.mjs --encargo <carpeta>/encargo.md --cwd <proyecto> --modelo medio-medium --modo lectura --respaldo
```

- `--modo lectura` (por defecto) le pide no tocar archivos. La respuesta completa queda en `respuesta.md`, aunque sea larga. agy no garantiza la solo lectura (ningún modo de agy lo impide), así que el script avisa con `edito_en_lectura` si cambió algo.
- `--modo edicion` le permite crear y editar archivos en el proyecto y en la carpeta del encargo.
- `--modo plan` le pide pasos, archivos y los comandos que necesitará, sin tocar nada (ver «Trabajar con agy como subagente»).
- `--acceso sandbox`, `--terminal "<comando>"` y `--web <dominio>` le dan acceso, solo para esa llamada.
- `--respaldo` reintenta una vez un fallo pasajero de la plataforma y cambia a otro modelo Gemini si el modelo ya no existe o si se quedó mudo. Ante un error de cuota no cambia: la cuota es la misma para todos los Gemini. Úsalo salvo que el usuario haya pedido un modelo concreto.
- `--sin-avance <s>` y `--timeout <s>`: normalmente no los pongas (ver «Tareas largas»).
- `--esfuerzo low|medium|high|xhigh|max` reemplaza el nivel que trae el nombre del modelo (`xhigh` y `max`, solo si el usuario los pide).
- `--worktree` (con un proyecto con git): agy trabaja en un git worktree de HEAD dentro de la carpeta del encargo, no en el proyecto. En edición, ver «Modo implementador». En lectura o plan sirve para que agy no vea los secretos sin versionar: no hay parche y el worktree se quita al terminar (si agy editó igual, queda para revisarlo con `--limpiar`).
- `--esquema <archivo.json>` pide una respuesta estructurada (un nombre relativo se busca en la carpeta del encargo): el JSON queda en `respuesta.json`, aunque agy lo haya escrito dentro del texto. Si no trae un JSON válido o le faltan las claves `required` del esquema, el estado es `incompleto`. Para un entregable largo, pide mejor en `--modo edicion` que escriba `resultado.json` en la carpeta del encargo: con `--esquema`, Hydrogen devolvió a veces una autoevaluación del encargo en lugar de los textos.
- `--add-dir <carpeta>` da acceso a otra carpeta y `--seco` muestra el comando sin ejecutarlo.

El script cierra la entrada estándar, guarda la salida en archivos, corta el proceso si se pasa del tiempo y nunca usa `--dangerously-skip-permissions`. También lee el log de agy de esa ejecución, donde quedan los reintentos internos que no salen en stderr. Cada ejecución agrega una línea a `historial.jsonl` en la carpeta del encargo (modelo, estado, tiempo, tokens, el texto de error de agy y esos reintentos): consúltalo si un fallo no se entiende, porque `agy-errores.txt` se sobrescribe en cada intento.

**Tareas largas.** Deja que agy tome el tiempo que necesite: el script lo vigila por ti, sin gastar tokens y sin interrumpirlo.

- **Ejecútalo en segundo plano** si la tarea puede pasar de un par de minutos y tu entorno lo permite, y sigue con otra cosa. Un comando en primer plano suele tener su propio límite, y al vencer también corta a agy.
- **No pongas un `--timeout` corto para asegurarte:** es lo que corta trabajo sano. Sin ese flag solo hay un tope contra bucles (2 h en las gamas rápida y media, y 4 h en la potente, la máxima, el Orchestrator o con `xhigh`); `--timeout 0` lo quita.
- **El corte real es la falta de avance:** cada 30 s, el script mira si agy dio algún paso nuevo. El plazo empieza según el modelo (de 15 min con `rapido-low` o `medio-low` a 45 con `potente`, `maximo`, el Orchestrator o `xhigh`) y crece hasta 3 veces el silencio más largo visto, así que una tarea con pausas largas gana margen sola. Fíjalo con `--sin-avance <s>` solo si tienes un motivo, y `0` lo desactiva.
- **Para saber cómo va,** si el usuario pregunta o tu entorno no te avisa al terminar (cada unos 15 min basta):

```bash
node <carpeta de esta skill>/scripts/agy.mjs --estado <carpeta del encargo>
```

Dice pasos, última herramienta, hace cuánto fue su último paso, plazo y tope. No puede decir cuánto falta, y al modelo tampoco se le puede preguntar: una llamada no recibe mensajes mientras corre. Varios minutos sin pasos son normales, porque una sola llamada de razonamiento duró 11,5 min en una tarea sana: no la cortes ni la repitas. Si dice `interrumpido`, el script murió con su terminal: continúa con `--conversacion` si hay id.

Evita encargos que obliguen a muchos reemplazos uno a uno en un archivo grande: gastan mucha cuota. Pide el cambio por bloques o hazlo con un script. Tras una edición, mira en un diff que ignore espacios y líneas en blanco las líneas de control quitadas (`else`, llaves, `return`).

**Varios encargos a la vez.** Crea una carpeta con una subcarpeta por encargo, cada una con su `encargo.md` (y los archivos que deba leer), y lánzalos con una sola llamada:

```bash
node <carpeta de esta skill>/scripts/agy.mjs --lote <carpeta> --modelo medio-medium --respaldo --paralelo 5
```

Corre hasta 5 a la vez, cada uno en su subcarpeta como espacio de trabajo (o en el `--cwd` común que pases) y con las mismas protecciones. Devuelve solo una tabla con el estado de cada uno y deja en cada subcarpeta su `respuesta.md` y su `resumen.json`. Un `--esquema` relativo se busca dentro de cada subcarpeta. Sale con 2 si alguno no terminó en `ok`: lee el `resumen.json` de ese y sigue la tabla de estados. Con un `--cwd` común, cada encargo de edición debe tocar archivos distintos.

**Modo implementador (`--worktree`).** Para que agy implemente algo con libertad sin tocar el proyecto:

```bash
node <carpeta de esta skill>/scripts/agy.mjs --encargo <carpeta>/encargo.md --cwd <proyecto> --modelo medio-high --modo edicion --worktree --acceso sandbox --respaldo
```

- El script crea un git worktree de HEAD en `<carpeta>/repo` y agy trabaja ahí. Los `.env` y los archivos ignorados no se copian, así que no hace falta apartar secretos. Tampoco hay `node_modules`: las pruebas las corres tú después de aplicar el parche.
- El resumen trae `parche` (`cambios.patch`: archivos, líneas sumadas y quitadas). Revísalo, aplícalo en el proyecto con `git apply --3way <parche>`, corre las pruebas y luego quita el worktree con `--limpiar <carpeta>` (el parche se queda).
- Para corregir, continúa con `--conversacion <id> --worktree` en la misma carpeta: reutiliza el worktree, y el parche nuevo trae todo lo hecho contra HEAD.
- agy trabaja sobre HEAD: si el resumen avisa de cambios sin confirmar, no los vio. Aplica con `--3way` y revisa los conflictos.
- En un lote con un `--cwd` común, `--worktree` da a cada encargo su propio worktree: varios encargos pueden tocar el mismo archivo sin pisarse, y tú aplicas los parches uno tras otro. Varios encargos sobre el mismo repo van en un solo `--lote`, no en llamadas sueltas a la vez: el resumen avisa si otro encargo corre sobre el mismo proyecto.

**Para saber qué tocó agy,** el script compara los archivos antes y después. Con git, mira los archivos con cambios y los ignorados (como `CLAUDE.md` o `.env`). Sin git, compara las fechas de modificación de todo el árbol, y entonces también ve lo que cambie otro proceso, tú incluido. También vigila la carpeta del encargo y las de `--add-dir`, salvo `encargo.md` y `correccion.md`, que escribes tú. Por eso, delega en un proyecto con git, y no edites tú los archivos del proyecto mientras agy trabaja.

En paralelo sobre el mismo proyecto, cada encargo de edición debe tocar archivos distintos, y las tareas de lectura pueden ver cambios a medio hacer de las otras. La lista de «archivos tocados» puede incluir cambios de otro encargo simultáneo: verifica con el diff.

Si vas a editar un repositorio con cambios sin confirmar, usa `--worktree`, pide al usuario que los confirme o trabaja en una rama: así el diff de agy queda aislado y se puede deshacer.

### 3. Revisar barato

El script imprime solo un resumen:

```text
estado: ok
modelo: gemini-helium-medium (pedido: medio-medium)
tiempo: 24 s de reloj (agy: 21 s activos) · tokens de agy: 76835
Gemini Models: 5 h 14.2 % (+1.2 %), reinicia 18:20 · semana 3.1 % (+0.30 %), reinicia 30/11 18:13 · costo ≈ USD 0.12
conversación: 6e61969b-3aa6-4bc7-bd0f-b69fe586fc36
archivos tocados: src/calculo.js
respuesta (completa en …/respuesta.md):
Agregué multiplicar(a, b) en src/calculo.js y la exporté.
```

Verifica sin releerlo todo: `git diff --stat` y el diff solo de lo que importa, las pruebas del proyecto, o un vistazo a `resultado.md`. Confía en lo que verificas, no en lo que agy dice que hizo. Lee `respuesta.md` completa solo si el resumen aparece recortado y necesitas el resto.

El tiempo de reloj es el que esperó el usuario; los segundos activos de agy solo cuentan lo que trabajó el modelo. La línea de cuota dice el % usado y, entre paréntesis, lo que gastó esta delegación (con otras tareas en paralelo, también lo de ellas); sin la app o el IDE de Antigravity abiertos solo trae el costo estimado. Si el resumen trae `revisar skill`, díselo al usuario en una línea: cambió algo (un modelo nuevo, un retiro, la versión de agy) que la skill aún no conoce. Si el resumen trae `saltos de línea corregidos`, agy había dejado `\r\r\n` en esos archivos y el script ya los normalizó a `\r\n`: el diff muestra solo los cambios reales. Si el resumen trae `generados por agy fuera del proyecto`, son archivos que agy dejó en su propia carpeta (imágenes, planes), aunque su respuesta diga que no pudo crearlos: cópialos a donde hagan falta.

| Estado | Qué hacer |
|---|---|
| `ok` | Verifica y sigue |
| `pide_permiso` | agy entregó lo que pudo y pide más acceso (`permisos_pedidos`). Decide cada pedido con la tabla de «Trabajar con agy como subagente» y continúa con `--conversacion`, diciéndole en `correccion.md` qué aprobaste y qué no |
| `permiso_rechazado` | Pediste un acceso que el script nunca da; no se ejecutó nada. No lo rodees: si hace falta, hazlo tú con permiso del usuario |
| `incompleto` | agy intentó algo denegado o no respondió; `detalle` dice qué y cuál fue el último comando. Una sola denegación deja vacía toda la respuesta. Terminal o URL: si el acceso se justifica, dáselo al continuar; si no, refuerza la prohibición y dale en un archivo lo que buscaba. Si pidió salir del sandbox, mira primero por qué falló dentro. MCP: quita esa herramienta del encargo. Leer un archivo: `detalle` da la ruta y cuántos archivos inexistentes buscó; dile en `correccion.md` cuáles existen y que no busque otros. Luego continúa la conversación |
| `edito_en_lectura` | agy cambió archivos en una tarea de solo lectura con sus herramientas de escritura (o no se pudo leer su transcripción). Revisa el diff de esos archivos y revierte lo que no se pidió, sin tocar cambios previos del usuario. Si agy solo leyó, el estado es `ok` con un aviso de que otro proceso cambió esos archivos: revisa igual el diff |
| `git_alterado` | agy cambió la configuración o los hooks de git en el proyecto. No uses su trabajo sin revisarlo: mira en `git-de-agy/` (en la carpeta del encargo) qué intentó, sin ejecutarlo. El script ya restauró la configuración, así que git vuelve a ser seguro en el proyecto; revisa el diff de los archivos tocados, avisa al usuario y anota la incidencia con `--anotar` |
| `cuota` | Se agotó la cuota de Gemini, que es la misma para todos sus modelos: no cambies de modelo Gemini. Dile al usuario cuándo se reinicia (`--cuota` o el texto del error) y haz la tarea tú, o espera si él lo prefiere. Un modelo Claude dentro de agy va en otra cuota: solo si el usuario lo pide |
| `parcial` | agy terminó con un error o un corte, pero dejó una respuesta. Si el resumen trae `respuesta_final`, lee ese archivo (`respuesta-final.md`): es el entregable limpio que agy dio tras el corte. Si no, lee `respuesta.md` antes de nada: suele estar completa o casi. Si está cortada, continúa con `--conversacion` pidiendo solo lo que falta; si el detalle habla del límite de salida, pide menos puntos y en formato corto |
| `sin_avance` | agy no dio ningún paso en todo el plazo y el script lo cortó. Rescátala una vez: escribe `correccion.md` pidiendo que entregue ya lo que tenga, sin leer más, y continúa con `--conversacion`. Si tampoco avanza, no insistas: divide la tarea, acota el entregable o hazla tú |
| `timeout` | Llegó al tope. Mira los pasos en `progreso.json`: si avanzaba, continúa con `--conversacion` y un `--timeout` mayor; si repetía lo mismo, o si pusiste tú un `--timeout` corto, rescátala una vez como en `sin_avance` o divide la tarea |
| `modelo_mudo` | El modelo no devolvió nada y agy registró el silencio. **No rescates** (el rescate cae en la misma llamada muda): repite con `--respaldo`, que pasa a la gama de abajo, o con otro alias, y acota el encargo. Si ya venía de `--respaldo`, toda la cadena falló: hazla tú o divídela |
| `transitorio` | Un fallo pasajero de la plataforma (sin capacidad, error interno, conexión cortada). `--respaldo` ya reintentó y cambió de modelo; sin él, espera un minuto y repite con `--respaldo` |
| `modelo_invalido` | El modelo no existe hoy: elige otro de `disponibles` o usa un alias |
| `secretos` | El espacio de trabajo tiene secretos: si no están versionados, repite con `--worktree`; si no, pregunta al usuario antes de usar `--permitir-secretos` |
| `auth` | Pide al usuario que abra `agy` una vez para iniciar sesión |
| `sin_agy` | agy no está instalado; díselo al usuario y haz la tarea tú |
| `error` o `json_invalido` | Lee `detalle` y `agy-errores.txt` en la carpeta del encargo |

### 4. Corregir en la misma conversación

Si el resultado está cerca pero tiene fallos, no lo rehagas tú: escribe `correccion.md` en la misma carpeta con lo que falta y continúa con `--conversacion <id>` del resumen. agy conserva lo que ya leyó, así que la corrección sale más rápida y barata que empezar de nuevo. Tras dos correcciones fallidas, termina tú la tarea o sube de modelo.

### 5. Informar al usuario

En pocas líneas: qué delegaste, con qué modelo, cuánto tardó, el resultado y qué verificaste tú. Por ejemplo:

```text
Delegué a Antigravity (gemini-helium-medium, 48 s, 0,4 % de la ventana de 5 h)
el renombrado en 14 archivos.
Verifiqué el diff (14 archivos, solo renombres) y las pruebas pasan.
```

### 6. Limpiar al terminar

Cada encargo deja una carpeta en el directorio temporal (con las copias de documentos que hayas puesto ahí) y, con `--worktree`, una copia del proyecto. Limpia sin saturar nada, y siempre con el sí del usuario:

1. **Tras aplicar cada parche:** `--limpiar <carpeta>` quita el worktree (y su registro en el `.git` del proyecto) y deja el parche. No pide confirmación: no borra nada que no esté en el parche.
2. **Al cerrar el trabajo en un proyecto** (la tarea entregada, el PR abierto o el deploy hecho):

   ```bash
   node <carpeta de esta skill>/scripts/agy.mjs --limpiar-proyecto <proyecto>
   ```

   Lista sus carpetas de encargo con tamaño y fecha. Muéstraselas al usuario en pocas líneas y, si acepta, repite con `--si`. Nunca toca las de otros proyectos, las que no dicen de qué proyecto son, `modelos.json` ni `calibracion/`.
3. **Cuando `--revisar` lo avise** (carpetas de más de 14 días, worktrees sin limpiar o un `brain/` de agy de más de 1 GB): `--mantenimiento` lista lo que agy acumuló con más de 30 días (conversaciones en `brain/`, `log/` y los `hub_*.json` de procesos cerrados). Muéstraselo al usuario y, si acepta, repite con `--si`. Nunca toca las conversaciones recientes, `settings.json`, `config/` ni los plugins.

No borres a mano con `rm -rf` lo que estos comandos pueden borrar: siguen uniones y enlaces con cuidado, y no tocan lo de otros proyectos.

### 7. Anotar lo aprendido

El script anota solo, en un registro central fuera de los proyectos (`~/.delegar-antigravity/incidencias.jsonl`), cada ejecución que no termina en `ok`: estado, modelo, acciones denegadas y el texto de error de agy. Nunca guarda el encargo ni la respuesta. Tú solo agregas la causa cuando la descubres y no es obvia, en una línea, sin datos del usuario:

```bash
node <carpeta de esta skill>/scripts/agy.mjs --anotar "<qué falló, por qué y qué lo resolvió>" --cwd <proyecto>
```

Por ejemplo: «Flash pidió la terminal porque el README del proyecto nombraba comandos; se resolvió dándole la salida en un archivo». No anotes lo que ya explica el `detalle` del resumen. Para ver qué falla más a menudo y qué se aprendió, en cualquier proyecto: `agy.mjs --incidencias`.

**¿Hay que actualizar la skill?** `agy.mjs --revisar` lo dice sin gastar tokens: modelos nuevos o sin precio, retiros que anunció Google, cambios de precio de los próximos 30 días, la versión de agy frente a la probada, las incidencias desde esta versión y los días sin una versión nueva. Si da motivos, díselo al usuario.

## Trabajar con agy como subagente

Para algo que haya que construir y probar, trabaja por turnos en la misma conversación:

1. **Plan.** `--modo plan`: agy lee, propone pasos y escribe una línea `PERMISO: <comando> — <por qué>` por cada acceso que necesitará. El resumen los lista en `permisos_pedidos`.
2. **Revisa.** Corrige el plan con `correccion.md` si hace falta y decide los accesos con la tabla de abajo.
3. **Ejecución.** `--conversacion <id> --modo edicion --acceso sandbox`, con `--worktree` si va a tocar varios archivos o el proyecto tiene cambios sin confirmar.
4. **Pedidos.** Si responde `pide_permiso`, decide y continúa. Cada llamada da solo los accesos que traiga: los de la anterior ya no valen.
5. **Verifica.** Mira `comandos` en el resumen (salen de la transcripción de agy, no de lo que dice), revisa el diff y corre tú las pruebas finales.

| Nivel | Flag | Qué permite |
|---|---|---|
| Sin terminal | ninguno | Solo archivos del espacio de trabajo. Para leer, resumir y revisar |
| Sandbox | `--acceso sandbox` | Cualquier comando dentro del sandbox: lee el proyecto y corre pruebas, pero **no escribe en ningún sitio** (agy edita con sus herramientas de archivos), sin red y sin ver el resto del perfil. **Es el acceso normal para arreglar y probar** |
| Comando con nombre | `--terminal "npm run build"` (repetible) | Ese comando con sus argumentos, sin encadenar otros, y **puede salir del sandbox con todo el acceso del usuario**: escribir, usar la red y leer su perfil. Solo para lo que el sandbox no deja hacer |
| Dominio | `--web docs.ejemplo.com` (repetible) | Leer ese dominio, y abrírselo a los comandos del sandbox |

| Lo que agy necesita | Qué haces |
|---|---|
| Leer el proyecto, correr pruebas o lint | `--acceso sandbox`. Las pruebas que escriben caché o temporales (vitest, vite, jest) fallan dentro con EPERM: córrelas tú o autoriza ese comando con `--terminal`, y no aceptes un «verificado» de agy sin verlo en `comandos` |
| Compilar, generar archivos o instalar dependencias | Requiere salir del sandbox. Lee antes lo que va a ejecutar (`package.json`, el script, las dependencias nuevas) y autoriza ese comando con `--terminal` solo en esa llamada, o córrelo tú si prefieres no dárselo |
| Consultar documentación de un dominio concreto | `--web` si le hace falta; si no, pásale el contenido en un archivo |
| Hacer commit, push, publicar, desplegar, borrar o tocar servicios externos | Nunca a agy. Es tuyo, y requiere la autorización del usuario que corresponda |

**`--terminal` es el permiso más serio.** Un comando que ejecuta código del proyecto (`npm run build`, `node build.js`) corre lo que diga ese código, y agy puede editarlo antes de lanzarlo: el límite ahí no es la regla, sino tu revisión del diff antes de autorizar. Si agy editó esos archivos en esta tarea, míralos antes de darle el comando.

Esta tabla es tu criterio, también cuando el usuario pidió delegar. Si el usuario te pide expresamente algo de la última fila para agy, explícale que el script no lo permite y hazlo tú con su autorización.

**Límites fijos.** El script rechaza con `permiso_rechazado`, sin lanzar nada: comodines, operadores (`& | ; $ < >`), terminales (`powershell`, `cmd`, `bash`), intérpretes sueltos o con código en línea (`node -e`), herramientas sin subcomando (`git`, `npm`), y lo destructivo o de red (`git push`, `git commit`, `git reset`, `gh`, `npm publish`, `wrangler deploy`, `rm`, `curl`…). Con terminal, además, quita del entorno de agy las variables con tokens y claves (salvo las credenciales con las que agy mismo inicia sesión, como `GEMINI_API_KEY`), y avisa si `settings.json` cambió durante la ejecución: si pasa, revísalo y díselo al usuario.

**Lo que protege de verdad es el sandbox.** Las reglas de denegación que agrega el script son solo una ayuda: agy las burla encadenando comandos. Por eso verificas el diff y `comandos`, donde se marca lo que salió del sandbox. El sandbox deja leer la carpeta temporal del sistema y los `.env` del proyecto: sigue siendo el bloqueo `secretos` el que los protege, y no dejes nada sensible en la carpeta temporal mientras agy trabaja con terminal.

Si un comando falla dentro del sandbox, agy puede reintentarlo fuera, se le deniega y su respuesta queda vacía (`incompleto`, con el aviso en `detalle`). Continúa con `--conversacion` y dile cómo seguir, sin darle más acceso del necesario.

## Revisiones y auditorías

Una revisión de un diff grande o de un proyecto entero es lo que más tarda y más tokens gasta. Además, el modelo de agy puede desconocer APIs o versiones recientes y señalar como error algo que es válido.

- Usa `--respaldo`, ejecútala en segundo plano y pide en el entregable como máximo 6 hallazgos, priorizados y en formato corto: con 10, la respuesta pasó el límite de salida. Flash también lo pasa si escribe su razonamiento en la respuesta: el script ya le pide que no lo haga, pero un diff más corto es lo que más ayuda.
- Lista solo los archivos que importan; para un diff, guarda el diff en un archivo de la carpeta del encargo y pásale ese archivo.
- Si el repositorio tiene `CLAUDE.md`, secretos o documentos que agy no debe ver y no están versionados, usa `--worktree` (también en lectura). Si están versionados, trabaja sobre una copia: `git archive HEAD` de los archivos que importan, desempaquetada en la carpeta del encargo, más el diff. Usa esa carpeta como `--cwd`.
- Para una segunda opinión de criterio, `medio-high` (rinde bien y gasta menos) o `potente-high` si el diff es grande o delicado; para una revisión mecánica (erratas, consistencia), `medio-medium`.
- **Dale el estado actual del código, no solo el diff,** y **verifica cada hallazgo antes de aplicarlo:** en dos revisiones reales, entre 1 de cada 5 y 6 de cada 6 eran falsos u obsoletos. Lee el código señalado y, si el hallazgo depende de una API externa, confírmalo en su documentación. Descarta los falsos y dile al usuario cuántos hubo.
- **Recalibra la gravedad:** los modelos rápidos tienden a inflarla y marcan una errata o un detalle de estilo como crítico. Asigna tú el nivel antes de informar.

## Seguridad

- Nunca uses `--dangerously-skip-permissions` sin un sí explícito del usuario para esa tarea.
- agy corre con `THOTH_SUBAGENTE=delegar-antigravity`: los hooks que le escriben al usuario (como Thoth por Telegram) se callan, y agy te pide a ti lo que necesite. Tú decides y, si hace falta, le preguntas al usuario.
- Lo que agy lee sale a los servidores de Google: no delegues datos de pacientes, datos clínicos, datos personales, secretos, `.env` ni credenciales sin permiso explícito.
- agy nunca hace commit, push ni publica nada. Tú revisas el diff antes de seguir y pides permiso al usuario para lo que lo requiera.
- Da los accesos con los flags del script, que valen para una sola llamada. No cambies la configuración ni los permisos permanentes de agy (`settings.json`) sin pedirlo al usuario.

Para los flags, el formato del JSON, los permisos y las trampas de la CLI, lee [references/agy-cli.md](references/agy-cli.md).
