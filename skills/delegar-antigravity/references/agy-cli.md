# Referencia de Antigravity CLI (agy) en modo no interactivo

Comprobado con agy 1.3.3 (2026-10-11 a 15), 1.4.12 (2026-10-31) y 1.5.16 (2026-11-24, mismos flags más `--project`, `--remote-agent` y el subcomando `acp`) en Windows 11, y con la documentación oficial: antigravity.google/docs/cli/headless, /docs/permissions?tab=cli, /docs/sandbox, /docs/settings?tab=cli y /docs/cli/modes. Cuando la documentación y `agy --help` no coinciden, manda lo que hace el binario instalado.

## Flags útiles

| Flag | Para qué |
|---|---|
| `-p "<mensaje>"` | Ejecuta un mensaje y termina (alias `--print`, `--prompt`) |
| `--output-format json` | Un solo objeto JSON al final; `stream-json` emite eventos NDJSON |
| `--model <slug>` | Modelo exacto de `agy models`. El script acepta alias de gama (`medio-medium`, `potente-high`, `maximo-high`), `orquestador` o de familia (`hydrogen-high`) y los resuelve con esa lista |
| `--mode plan` | Según la documentación, solo herramientas de lectura. En modo no interactivo **no impide editar** (comprobado) y a veces prepara un plan en lugar de responder |
| `--mode accept-edits` | Aprueba crear y editar archivos. Sin `--mode`, agy también edita en modo no interactivo (comprobado) |
| `--sandbox` | Restringe la terminal al sandbox del sistema. Por sí solo no da permiso para ejecutar nada |
| `--settings <archivo o JSON>` | Ajustes solo para esta sesión, nunca guardados. Está en `agy --help`, no en la documentación. En Windows, usa un archivo: pasar el JSON como argumento rompe los `\\` |
| `--print-timeout 7200s` | Tiempo límite; `0s` espera hasta que termine el turno. La ayuda dice que 0s es el valor por defecto y la documentación, 5m: pásalo siempre |
| `--add-dir <carpeta>` | Agrega una carpeta al espacio de trabajo (se puede repetir) |
| `--conversation <id>` / `-c` | Continúa una conversación por ID, o la última |
| `--json-schema <archivo>` | Fuerza una salida estructurada en `structured_output` |
| `--effort low…max` | Esfuerzo de razonamiento (`low`, `medium`, `high`, `xhigh`, `max`). Solo con el nombre base del modelo (`gemini-3.8-flash`); con un nivel en el nombre, agy lo rechaza. Desde agy 1.4.x, un nombre base sin `--effort` también vale |
| `--mode auto` | En headless avisa y sigue en `default` (documentación): no sirve para delegar |
| `--dangerously-skip-permissions` | Aprueba todo, incluida la terminal. No lo uses sin un sí explícito del usuario |

## Salida JSON

```json
{"conversation_id":"…","status":"SUCCESS","response":"…","duration_seconds":13.9,"num_turns":1,
 "usage":{"input_tokens":65192,"output_tokens":739,"thinking_tokens":0,"cache_read_tokens":14277,"total_tokens":65931},
 "denied_actions":[{"action":"command","display_name":"RunCommand"}]}
```

- `status`: `SUCCESS`, `ERROR`, `CANCELED`, `INTERRUPTED`, `INVALID`, `WAITING` o `RUNNING`. Con `ERROR` aparece `error`.
- `denied_actions` solo aparece si se denegó algo.
- Al continuar una conversación, `num_turns` y `usage` son acumulados: el costo que da el resumen es el de toda la conversación (lo dice). El % de cuota gastado sí es solo el de esa llamada.
- `/usage` y las demás órdenes con barra no funcionan con `-p`: el texto va al modelo como un mensaje y gasta tokens (probado el 24/11). La cuota se lee del hub local (ver `modelos.md`).
- `response` enlaza los archivos como `[nombre](file:///C:/ruta)`; el script los convierte en rutas relativas.

## Permisos en modo no interactivo

