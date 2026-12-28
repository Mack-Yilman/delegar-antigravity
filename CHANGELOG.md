# Historial de versiones

## 0.10.1 — 2026-12-28

- **Sin `THOTH_SUBAGENTE`:** el script ya no marca el entorno de agy con esa variable (la agregó la 0.8.1). Solo la leía Thoth, que está archivado.

## 0.10.0 — 2026-12-21

Gemini Helium por defecto y correcciones del uso real desde la 0.9.1.

- **Helium, la nueva gama media y rápida:** Google lanzó Gemini Helium el 18/12/2026 como sucesor de Hydrogen, al mismo precio (1,5/7,5 USD por millón) y con más de un 40 % menos de tokens de salida. Es el primer modelo sin número de versión (`gemini-helium-high`) y la skill no lo reconocía: ahora un nombre sin versión cuenta como el más nuevo, y `rapido-*`, `medio-*` y el modelo por defecto (`medio-medium`) resuelven a Helium. `helium-*` es su alias de familia.
- **Hydrogen como respaldo:** sigue disponible (Google no anunció su retiro) por su alias `hydrogen-*`, y con `--respaldo` es lo primero que se prueba si Helium falla, en el mismo nivel. Cuando Google lo retire, sale de la cadena solo.
- **Costo estimado corregido:** agy informa la caché aparte de la entrada, y el script la restaba de la entrada: muchas delegaciones salían con la entrada en 0 y el costo subestimado.
- **`git_alterado` falso con varios worktrees:** con varios `--worktree` sobre el mismo repo a la vez, el script tomaba el worktree que otro encargo creaba o quitaba mientras agy trabajaba por una alteración de agy, borraba su `commondir` y dejaba cojo al otro encargo. Ahora ese ciclo de vida se ignora; lo que cambie dentro de un worktree que ya existía, el propio, o uno nuevo con algo más que lo que crea `git worktree add`, se sigue reponiendo.
- **`--worktree` también en lectura y plan:** agy lee una copia de HEAD sin los secretos que no están versionados (`.env`, `.dev.vars`), en lugar de detenerse con `secretos`. Sin parche; el worktree se quita al terminar, salvo que agy haya editado o tocado git (queda como evidencia). El estado `secretos` lo sugiere cuando hay git.
- **Aviso de paralelo:** si otro encargo vivo corre sobre el mismo proyecto, el resumen lo dice y recomienda un solo `--lote`.
- `--modelos` compara los precios con el modelo por defecto del día (`× Helium`); `--revisar` conoce la lista del 21/12 y agy 1.6.1.

## 0.9.1 — 2026-12-16

Corrección de seguridad: sin `--worktree`, agy alcanza el `.git` del proyecto y podía dejar ahí algo que git ejecutara después, fuera del sandbox y con el acceso del usuario (un filtro `filter.<x>.clean`, un `include.path`, un hook o un `commondir` que lleva a git a otro `.git`). La 0.9.0 solo había cerrado `core.fsmonitor`.

- **Protección del `.git` del proyecto:** antes de lanzar agy, el script guarda la configuración, los atributos, los `commondir` y los hooks de todo `.git` (también `worktrees/<n>/` y `modules/<submódulo>/`) y los `.git` que hubiera entre el `--cwd` y la raíz del repo. Al terminar compara leyendo solo archivos y, sin correr git, repone los originales, quita lo nuevo (también un `.git` que agy haya creado en una subcarpeta) y deja la versión de agy en `git-de-agy/` dentro de la carpeta del encargo.
- **Sin seguir enlaces:** un enlace o una unión dentro de `.git` cuenta como cambio y se quita antes de reponer lo que había debajo, y el script nunca escribe, borra ni mueve a través de un enlace (por ejemplo, una subcarpeta del `--cwd` que agy cambió por una unión hacia otro repositorio): eso queda como no repuesto.
- **`--lote` con `--cwd` común:** el lote toma su propia huella antes de lanzar los encargos y repone al final, por si un encargo tomó como base lo que el agy de otro ya había cambiado.
- **Estado `git_alterado` (código 6):** tiene prioridad sobre cualquier otro. Si algo no se pudo reponer, el detalle lo dice y pide no correr git en el proyecto hasta revisarlo a mano.
- **El git del script ya no lee contenido después de agy:** `ls-files` en lugar de `git status` (que ejecuta filtros y entra en submódulos) y `GIT_DIR`/`GIT_WORK_TREE` fijos en el `.git` que había antes de agy. Así, ni un filtro en un archivo del árbol que el usuario ya incluía desde su configuración se ejecuta antes de que el orquestador revise el diff.

