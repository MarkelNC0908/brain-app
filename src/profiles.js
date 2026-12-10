// Perfiles locales: cada persona que use la app en este ordenador tiene el suyo, con su carpeta de Brain, su campus,
// su sesión de Blackboard, sus avisos y su progreso de juego. Nada de un perfil toca los datos de otro.
// El PIN opcional es una barrera de comodidad (evita que otra persona entre por error en tu perfil); NO cifra nada:
// quien tenga acceso a tu cuenta del sistema puede leer la carpeta del Brain igualmente.
const { app } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { escribeJSON, leeJSONInfo } = require('./jsonseguro');

const file = () => path.join(app.getPath('userData'), 'profiles.json');
let db = { profiles: [], last: null };

// scrypt asíncrono (no congela la app mientras calcula) con los mismos parámetros por defecto que scryptSync: los hashes guardados siguen valiendo
const hashPin = (pin, salt) => new Promise((res, rej) => crypto.scrypt(String(pin), salt, 32, (err, k) => (err ? rej(err) : res(k.toString('hex')))));
// Escritura atómica (temporal + renombrar) y solo legible por el usuario: un cierre a medias ya no deja profiles.json roto
let pendienteCopia = false;   // el fichero estaba dañado y no se pudo apartar una copia: se intenta antes de escribir encima
const guardar = () => {
  try {
    if (pendienteCopia) { fs.copyFileSync(file(), file() + '.corrupto-' + new Date().toISOString().replace(/[:.]/g, '-')); pendienteCopia = false; }
    escribeJSON(file(), db, { espacios: 1, mode: 0o600 });
  } catch {}
};
const TIPOS = { blackboard: 'Blackboard', moodle: 'Moodle', canvas: 'Canvas', ical: 'Calendario iCal' };
const tipoDe = (p) => (TIPOS[p.lms] ? p.lms : 'blackboard');   // los perfiles anteriores a esta versión son de Blackboard
// La dirección iCal es secreta: no va en la lista de la pantalla de perfiles (la ve cualquiera antes del PIN); solo en el perfil activo (vistaActiva)
const vista = (p) => ({ id: p.id, name: p.name, vault: p.vault, campusUrl: p.campusUrl || '', dashboardUrl: p.dashboardUrl || '', hasPin: !!p.pin, lms: tipoDe(p), lmsNombre: TIPOS[tipoDe(p)], icalGuardada: !!p.icalUrl, modo: tieneBrain(p.vault) ? 'brain' : 'carpeta' });
const vistaActiva = (p) => ({ ...vista(p), icalUrl: p.icalUrl || '' });
const esDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
const tieneBrain = (p) => esDir(path.join(p, '02-Asignaturas'));
// ¿Dos rutas son la misma carpeta? Sigue enlaces (realpath) y, en Windows y macOS (sistemas de ficheros sin distinguir mayúsculas), compara en minúsculas
function clavePath(p, plat = process.platform) {
  let r = path.resolve(String(p || '')); try { r = fs.realpathSync.native(r); } catch {}
  r = r.normalize('NFC').replace(/[\\/]+$/, '');
  return plat === 'win32' || plat === 'darwin' ? r.toLowerCase() : r;
}
const mismaCarpeta = (a, b, plat) => clavePath(a, plat) === clavePath(b, plat);

