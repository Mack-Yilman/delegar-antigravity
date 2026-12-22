// Listas de `agy models` para las pruebas. Las dos primeras son reales; la futura es inventada
// para comprobar que el script no depende de versiones concretas.

// agy 1.3.3, 2026-10-11 (con Gemini Pro y Flash 3.6–3.8).
export const LISTA_1110 = [
  'gemini-3.8-flash-high',
  'gemini-3.8-flash-medium',
  'gemini-3.8-flash-low',
  'gemini-3.7-flash-high',
  'gemini-3.7-flash-medium',
  'gemini-3.7-flash-low',
  'gemini-3.6-flash-high',
  'gemini-3.6-flash-medium',
  'gemini-3.6-flash-low',
  'gemini-3.1-pro-high',
  'gemini-3.1-pro-low',
  'claude-opus-5-5-low',
  'claude-opus-5-5-medium',
  'claude-opus-5-5-high',
  'claude-sonnet-5-5-low',
  'claude-sonnet-5-5-medium',
  'claude-sonnet-5-5-high',
  'gpt-oss-120b-medium',
];

// agy 1.3.3, 2026-10-12 por la tarde: Google quitó Pro y Flash 3.6–3.7.
export const LISTA_1210 = [
  'gemini-3.8-flash-high',
  'gemini-3.8-flash-medium',
  'gemini-3.8-flash-low',
  'claude-opus-5-5-low',
  'claude-opus-5-5-medium',
  'claude-opus-5-5-high',
  'claude-sonnet-5-5-low',
  'claude-sonnet-5-5-medium',
  'claude-sonnet-5-5-high',
  'gpt-oss-120b-medium',
];

// agy 1.4.7, 2026-10-25: llegó Gemini 4 Argon (low, medium, high) y sigue sin haber Pro. En el orden de agy.
export const LISTA_1025 = [
  'gemini-4-argon-medium',
  'gemini-4-argon-high',
  'gemini-4-argon-low',
  'gemini-3.8-flash-high',
  'gemini-3.8-flash-medium',
  'gemini-3.8-flash-low',
  'claude-opus-5-5-low',
  'claude-opus-5-5-medium',
  'claude-opus-5-5-high',
  'claude-sonnet-5-5-low',
  'claude-sonnet-5-5-medium',
  'claude-sonnet-5-5-high',
  'gpt-oss-120b-medium',
];

// agy 1.5.9, 2026-11-18: llegaron Neon (con xhigh), Hydrogen (con xhigh) y los Orchestrator. En el orden de agy.
export const LISTA_1811 = [
  'gemini-4-neon-high',
  'gemini-4-neon-xhigh',
  'gemini-4-neon-medium',
  'gemini-4-neon-low',
  'gemini-4-argon-medium',
  'gemini-4-argon-high',
  'gemini-4-argon-low',
  'gemini-4-hydrogen-high',
  'gemini-4-hydrogen-xhigh',
  'gemini-4-hydrogen-medium',
  'gemini-4-hydrogen-low',
  'gemini-pro-orchestrator-neon',
  'gemini-pro-orchestrator-g1-pro',
  'gemini-3.8-flash-high',
  'gemini-3.8-flash-medium',
  'gemini-3.8-flash-low',
  'claude-opus-5-5-low',
  'claude-opus-5-5-medium',
  'claude-opus-5-5-high',
  'claude-sonnet-5-5-low',
  'claude-sonnet-5-5-medium',
  'claude-sonnet-5-5-high',
  'gpt-oss-120b-medium',
];

// agy 1.5.16, 2026-11-24: llegó Carbon al plan Pro (con su Orchestrator, sin sufijo) y Flash, Argon y GPT-OSS
// anuncian su retiro el 30/11. En el orden de agy.
export const LISTA_2411 = [
  'gemini-4-neon-high',
  'gemini-4-neon-xhigh',
  'gemini-4-neon-medium',
  'gemini-4-neon-low',
  'gemini-4-carbon-medium',
  'gemini-4-carbon-high',
  'gemini-4-carbon-low',
  'gemini-4-argon-medium',
  'gemini-4-argon-high',
  'gemini-4-argon-low',
  'gemini-4-hydrogen-high',
  'gemini-4-hydrogen-xhigh',
  'gemini-4-hydrogen-medium',
  'gemini-4-hydrogen-low',
  'gemini-pro-orchestrator-neon',
  'gemini-pro-orchestrator',
  'gemini-pro-orchestrator-argon',
  'gemini-3.8-flash-high',
  'gemini-3.8-flash-medium',
  'gemini-3.8-flash-low',
  'claude-opus-5-5-low',
  'claude-opus-5-5-medium',
  'claude-opus-5-5-high',
  'claude-sonnet-5-5-low',
  'claude-sonnet-5-5-medium',
  'claude-sonnet-5-5-high',
  'gpt-oss-120b-medium',
];

// agy 1.6.1, 2026-12-21: llegó Gemini Helium (18/12), el primero sin número de versión; Hydrogen sigue sin fecha de
// retiro, y Flash, Argon y GPT-OSS ya no están. En el orden de agy.
export const LISTA_2112 = [
  'gemini-4-neon-high',
  'gemini-4-neon-xhigh',
  'gemini-4-neon-medium',
  'gemini-4-neon-low',
  'gemini-4-carbon-medium',
  'gemini-4-carbon-high',
  'gemini-4-carbon-low',
  'gemini-helium-high',
  'gemini-helium-xhigh',
  'gemini-helium-medium',
  'gemini-helium-low',
  'gemini-pro-orchestrator-neon',
  'gemini-pro-orchestrator',
  'gemini-4-hydrogen-high',
  'gemini-4-hydrogen-xhigh',
  'gemini-4-hydrogen-medium',
  'gemini-4-hydrogen-low',
  'claude-opus-5-5-low',
  'claude-opus-5-5-medium',
  'claude-opus-5-5-high',
  'claude-sonnet-5-5-low',
  'claude-sonnet-5-5-medium',
  'claude-sonnet-5-5-high',
];

// Inventada: versiones nuevas de todas las familias, desordenadas a propósito (las más viejas primero), para que
// el script no dependa del orden en que agy las lista. «xenon» es una familia potente que no existe: debe entrar
// sola en la gama.
export const LISTA_FUTURA = [
  'gemini-5-xenon-medium',
  'gemini-5-xenon-high',
  'gemini-3.8-flash-medium',
  'gemini-4.0-flash-high',
  'gemini-4.0-flash-medium',
  'gemini-4.0-flash-low',
  'gemini-3.10-pro-high',
  'gemini-4.0-pro-high',
  'gemini-4.0-pro-low',
  'claude-sonnet-5-5-low',
  'claude-sonnet-6-0-low',
  'claude-sonnet-6-0-medium',
  'claude-opus-6-0-medium',
  'gpt-oss-200b-medium',
];

// Salida de `agy models` tal como la imprime agy (con la línea inicial y tabuladores).
export function salidaModels(lista) {
  return ['Fetching available models...', ...lista.map((m) => `${m}\t${m}`)].join('\n') + '\n';
}
