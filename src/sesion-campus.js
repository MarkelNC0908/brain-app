// Reglas comunes para las sesiones del campus (particiones persist:bb-<perfil>) y sus ventanas de inicio de sesión.
// - Permisos: Electron concede por defecto cámara, micrófono, ubicación, notificaciones… a cualquier página. El campus no los necesita
//   para lo que hace la app (leer y enviar mensajes), así que se deniegan todos salvo pantalla completa y escribir en el portapapeles.
// - Ventanas emergentes: dentro de la ventana de inicio de sesión (sin barra de dirección) solo se abren páginas del propio campus
//   o del inicio de sesión de la universidad; cualquier otra web se abre en el navegador del sistema, donde se ve la dirección.
const PERMITIDOS = new Set(['fullscreen', 'clipboard-sanitized-write']);
const protegidas = new Set();

function protegeSesion(partition, session = require('electron').session) {
  if (!partition || protegidas.has(partition)) return false;
  const s = session.fromPartition(partition);
  s.setPermissionRequestHandler((_wc, permiso, cb) => cb(PERMITIDOS.has(permiso)));
  s.setPermissionCheckHandler((_wc, permiso) => PERMITIDOS.has(permiso));
  protegidas.add(partition); return true;
}

// Dominio «registrable» aproximado: las dos últimas etiquetas (uoc.edu), o tres si la penúltima es corta y genérica (ac.uk, edu.es, com.mx)
function sitio(host) {
  const p = String(host || '').toLowerCase().replace(/\.$/, '').split('.');
  if (p.length <= 2) return p.join('.');
  const n = /^(ac|co|com|edu|gob|gov|org|net|uni)$/.test(p[p.length - 2]) && p[p.length - 1].length === 2 ? 3 : 2;
  return p.slice(-n).join('.');
}
const SSO_HOST = /^(id-?provider|idp|sso|login|cas|adfs|sts|auth|shibboleth)[.-]/i;
const SSO_FIJOS = /^(login\.microsoftonline\.com|login\.microsoft\.com|login\.live\.com|accounts\.google\.com)$/i;

// ¿Se puede abrir esta URL dentro de la ventana del campus? Solo https, del mismo sitio que el campus o de un inicio de sesión conocido
function popupPermitido(url, campus) {
  let u, c; try { u = new URL(String(url)); } catch { return false; }
  if (u.protocol !== 'https:') return false;
  try { c = new URL(String(campus)); } catch { c = null; }
  if (c && sitio(u.hostname) === sitio(c.hostname)) return true;
  return SSO_FIJOS.test(u.hostname) || SSO_HOST.test(u.hostname);
}

// Manejador para setWindowOpenHandler de una ventana de inicio de sesión. carga(url) abre dentro; el resto va al navegador del sistema.
function manejaPopups(win, campus, carga, avisa = () => {}, abreFuera = (u) => require('electron').shell.openExternal(u)) {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (popupPermitido(url, campus)) carga(url);
    else if (/^https?:\/\//i.test(String(url))) { avisa(url); try { abreFuera(url); } catch {} }
    else avisa(url);
    return { action: 'deny' };
  });
}

module.exports = { protegeSesion, popupPermitido, manejaPopups, _sitio: sitio, PERMITIDOS };