- **Archivos:** dentro del espacio de trabajo (el directorio actual más cada `--add-dir`), agy lee y escribe sin preguntar, **en cualquier modo**. Las ediciones caen en los archivos reales del proyecto. Ningún flag garantiza la solo lectura: el script lo pide en el mensaje y comprueba después qué archivos cambiaron.
- **Terminal:** sin regla, se deniega sin preguntar. agy sale con código 0, `status` `SUCCESS`, `response` vacío, `denied_actions` y un aviso en la salida de errores. El script lo clasifica como `incompleto`.
- **MCP:** sin regla, toda llamada a una herramienta MCP se deniega igual que la terminal (`denied_actions: [{action: "mcp", display_name: "CallMcpTool"}]`). Se permite con `mcp(servidor/herramienta)` en `permissions.allow`.
- **Web:** abrir una URL (`read_url`) también se deniega y vacía la respuesta (comprobado el 2026-10-13).
- **Una sola denegación vacía toda la respuesta,** aunque otras llamadas hayan funcionado. Para probar permisos, haz una llamada por encargo.
- **Reglas:** `permissions.allow|ask|deny` con `command(prefijo)`, `command(regex:…)`, `read_file(ruta)`, `write_file(ruta)`, `read_url(dominio)`, `execute_url(dominio)` y `mcp(servidor/herramienta)`. La prioridad es deny > ask > allow, y en Windows un comando con subcomandos necesita `regex:`. Cambiar `settings.json` es decisión del usuario; para una sola ejecución, el script usa `--settings`.
- **`toolPermission: "proceed-in-sandbox"`** (con `--sandbox`): los comandos dentro del sandbox corren sin preguntar, también en headless (comprobado).

### Lo que se comprobó con sondas reales (agy 1.4.12, Windows 11 24H2, 2026-10-31)

| Prueba | Resultado |
|---|---|
| `--settings` con `proceed-in-sandbox` o con una regla `allow` | El comando corre y `settings.json` no cambia |
| `--settings` con `permissions` | **Reemplaza** las reglas de `settings.json`: se pierden las MCP del usuario. Sin esa clave, se conservan. El script copia las reglas del usuario |
| Sandbox: leer o escribir en el perfil (`~/.…`, el Escritorio) | «Acceso denegado» |
| Sandbox: escribir **dentro del proyecto**, en la carpeta temporal, el perfil o el Escritorio, incluido `.git` | **Denegado, aunque la documentación diga que el proyecto se monta con escritura.** No lo abren `write_file(...)`, `trustedWorkspaces` ni `allowNonWorkspaceAccess`. No hay commit ni compilación con salidas |
| Sandbox: leer el proyecto y su `.env` | **Se puede,** aunque la documentación diga que `.env` está bloqueado. Protege el bloqueo `secretos` del script |
| `--add-dir`: dónde arrancan los comandos | Casi nunca en el proyecto, y ni el orden de las carpetas ni el directorio de lanzamiento lo cambiaron. Con terminal, el mensaje le da el prefijo `Set-Location "<proyecto>"; ` |
| Con BypassSandbox, un comando con regla `allow` | Sale del sandbox: escribe y **lee el perfil del usuario**. Sin regla, se deniega |
| Sandbox: red | No resuelve nombres |
| Sandbox: la carpeta temporal del sistema | **Se puede leer** |
| Sandbox: variables de entorno | **Las ve todas**, tokens incluidos. El script las limpia si hay terminal |
| Regla `allow` con regex anclada ante `node --test; echo x` | Denegado |
| Regla `deny` ante `git push origin main` | Bloqueado, y agy responde que lo está |
| Regla `deny` ante `git status; git push origin main`, anclada o no | **No lo ve: se ejecutó.** El límite real es el sandbox |
| Un comando con regla `allow` sin BypassSandbox | Sigue dentro del sandbox: `EPERM` al leer el perfil |
| Flash antepone `Set-Location "<carpeta>"; ` a un comando | La regla del script lo admite; sin eso, se denegaba |
| Un comando falla dentro del sandbox | agy lo reintenta con `BypassSandbox: true`, se le deniega y la respuesta queda vacía |

## Contexto que agy carga por sí solo

`AGENTS.md`, `GEMINI.md` y `.agents/rules/*.md` del proyecto, y `~/.gemini/GEMINI.md`. **No carga `CLAUDE.md`** (comprobado): por eso la plantilla del encargo le pide leerlo. También carga las skills de `~/.gemini/config/skills/` y los servidores MCP de `~/.gemini/config/mcp_config.json` (comprobado el 2026-10-12).