## 0.9.0 — 2026-12-16

agy pasa a trabajar como implementador aislado en un git worktree, la skill reparte el trabajo según la cuota de Claude Code y de Gemini, y suma comandos de limpieza y mantenimiento.

- **Modo implementador (`--worktree`):** agy edita en un git worktree de HEAD dentro de la carpeta del encargo, con el sandbox si se pide; el proyecto no cambia y el resumen trae `cambios.patch` (archivos, líneas sumadas y quitadas) para que el orquestador lo revise y lo aplique con `git apply --3way`. Los `.env` y los archivos ignorados no se copian, así que no hace falta apartar secretos a mano, y en un lote (`--lote --worktree` con `--cwd` común) cada encargo tiene su worktree y no chocan. Avisa si el proyecto tenía cambios sin confirmar (agy trabaja sobre HEAD).
- **Quién hace qué:** la skill reparte el trabajo según el margen de cada uno. `--cuota` mide ahora el contexto de la sesión de Claude Code (lo lee de su transcripción, sin statusline) y sugiere un modo: control (Claude hace lo delicado y delega solo lo grande y mecánico), equilibrio (Claude especifica, escribe las pruebas y verifica; agy implementa en un worktree, redacta borradores y revisa) o ahorro (agy hace casi todo y Claude lee solo resúmenes, diffs y pruebas). Si la cuota de Gemini pasa el 80 %, vuelve al modo control. Dentro de esas reglas, el orquestador delega sin preguntar y avisa en una línea.
- **Limpieza:** `--limpiar <carpeta>` quita el worktree tras aplicar el parche; `--limpiar-proyecto <ruta>` lista las carpetas de encargo de un proyecto y solo con `--si` las borra (nunca las de otros proyectos ni `modelos.json`); `--mantenimiento` lista lo que agy acumula con más de 30 días (`brain/`, `log/` y los `hub_*.json` de procesos cerrados) y solo con `--si` lo borra. `--revisar` avisa de carpetas de más de 14 días, worktrees sin limpiar y un `brain/` de más de 1 GB.
- **`--esquema`:** un esquema relativo se busca en la carpeta del encargo también en una llamada suelta (daba error en 2 s), si no existe se avisa antes de lanzar agy, y si el JSON no trae las claves `required` el estado es `incompleto` (Hydrogen devolvió una autoevaluación en lugar del entregable en 6 de 9 encargos).
- **Precios:** una familia ya retirada (3.8 Flash) deja de anunciar sus cambios de precio.
- **Seguridad:** después de cada ejecución, el git del script no ejecuta `core.fsmonitor` y, con `--worktree`, usa el registro del worktree que guarda el proyecto, no el archivo `.git` del worktree: agy podía reescribirlo para que git ejecutara un comando suyo fuera del sandbox (reproducido en las pruebas). Si agy lo toca, el resumen lo avisa. `--limpiar` solo actúa dentro de la carpeta de encargos y nunca borra un repositorio normal; `--limpiar-proyecto` no borra un encargo que sigue corriendo, y `--mantenimiento` conserva lo que no puede leer.
- **Trampas nuevas** en `references/agy-cli.md`: `node_modules` enlazado en el sandbox, `npx` en el sandbox, MCP de plugins que arrancan en cada ejecución, datos largos que no se dan a copiar.

## 0.8.1 — 2026-11-26

