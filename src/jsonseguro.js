// Lectura y escritura segura de los JSON de la carpeta de datos de la app (perfiles, ajustes, fondos…).
// writeFileSync vacía el fichero y luego escribe: si la app se cierra a medias (apagón, matar el proceso) queda un JSON roto
// y, con él, se perdían todos los perfiles. Aquí se escribe en un temporal y se renombra encima (operación atómica en el mismo disco).
const fs = require('fs'), path = require('path'), crypto = require('crypto');

// Espera activa corta (solo para los reintentos de Windows, donde un antivirus o el indexador bloquean el fichero unos milisegundos)
const pausa = (ms) => { const fin = Date.now() + ms; while (Date.now() < fin) { /* espera */ } };

// Escribe obj como JSON de forma atómica. opts: { mode, espacios }. Lanza la excepción si no lo consigue (el que llama decide si la traga).
function escribeJSON(f, obj, opts = {}) {
  const texto = JSON.stringify(obj, null, opts.espacios || 0);
  const tmp = path.join(path.dirname(f), '.' + path.basename(f) + '.' + crypto.randomBytes(4).toString('hex') + '.tmp');
  fs.writeFileSync(tmp, texto, { mode: opts.mode || 0o644 });
  try { const fd = fs.openSync(tmp, 'r+'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } } catch {}   // que el contenido esté en disco antes de renombrar
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, f); break; }
    catch (e) {
      // En Windows rename falla con EPERM/EBUSY/EACCES si otro proceso tiene el destino abierto: se reintenta unas veces
      if (i < 8 && ['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { pausa(25 * (i + 1)); continue; }
      try { fs.unlinkSync(tmp); } catch {}
      throw e;
    }
  }
  if (opts.mode) { try { fs.chmodSync(f, opts.mode); } catch {} }
}

// Lee un JSON. Si no existe devuelve `defecto`. Si existe pero no se puede leer como JSON, guarda una copia «<f>.corrupto-<fecha>»
// (para no perderlo al escribir encima) y devuelve `defecto` con la marca corrupto: true en el resultado de leeJSONInfo.
function leeJSONInfo(f, defecto) {
  let texto;
  try { texto = fs.readFileSync(f, 'utf8'); } catch (e) { return { datos: defecto, corrupto: false, existe: e.code !== 'ENOENT' }; }
  try { return { datos: JSON.parse(texto.replace(/^﻿/, '')), corrupto: false, existe: true }; }
  catch {
    let copia = '';
    try { copia = f + '.corrupto-' + new Date().toISOString().replace(/[:.]/g, '-'); fs.copyFileSync(f, copia); } catch { copia = ''; }
    return { datos: defecto, corrupto: true, existe: true, copia };
  }
}
const leeJSON = (f, defecto) => leeJSONInfo(f, defecto).datos;

module.exports = { escribeJSON, leeJSON, leeJSONInfo };