## Trampas

| Trampa | Solución |
|---|---|
| Con la entrada estándar abierta, agy espera para siempre | El script la cierra |
| Capturar la salida con una tubería: un proceso nieto puede retenerla y bloquear al orquestador | El script escribe la salida en archivos |
| Pedirle que busque un archivo «en algún lugar»: recorre todo el disco | Da rutas relativas al proyecto en el encargo |
| Un comodín en el encargo (`src/*.js`): agy intenta expandirlo con la terminal, se lo deniegan y la respuesta queda vacía o a medias (comprobado) | Lista cada archivo por su nombre; obtén la lista tú antes de escribir el encargo |
| Los archivos que lee nombran comandos (un README, un CLAUDE.md, una guía con `node script.mjs …`): Flash High pidió la terminal aunque el encargo decía «no la uses», y perdió 161 s de trabajo (2026-10-15) | «**Terminal: PROHIBIDA.** … una sola petición deja VACÍA tu respuesta», más dónde están ya los resultados de esos comandos. Con ese texto, 8 de 8 ejecuciones terminaron `ok`. Si el archivo no es necesario, no se lo pases |
| El encargo sugiere consultar una fuente en línea y agy abre la URL: denegada, respuesta vacía | «**Web: PROHIBIDA**» en el encargo; si necesita esa fuente, descárgala tú y pásala como archivo |
| Comparar dos textos largos palabra por palabra: Flash High agotó el tiempo razonando, y el rescate «entrega ya» también (2026-10-14) | Un script determinista. agy sirve para juzgar las diferencias que el script encuentre |
| Mensajes largos o con comillas como argumento en Windows | El mensaje solo apunta al archivo del encargo |
| El modelo por defecto de agy puede ser un modelo Claude | El script pasa siempre `--model` |
| La carpeta del proyecto no está entre las confiables de agy | No afecta al modo no interactivo (comprobado) |
| Con varias carpetas en el espacio de trabajo, una ruta relativa puede resolverse en la equivocada | El encargo dice la ruta absoluta del proyecto y que las rutas son relativas a ella |
| Varios agy a la vez en el mismo proyecto ven los cambios a medio hacer de los otros | En paralelo, cada encargo de edición toca archivos distintos |
| Sin sesión iniciada, agy falla con «authentication required» | El usuario abre `agy` una vez de forma interactiva |
| agy lee secretos del espacio de trabajo (`.dev.vars`, `.env`) aunque el encargo lo prohíba (comprobado) | El script se detiene con `secretos`; delega desde una carpeta sin ellos o con el permiso del usuario |
| Los modelos cambian sin aviso: un nombre que ayer funcionaba da «invalid model selection» | El script resuelve alias con `agy models` y, con `--respaldo`, salta al siguiente |
| En una revisión grande, agy gasta todo `--print-timeout` razonando y responde vacío | No le pongas un `--timeout` corto; pide un máximo de hallazgos. Si ya pasó, rescata la conversación con «entrega ya lo que tengas» |
| Una llamada en curso no recibe mensajes: stdin va cerrado, y `--input-format stream-json` solo encola turnos | No se le puede preguntar cómo va. `brain/<id>/.system_generated/logs/transcript.jsonl` crece paso a paso (comprobado con agy 1.4.12) y su primer paso trae el mensaje; el script lo vigila. Dentro de una llamada larga no crece |
| `cli-*.log` escribe `FetchConfig failed` cada minuto, aunque el modelo no haga nada | El log no sirve como señal de avance: usa la transcripción |
| agy busca archivos que el encargo insinúa pero no existen y termina pidiendo uno fuera del espacio de trabajo; la transcripción guarda `file does not exist` y `permission check failed for read_file "<ruta>"` (confirmado el 2026-11-05) | El script da la ruta en `detalle` y pide a agy leer solo lo que nombra el encargo |
| En modo edición, «guárdalo en esta carpeta» hizo que agy escribiera junto al encargo y no en `--cwd` (2026-10-15) | Nombra la carpeta de destino con su ruta absoluta |
| agy genera imágenes con un subagente (`generate_image`, que acepta fotos de entrada), pero las guarda en `brain/<conversación>/` como JPG y luego responde que no tiene esa herramienta (2026-10-20) | El script las lista en `generados`; cópialas tú. Con fotos de personas reales altera el rostro aunque el prompt lo prohíba |
| `duration_seconds` del JSON es tiempo activo del modelo, no de reloj | El script mide el reloj aparte |
| Con el límite de salida, agy pide al modelo «continúa» y el último paso de la transcripción es el entregable limpio, pero `response` mezcla los dos | El script lo guarda en `respuesta-final.md` |
| Con `--acceso sandbox`, agy no ve un `node_modules` enlazado con una unión de Windows (`mklink /J`) hacia fuera de su espacio de trabajo: `vitest` y `tsc` dieron `MODULE_NOT_FOUND` (pixel-forja, 02/12/2026) | Las pruebas las corre el orquestador en el repo real, o se autoriza el comando exacto con `--terminal` |
| Un borrado recursivo de una carpeta que contiene una unión puede seguirla y vaciar la carpeta real (thoth, 25/11/2026) | Quita antes la unión con `[System.IO.Directory]::Delete(<unión>)` o usa `git worktree remove`, que es lo que hace `--limpiar` |
| `npx` falla dentro del sandbox con `PSSecurityException` (encuesta, 15/12/2026) | `tsc` y `vitest` vía `npx` los corre el orquestador |
| agy arranca en cada ejecución los servidores MCP de sus plugins (por ejemplo, el de RemNote abría la app en cada delegación, 26/11/2026) | Si uno tiene efectos al arrancar, se arregla en ese plugin |
| Datos largos y exactos (un SVG de un QR de 2700 caracteres, IDs, hashes): Hydrogen High alteró un módulo del QR aunque se le pidió no cambiar un carácter (07/12/2026) | No se le dan a copiar; los pega un script del orquestador |
| Con `--esquema`, Hydrogen Medium devolvió a veces `ok` con un JSON que era una autoevaluación del encargo y no el entregable (6 de 9, 09/12/2026) | Desde la 0.9.0 el script marca `incompleto` si faltan las claves `required`; para entregables largos funcionó mejor `--modo edicion` pidiendo escribir `resultado.json` en la carpeta del encargo (7 de 7) |