function cargar() {
  const r = leeJSONInfo(file(), null);
  if (r.corrupto) { pendienteCopia = !r.copia; db = { profiles: [], last: null }; return; }   // dañado: se guarda una copia «.corrupto-<fecha>» y no se migra nada encima
  if (r.datos) { db = r.datos && Array.isArray(r.datos.profiles) ? r.datos : { profiles: [], last: null }; return; }
  // Migración de la versión de un solo usuario: la carpeta que había en config.json pasa a ser el primer perfil.
  // El perfil «default» conserva la sesión de Blackboard y los ficheros de estado anteriores.
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'config.json'), 'utf8'));
    if (cfg.vault && tieneBrain(cfg.vault)) { db.profiles.push({ id: 'default', name: 'Mi perfil', vault: cfg.vault, campusUrl: '', dashboardUrl: '', pin: null, created: new Date().toISOString() }); db.last = 'default'; guardar(); }
  } catch {}
}
const buscar = (id) => db.profiles.find(p => p.id === id);
// Rutas de datos del perfil. El «default» usa los nombres antiguos para no perder su sesión ni su estado.
function datos(p) {
  const u = app.getPath('userData'), legacy = p.id === 'default', suf = legacy ? '' : '-' + p.id;
  return { partition: legacy ? 'persist:blackboard' : 'persist:bb-' + p.id, bbState: path.join(u, `blackboard${suf}.json`), bbIngesta: path.join(u, `bb-ingesta${suf}.json`), avisos: path.join(u, `avisos${suf}.json`), mensajes: path.join(u, `mensajes${suf}.json`), notas: path.join(u, `notas${suf}.json`), ia: path.join(u, `ia${suf}.json`), enlaces: path.join(u, `enlaces${suf}.json`), act: path.join(u, `actualizar${suf}.json`), ajustes: path.join(u, `ajustes${suf}.json`) };
}
const esPaginaDeLogin = (x) => /^(id-?provider|idp|sso|login|cas|adfs|sts|auth)[.-]/i.test(x.hostname) || /^login\.(microsoftonline|live|microsoft)\.com$/i.test(x.hostname) || /\/(idp\/profile|saml2?|simplesaml|cas\/login|adfs\/ls|shibboleth)(\/|$)/i.test(x.pathname);
function limpiaCampus(u, conservarRuta) {
  const s = String(u || '').trim(); if (!s) return '';
  let x; try { x = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch { throw new Error('La URL del campus no es válida'); }
  if (x.protocol !== 'https:') throw new Error('La URL del campus debe empezar por https://');
  // La página de inicio de sesión de la universidad (SSO: SAML/Shibboleth, CAS, ADFS, Microsoft) no es el campus: con ella la app abre páginas que no existen
  if (esPaginaDeLogin(x)) throw new Error(`«${x.host}» es la página de inicio de sesión de tu universidad, no el campus. Pon la dirección del campus o del aula (la que ves en la barra del navegador una vez dentro, p. ej. https://universidad.instructure.com); al pulsar «Iniciar sesión», la app ya te llevará a esta página.`);
  // Blackboard y Canvas cuelgan de la raíz (la app añade sola /ultra/stream, /api/v1/…); Moodle a veces vive en una subcarpeta (https://uni.es/moodle)
  return conservarRuta ? x.origin + x.pathname.replace(/\/+$/, '') : x.origin;
}
function limpiaIcal(u) {
  const s = String(u || '').trim(); if (!s) return '';
  const t = s.replace(/^webcal:/i, 'https:'); let x; try { x = new URL(t); } catch { throw new Error('La dirección del calendario no es válida'); }
  if (x.protocol !== 'https:') throw new Error('La dirección del calendario debe empezar por https:// o webcal://');
  return x.href;   // es secreta: se guarda solo en este perfil y no se escribe en ningún registro
}
function limpiaWeb(u) { const s = String(u || '').trim(); if (!s) return ''; let x; try { x = new URL(s); } catch { throw new Error('La URL del dashboard web no es válida'); } if (x.protocol !== 'https:') throw new Error('La URL del dashboard web debe ser https'); return x.href; }
function validar(d, idActual) {
  const name = String(d.name || '').trim().slice(0, 40); if (!name) throw new Error('El perfil necesita un nombre');
  if (!d.vault || !esDir(d.vault)) throw new Error('La carpeta del Brain no existe');
  const vault = path.resolve(d.vault);
  if (db.profiles.some(p => p.id !== idActual && mismaCarpeta(p.vault, vault))) throw new Error('Otro perfil ya usa esa carpeta');
  const lms = TIPOS[d.lms] ? d.lms : 'blackboard', icalUrl = lms === 'ical' ? limpiaIcal(d.icalUrl) : '';
  if (lms === 'ical' && !icalUrl) throw new Error('Indica la dirección de tu calendario iCal');
  return { name, vault, lms, icalUrl, campusUrl: lms === 'ical' ? '' : limpiaCampus(d.campusUrl, lms === 'moodle'), dashboardUrl: limpiaWeb(d.dashboardUrl) };
}
async function pinNuevo(pin) { if (pin == null || pin === '') return null; if (!/^\d{4,12}$/.test(String(pin))) throw new Error('El PIN debe tener entre 4 y 12 números'); const salt = crypto.randomBytes(16).toString('hex'); return { salt, hash: await hashPin(pin, salt) }; }
async function pinOk(p, pin) {
  if (!p.pin) return true; if (!pin) return false;
  const a = Buffer.from(await hashPin(pin, p.pin.salt), 'hex'), b = Buffer.from(p.pin.hash, 'hex'); return a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function crear(d) {
  const v = validar(d, null), p = { id: crypto.randomBytes(6).toString('hex'), ...v, pin: await pinNuevo(d.pin), created: new Date().toISOString() };
  db.profiles.push(p); guardar(); return p;
}
// Edición: si el perfil tiene PIN hace falta el actual para guardar cualquier cambio. pin === undefined → no se toca; '' → se quita.
// La lista de perfiles ya no trae la dirección iCal: si el campo llega vacío y el perfil sigue siendo iCal, se conserva la guardada
async function editar(id, d, pinActual) {
  const p = buscar(id); if (!p) throw new Error('Perfil no encontrado');
  if (p.pin && !(await pinOk(p, pinActual))) throw new Error('PIN actual incorrecto');   // con PIN, cualquier cambio exige conocerlo
  if (d.lms === 'ical' && !String(d.icalUrl || '').trim() && p.icalUrl) d = { ...d, icalUrl: p.icalUrl };
  const v = validar(d, id), pin = d.pin !== undefined ? await pinNuevo(d.pin) : p.pin;
  Object.assign(p, v); p.pin = pin;
  guardar(); return p;
}
async function borrar(id, pin) {
  const p = buscar(id); if (!p) throw new Error('Perfil no encontrado');
  if (!(await pinOk(p, pin))) throw new Error('PIN incorrecto');
  db.profiles = db.profiles.filter(x => x.id !== id); if (db.last === id) db.last = null; guardar();
  for (const f of Object.values(datos(p))) if (f.endsWith('.json')) { try { fs.unlinkSync(f); } catch {} }   // solo estado de la app: la carpeta del Brain NUNCA se toca
  return p;
}
const lista = () => db.profiles.map(vista);
const marcarUltimo = (id) => { db.last = id; guardar(); };
module.exports = { mismaCarpeta, _clavePath: clavePath, _esPaginaDeLogin: (u) => esPaginaDeLogin(new URL(u)), TIPOS, tipoDe, cargar, lista, buscar, datos, crear, editar, borrar, pinOk, marcarUltimo, vista, vistaActiva, tieneBrain, esDir, ultimo: () => db.last };
