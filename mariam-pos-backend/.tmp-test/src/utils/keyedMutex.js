// utils/keyedMutex.js
// Serializa tareas asíncronas que comparten la misma clave (p. ej. una caja).
// Tareas con claves distintas corren en paralelo; con la misma clave, una a la vez
// y en orden de llegada.
//
// Alcance: solo dentro de ESTE proceso de Node. Sirve porque cada instalación del
// POS corre un único backend; no protege si hubiera varios procesos sobre la misma
// base (para eso haría falta una restricción en la base de datos).

const tails = new Map();

/**
 * Ejecuta `task` cuando terminen las tareas anteriores con la misma `key`.
 * Devuelve lo que devuelva `task`; si `task` lanza, el error se propaga a quien
 * llamó y la cola de esa clave sigue funcionando.
 *
 * @template T
 * @param {string} key
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
export async function runExclusive(key, task) {
  const previous = tails.get(key) ?? Promise.resolve();

  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  // `gate` siempre se resuelve (en el finally), así que la cola nunca se rechaza.
  const tail = previous.then(() => gate);
  tails.set(key, tail);

  await previous;
  try {
    return await task();
  } finally {
    release();
    // Libera la entrada si nadie más se encoló detrás.
    if (tails.get(key) === tail) tails.delete(key);
  }
}