## Log y carpeta de cada conversación

- **`brain/<id>/.system_generated/logs/transcript.jsonl`:** un paso por línea, con `created_at` y `tool_calls`. Cada comando es `{"name":"run_command","args":{"CommandLine":"\"node --test\"","BypassSandbox":"false"}}`, también los denegados. De ahí sale `comandos` en el resumen.

- **`~/.gemini/antigravity-cli/log/cli-<AAAAMMDD_HHMMSS>.log`:** uno por ejecución. Trae `Created conversation <id>` y los reintentos internos de agy, que no salen en stderr ni en el JSON:
  - `run.go] Run: attempt 1 failed (<motivo>), retrying in 4s`, donde el motivo es «stream idle timeout (5m0s)», «UNAVAILABLE (code 503)…» o «INTERNAL (code 500)…»;
  - `poll.go] Print mode: print timeout after <t> with turn in progress after <n> polls (printed=<n>)`.

  Los errores de los hooks de agy van a otro archivo, `~/.gemini/antigravity-cli/cli.log`. El script busca el log por el id de la conversación (variable `DELEGAR_AGY_HOME` para otra carpeta).
- **`~/.gemini/antigravity-cli/brain/<id>/`:** lo que agy genera en esa conversación (imágenes, `plan.md`), más su transcripción interna en `.system_generated/`, que el script no lista.

## Flags del script nuevos en la 0.9.0

- `--worktree`: agy edita en un git worktree de `HEAD` dentro de la carpeta del encargo; requiere `--modo edicion` y un proyecto con git; deja `cambios.patch`.
- `--limpiar <carpeta>`: quita el worktree y deja el parche.
- `--limpiar-proyecto <ruta> [--si]`: lista las carpetas de encargo de un proyecto y las borra solo con `--si`.
- `--mantenimiento [--si]`: limpia lo de agy con más de 30 días en `brain/` y `log/`, y los `hub_*.json` de procesos cerrados.