- **agy corre marcado como subagente:** el script le pasa `THOTH_SUBAGENTE=delegar-antigravity` en su entorno. Los hooks que hablan con el usuario (como [Thoth](https://github.com/Mack-Yilman/thoth) 0.3.0, que lleva preguntas y avisos a Telegram) lo detectan y se quedan callados: agy le pide todo a su orquestador, que decide y, si hace falta, le pregunta al usuario. Se comprobó que los hooks de agy heredan el entorno del proceso.

## 0.8.0 — 2026-11-24

Antigravity habilitó Gemini 4 Carbon en el plan Pro, anunció el retiro de 3.8 Flash, Argon y GPT-OSS para el 30/11 y unificó las cuotas: todos los Gemini comparten un límite de 5 h y uno semanal, y cada tarea gasta en proporción al costo de sus tokens.

- **Gamas nuevas:** Hydrogen para lo rápido y lo medio (`medio-medium` es el modelo por defecto), Neon para lo potente y una gama `maximo` (Carbon) que solo se usa pidiéndola, nunca por defecto ni como respaldo. Los alias `flash-*`, `argon-*` y `pro-*` pasan a su gama con el mismo nivel.
- **Orchestrator:** alias `orquestador` (Neon planifica e Hydrogen ejecuta) y `orquestador-maximo` (Carbon), para tareas largas con terminal. Probado en modo headless: editó, creó pruebas y las corrió en 2 min.
- **Retiros por fecha:** lo que Google anuncia que se retira deja de elegirse por gama y, desde su fecha, se quita de la lista aunque agy aún lo liste. Las fechas salen de la tabla `RETIROS` y de las etiquetas de Antigravity («Leaving on Nov 30»).
- **Precios con fecha:** tabla `PRECIOS` (USD por millón de tokens, con tramos por fecha: Carbon dobla el suyo el 1/12). `--modelos` muestra el precio de hoy, cuánto cuesta frente a Hydrogen, el rol que da Google y los cambios de los próximos 30 días.
- **Cuota real:** `--cuota` da el % usado de cada ventana y cuándo se reinicia, leído del hub local de Antigravity (con la app o el IDE abiertos), lo gastado por modelo en las últimas 5 h y 7 días, y el uso de Claude Code si la statusline lo guarda. Cada resumen dice cuánta cuota gastó esa delegación y su costo estimado, y lo anota en `~/.delegar-antigravity/consumo.jsonl` (solo metadatos). El token del hub nunca se imprime ni se guarda.
- **Ante una cuota agotada, `--respaldo` ya no cambia de modelo Gemini:** la cuota es la misma para todos.
- **`--revisar`:** dice si hay que actualizar la skill (modelos nuevos o sin precio, retiros anunciados, versión de agy, incidencias, días sin versión). El resumen de cada delegación trae esos motivos.
- **Nivel `max`** (agy 1.5.16) reconocido; `xhigh` y `max`, solo si el usuario los pide.
- **Incidencias resueltas:** el mensaje a agy y la plantilla prohíben las herramientas MCP que el encargo no nombra (Flash vació dos respuestas el 19/11), y los errores «There was a network issue…» y «backend returned an empty conversation id» son transitorios (se reintentan).
- **`extras/statusline-uso.mjs`:** statusline para Claude Code que muestra contexto, 5 h y semana de Claude junto a la cuota de agy, y lo guarda para `--cuota`. No se instala con la skill.

## 0.7.0 — 2026-11-18

Llegaron Gemini 4 Neon y Hydrogen, con un nivel nuevo (`xhigh`, el «Extra» de Antigravity). El script los ponía en la misma gama que Argon y no reconocía `xhigh`.

- **Tres gamas:** `rapido` (3.8 Flash, la más barata), `medio` (Hydrogen: editar, correr pruebas y revisar con criterio) y `potente` (Neon y, detrás, Argon). La clasificación sale de la investigación del 18/11: Hydrogen saca 57 % en Terminal-Bench frente al 18 % de Flash, por el doble de precio; Neon es el más capaz del plan Pro.
- **Nivel `xhigh`:** se reconoce en alias (`medio-xhigh`, `potente-xhigh`, `hydrogen-xhigh`), nombres exactos y `--esfuerzo`. Un alias sin nivel nunca lo elige, y la skill lo reserva para lo que ya falló en `high` o lo que pide el usuario. El 13/11, `hydrogen-xhigh` daba `modelo_invalido`.
- **Carbon nunca por gama:** es solo de Google AI Ultra; se usa pidiéndolo por su nombre.
- **Respaldo:** Neon → Argon del mismo nivel (con su propia cuota) → Hydrogen → Flash. La gama media cae en Flash. Si no hay ningún modelo potente, `potente-*` usa Hydrogen antes que Flash.
- **Nombres exactos sin números:** `gemini-pro-orchestrator-neon` daba `modelo_invalido` porque se leía como alias.
- **Comando denegado en el registro:** el registro central guarda `comando_denegado`, que el `detalle` recortado perdía. El 14/11, tres encargos con `--terminal` se denegaron porque agy antepuso `Set-Location` a la carpeta del encargo en lugar de la del proyecto.
- **Texto real de la cuota** («Individual quota reached… Resets in 130h…») y del error de esquema sin `items`, en `references/modelos.md`.

## 0.6.2 — 2026-11-05

Parche con los fallos que aparecieron al usar la 0.6.1 en proyectos reales.

- **Falso `edito_en_lectura`:** en modo lectura o plan, si cambiaron archivos pero la transcripción de agy muestra que solo usó herramientas de lectura, el estado queda en `ok` y el resumen avisa de que los cambió otro proceso. Si usó herramientas de escritura o no se puede leer la transcripción, sigue siendo `edito_en_lectura`. Pasó el 05/11 con Argon en tesis-salud (el cuarto falso positivo).
- **Lectura denegada y archivos inexistentes:** con `read_file` o `read_url` denegados, el `detalle` da la ruta exacta y cuántos archivos inexistentes buscó antes. Además, el mensaje a agy pide leer solo los archivos nombrados en el encargo y seguir sin ellos si alguno no existe. El 05/11, Flash buscó 5 archivos inexistentes y luego uno fuera del espacio de trabajo, vaciando su respuesta.
- **Entregable limpio tras corte de salida:** cuando agy agota la salida y continúa, el último paso suele ser el entregable limpio, pero `respuesta.md` mezcla el razonamiento cortado. Ahora el script guarda ese paso en `respuesta-final.md` y el `detalle` de `parcial` lo avisa. Pasó 4 veces con Flash High en revisiones.
- **Archivos tocados sin repetir:** si el proyecto está dentro de la carpeta del encargo (una copia de trabajo), cada archivo salía dos veces en «archivos tocados». Apareció al corregir esta misma versión con agy.

## 0.6.1 — 2026-11-02

Parche con los fallos que aparecieron al usar la 0.6.0 en proyectos reales.

- **Modo edición sin terminal:** el mensaje pide a agy crear y editar archivos directamente, sin comprobar carpetas con comandos. Flash pidió `dir` antes de crear un archivo y una sola petición dejó vacía su respuesta.
- **CRLF doble corregido solo:** al editar un archivo CRLF, Flash a veces escribe `\r\r\n` y el diff marca el archivo entero. En modo edición, el script lo normaliza a `\r\n` en los archivos de texto que tocó agy y lo dice en el resumen (`saltos_corregidos`). Los binarios y los archivos de más de 5 MB no se tocan.
- **Fallos del sandbox:** con terminal, agy debe decir qué comando falló por el sandbox (EPERM) y pedir permiso, en lugar de dar por verificado lo que no pudo correr. Las pruebas que escriben caché (vitest, jest) fallan dentro del sandbox: la skill explica cómo correrlas.

## 0.6.0 — 2026-10-31

Un límite fijo de tiempo cortaba tareas sanas: en un caso real, Flash daba un paso cada 4 s y Argon salía de una llamada de 11,5 min cuando los cortaron. Ahora el script vigila si el modelo avanza, no cuánto lleva.

- **Vigilancia sin gastar tokens:** cada 30 s mira la transcripción que agy escribe en vivo. Solo corta si no hay ningún paso nuevo en todo el plazo, con el estado nuevo `sin_avance` (o `modelo_mudo`, si agy registró el silencio).
- **Plazo dinámico:** empieza según el modelo (de 15 min con `rapido-low` a 45 con `potente`) y crece hasta 3 veces el silencio más largo visto en esa corrida. `--sin-avance <s>` lo fija a mano y `0` lo desactiva.
- **`--timeout` ya no es de 600 s:** sin el flag, es un tope contra bucles de 2 h en la gama rápida y 4 h en la potente. `--timeout 0` lo quita. Un valor explícito se respeta como antes.
- **`--estado <carpeta>`:** dice cómo va una ejecución (pasos, última herramienta, hace cuánto fue su último paso, plazo y tope), a partir de `progreso.json`. Solo metadatos, nunca el contenido de los pasos.
- **Un corte conserva la conversación:** el id se obtiene mientras corre, así que siempre se puede rescatar. Antes, un corte del propio script lo perdía.

## 0.5.0 — 2026-10-31

agy deja de estar sin terminal cuando su orquestador lo decide. Probado en un banco con agy real hasta cumplir una checklist de calidad en dos iteraciones seguidas.

- **Agy como subagente:** `--modo plan` (pasos y líneas `PERMISO:`, sin tocar nada), `--acceso sandbox`, `--terminal "<comando>"` y `--web <dominio>`. Los permisos van por `--settings`, valen para una sola llamada y nunca tocan `settings.json`.
- **`pide_permiso`:** si agy necesita algo que no tiene, entrega lo hecho y lo pide. El orquestador decide y continúa la conversación.
- **Límites fijos:** `permiso_rechazado` sin lanzar nada ante comodines, encadenados, terminales, intérpretes con código en línea, y `git push`, `commit`, `reset`, `gh`, publicar, desplegar, borrar y `curl`.
- **Reglas del usuario conservadas:** con `permissions`, `--settings` reemplaza las de `settings.json`, y se perdían las MCP y los `deny`. El script las combina.
- **Entorno sin secretos:** con accesos, agy ya no hereda variables con tokens y claves, ni URL con contraseña, que sus comandos podían ver. Si `settings.json` cambia durante la ejecución, el resumen lo avisa.
- **Auditoría:** el resumen y `historial.jsonl` dicen qué accesos se dieron y qué comandos pidió agy, según su transcripción. Si pidió salir del sandbox, el detalle lo avisa.
- **Respuestas más cortas:** en lectura y en plan se pide «sin razonamiento en la respuesta», la causa de tres resultados `parcial` por el límite de salida.
- **Referencias al día** con agy 1.4.12, incluida una tabla de lo comprobado sobre el sandbox.

## 0.4.0 — 2026-10-25

Lo aprendido en diez días de uso real en siete proyectos: 10 incidencias y 12 lecciones del registro central, más las notas de cada proyecto.

- **Modelos por gama y nivel de esfuerzo:** alias `rapido-low|medium|high` (las familias Flash, y cualquier `lite` o `nano` futura) y `potente-low|medium|high` (todas las demás: hoy Gemini 4 Argon). Una familia o versión nueva entra sola. Si una familia desaparece, su alias pasa a su gama (`pro-high` usa hoy Argon High). El modelo por defecto es `rapido-medium`. La skill enseña cuándo subir o bajar el nivel.
- **Respaldo por gama:** lo potente cae en `rapido-high` sin pasar por otro nivel potente, porque el 25/10 Argon High y Medium se quedaron mudos el mismo día.
- **`modelo_mudo`:** el script lee el log de agy de esa ejecución. Si el modelo agotó el tiempo con «stream idle timeout» (su llamada final no devolvió nada), ya no aconseja el rescate, que no sirve en ese caso, y con `--respaldo` cambia de modelo.
- **`transitorio`:** «The stream was interrupted», 503 «No capacity» y 500. Con `--respaldo`, reintenta el mismo modelo una vez tras 60 s y luego sigue la cadena.
- **`parcial`:** un error o un corte que dejó respuesta (pasó dos veces con la respuesta completa). El resumen pide leer `respuesta.md` antes de reintentar y, si se pasó el límite de salida, pedir como máximo 6 hallazgos.
- **Tiempo de reloj:** el resumen mostraba `duration_seconds` de agy, que es tiempo activo (617 s en una corrida de 20 min). Ahora muestra los dos.
- **`--lote <carpeta>`:** corre cada subcarpeta con `encargo.md`, hasta 5 a la vez, con una sola llamada y una tabla de resumen.
- **`--esquema`:** si agy deja el JSON dentro del texto, el script lo extrae a `respuesta.json`; si no hay JSON, da `incompleto`.
- **`brain/`:** el resumen lista lo que agy dejó en su carpeta de la conversación (imágenes, planes), aunque responda que no pudo hacerlo.
- **Falso `edito_en_lectura`:** los archivos del script en otra carpeta de encargo dentro del espacio de trabajo ya no cuentan como tocados.
- **`--carpeta <tema>`:** crea una carpeta de encargo nueva y única, y devuelve su ruta. En la evaluación, dos sesiones en paralelo eligieron el mismo nombre y una pisó el encargo de la otra; con la regla escrita en `SKILL.md`, otra sesión reutilizó igual una carpeta vieja.
- **Plantilla y revisiones:** entregable con ruta absoluta en modo edición, como máximo 6 hallazgos en formato corto y revisiones sobre una copia con `git archive` cuando el repositorio tiene `CLAUDE.md` o secretos.

## 0.3.0 — 2026-10-15

Corrige lo que salió al usar la skill en proyectos reales y lo que encontró una auditoría del repositorio.

- **Registro central de incidencias:** el script anota en `~/.delegar-antigravity/incidencias.jsonl` cada ejecución que no termina en `ok` (también los errores de cuota que el respaldo resolvió), con el estado, el modelo, las acciones denegadas y el texto de error de agy, sin el encargo ni la respuesta. `--anotar "<lección>"` agrega la causa que encontró el agente, y `--incidencias` resume todo en markdown para mejorar la skill. Antes, los fallos quedaban repartidos en las notas de cada proyecto.
- **`historial.jsonl` en la carpeta del encargo:** una línea por ejecución y por intento. `agy-errores.txt` se sobrescribe y el texto de un fallo se perdía.
- **Plantilla del encargo:**
  - «**Terminal: PROHIBIDA**» y «**Web: PROHIBIDA**» con su consecuencia: con «no uses la terminal», el modelo la pidió igual porque los archivos que leía nombraban comandos, y la respuesta quedó vacía; con una URL pasó lo mismo;
  - en modo lectura, la respuesta final es el entregable, y el límite de 120 palabras solo vale en edición. Antes recortaba las listas de hallazgos;
  - leer CLAUDE.md o AGENTS.md solo si la tarea toca código del proyecto.
- **Cuándo no delegar:** las comparaciones exactas, palabra por palabra o campo por campo, van con un script. Un modelo de razonamiento agotó el tiempo en eso, y el rescate también.
- **Archivos tocados:**
  - editar `encargo.md` o `correccion.md` mientras agy trabaja ya no da un falso `edito_en_lectura`;
  - ahora también vigila la carpeta del encargo y las de `--add-dir`.
- **Tiempo límite garantizado:** si agy no muere al cerrarlo, el script vuelve igual a los 15 s con su PID. Una vez una tarea siguió más de 20 min.
- **Secretos:** detecta también `client_secret*.json`, `service-account*.json`, `.netrc`, `.pgpass`, `id_ecdsa` y los almacenes de claves de Java, y avisa si la búsqueda se detuvo en el tope de archivos.
- **Errores:**
  - con varias tareas en paralelo, no poder guardar la caché de modelos ya no tumba el script;
  - un error de límite de contexto ya no se toma por cuota;
  - el script ya no cae si Node emite `error` y `exit` del mismo proceso;
  - una URL denegada se explica en el `detalle`.
- **Referencias:** el texto real del *print timeout*, tiempos de revisiones grandes y la cuota de Claude dentro de agy con 5 tareas en paralelo.
- **CI** también en Windows, el sistema donde más se usa.

## 0.2.0 — 2026-10-12

Antigravity quitó Gemini Pro y Flash 3.6–3.7 sin aviso, y la cadena de respaldo fija se quedó sin modelos. Esta versión deja de depender de nombres con versión y corrige lo que apareció en el uso real.

- **Modelos según la lista vigente:**
  - `--modelos` muestra lo que hay hoy en `agy models`, agrupado por familia, y a qué modelo se resuelve cada alias;
  - `--modelo` acepta alias (`flash-medium`, `pro-high`, `sonnet-low`, `gpt-oss`…) y los resuelve a la versión más alta disponible. Sin Pro, `pro-*` usa `flash-high` y el resumen lo dice;
  - la lista se guarda unas horas, porque `agy models` tarda unos 12 s, y se refresca si agy rechaza un modelo o con `--refrescar-modelos`.
- **Respaldo dinámico:** ante un error de cuota o un modelo que ya no existe, prueba las versiones anteriores del mismo alias y luego el nivel vecino, siempre con Gemini. Antes, un modelo inexistente cortaba la cadena.
- **Secretos:** si el espacio de trabajo tiene `.env`, `.dev.vars`, claves o credenciales, el script se detiene con el estado `secretos` (código 4) sin ejecutar agy, porque agy puede leerlos aunque el encargo lo prohíba. `--permitir-secretos` lo permite con el permiso del usuario.
- **Archivos tocados:**
  - los archivos del propio script ya no cuentan, así que la carpeta del encargo sirve como `--cwd`;
  - con git, también vigila los archivos ignorados, como `CLAUDE.md` o `.env`;
  - sin git, el resumen avisa que compara fechas y puede incluir cambios de otros procesos.
- **Tiempo agotado por agy:** cuando agy agota su propio tiempo razonando, el estado es `timeout` con la conversación, para rescatarla pidiendo que entregue ya. Antes daba `incompleto`.
- **Denegaciones explicadas:** el detalle de `incompleto` dice si fue la terminal, una herramienta MCP o la lectura de un archivo, y que una sola denegación vacía toda la respuesta.
- `--timeout`, `--margen` y `--max-respuesta` deben ser enteros positivos: un valor inválido hacía que el script cortara a agy al instante.
- En Windows, un `--cwd` de 259 caracteres o más se rechaza con un mensaje claro. Antes fallaba con `spawn … ENOENT`, como si agy no estuviera instalado.
- **SKILL.md:** alias en lugar de nombres con versión, costos reales (hasta 15 min y 500 mil tokens), una sección para revisiones y auditorías (máximo de hallazgos, `--timeout 1200` y verificar cada hallazgo) y una plantilla que pide leer solo los archivos listados.

## 0.1.0 — 2026-10-11

Primera versión.

- **Cuándo delegar:** una tabla de decisión según la tarea. Las acciones que requieren autorización del usuario nunca se delegan. Con datos clínicos, personales o secretos, el agente avisa y pregunta antes de ejecutar, aunque el usuario haya pedido usar agy.
- **Elegir el modelo:** una tabla por dificultad, con Gemini Flash por defecto. Los modelos Claude dentro de Antigravity se usan solo si Gemini falla o el usuario los pide.
- **Encargo en un archivo** fuera del repositorio, con una plantilla: contexto, objetivo, archivos, restricciones, entregable, criterio de terminado y una respuesta final breve.
- **`scripts/agy.mjs`**, sin dependencias:
  - arma el comando con flags seguros (`--sandbox`, `--model` y `--print-timeout` siempre; nunca `--dangerously-skip-permissions`);
  - cierra la entrada estándar y guarda la salida en archivos, para que agy no se cuelgue;
  - corta el árbol de procesos si se pasa del tiempo límite;
  - clasifica el resultado (`ok`, `incompleto`, `edito_en_lectura`, `cuota`, `timeout`, `modelo_invalido`, `auth`…);
  - en modo lectura pide no tocar archivos y avisa si agy los cambió igual, porque ningún modo de agy lo impide;
  - cambia de modelo ante un error de cuota con `--respaldo`;
  - lista los archivos que tocó agy;
  - imprime un resumen corto y deja la respuesta completa en un archivo.
- **Referencias:** `modelos.md`, con la cadena de respaldo, los tiempos medidos y los textos de error reales, y `agy-cli.md`, con los flags, el JSON, los permisos y las trampas de la CLI.
