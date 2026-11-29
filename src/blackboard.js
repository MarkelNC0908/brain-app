// Avisos de Blackboard: revisa «Actividad» (<campus>/ultra/stream) con TU sesión y avisa de lo nuevo.
// La sesión vive en una partición propia de cada perfil de la app, como un navegador: la app nunca ve ni guarda tu contraseña.
// Lo detectado se guarda en la carpeta de datos de la app, FUERA del Brain y de Git.
const { BrowserWindow, session, Notification, app } = require('electron');
const fs = require('fs');
const path = require('path');

const { siglaDeCurso } = require('./cursos');
const R = require('./diagnostico');
const SC = require('./sesion-campus');   // permisos denegados y ventanas emergentes de otras webs fuera
// Contexto del perfil activo: { campus (origen https), partition (sesión propia del perfil), stateFile, asignaturas() }
let cfg = null;
const enCampus = (u, c = cfg) => !!c && !!c.campus && String(u).startsWith(c.campus + '/ultra/');
const urlStream = (c = cfg) => c.campus + '/ultra/stream';
// Generación del perfil: init() la sube. Una revisión que empezó con otro perfil (puede tardar 30 s o más) descarta su resultado
// en vez de escribirlo en el estado del perfil nuevo (antes las novedades de una persona acababan en el fichero de otra)
let gen = 0; const ocultas = new Set();

const estadoInicial = () => ({ seen: [], novedades: [], lastCheck: null, status: 'nunca', msg: 'Sin revisar todavía', baseline: false });
let st = estadoInicial();
const save = () => { try { if (cfg) fs.writeFileSync(cfg.stateFile, JSON.stringify(st)); } catch {} };
let running = null, loginWin = null;
// Cambia de perfil: estado, sesión y campus nuevos; el anterior no se mezcla con el nuevo
function init(ctx) {
  gen++; for (const w of ocultas) { try { if (!w.isDestroyed()) w.destroy(); } catch {} } ocultas.clear();   // corta la revisión del perfil anterior
  cfg = ctx; st = estadoInicial(); running = null;
  try { SC.protegeSesion(ctx.partition); } catch {}
  try { st = { ...st, ...JSON.parse(fs.readFileSync(ctx.stateFile, 'utf8')) }; } catch {}
  if (!ctx.campus) { st.status = 'sin-campus'; st.msg = 'Añade la URL de tu campus en el perfil para recibir avisos de Blackboard'; }
  if (loginWin && !loginWin.isDestroyed()) loginWin.destroy();
}

// Se ejecuta DENTRO de la página de Blackboard: lee los elementos de primer nivel del flujo de actividades
const EXTRAER = `(() => {
  const lis = [...document.querySelectorAll('li.stream-item-container')].filter(e => !e.parentElement.closest('li.stream-item-container'));
  return lis.map(e => { const l = e.innerText.split('\\n').map(s => s.trim()).filter(Boolean); const a = e.querySelector('a[href]'); return { lines: l, href: a ? a.href : '' }; });
})()`;

function normaliza(raw, c = cfg) {
  const out = [];
  for (const r of raw) {
    const l = r.lines || []; if (l.length < 3) continue;
    const fecha = l[0], absoluta = /\d{4}/.test(fecha);   // las fechas relativas («17 horas») cambian solas: no entran en la clave
    const s0 = siglaDeCurso(l[1] || '', c ? c.asignaturas() : []), sigla = s0 ? s0.toUpperCase() : ((l[1] || '').replace(/\([^)]*\)/g, '').trim().slice(0, 14) || '·');
    const texto = l.slice(2).filter(x => !/^Ver mi calificaci[oó]n$/i.test(x)).join(' · ');
    if (/¿C[oó]mo me est[aá] yendo\?|es un genio/i.test(texto)) continue;   // mensajes de ánimo, no son novedades
    out.push({ key: `${sigla}|${texto}|${absoluta ? fecha : ''}`, fecha, sigla, curso: l[1], texto, href: r.href });
  }
  return out;
}

async function leer(win, c = cfg) {
  await win.loadURL(urlStream(c)).catch(() => {});
  const t0 = Date.now();
  while (Date.now() - t0 < 30000) {
    const u = win.webContents.getURL();
    if (win.isDestroyed()) throw new Error('revisión cancelada');
    if (!enCampus(u, c)) { if (Date.now() - t0 > 8000) return { login: true }; }
    else { try { const n = await win.webContents.executeJavaScript(`document.querySelectorAll('li.stream-item-container').length`); if (n > 0) break; } catch {} }
    await new Promise(r => setTimeout(r, 1000));
  }
  if (!enCampus(win.webContents.getURL(), c)) return { login: true };
  const raw = await win.webContents.executeJavaScript(EXTRAER);
  return { items: normaliza(raw, c) };
}

