// ¿Usa Brain el llavero del sistema (safeStorage y cifrado de cookies de Chromium)?
// macOS: NO desde la 1.0.30 (decisión del alumno, 2026-12-03). La app no va firmada con un certificado fijo, así que cada versión
// tiene otra identidad y macOS volvía a pedir permiso para la clave «Brain Safe Storage» al abrirla. Con --use-mock-keychain
// Chromium cifra las cookies con una clave fija conocida (en la práctica, solo las protegen los permisos de la carpeta del usuario)
// y el token de actualizaciones y la clave de Gemini se quedan solo en memoria hasta cerrar la app.
// Windows (DPAPI) y Linux (libsecret o kwallet) siguen usando el almacén del sistema, que no pide permiso.
const usaLlavero = (plataforma = process.platform) => plataforma !== 'darwin';
module.exports = { usaLlavero };