function notificar(titulo, cuerpo, onClick) {
  try { if (!Notification.isSupported()) return; const n = new Notification({ title: titulo, body: cuerpo, silent: false }); if (onClick) n.on('click', onClick); n.show(); } catch {}
}

async function check({ onClick, silencioso } = {}) {
  if (!cfg || !cfg.campus) return state();
  if (running) return running;
  const g = gen, c = cfg, st = estadoActual(), vale = () => g === gen;   // st local: el del perfil con el que empezó
  const p = (async () => {
    const win = new BrowserWindow({ show: false, webPreferences: { partition: c.partition, contextIsolation: true, sandbox: true, nodeIntegration: false } });
    ocultas.add(win);
    try {
      const r = await leer(win, c);
      if (!vale()) return state();   // cambió el perfil mientras tanto: no se mezcla nada
      st.lastCheck = new Date().toISOString();
      if (r.login) { st.status = 'login'; st.msg = 'Inicia sesión en Blackboard para recibir avisos'; return state(); }
      if (!r.items.length) { st.status = 'vacio'; st.msg = 'Blackboard no devolvió actividad (¿cambió la página?)'; return state(); }
      const vistas = new Set(st.seen), nuevas = r.items.filter(i => !vistas.has(i.key));
      if (!st.baseline) { st.baseline = true; st.msg = `Blackboard enlazado: ${r.items.length} elementos como punto de partida`; }   // primera revisión: sin avisos
      else if (nuevas.length) {
        st.novedades = [...nuevas.map(i => ({ ...i, detectado: st.lastCheck, visto: false })), ...st.novedades].slice(0, 40);
        st.msg = `${nuevas.length} novedad(es) nueva(s) en Blackboard`;
        if (!silencioso) notificar(`Blackboard: ${nuevas.length} novedad${nuevas.length > 1 ? 'es' : ''}`, nuevas.slice(0, 3).map(i => `${i.sigla} · ${i.texto}`).join('\n'), onClick);
      } else st.msg = 'Sin novedades en Blackboard';
      st.seen = [...new Set([...r.items.map(i => i.key), ...st.seen])].slice(0, 400);
      st.status = 'ok';
      return state();
    } catch (e) { if (!vale()) return state(); st.status = 'error'; st.msg = 'Error al revisar Blackboard: ' + String(e.message || e).slice(0, 120); return state(); }
    finally { ocultas.delete(win); if (vale()) save(); if (!win.isDestroyed()) win.destroy(); }
  })().finally(() => { if (running === p) running = null; });
  running = p; return p;
}

function estadoActual() { return st; }
function state() { return { status: st.status, msg: st.msg, lastCheck: st.lastCheck, novedades: st.novedades, sinVer: st.novedades.filter(n => !n.visto).length }; }
function marcarVistas() { st.novedades.forEach(n => { n.visto = true; }); save(); return state(); }

// Ventana visible para iniciar sesión (SSO incluido). Al cerrarla se vuelve a revisar.
// Devuelve { ok, msg } para que la pantalla diga por qué no se abre, en vez de no hacer nada
function abrir(onClosed) {
  if (!cfg) { R.aviso('sesion', 'Iniciar sesión pulsado sin perfil activo'); return { ok: false, msg: 'No hay ningún perfil activo' }; }
  if (!cfg.campus) { R.aviso('sesion', 'Iniciar sesión pulsado sin URL del campus en el perfil'); return { ok: false, msg: 'Falta la URL del campus en tu perfil (✎ Editar perfil)' }; }
  if (loginWin && !loginWin.isDestroyed()) { R.info('sesion', 'la ventana de inicio de sesión ya estaba abierta: se trae al frente'); if (loginWin.isMinimized()) loginWin.restore(); loginWin.show(); loginWin.focus(); return { ok: true, yaAbierta: true }; }
  loginWin = new BrowserWindow({ width: 1100, height: 800, title: 'Blackboard', webPreferences: { partition: cfg.partition, contextIsolation: true, sandbox: true, nodeIntegration: false } });
  R.vigilaVentana(loginWin, 'sesion');
  const lw = loginWin; SC.manejaPopups(lw, cfg.campus, (url) => R.carga(lw, url, 'sesion'), (url) => R.aviso('sesion', `ventana emergente fuera de la app: ${R.limpiaUrl(url)}`));
  R.carga(loginWin, urlStream(), 'sesion');
  loginWin.on('closed', () => { loginWin = null; if (onClosed) onClosed(); });
  return { ok: true };
}
module.exports = { init, check, state, marcarVistas, abrir, _normaliza: normaliza };
