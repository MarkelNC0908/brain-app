// Proceso principal: lee el Brain del disco (solo lectura) y lo expone al renderer por IPC.
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, Notification, nativeTheme, session } = require('electron');
const fs = require('fs');
// macOS: sin llavero (ver llavero.js); el interruptor tiene que ir antes de que la app esté lista
const { usaLlavero } = require('./llavero');
if (!usaLlavero()) app.commandLine.appendSwitch('use-mock-keychain');
const dashboard = require('./dashboard');
const L = require('./layout');
const campusMod = require('./campus');
const asistenteMod = require('./asistente');   // chat con un modelo local de Ollama sobre los apuntes
const mensajesMod = require('./mensajes');   // mensajes privados de Blackboard (solo lectura)   // elige el conector según el campus del perfil
let cur = campusMod.para('blackboard');   // { avisos, ingesta } del perfil activo
const profiles = require('./profiles');
const { escribeJSON } = require('./jsonseguro');
const cursosMod = require('./cursos');
const { execFile } = require('child_process');
const path = require('path');
// Compatibilidad: hasta la 1.0.2 la app se llamaba «Brain U-tad»; si existe esa carpeta de datos y aún no la nueva, se sigue usando (así no se pierden perfiles ni sesiones)
try { const base = app.getPath('appData'), viejo = path.join(base, 'Brain U-tad'), nuevo = path.join(base, 'Brain'); if (fs.existsSync(viejo) && !fs.existsSync(nuevo)) app.setPath('userData', viejo); } catch {}

// Modo prueba de arranque (npm run humo): usa una carpeta de datos temporal y un Brain de ejemplo, recorre las pantallas y sale con 0 si no hay errores
const HUMO = process.argv.includes('--humo');
if (HUMO && process.env.BRAIN_HUMO_DATOS) app.setPath('userData', process.env.BRAIN_HUMO_DATOS);
// Una sola instancia: dos copias abiertas pisaban perfiles, ajustes y git a la vez. El bloqueo va por carpeta de datos (userData), así que
// la prueba de arranque, con su carpeta temporal, no choca con la app abierta. La segunda copia se cierra y trae al frente la primera.
const UNICA = app.requestSingleInstanceLock();
if (!UNICA) app.quit();
else app.on('second-instance', () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });

// Carpetas que NUNCA se leen (CLAUDE.md: 99-Privado fuera de la IA; _entrada sin procesar)
const EXCLUIDAS = new Set(['99-privado', '_entrada', '.git', '.obsidian', '.claude', 'node_modules', 'templates']);
const EXT = new Set(['.md', '.txt']);
const SUBS = ['_entrada', 'apuntes', 'entregas', 'recursos'];   // destinos permitidos al subir
const ASIG_DIR = () => path.join(vault, '02-Asignaturas');
const siglas = () => L.asignaturasDirs(vault).map(a => a.sigla);
const realPaths = new Map();
const PAGINA_APP = require('url').pathToFileURL(path.join(__dirname, 'index.html')).href;
const normUrl = (u) => { let x = String(u || '').split(/[?#]/)[0]; try { x = decodeURI(x); } catch {} return process.platform === 'linux' ? x : x.toLowerCase(); };
const esPaginaApp = (u) => normUrl(u) === normUrl(PAGINA_APP);   // la propia página de la app (index.html), con o sin #
const envia = (canal, ...a) => { if (win && !win.isDestroyed()) win.webContents.send(canal, ...a); };   // la ventana puede haberse cerrado mientras git o una copia terminaban   // ruta virtual de un apunte de carpeta libre → fichero real (para abrir PDF/Word con la aplicación del sistema)

let win, vault = null, watcher = null, profile = null, timers = [], pinFallos = 0;
let pty = null; try { pty = require('node-pty'); } catch (e) { console.error('node-pty no disponible', e.message); }
let term = null;

const parseFrontmatter = L.parseFrontmatter;   // sin BOM y sin comentarios « # …» (ver layout.js)

// Una carpeta que no se puede leer (permisos, iCloud sin descargar…) se salta y se anota: antes dejaba la app sin ningún apunte
function walk(dir, rel, out) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (err) { if (rel) { diag.aviso('apuntes', `no se pudo leer la carpeta ${rel}: ${err.code || err.message}`); return; } throw err; }
  for (const e of ents) {
    if (e.name.startsWith('.') || EXCLUIDAS.has(e.name.toLowerCase()) || e.isSymbolicLink()) continue;   // los enlaces simbólicos no se siguen: podrían llevar a 99-Privado o fuera del Brain
    const abs = path.join(dir, e.name), r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) walk(abs, r, out);
    else if (EXT.has(path.extname(e.name).toLowerCase())) out.push({ abs, rel: r });
  }
}

// Lectura de los apuntes sin bloquear el proceso principal. En una carpeta de iCloud un fichero puede tardar en servirse
// (ETIMEDOUT/EINTR, ~0,6 s cada uno): con readFileSync la app entera se quedaba congelada mientras tanto.
// Caché por ruta con su mtime y tamaño: lo que no ha cambiado no se vuelve a leer y, si una lectura falla, vale la última copia buena
// (antes el apunte desaparecía del índice hasta la siguiente recarga y la app repintaba el lateral dos veces).
const cacheApuntes = new Map();   // ruta absoluta → { mtimeMs, size, raw }
async function leeApunte(abs, rel, maxBytes = Infinity) {
  const c = cacheApuntes.get(abs);
  let st; try { st = await fs.promises.stat(abs); } catch (err) { if (err.code === 'ENOENT') { cacheApuntes.delete(abs); return null; } if (c) return c.raw; diag.aviso('apuntes', `no se pudo leer ${rel}: ${err.code || err.message}`); return null; }
  if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) return c.raw;
  if (st.size >= maxBytes) return '';
  try { const raw = await fs.promises.readFile(abs, 'utf8'); cacheApuntes.set(abs, { mtimeMs: st.mtimeMs, size: st.size, raw }); return raw; }
  catch (err) { diag.aviso('apuntes', `no se pudo leer ${rel}: ${err.code || err.message}${c ? ' (se usa la última copia leída)' : ''}`); return c ? c.raw : null; }   // un apunte ilegible se salta
}
// Ejecuta fn sobre cada elemento con como mucho «n» a la vez y conserva el orden
async function enParalelo(lista, n, fn) {
  const out = new Array(lista.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, lista.length) }, async () => { while (i < lista.length) { const k = i++; out[k] = await fn(lista[k], k); } }));
  return out;
}

async function buildIndex() {
  realPaths.clear();
  const mk = (rel, raw, sigla, abs, externo) => {
    raw = String(raw).replace(/\r\n?/g, '\n');   // apuntes con saltos de línea de Windows (CRLF): se normalizan para que definiciones, tarjetas y búsqueda funcionen igual en todos los sistemas
    const { meta, body } = parseFrontmatter(raw), h1 = body.match(/^#\s+(.+)$/m), base = path.basename(rel, path.extname(rel));
    return { path: rel, base, ext: path.extname(rel).slice(1), title: meta.title || (h1 && h1[1]) || base, sigla: sigla.toUpperCase(), type: meta.type || '', updated: meta.updated || '', meta, body, externo: !!externo, borrador: /NO sale de las diapositivas del profesor/.test(body) };   // borrador = apunte escrito sin material de clase (marca fija en la nota)
  };
  if (!L.esBrain(vault)) {
    // Carpeta de apuntes libre: cada subcarpeta es una asignatura; las rutas «02-Asignaturas/<sigla>/apuntes/…» son virtuales
    const fich = [];
    for (const a of L.asignaturasDirs(vault)) for (const f of L.archivos(vault, a.sigla)) { const rel = `02-Asignaturas/${a.sigla}/apuntes/${f.rel}`; realPaths.set(rel, f.abs); fich.push({ a, f, rel }); }
    return enParalelo(fich, 8, async ({ a, f, rel }) => {
      if (f.texto) return mk(rel, (await leeApunte(f.abs, rel, 3 * 1024 * 1024)) || '', a.sigla, f.abs, false);
      return { path: rel, base: path.basename(f.rel, path.extname(f.rel)), ext: path.extname(f.rel).slice(1).toLowerCase(), title: path.basename(f.rel), sigla: a.sigla.toUpperCase(), type: '', updated: '', meta: {}, body: '', externo: true };
    });
  }
  const files = [];
  walk(path.join(vault, '02-Asignaturas'), '02-Asignaturas', files);
  const leidos = await enParalelo(files.filter(f => /^02-Asignaturas\/[^/]+\/apuntes\/.+\.md$/i.test(f.rel)), 8, async (f) => {
    const raw = await leeApunte(f.abs, f.rel); if (raw == null) return null;
    const n = mk(f.rel, raw, '', f.abs, false);
    n.sigla = (n.meta.sigla || (f.rel.match(/^02-Asignaturas\/([^/]+)/) || [])[1] || '').toUpperCase(); return n;
  });
  return leidos.filter(Boolean);
}

// Carpeta libre: los PDF, Word y PowerPoint aportan su texto (extraído en local y guardado en caché) a la búsqueda y a «Preguntar». Presupuesto de tiempo para no retrasar el arranque: lo que falte se hace en la siguiente carga.
const extraer = require('./extraer');
async function buildIndexAsync() {
  const idx = await buildIndex();
  if (L.esBrain(vault)) return idx;   // en un Brain los originales están en _entrada: no se leen fuera de una ingesta
  const cache = path.join(app.getPath('userData'), 'textcache'), t0 = Date.now();
  for (const n of idx) {
    if (!n.externo || n.body || !/^(pdf|docx|pptx)$/i.test(n.ext || '') || Date.now() - t0 > 25000) continue;
    const abs = realPaths.get(n.path); if (!abs) continue;
    const txt = await extraer.extraerTexto(abs, cache); if (txt) { n.body = txt; n.extraido = true; }
  }
  return idx;
}

// En Linux fs.watch recursivo pone un vigilante por subcarpeta (recorría .git entero y agotaba inotify): ahí solo se vigilan 01-Curso y 02-Asignaturas
// (en una carpeta de apuntes, cada subcarpeta de primer nivel que no empiece por «.»)
const carpetasVigiladas = (v, plat = process.platform) => {
  if (plat !== 'linux') return [{ dir: v, pre: '' }];
  if (L.esBrain(v)) return ['01-Curso', '02-Asignaturas'].filter(n => fs.existsSync(path.join(v, n))).map(n => ({ dir: path.join(v, n), pre: n + '/' }));
  let l = []; try { l = fs.readdirSync(v, { withFileTypes: true }).filter(e => e.isDirectory() && !e.isSymbolicLink() && !e.name.startsWith('.') && !EXCLUIDAS.has(e.name.toLowerCase())).map(e => ({ dir: path.join(v, e.name), pre: e.name + '/' })); } catch {}
  return [{ dir: v, pre: '', plano: true }, ...l];
};
function watch() {
  if (watcher) { try { watcher.close(); } catch {} watcher = null; }
  let t; const ws = [];
  const avisa = (pre) => (_e, name) => {
    if (!name || /(^|[\\/])(\.|99-Privado([\\/]|$)|_entrada([\\/]|$))/i.test(pre + String(name))) return;   // en Windows los nombres llegan con «\»
    clearTimeout(t); t = setTimeout(() => envia('vault:changed'), 400);
  };
  for (const c of carpetasVigiladas(vault)) {
    try {
      const w = fs.watch(c.dir, { recursive: !c.plano }, avisa(c.pre)); ws.push(w);
      w.on('error', (err) => { logError('vigilante', err); try { w.close(); } catch {} });   // carpeta borrada o desconectada: deja de vigilar sin tumbar nada
    } catch {}
  }
  watcher = { close: () => ws.forEach(w => { try { w.close(); } catch {} }) };
}

function setVault(p) { if (p !== vault) cacheApuntes.clear(); vault = p; watch(); }

ipcMain.handle('vault:index', async (e) => {
  if (!fromWin(e) || !vault) return { ok: false };
  try { return { ok: true, root: vault, modo: L.esBrain(vault) ? 'brain' : 'carpeta', notes: await buildIndexAsync() }; } catch (e) { return { ok: false, error: String(e) }; }
});
ipcMain.handle('file:open', async (e, rel) => { const abs = realPaths.get(rel); if (!fromWin(e) || !abs) return { ok: false }; const err = await shell.openPath(abs); return err ? { ok: false, msg: err } : { ok: true }; });
ipcMain.handle('vault:pick', (e) => { if (fromWin(e) && win) win.webContents.send('ui:editprofile'); });   // «cambiar carpeta» ahora es editar el perfil
// Horario: 01-Curso/calendario*.md y 01-Curso/curso.md del Brain (nombres fijos, nada más) y las actividades propias de 01-Curso/actividades.md
const calMod = require('./calendario');
let calLibro = null;   // último .xlsx elegido en «Importar Excel» (se lee una vez y se guarda aquí hasta importar)
ipcMain.handle('horario:data', (e) => {
  if (!fromWin(e) || !vault) return { ok: false, msg: 'Sin carpeta del Brain' };
  try {
    const dir = path.join(vault, calMod.DIR), calf = calMod.archivoCalendario(vault), editable = L.esBrain(vault);
    const acts = calMod.parseActividades(calMod.leeSi(path.join(dir, 'actividades.md'))), cur = path.join(dir, 'curso.md');
    if (!calf) return { ok: false, msg: 'No hay calendario en 01-Curso (calendario*.md)', editable, acts };
    return { ok: true, fuente: calMod.DIR + '/' + calf, cal: fs.readFileSync(path.join(dir, calf), 'utf8'), curso: fs.existsSync(cur) ? fs.readFileSync(cur, 'utf8') : '', editable, acts };
  } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
// Solo en un Brain (en una carpeta de apuntes, 01-Curso aparecería como una asignatura más)
const calPuede = (e) => (!fromWin(e) || !vault ? 'No permitido' : !L.esBrain(vault) ? 'El calendario solo se puede cambiar en un Brain (con 01-Curso y 02-Asignaturas)' : '');
// 1) elegir el .xlsx: devuelve las hojas con sus códigos y la sigla propuesta para cada uno
ipcMain.handle('cal:elegir', async (e) => {
  const no = calPuede(e); if (no) return { ok: false, msg: no };
  const r = await dialog.showOpenDialog(win, { title: 'Elige el Excel del calendario', properties: ['openFile'], filters: [{ name: 'Excel', extensions: ['xlsx', 'xlsm'] }] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, cancelado: true };
  try {
    const f = r.filePaths[0], st = fs.statSync(f); if (st.size > 30 * 1024 * 1024) return { ok: false, msg: 'El archivo pasa de 30 MB: no parece un calendario' };
    const libro = await calMod.leerLibro(fs.readFileSync(f)), hojas = calMod.resumenHojas(libro).filter(h => h.semanas > 0);
    if (!hojas.length) return { ok: false, msg: 'No encuentro ninguna hoja con semanas (una fila con las fechas de lunes a viernes y debajo las franjas «17:30 - 20:00»)' };
    calLibro = { libro, nombre: path.basename(f) };
    const calf = calMod.archivoCalendario(vault), previo = calf ? calMod.configPrevia(calMod.leeSi(path.join(vault, calMod.DIR, calf))) : null, asig = cursosMod.asignaturas(vault);
    for (const h of hojas) for (const c of h.codigos) c.sigla = calMod.sugerirSigla(c, asig, cursosMod, previo && previo.mapa);
    diag.info('calendario', 'leído ' + calLibro.nombre + ' (' + hojas.map(h => h.nombre + ': ' + h.semanas + ' semanas').join(', ') + ')');
    return { ok: true, archivo: calLibro.nombre, hojas, previo, destino: calMod.DIR + '/' + (calf || 'calendario.md') };
  } catch (err) { calLibro = null; return { ok: false, msg: 'No se pudo leer el Excel: ' + String(err.message || err) }; }
});
// 2) vista previa (guardar = false) o importación (guardar = true) con la hoja, los códigos → siglas y los textos de festivo elegidos
ipcMain.handle('cal:importar', (e, o, guardar) => {
  const no = calPuede(e); if (no) return { ok: false, msg: no };
  if (!calLibro) return { ok: false, msg: 'Vuelve a elegir el Excel' };
  try {
    const hoja = calLibro.libro.hojas.find(h => h.nombre === (o && o.hoja)); if (!hoja) return { ok: false, msg: 'Esa hoja no está en el Excel' };
    const mapa = {}; for (const [k, v] of Object.entries((o && o.mapa) || {})) mapa[String(k).slice(0, 40)] = /^[a-z0-9-]{0,16}$/i.test(String(v || '')) ? String(v || '').toLowerCase() : '';
    const calf = calMod.archivoCalendario(vault) || 'calendario.md', abs = path.join(vault, calMod.DIR, calf), antes = calMod.leeSi(abs);
    const md = calMod.aMarkdown(calMod.semanasDeHoja(hoja, calLibro.libro.base1904), { hoja: hoja.nombre, mapa, gris: o.gris, vacio: o.vacio, origen: calLibro.nombre, hoy: hoyISO() });
    const cambios = calMod.diferencias(antes, md);
    if (!guardar) return { ok: true, cambios, nuevo: !antes, destino: calMod.DIR + '/' + calf };
    calMod.escribe(abs, md); diag.info('calendario', `importada la hoja «${hoja.nombre}» de ${calLibro.nombre} en ${calMod.DIR}/${calf} (${cambios.length} día(s) cambiados)`); calLibro = null;
    return { ok: true, cambios: cambios.length, destino: calMod.DIR + '/' + calf };
  } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
// Cambiar un día a mano (texto de la celda: «BRS», «AFI (ON) / INC», «**Festivo**»…)
// cambia la clase de un día; si no está en la tabla semanal (sábado, recuperación…) lo añade a «Días añadidos a mano». quitar: borra un día añadido
ipcMain.handle('cal:dia', (e, fecha, texto, quitar) => {
  const no = calPuede(e); if (no) return { ok: false, msg: no };
  try {
    const calf = calMod.archivoCalendario(vault); if (!calf) return { ok: false, msg: 'No hay calendario: importa primero el Excel' };
    const abs = path.join(vault, calMod.DIR, calf), md = calMod.cambiaDia(calMod.leeSi(abs), String(fecha || ''), String(texto || '').slice(0, 200), quitar ? { quitar: true } : { anadir: true });
    if (md == null) return { ok: false, msg: quitar ? 'Ese día no es uno añadido a mano' : 'Elige al menos una asignatura' };
    calMod.escribe(abs, md); diag.info('calendario', `${fecha} ${quitar ? 'quitado' : 'cambiado'} a mano`); return { ok: true };
  } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
// Actividades propias: accion 'nueva' | 'editar' | 'borrar'; raw = la línea tal como se leyó
ipcMain.handle('cal:actividad', (e, accion, raw, a) => {
  const no = calPuede(e); if (no) return { ok: false, msg: no };
  try {
    const abs = path.join(vault, calMod.DIR, 'actividades.md');
    calMod.escribe(abs, calMod.cambiaActividades(calMod.leeSi(abs), String(accion || ''), String(raw || ''), a || {})); return { ok: true };
  } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
ipcMain.handle('dash:move', (e, card, col, nota) => {
  if (!win || win.isDestroyed() || e.sender !== win.webContents || !vault) return { ok: false, msg: 'No permitido' };
  try { const d = new Date(), hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; return dashboard.move(vault, card, col, nota || '', hoy); }
  catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
// ---- Avisos: Blackboard (novedades) y entregas cercanas ----
const hoyISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const abrirAvisos = () => { if (!win || win.isDestroyed()) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); win.webContents.send('ui:avisos'); };
const avisosFile = () => profiles.datos(profile).avisos;
// Las notificaciones se guardan hasta que se cierran o se pulsan: si el recolector se las llevaba, el clic ya no abría la app
const notifVivas = new Set();
const notifica = (o, alPulsar) => { const n = new Notification(o); notifVivas.add(n); const suelta = () => notifVivas.delete(n); n.on('close', suelta); n.on('click', () => { suelta(); if (alPulsar) alPulsar(); }); n.show(); setTimeout(suelta, 24 * 3600 * 1000).unref?.(); return n; };
function avisarEntregas() {
  if (!vault || !profile || !Notification.isSupported()) return;
  let hechos = []; try { hechos = JSON.parse(fs.readFileSync(avisosFile(), 'utf8')); } catch {}
  const set = new Set(hechos), hoy = hoyISO(); let nuevos = [];
  try {
    for (const i of dashboard.build(vault, hoy).items) {
      if (!(i.col === 'todo' || i.col === 'doing') || !i.fecha) continue;
      const dias = Math.round((new Date(i.fecha + 'T00:00') - new Date(hoy + 'T00:00')) / 864e5);
      if (dias < 0 || dias > 7) continue;
      const tramo = dias === 0 ? 'hoy' : dias === 1 ? '1' : dias <= 3 ? '3' : '7', key = `${i.sigla}|${i.fecha}|${i.titulo}|${tramo}`;   // un aviso por tramo: 7 días, 3, 1 y hoy
      if (set.has(key)) continue; set.add(key); nuevos.push({ i, dias });
    }
  } catch { return; }
  nuevos.slice(0, 4).forEach(({ i, dias }) => notifica({ title: `${i.sigla} · ${i.titulo}`, body: dias === 0 ? `Vence HOY (${i.fecha})` : dias === 1 ? `Vence mañana (${i.fecha})` : `Vence en ${dias} días (${i.fecha})` }, abrirAvisos));
  if (nuevos.length > 4) notifica({ title: 'Entregas cercanas', body: `${nuevos.length - 4} más en el dashboard` }, abrirAvisos);
  try { escribeJSON(avisosFile(), [...set].slice(-300)); } catch {}
}
const revisarBB = (silencioso) => cur.avisos.check({ onClick: abrirAvisos, silencioso }).then(r => { if (win && !win.isDestroyed()) win.webContents.send('bb:changed'); return r; });
const abrirMensajes = () => { if (!win || win.isDestroyed()) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); win.webContents.send('ui:mensajes'); };
const avisaMensajes = () => { if (win && !win.isDestroyed()) win.webContents.send('msg:changed'); };
// segundo plano: solo los contadores de no leídos (1 carga de página); la lista completa se lee al abrir «Mensajes»
const revisarMensajes = (silencioso) => mensajesMod.check({ soloResumen: true, silencioso, onClick: abrirMensajes }).then(r => { avisaMensajes(); return r; });
// Asistente (Ollama local): la pregunta se responde con trozos de los apuntes del perfil activo; el texto sale por 'ia:trozo' y nada va a internet
ipcMain.handle('ia:estado', (e) => (fromWin(e) ? asistenteMod.estado() : { ok: false }));
ipcMain.handle('ia:preguntar', async (e, d) => {
  if (!fromWin(e) || !vault || !d || typeof d !== 'object') return { ok: false, msg: 'No permitido' };
  const hist = (Array.isArray(d.historial) ? d.historial : []).slice(-6).map(m => ({ rol: m && m.rol === 'assistant' ? 'assistant' : 'user', txt: String((m && m.txt) || '').slice(0, 3000) }));
  let notas; try { notas = await buildIndexAsync(); } catch (err) { return { ok: false, msg: 'No se pudieron leer los apuntes' }; }
  return asistenteMod.preguntar({ id: String(d.id || '').slice(0, 40), pregunta: String(d.pregunta || ''), sigla: String(d.sigla || '').slice(0, 20), modelo: String(d.modelo || ''), proveedor: d.proveedor === 'gemini' ? 'gemini' : 'ollama', historial: hist }, notas, (m) => { if (win && !win.isDestroyed()) win.webContents.send('ia:trozo', m); });
});
ipcMain.handle('ia:clave', (e, k) => (fromWin(e) ? asistenteMod.guardarClave(k) : { ok: false, msg: 'No permitido' }));
ipcMain.handle('ia:clave-quitar', (e) => (fromWin(e) ? asistenteMod.quitarClave() : { ok: false }));
// Enlaces del campus (Ajustes): lista de {nombre, url} por perfil, en la carpeta de datos de la app; solo https y se abren en el navegador del sistema
const enlacesFile = () => (profile ? profiles.datos(profile).enlaces : null);
function leerEnlaces() { try { const l = JSON.parse(fs.readFileSync(enlacesFile(), 'utf8')); return Array.isArray(l) ? l.filter(x => x && typeof x.url === 'string') : []; } catch { return []; } }
ipcMain.handle('enl:lista', (e) => (fromWin(e) && profile ? { ok: true, campus: /^https:\/\//i.test(profile.campusUrl || '') ? profile.campusUrl : '', lista: leerEnlaces() } : { ok: false }));
ipcMain.handle('enl:guardar', (e, lista) => {
  if (!fromWin(e) || !profile || !Array.isArray(lista)) return { ok: false, msg: 'No permitido' };
  const out = [];
  for (const x of lista.slice(0, 60)) {
    let u; try { u = new URL(String((x && x.url) || '').trim()); } catch { return { ok: false, msg: 'Hay un enlace que no es una dirección válida' }; }
    if (u.protocol !== 'https:') return { ok: false, msg: 'Solo se admiten enlaces https://' };
    out.push({ nombre: String((x && x.nombre) || '').trim().slice(0, 80) || u.hostname, url: u.href.slice(0, 600) });
  }
  try { escribeJSON(enlacesFile(), out, { espacios: 1 }); } catch (err) { return { ok: false, msg: 'No se pudo guardar: ' + String(err.message || err) }; }
  return { ok: true, lista: out };
});
ipcMain.handle('ia:tarea', (e, d) => (fromWin(e) && d && typeof d === 'object' ? asistenteMod.tarea({ tipo: String(d.tipo || ''), texto: String(d.texto || ''), proveedor: d.proveedor === 'gemini' ? 'gemini' : 'ollama', modelo: String(d.modelo || '') }) : { ok: false, msg: 'No permitido' }));
// Exportar a calendario (.ics): entregas y exámenes pendientes de los próximos meses, con aviso el día anterior. Solo escribe el archivo que eliges.
const icsTxt = (t) => String(t).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function construyeIcs(items, hoy, excluir) {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Brain//Entregas//ES', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Brain · entregas y exámenes'], stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  let n = 0; const uids = [];
  for (const i of items) {
    if (!i.fecha || !/^\d{4}-\d{2}-\d{2}$/.test(i.fecha) || i.fecha < hoy || (i.col !== 'todo' && i.col !== 'doing' && i.col !== 'sent') || i.tipo === 'calendario' || i.tipo === 'tarea' || (i.titulo || '').length > 90) continue;
    const d = i.fecha.replace(/-/g, ''), h = /^\d{1,2}:\d{2}$/.test(i.hora || '') ? i.hora.padStart(5, '0').replace(':', '') + '00' : '';
    const fin = (() => { const x = new Date(i.fecha + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10).replace(/-/g, ''); })();
    const uid = `brain-${require('crypto').createHash('sha1').update(i.sigla + '|' + i.fecha + '|' + i.titulo).digest('hex').slice(0, 16)}@brain`; if (excluir && excluir.has(uid)) continue; uids.push(uid);
    L.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${stamp}`,
      h ? `DTSTART:${d}T${h}` : `DTSTART;VALUE=DATE:${d}`, h ? `DTEND:${d}T${String(Math.min(23, parseInt(h.slice(0, 2), 10) + 1)).padStart(2, '0')}${h.slice(2)}` : `DTEND;VALUE=DATE:${fin}`,
      `SUMMARY:${icsTxt(`[${i.sigla}] ${i.titulo}`)}`, `DESCRIPTION:${icsTxt(`${i.tipo ? i.tipo + ' · ' : ''}estado: ${i.col === 'sent' ? 'entregado, pendiente de nota' : i.col === 'doing' ? 'en curso' : 'por hacer'}`)}`,
      'BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Mañana: ' + icsTxt(i.titulo), 'TRIGGER:-P1D', 'END:VALARM', 'END:VEVENT'); n++;
  }
  L.push('END:VCALENDAR'); return { texto: L.join('\r\n') + '\r\n', n, uids };
}
ipcMain.handle('ics:exportar', async (e) => {
  if (!fromWin(e) || !vault) return { ok: false, msg: 'No permitido' };
  try {
    const d = new Date(), hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, r = dashboard.build(vault, hoy), { texto, n } = construyeIcs(r.items || [], hoy);
    if (!n) return { ok: false, msg: 'No hay entregas ni exámenes pendientes con fecha para exportar.' };
    const sel = await dialog.showSaveDialog(win, { title: 'Guardar calendario', defaultPath: path.join(app.getPath('documents'), 'Brain-entregas.ics'), filters: [{ name: 'Calendario (.ics)', extensions: ['ics'] }] });
    if (sel.canceled || !sel.filePath) return { ok: false, cancelado: true };
    fs.writeFileSync(sel.filePath, texto, 'utf8'); return { ok: true, ruta: sel.filePath, n };
  } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
// Añadir al calendario del sistema: solo las entregas y exámenes que aún no se habían añadido (se recuerdan sus UID por Brain en userData).
// Abre el .ics con la aplicación de calendario del sistema, que pide confirmación antes de importar.
const icsEnviadosF = () => path.join(app.getPath('userData'), 'ics-enviados.json');
ipcMain.handle('ics:anadir', async (e, forzar) => {
  if (!fromWin(e) || !vault) return { ok: false, msg: 'No permitido' };
  try {
    let todo = {}; try { todo = JSON.parse(fs.readFileSync(icsEnviadosF(), 'utf8')); } catch {}
    const ya = new Set(forzar ? [] : (todo[vault] || [])), d = new Date(), hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const { texto, n, uids } = construyeIcs(dashboard.build(vault, hoy).items || [], hoy, ya);
    if (!n) return { ok: true, n: 0 };
    const f = path.join(fs.mkdtempSync(path.join(app.getPath('temp'), 'brain-ics-')), `Brain-nuevas-${hoy}.ics`);   // la carpeta se borra al arrancar la app (limpiaTemporales) fs.writeFileSync(f, texto, { encoding: 'utf8', flag: 'wx' });   // carpeta temporal propia: en Linux /tmp es compartida
    const err = await shell.openPath(f); if (err) return { ok: false, msg: err };
    todo[vault] = [...new Set([...(todo[vault] || []), ...uids])].slice(-2000); escribeJSON(icsEnviadosF(), todo); return { ok: true, n };
  } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
// Guardar una respuesta/resumen de la IA como apunte nuevo (la app pide confirmación antes; ver guardar-apunte.js)
ipcMain.handle('nota:guardar', (e, d) => {
  if (!fromWin(e) || !vault || !d || typeof d !== 'object') return { ok: false, msg: 'No permitido' };
  const asig = L.asignaturasDirs(vault).find(a => a.sigla === String(d.sigla || '').toLowerCase()); if (!asig) return { ok: false, msg: 'Elige una asignatura.' };
  const hoy = new Date(), iso = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}`;
  const r = require('./guardar-apunte').guardarApunte({ vault, esBrain: L.esBrain(vault), asig, d: { titulo: d.titulo, cuerpo: d.cuerpo, fuentes: d.fuentes, origen: d.origen }, hoy: iso });
  if (r.ok && win && !win.isDestroyed()) win.webContents.send('vault:changed');
  return r.ok ? { ok: true, ruta: r.ruta } : r;
});
// Diagnóstico: registro local de errores (userData/brain.log) e informe que el usuario puede copiar. No se envía nada.
const diag = require('./diagnostico'), logFile = () => path.join(app.getPath('userData'), 'brain.log');
const logError = (tag, e) => diag.logLinea(logFile(), 'error', tag, (e && e.stack) || e);
diag.fijaRegistro(logFile);   // los módulos (inicio de sesión, campus…) escriben en el mismo registro
app.whenReady().then(() => UNICA && diag.info('app', `arranca Brain ${app.getVersion()} · ${process.platform} ${process.arch} (${os_release()}) · Electron ${process.versions.electron} · idioma ${app.getLocale()}${app.isPackaged ? '' : ' · sin empaquetar'}`));
process.on('uncaughtException', (e) => logError('main', e));
process.on('unhandledRejection', (e) => logError('promesa', e));
let erroresVentana = 0;
setInterval(() => { erroresVentana = 0; eventosVentana = 0; }, 60 * 60 * 1000).unref?.();   // los topes son por hora: antes, pasados 60 errores no se anotaba nada más hasta cerrar la app
ipcMain.on('log:error', (e, msg) => { if (fromWin(e) && erroresVentana++ < 60) diag.logLinea(logFile(), 'error', 'ventana', String(msg || '').slice(0, 1500)); });
// Pasos que apunta la ventana (p. ej. «pulsado Iniciar sesión»); con tope para que un bucle no llene el disco
let eventosVentana = 0;
ipcMain.on('log:evento', (e, nivel, tag, msg) => { if (fromWin(e) && eventosVentana++ < 300) diag.logLinea(logFile(), ['info', 'aviso', 'error'].includes(nivel) ? nivel : 'info', 'ui·' + String(tag || 'ventana').replace(/[^\w·-]/g, '').slice(0, 20), String(msg || '').slice(0, 1000)); });
ipcMain.handle('log:leer', (e) => (fromWin(e) ? { ok: true, lineas: diag.leeRegistro(logFile(), 500), ruta: diag.limpiaSecretos(logFile()) } : { ok: false }));
ipcMain.handle('log:borrar', (e) => { if (!fromWin(e)) return { ok: false }; diag.borraRegistro(logFile()); diag.info('app', `registro vaciado por el usuario (Brain ${app.getVersion()} · ${process.platform})`); return { ok: true }; });
ipcMain.handle('diag:informe', async (e) => {
  if (!fromWin(e)) return { ok: false };
  let campus = ''; try { campus = profile && profile.campusUrl ? new URL(profile.campusUrl).hostname : ''; } catch {}
  const ia = await asistenteMod.estado().catch(() => null), nt = (cur.ingesta.notasEstado && cur.ingesta.notasEstado()) || {}, bbs = (cur.avisos.state && cur.avisos.state()) || {}, ms = (mensajesMod.state && mensajesMod.state()) || {};
  const info = { version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node, plataforma: process.platform, arquitectura: process.arch, so: os_release(), idioma: app.getLocale(),
    perfil: { tipo: profile ? profiles.tipoDe(profile) : '', modo: vault ? (L.esBrain(vault) ? 'Brain' : 'carpeta libre') : '—', campus, pin: !!(profile && profiles.vista && profiles.vista(profile).hasPin) },
    estados: { 'Avisos': bbs.status || '—', 'Mensajes': ms.status || '—', 'Notas de Blackboard': nt.status ? `${nt.status}${nt.leido ? ' · leído ' + nt.leido : ''}` : '—' },
    ia: { 'Gemini (clave guardada)': ia && ia.gemini && ia.gemini.clave ? 'sí' : 'no', 'Ollama': ia && ia.ollama && ia.ollama.ok ? 'en marcha' : 'no detectado' } };
  return { ok: true, texto: diag.construyeInforme(info, diag.ultimasLineas(logFile(), 40)) };
});
ipcMain.handle('diag:carpeta', (e) => { if (fromWin(e)) shell.showItemInFolder(fs.existsSync(logFile()) ? logFile() : app.getPath('userData')); });
const os_release = () => { try { return require('os').release(); } catch { return ''; } };
// Actualizaciones: buscar/descargar la versión nueva desde los Releases de GitHub con un token de solo lectura (cifrado con el llavero salvo en macOS, ver llavero.js; nunca llega a la ventana)
const actualizarMod = require('./actualizar');
const actFile = () => (profile ? profiles.datos(profile).act : null);
let actToken = '';   // si no hay llavero: solo en memoria
const actLee = async () => { let j = {}; try { j = JSON.parse(fs.readFileSync(actFile(), 'utf8')); } catch {} let token = actToken; if (!token && j.token) { try { const { safeStorage } = require('electron'); if (usaLlavero() && await safeStorage.isAsyncEncryptionAvailable()) token = (await safeStorage.decryptStringAsync(Buffer.from(j.token, 'base64'))).result; } catch {} } return { repo: j.repo || actualizarMod.REPO_DEFECTO, token, propio: !!j.repo }; };
// Ajustes del perfil que necesita el proceso principal (p. ej. avisar de notas nuevas). Solo claves conocidas.
const AJUSTES_OK = { avisoNotas: 'boolean', atajoRapido: 'boolean', ingestaAuto: 'boolean' };
const TEMAS = { auto: 'system', claro: 'light', oscuro: 'dark' };
const leeAjustes = () => { let j = {}; try { j = JSON.parse(fs.readFileSync(profiles.datos(profile).ajustes, 'utf8')); } catch {} return { avisoNotas: j.avisoNotas !== false, atajoRapido: j.atajoRapido === true, ingestaAuto: j.ingestaAuto === true, tema: TEMAS[j.tema] ? j.tema : 'auto' }; };   // ingestaAuto: desactivada salvo que se encienda
const aplicaTema = () => { try { nativeTheme.themeSource = profile ? TEMAS[leeAjustes().tema] : 'system'; } catch {} };   // el tema elegido cambia también el color de la ventana y la preferencia del sistema que ve la página   // avisoNotas: activado salvo que se apague
ipcMain.handle('ajustes:get', (e) => (fromWin(e) && profile ? { ok: true, ...leeAjustes(), ingestaAutoDisponible: !!cur.ingesta.auto, campusNombre: campusMod.TIPOS[profiles.tipoDe(profile)] || 'campus' } : { ok: false }));
ipcMain.handle('ajustes:set', (e, patch) => {
  if (!fromWin(e) || !profile || !patch || typeof patch !== 'object') return { ok: false }; const a = leeAjustes();
  for (const [k, t] of Object.entries(AJUSTES_OK)) if (typeof patch[k] === t) a[k] = patch[k];
  if (TEMAS[patch.tema]) a.tema = patch.tema;
  try { escribeJSON(profiles.datos(profile).ajustes, a); } catch (err) { return { ok: false, msg: String(err.message || err) }; }
  aplicaTema(); return { ok: true, ...a, atajoOk: aplicaAtajo() };
});
// Fichas de recursos/ (.md): el visor de PDF busca en ellas la ruta del PDF y Simulacros los bancos de test. No entran en el índice de apuntes.
ipcMain.handle('recursos:lista', async (e) => {
  if (!fromWin(e) || !vault || !L.esBrain(vault)) return [];
  const files = []; try { walk(path.join(vault, '02-Asignaturas'), '02-Asignaturas', files); } catch { return []; }
  return enParalelo(files.filter(f => /^02-Asignaturas\/[^/]+\/recursos\/[^/]+\.md$/i.test(f.rel)).slice(0, 800), 8, async (f) => { const raw = (await leeApunte(f.abs, f.rel, 2 * 1024 * 1024)) || ''; const { meta, body } = parseFrontmatter(String(raw).replace(/\r\n?/g, '\n')); return { path: f.rel, base: path.basename(f.rel, '.md'), title: meta.title || path.basename(f.rel, '.md'), sigla: (meta.sigla || (f.rel.match(/^02-Asignaturas\/([^/]+)/) || [])[1] || '').toUpperCase(), meta, body }; });
});
// Visor de PDF (pdfvisor.js): solo PDF dentro del Brain abierto, nunca fuera de él ni en 99-Privado. Devuelve su URL file:// para el visor integrado.
const pdfAbs = (rel) => {
  if (!vault || typeof rel !== 'string' || !/\.pdf$/i.test(rel) || path.isAbsolute(rel) || rel.split(/[\\/]/).includes('..')) return null;
  const abs = path.resolve(vault, rel), r = path.relative(vault, abs); if (!r || r.startsWith('..') || path.isAbsolute(r) || /(^|[\\/])99-privado([\\/]|$)/i.test(r)) return null;
  try {   // la ruta real (sin enlaces simbólicos) también tiene que quedar dentro del Brain y fuera de 99-Privado
    if (!fs.statSync(abs).isFile()) return null;
    const real = fs.realpathSync(abs), rr = path.relative(fs.realpathSync(vault), real);
    return !rr || rr.startsWith('..') || path.isAbsolute(rr) || /(^|[\\/])99-privado([\\/]|$)/i.test(rr) ? null : abs;
  } catch { return null; }
};
ipcMain.handle('pdf:ruta', (e, rel) => { if (!fromWin(e)) return { ok: false }; const abs = pdfAbs(rel); return abs ? { ok: true, url: require('url').pathToFileURL(abs).href } : { ok: false, msg: 'No encuentro ese PDF en tu Brain: ' + String(rel).slice(0, 160) }; });
ipcMain.handle('pdf:fuera', async (e, rel) => { if (!fromWin(e)) return { ok: false }; const abs = pdfAbs(rel); if (!abs) return { ok: false }; const err = await shell.openPath(abs); return err ? { ok: false, msg: err } : { ok: true }; });
// Texto de cada página (para buscar con Cmd/Ctrl+K si el usuario lo activa). Caché en userData/textcache por ruta, tamaño y fecha.
ipcMain.handle('pdf:texto', async (e, rel) => {
  if (!fromWin(e)) return { ok: false }; const abs = pdfAbs(rel); if (!abs) return { ok: false };
  let st; try { st = fs.statSync(abs); } catch { return { ok: false }; } if (st.size > 40 * 1024 * 1024) return { ok: false, msg: 'PDF demasiado grande' };
  const dir = path.join(app.getPath('userData'), 'textcache'), clave = require('crypto').createHash('sha256').update(`${abs}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 32), f = path.join(dir, clave + '.paginas.json');
  try { return { ok: true, paginas: JSON.parse(fs.readFileSync(f, 'utf8')) }; } catch {}
  try {
    // en un proceso hijo con límite de tiempo (ver paginas-cli.js): aquí congelaba toda la app con un PDF grande
    const out = await new Promise((res, rej) => execFile(process.execPath, [path.join(__dirname, 'paginas-cli.js'), abs], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, timeout: 45000, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (err, so) => { if (err) return rej(new Error(err.killed ? 'tiempo agotado' : 'no se pudo leer el PDF')); try { const j = JSON.parse(so); if (!Array.isArray(j.paginas)) throw 0; res(j.paginas); } catch { rej(new Error('no se pudo leer el PDF')); } }));
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(f, JSON.stringify(out)); } catch {}
    return { ok: true, paginas: out };
  } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
// Fondos de pantalla (Ajustes › Apariencia): copias de las imágenes del usuario en userData/fondos, fuera del Brain y de Git (ver fondos.js)
const fondosMod = require('./fondos'), fondosDir = () => path.join(app.getPath('userData'), 'fondos');
const miniFondo = (id) => { try { const { nativeImage } = require('electron'); const im = nativeImage.createFromPath(path.join(fondosDir(), id)); if (im.isEmpty()) return ''; return im.resize({ width: 240, quality: 'good' }).toDataURL(); } catch { return ''; } };   // miniatura para la galería (WebP/GIF pueden no tenerla: se ve el nombre)
ipcMain.handle('fondos:lista', (e) => (fromWin(e) ? fondosMod.lista(fondosDir()).map(f => ({ ...f, mini: miniFondo(f.id) })) : []));
ipcMain.handle('fondos:anadir', async (e) => {
  if (!fromWin(e)) return { ok: false, msg: 'No permitido' };
  const r = await dialog.showOpenDialog(win, { title: 'Añadir imágenes de fondo', properties: ['openFile', 'multiSelections'], filters: [{ name: 'Imágenes', extensions: fondosMod.EXTS }] });
  if (r.canceled || !r.filePaths.length) return { ok: true, anadidas: [], errores: [] };
  const res = fondosMod.anadir(fondosDir(), r.filePaths); diag.info('fondos', `Añadidos ${res.anadidas.length} fondo(s), ${res.errores.length} rechazado(s)`); return res;
});
ipcMain.handle('fondos:quitar', (e, id) => (fromWin(e) ? fondosMod.quitar(fondosDir(), id) : { ok: false }));
ipcMain.handle('fondos:datos', (e, id) => (fromWin(e) ? fondosMod.datos(fondosDir(), id) : { ok: false }));
ipcMain.handle('fondos:importar', (e, l) => (fromWin(e) ? fondosMod.importar(fondosDir(), l) : { ok: false }));
// Aviso de notas nuevas: relee las notas de Blackboard cada 3 h (y a los 2 min de abrir) y avisa de las que son nuevas o han cambiado
async function revisarNotas() {
  if (!vault || !profile || !cur.ingesta.notasLeer || !leeAjustes().avisoNotas) return;
  const p0 = profile, r = await cur.ingesta.notasLeer(vault).catch(() => null);
  if (profile !== p0) return;   // se cambió de perfil mientras se leía: no se avisa con las notas del anterior
  if (!r || !r.ok || !r.cambios || !r.cambios.length) return;
  try { if (Notification.isSupported()) notifica({ title: r.cambios.length > 1 ? `${r.cambios.length} notas nuevas en ${campusMod.TIPOS[profiles.tipoDe(profile)] || 'el campus'}` : `Nota nueva en ${campusMod.TIPOS[profiles.tipoDe(profile)] || 'el campus'}`, body: r.cambios.slice(0, 3).map(c => `${String(c.sigla).toUpperCase()}: ${c.nombre} → ${c.notaTexto}${c.antes ? ' (antes ' + c.antes + ')' : ''}`).join('\n') }, () => { if (win && !win.isDestroyed()) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); win.webContents.send('ui:notas'); } }); } catch {}
  if (win && !win.isDestroyed()) win.webContents.send('notas:cambio');
}
// Ingesta automática (Ajustes › Avisos, desactivada por defecto; Moodle, Canvas e iCal): a los 5 min de abrir el perfil, cada 3 h y al cerrar
// la ventana de inicio de sesión. Trae lo que el panel «Ingestar novedades» marca por defecto (nunca las entregas vencidas) y avisa de lo que trajo.
// Necesita la sesión del campus: si no la hay, solo lo anota en el Registro (el aviso de «Inicia sesión» ya lo da la revisión del campus).
async function ingestaAuto(motivo) {
  if (!vault || !profile || !cur.ingesta.auto || !leeAjustes().ingestaAuto) return;
  const p0 = profile, r = await cur.ingesta.auto(vault, hoyISO()).catch(err => ({ ok: false, msg: String(err && err.message || err) }));
  if (profile !== p0) return;
  if (!r.ok) { diag[r.login || r.ocupado ? 'info' : 'aviso']('ingesta', `automática (${motivo}): ${r.login ? 'falta iniciar sesión en el campus' : r.ocupado ? 'había una ingesta en curso: se deja para la próxima' : r.msg}`); return; }
  const nF = r.descargados.length, nC = r.cambios.length, nE = r.enlaces || 0;
  diag.info('ingesta', `automática (${motivo}): ${nF} fichero(s), ${nE} enlace(s), ${nC} cambio(s) de entregas y notas${r.errores.length ? ', ' + r.errores.length + ' error(es)' : ''}${r.sinCasar ? `, ${r.sinCasar} curso(s) sin carpeta` : ''}`);
  if (!nF && !nC && !nE) return;
  try { if (Notification.isSupported()) { const partes = [nF && `${nF} fichero${nF > 1 ? 's' : ''}`, nE && `${nE} vídeo${nE > 1 ? 's' : ''} (enlace)`, nC && `${nC} cambio${nC > 1 ? 's' : ''} en entregas y notas`].filter(Boolean); notifica({ title: 'Novedades del campus traídas', body: partes.join(' · ') + (r.errores.length ? ` · ${r.errores.length} con error (mira Avisos)` : '') }, () => { if (win && !win.isDestroyed()) { win.show(); win.focus(); win.webContents.send('ui:avisos'); } }); } } catch {}
  if (win && !win.isDestroyed()) win.webContents.send('vault:changed');
}
// Captura rápida (atajo global opcional): ventana pequeña para apuntar una duda o un apunte suelto sin abrir la app entera
const rapidaMod = require('./rapida'), { globalShortcut } = require('electron');
let rapidaWin = null; const ATAJO = 'CommandOrControl+Alt+N';
const dudasInboxFile = () => path.join(app.getPath('userData'), 'dudas-inbox' + (profile && profile.id !== 'default' ? '-' + profile.id : '') + '.json');
function abreRapida() {
  if (!profile || !vault) return; if (rapidaWin && !rapidaWin.isDestroyed()) { rapidaWin.show(); rapidaWin.focus(); return; }
  rapidaWin = new BrowserWindow({ width: 520, height: 300, title: 'Captura rápida', alwaysOnTop: true, autoHideMenuBar: true, minimizable: false, maximizable: false, webPreferences: { preload: path.join(__dirname, 'rapida-preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  rapidaWin.loadFile(path.join(__dirname, 'rapida.html')); rapidaWin.on('closed', () => { rapidaWin = null; });
}
function aplicaAtajo() {
  try { globalShortcut.unregister(ATAJO); } catch {}
  if (!profile) return false; let ok = false; try { if (leeAjustes().atajoRapido) ok = globalShortcut.register(ATAJO, abreRapida); } catch {} return ok;
}
app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch {} });
const deRapida = (e) => rapidaWin && !rapidaWin.isDestroyed() && e.sender === rapidaWin.webContents;
ipcMain.handle('rapida:asignaturas', (e) => (deRapida(e) && vault ? L.asignaturasDirs(vault).map(a => ({ sigla: a.sigla, nombre: a.nombre })) : []));
ipcMain.handle('rapida:guardar', (e, d) => {
  if (!deRapida(e) || !vault || !d) return { ok: false, msg: 'No permitido' }; const texto = String(d.texto || '').trim().slice(0, 8000); if (texto.length < 3) return { ok: false, msg: 'Escribe algo.' };
  const sigla = String(d.sigla || '').toLowerCase(), asig = sigla ? L.asignaturasDirs(vault).find(a => a.sigla === sigla) : null;
  if (d.tipo === 'duda') { const hoy = new Date(); rapidaMod.anadeDuda(dudasInboxFile(), { texto: texto.slice(0, 300), sigla: asig ? asig.sigla : '', fecha: `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}-${String(hoy.getDate()).padStart(2, '0')}` }); if (win && !win.isDestroyed()) win.webContents.send('dudas:inbox'); return { ok: true }; }
  if (!asig) return { ok: false, msg: 'Elige una asignatura para el apunte rápido.' };
  const r = rapidaMod.guardaCaptura({ vault, esBrain: L.esBrain(vault), asig, texto }); if (r.ok && win && !win.isDestroyed()) win.webContents.send('vault:changed'); return r;
});
ipcMain.on('rapida:cerrar', (e) => { if (deRapida(e)) rapidaWin.close(); });
ipcMain.handle('rapida:abrir', (e) => { if (fromWin(e)) abreRapida(); });
ipcMain.handle('dudas:inbox', (e) => (fromWin(e) && profile ? { ok: true, dudas: rapidaMod.sacaDudas(dudasInboxFile()) } : { ok: false, dudas: [] }));
ipcMain.handle('act:estado', async (e) => { if (!fromWin(e) || !profile) return { ok: false }; const c = await actLee(); return { ok: true, repo: c.repo, token: !!c.token, propio: c.propio, version: app.getVersion(), plataforma: process.platform, empaquetada: app.isPackaged, puedeInstalar: !!instalarMod.zipDeSistema(process.platform, process.arch) }; });
ipcMain.handle('act:guardar', async (e, d) => {
  if (!fromWin(e) || !profile || !d) return { ok: false, msg: 'No permitido' };
  const repo = String(d.repo || '').trim() || actualizarMod.REPO_DEFECTO, prev = await actLee(), token = String(d.token || '').trim() || prev.token;   // el token es opcional (solo para repositorios privados)
  if (!actualizarMod.REPO_RE.test(repo)) return { ok: false, msg: 'Escribe el repositorio como usuario/repositorio.' };
  const r = await actualizarMod.buscar({ repo, token, version: app.getVersion(), plataforma: process.platform, arch: process.arch }); if (!r.ok) return r;   // se comprueba con GitHub antes de guardar
  let cifrado = ''; if (token) { try { const { safeStorage } = require('electron'); if (usaLlavero() && await safeStorage.isAsyncEncryptionAvailable()) cifrado = (await safeStorage.encryptStringAsync(token)).toString('base64'); } catch {} }
  try { fs.writeFileSync(actFile(), JSON.stringify({ repo, ...(cifrado ? { token: cifrado } : {}) }), { mode: 0o600 }); } catch {} actToken = cifrado ? '' : token;
  return { ok: true, persistente: !!cifrado, ...r };
});
ipcMain.handle('act:quitar', async (e) => { if (fromWin(e) && profile) { actToken = ''; try { const c = await actLee(); if (c.propio) fs.writeFileSync(actFile(), JSON.stringify({ repo: c.repo }), { mode: 0o600 }); else fs.rmSync(actFile(), { force: true }); } catch {} } return { ok: true }; });   // quita solo el token; el repositorio elegido se conserva
ipcMain.handle('act:buscar', async (e) => { if (!fromWin(e) || !profile) return { ok: false, msg: 'No permitido' }; const c = await actLee(); return actualizarMod.buscar({ repo: c.repo, token: c.token, version: app.getVersion(), plataforma: process.platform, arch: process.arch }); });
let actCtl = null;
ipcMain.handle('act:descargar', async (e, asset) => {
  if (!fromWin(e) || !profile || actCtl) return { ok: false, msg: actCtl ? 'Ya hay una descarga en curso.' : 'No permitido' };
  const c = await actLee();
  actCtl = new AbortController(); let ult = 0;
  try {
    const r = await actualizarMod.descargar({ repo: c.repo, token: c.token, asset: asset && { id: asset.id, name: asset.name, size: asset.size, digest: asset.digest }, carpeta: app.getPath('downloads'), signal: actCtl.signal, onProgreso: (h, t) => { if (win && !win.isDestroyed() && Date.now() - ult > 250) { ult = Date.now(); win.webContents.send('act:progreso', { hecho: h, total: t }); } } });
    if (r && r.ok && r.ruta && r.sha256) { try { escribeJSON(ultDescargaF(), { ruta: path.resolve(r.ruta), sha256: r.sha256 }, { mode: 0o600 }); } catch (err) { logError('actualizar', err); } }   // la única que se podrá instalar
    return r;
  }
  finally { actCtl = null; }
});
// Instalar la versión descargada (ver instalar.js): ahora (cierra la app, sustituye y reabre) o al cerrar la app. Solo acepta el .zip de este sistema dentro de Descargas.
const instalarMod = require('./instalar');
let pendiente = null, instalacionLanzada = false, instalando = false;
const logInst = () => path.join(app.getPath('userData'), 'brain-update.log');
const zipPropio = (ruta) => { try { const r = path.resolve(String(ruta || '')), d = path.resolve(app.getPath('downloads')); return r.startsWith(d + path.sep) && instalarMod.ZIP_RE.test(path.basename(r)) ? r : ''; } catch { return ''; } };
const preparaInstalacion = async (ruta, esperada) => {   // el resultado queda en ⚙ Ajustes → Registro
  diag.info('actualizar', `instalar ${path.basename(String(ruta))} (versión ${esperada || '?'}) sobre ${app.getVersion()}`);
  const r = await instalarMod.preparar({ plat: process.platform, arch: process.arch, zip: ruta, esperada: String(esperada || ''), exe: process.execPath, empaquetada: app.isPackaged, temp: app.getPath('temp'), log: (m) => diag.info('actualizar', m) }).catch(err => ({ ok: false, msg: String(err && err.message || err) }));
  if (r.ok) diag.info('actualizar', `preparada: se instalará en ${r.dest}`); else diag.error('actualizar', r.msg);
  return r;
};
// «Instalar» solo acepta la última descarga hecha por el proceso principal (ruta y sha256 guardados en userData, fuera del alcance de la ventana)
// y vuelve a calcular el sha256 antes de prepararla: si el .zip de Descargas se cambió después, no se instala
const ultDescargaF = () => path.join(app.getPath('userData'), 'ultima-descarga.json');
const sha256De = (f) => new Promise((res, rej) => { const h = require('crypto').createHash('sha256'); fs.createReadStream(f).on('error', rej).on('data', d => h.update(d)).on('end', () => res(h.digest('hex'))); });
async function zipDescargado(ruta) {
  const zip = zipPropio(ruta); if (!zip) return { ok: false, msg: 'El fichero no está en Descargas o no es el de este sistema.' };
  let u = null; try { u = JSON.parse(fs.readFileSync(ultDescargaF(), 'utf8')); } catch {}
  if (!u || typeof u.ruta !== 'string' || path.resolve(u.ruta) !== zip || !/^[0-9a-f]{64}$/.test(String(u.sha256))) return { ok: false, msg: 'Ese .zip no es la última versión descargada desde la app: vuelve a descargarla.' };
  let sha = ''; try { sha = await sha256De(zip); } catch { return { ok: false, msg: 'No se pudo leer el .zip descargado: vuelve a descargarlo.' }; }
  if (sha !== u.sha256) { diag.aviso('actualizar', `el .zip ${path.basename(zip)} cambió después de descargarlo: no se instala`); return { ok: false, msg: 'El .zip ha cambiado desde que se descargó: vuelve a descargarlo.' }; }
  return { ok: true, zip };
}
const quitaPendiente = () => { if (pendiente) { instalarMod._quita(pendiente.stage); pendiente = null; } };
ipcMain.handle('act:instalar', async (e, ruta, esperada) => {
  if (!fromWin(e) || instalacionLanzada || instalando) return { ok: false, msg: instalando ? 'Ya se está preparando la instalación.' : 'No permitido' };
  instalando = true;   // evita dos instalaciones si se pulsa dos veces mientras se prepara
  let p; try { const z = await zipDescargado(ruta); if (!z.ok) return z; quitaPendiente(); p = await preparaInstalacion(z.zip, esperada); } finally { instalando = false; } if (!p.ok) return p;
  instalacionLanzada = true; instalarMod.lanzar({ plat: process.platform, script: p.script, nueva: p.nueva, dest: p.dest, stage: p.stage, pid: process.pid, relanzar: true, log: logInst() });
  setTimeout(() => app.quit(), 500); return { ok: true };
});
ipcMain.handle('act:instalar-al-cerrar', async (e, on, ruta, esperada) => {
  if (!fromWin(e)) return { ok: false }; if (instalando || instalacionLanzada) return { ok: false, msg: instalando ? 'Ya se está preparando la instalación.' : 'No permitido' };
  quitaPendiente(); if (!on) return { ok: true, on: false };
  instalando = true;   // misma marca que «Instalar ahora»: no se preparan dos a la vez
  try { const z = await zipDescargado(ruta); if (!z.ok) return z; const p = await preparaInstalacion(z.zip, esperada); if (!p.ok) return p; quitaPendiente(); pendiente = p; return { ok: true, on: true }; }
  finally { instalando = false; }
});
app.on('before-quit', () => { if (pendiente && !instalacionLanzada) { instalacionLanzada = true; try { instalarMod.lanzar({ plat: process.platform, script: pendiente.script, nueva: pendiente.nueva, dest: pendiente.dest, stage: pendiente.stage, pid: process.pid, relanzar: false, log: logInst() }); } catch (err) { logError('instalar', err); } } });
app.whenReady().then(() => { if (!UNICA) return; instalarMod.limpiaRestos(app.getPath('temp')); limpiaTemporales(); });
// Restos de la app: carpetas brain-ics-* de «Añadir a mi calendario» (el calendario del sistema ya importó el .ics) y la caché de texto de PDF/Word
// (userData/textcache), que crecía sin límite: fuera lo de más de 90 días y, si pasa de 300 MB, lo más antiguo
function limpiaTemporales(ahora = Date.now()) {
  const t = app.getPath('temp');
  try { for (const n of fs.readdirSync(t)) { if (!/^brain-ics-[\w]{6}$/.test(n)) continue; const f = path.join(t, n); try { if (ahora - fs.statSync(f).mtimeMs > 60 * 60 * 1000) fs.rmSync(f, { recursive: true, force: true }); } catch {} } } catch {}
  const dir = path.join(app.getPath('userData'), 'textcache'); let l = [];
  try { l = fs.readdirSync(dir).map(n => { const f = path.join(dir, n); try { const st = fs.statSync(f); return st.isFile() ? { f, t: Math.max(st.mtimeMs, st.atimeMs), tam: st.size } : null; } catch { return null; } }).filter(Boolean); } catch { return; }
  let total = 0; l.sort((a, b) => b.t - a.t);
  for (const x of l) { total += x.tam; if (ahora - x.t > 90 * 864e5 || total > 300 * 1024 * 1024) { try { fs.unlinkSync(x.f); } catch {} } }
}
ipcMain.handle('act:cancelar', (e) => { if (fromWin(e) && actCtl) actCtl.abort(); });
ipcMain.handle('act:mostrar', (e, ruta) => { if (fromWin(e) && typeof ruta === 'string' && path.resolve(ruta).startsWith(path.resolve(app.getPath('downloads')) + path.sep)) shell.showItemInFolder(ruta); });
// Guardar/abrir un fichero de texto elegido por el usuario (exportar a Anki, copia de seguridad de los datos de la app). Solo extensiones de texto y hasta 8 MB.
const EXT_TEXTO = { json: 'JSON', txt: 'Texto', csv: 'CSV', tsv: 'TSV', ics: 'Calendario' };
ipcMain.handle('texto:guardar', async (e, d) => {
  if (!fromWin(e) || !d || typeof d.texto !== 'string' || d.texto.length > 8 * 1024 * 1024) return { ok: false, msg: 'No permitido' };
  const ext = String(d.extension || 'txt').toLowerCase(); if (!EXT_TEXTO[ext]) return { ok: false, msg: 'Tipo de fichero no permitido' };
  const nombre = String(d.nombre || 'brain.' + ext).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80);
  try {
    const sel = await dialog.showSaveDialog(win, { title: String(d.titulo || 'Guardar').slice(0, 80), defaultPath: path.join(app.getPath('documents'), nombre), filters: [{ name: EXT_TEXTO[ext], extensions: [ext] }] });
    if (sel.canceled || !sel.filePath) return { ok: false, cancelado: true };
    fs.writeFileSync(sel.filePath, d.texto, 'utf8'); return { ok: true, ruta: sel.filePath };
  } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
ipcMain.handle('texto:abrir', async (e, d) => {
  if (!fromWin(e)) return { ok: false, msg: 'No permitido' }; const ext = String((d && d.extension) || 'json').toLowerCase(); if (!EXT_TEXTO[ext]) return { ok: false, msg: 'Tipo de fichero no permitido' };
  try {
    const sel = await dialog.showOpenDialog(win, { title: String((d && d.titulo) || 'Abrir').slice(0, 80), properties: ['openFile'], filters: [{ name: EXT_TEXTO[ext], extensions: [ext] }] });
    if (sel.canceled || !sel.filePaths[0]) return { ok: false, cancelado: true };
    const st = fs.statSync(sel.filePaths[0]); if (st.size > 8 * 1024 * 1024) return { ok: false, msg: 'El fichero es demasiado grande.' };
    return { ok: true, texto: fs.readFileSync(sel.filePaths[0], 'utf8'), nombre: path.basename(sel.filePaths[0]) };
  } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
ipcMain.handle('ia:cancelar', (e, id) => { if (fromWin(e)) asistenteMod.cancelar(String(id || '')); });
// Notas del curso leídas de Blackboard (solo lectura); sin Blackboard la pantalla usa las del Brain
ipcMain.handle('notas:state', (e) => (!fromWin(e) ? { status: 'no-aplica' } : cur.ingesta.notasEstado ? cur.ingesta.notasEstado() : { status: 'no-aplica' }));
ipcMain.handle('notas:leer', (e) => (fromWin(e) && vault && cur.ingesta.notasLeer ? cur.ingesta.notasLeer(vault) : { ok: false, msg: 'Las notas de Blackboard solo están disponibles con un campus Blackboard' }));
ipcMain.handle('msg:state', (e) => (fromWin(e) ? mensajesMod.state() : null));
ipcMain.handle('msg:check', (e) => (fromWin(e) ? mensajesMod.check({ silencioso: true, onCambio: avisaMensajes }).then(r => { avisaMensajes(); return r; }) : null));   // lectura completa, la pide la pantalla
ipcMain.handle('msg:hilo', (e, courseId, convId, total, forzar) => (fromWin(e) ? mensajesMod.hilo(String(courseId), String(convId), Number(total) || 1, !!forzar).then(r => { avisaMensajes(); return r; }) : { ok: false, msg: 'No permitido' }));
ipcMain.handle('msg:dest', (e, courseId, q) => (fromWin(e) ? mensajesMod.destinatarios(String(courseId), String(q || '')) : { ok: false, msg: 'No permitido' }));
ipcMain.handle('msg:red-cerrar', (e) => { if (fromWin(e)) mensajesMod.redaccionCerrar(); });
ipcMain.handle('msg:enviar', async (e, d) => {   // solo desde la ventana de la app, con lo que el usuario ha confirmado en pantalla
  if (!fromWin(e)) return { ok: false, enviado: false, msg: 'No permitido' };
  const r = await mensajesMod.enviar(d && typeof d === 'object' ? { courseId: String(d.courseId), destinatarios: d.destinatarios, texto: d.texto, copia: !!d.copia } : null);
  if (r.enviado === true || r.enviado === 'desconocido') mensajesMod.check({ silencioso: true, onCambio: avisaMensajes }).then(avisaMensajes);   // se vuelve a leer la lista para ver el mensaje nuevo
  return r;
});
ipcMain.handle('msg:login', (e) => { if (!fromWin(e)) return { ok: false }; diag.info('mensajes', 'pulsado abrir Blackboard desde Mensajes'); const p0 = profile; return mensajesMod.abrir(() => { if (profile === p0) mensajesMod.check({ silencioso: true, onCambio: avisaMensajes }).then(avisaMensajes); }); });
ipcMain.handle('bbi:scan', (e) => (fromWin(e) && vault ? cur.ingesta.escanear(vault, hoyISO()) : { ok: false, msg: 'No permitido' }));
ipcMain.handle('bbi:carpetas', (e, ids) => (fromWin(e) && vault && cur.ingesta.crearCarpetas && Array.isArray(ids) ? cur.ingesta.crearCarpetas(vault, ids.map(String).slice(0, 100)) : { ok: false, msg: 'No permitido' }));
ipcMain.handle('bbi:apply', (e, f, c, d) => (fromWin(e) && vault ? cur.ingesta.aplicar(vault, hoyISO(), Array.isArray(f) ? f : [], Array.isArray(c) ? c : [], Array.isArray(d) ? d : []) : { ok: false, msg: 'No permitido' }));
ipcMain.handle('bbi:cancel', (e) => { if (fromWin(e)) cur.ingesta.cancelar(); });
ipcMain.handle('bb:state', (e) => (fromWin(e) ? cur.avisos.state() : null));
ipcMain.handle('bb:check', (e) => (fromWin(e) ? revisarBB(true).then(s => { diag[s && ['ok', 'vacio'].includes(s.status) ? 'info' : 'aviso']('sesion', `Comprobar sesión: ${s ? s.status + ' · ' + s.msg : 'sin estado'}`); return s; }) : null));   // revisión manual: sin notificación del sistema, el resultado se ve en pantalla
// Un único inicio de sesión (desde Ajustes) vale para Avisos, Mensajes, Notas e Ingestar novedades: comparten la sesión del perfil. Al cerrar la ventana se revisa todo y se avisa a la pantalla.
ipcMain.handle('bb:login', (e) => {
  if (!fromWin(e)) return { ok: false, msg: 'No permitido' };
  let host = ''; try { host = profile && profile.campusUrl ? new URL(profile.campusUrl).host : ''; } catch { host = '(URL no válida)'; }
  diag.info('sesion', `pulsado Iniciar sesión · campus ${profile ? profiles.tipoDe(profile) : '—'} ${host || '(sin URL)'}`);
  try { if (profile && profile.campusUrl && profiles._esPaginaDeLogin(profile.campusUrl)) { diag.aviso('sesion', `la URL del campus del perfil (${host}) es la página de inicio de sesión de la universidad, no el campus`); return { ok: false, msg: `La URL del campus de tu perfil (${host}) es la página de inicio de sesión de la universidad, no el campus. Cámbiala en ✎ Editar perfil por la dirección que ves en el navegador una vez dentro del campus o del aula.` }; } } catch {}
  try {
    const p0 = profile;
    const r = cur.avisos.abrir(() => {
      if (profile !== p0) return;   // la ventana se cerró al cambiar o cerrar el perfil: no se revisa nada con el perfil nuevo
      diag.info('sesion', 'ventana cerrada: se comprueba la sesión');
      revisarBB(true).then(s => { diag[s && s.status === 'ok' ? 'info' : 'aviso']('sesion', `resultado: ${s ? s.status + ' · ' + s.msg : 'sin estado'}`); if (s && s.status === 'ok') ingestaAuto('tras iniciar sesión'); }).catch(err => diag.error('sesion', err));
      mensajesMod.check({ silencioso: true, onCambio: avisaMensajes }).then(avisaMensajes).catch(() => {});
      if (win && !win.isDestroyed()) win.webContents.send('ui:sesion');
    });
    return r || { ok: true };
  } catch (err) { diag.error('sesion', err); return { ok: false, msg: 'No se pudo abrir la ventana de inicio de sesión: ' + (err && err.message || err) }; }
});
ipcMain.handle('bb:seen', (e) => (fromWin(e) ? cur.avisos.marcarVistas() : null));

// ---- Perfiles: inicio de sesión local, alta/edición/baja y selector de carpeta ----
function activar(p) {
  desactivar(); profile = p; profiles.marcarUltimo(p.id);
  const d = profiles.datos(p), asig = () => cursosMod.asignaturas(p.vault);
  cur = campusMod.para(profiles.tipoDe(p));
  cur.avisos.init({ campus: p.campusUrl, icalUrl: p.icalUrl || '', partition: d.partition, stateFile: d.bbState, asignaturas: asig });
  cur.ingesta.init({ campus: p.campusUrl, icalUrl: p.icalUrl || '', partition: d.partition, ingestaFile: d.bbIngesta, notasFile: d.notas });
  asistenteMod.init({ keyFile: d.ia });   // la clave de Gemini es de cada perfil
  mensajesMod.init({ activo: profiles.tipoDe(p) === 'blackboard', campus: p.campusUrl, partition: d.partition, stateFile: d.mensajes, asignaturas: asig });
  cur.ingesta.setProgreso(prog => { if (win && !win.isDestroyed()) win.webContents.send('bbi:progress', prog); });   // progreso de descargas grandes (vídeos)
  setVault(p.vault);
  timers.push(setTimeout(() => { avisarEntregas(); revisarBB(false); }, 20000), setTimeout(() => revisarMensajes(true), 60000), setTimeout(revisarNotas, 120000), setInterval(revisarNotas, 3 * 60 * 60 * 1000), setTimeout(() => ingestaAuto('al abrir'), 5 * 60 * 1000), setInterval(() => ingestaAuto('cada 3 h'), 3 * 60 * 60 * 1000), setInterval(avisarEntregas, 60 * 60 * 1000), setInterval(() => revisarBB(false), 30 * 60 * 1000), setInterval(() => revisarMensajes(false), 30 * 60 * 1000));
  lanzaSync();
  aplicaAtajo(); aplicaTema();
}
// git pull del perfil recién activado; si la ventana aún no ha cargado se llama desde did-finish-load
function lanzaSync() {
  if (!win || win.isDestroyed()) return;
  win.webContents.send('sync:start'); sync().then(r => { if (win && !win.isDestroyed()) { win.webContents.send('sync:done', r); if (r.changed) win.webContents.send('vault:changed'); } });
}
// Ventanas del campus (inicio de sesión y ocultas de avisos, ingesta, notas y mensajes) que usan la sesión de una partición
function cierraVentanasDe(partition) {
  let ses = null; try { ses = session.fromPartition(partition); } catch { return 0; }
  let n = 0;
  for (const w of BrowserWindow.getAllWindows()) {
    if (w === win || w === rapidaWin || w.isDestroyed()) continue;
    let s2 = null; try { s2 = w.webContents.session; } catch {}
    if (s2 && (s2 === ses || (s2.storagePath && s2.storagePath === ses.storagePath))) { try { w.destroy(); n++; } catch {} }
  }
  return n;
}
function desactivar() {
  actToken = '';   // el token de actualizaciones en memoria es del perfil que se cierra
  timers.forEach(t => { clearTimeout(t); clearInterval(t); }); timers = [];
  if (term) { try { term.kill(); } catch {} term = null; }
  if (watcher) { try { watcher.close(); } catch {} watcher = null; }
  const anterior = profile;
  profile = null; vault = null;   // antes de cerrar ventanas: sus avisos de «ventana cerrada» ven que el perfil ya no es el suyo
  if (anterior) {   // corta lo del campus del perfil que se cierra (ingesta en curso, redacción de un mensaje, ventanas de inicio de sesión y ocultas)
    try { if (cur.ingesta.cancelar) cur.ingesta.cancelar(); } catch {}
    try { mensajesMod.redaccionCerrar(); } catch {}
    try { const n = cierraVentanasDe(profiles.datos(anterior).partition); if (n) diag.info('perfil', `cerradas ${n} ventana(s) del campus del perfil anterior`); } catch {}
  }
  if (typeof aplicaAtajo === 'function') { aplicaAtajo(); aplicaTema(); }   // sin perfil activo no hay atajo global ni tema propio
  if (typeof rapidaWin !== 'undefined' && rapidaWin && !rapidaWin.isDestroyed()) rapidaWin.close();
}
const estadoPerfiles = () => ({ profiles: profiles.lista(), current: profile ? profile.id : null, last: profiles.ultimo(), active: profile ? profiles.vistaActiva(profile) : null });   // la dirección iCal solo va en el perfil activo
let colaPin = Promise.resolve();
const enColaPin = (fn) => { const r = colaPin.then(fn, fn); colaPin = r.catch(() => {}); return r; };
const ok = (extra) => ({ ok: true, ...extra }), ko = (e) => ({ ok: false, msg: String(e && e.message || e) });
ipcMain.handle('prof:state', (e) => (fromWin(e) ? estadoPerfiles() : null));
ipcMain.handle('prof:login', async (e, id, pin) => {
  if (!fromWin(e)) return ko('No permitido');
  const p = profiles.buscar(id); if (!p) { diag.aviso('perfil', `entrar: perfil ${id} no encontrado`); return ko('Perfil no encontrado'); }
  diag.info('perfil', `entrar en el perfil ${p.id} (${p.pin ? 'con' : 'sin'} PIN · campus ${profiles.tipoDe(p)})`);
  // Los intentos de PIN van de uno en uno (en cadena): antes, varios a la vez esperaban el mismo freno y se probaban en paralelo
  const pinBien = await enColaPin(async () => {
    if (pinFallos >= 5) { await sleep(Math.min(30000, 2000 * (pinFallos - 4))); }   // freno suave contra probar PIN uno tras otro
    const bien = await profiles.pinOk(p, pin).catch(() => false);
    if (!bien) { pinFallos++; diag.aviso('perfil', `PIN incorrecto (${pinFallos} seguido${pinFallos > 1 ? 's' : ''})`); } else if (p.pin) pinFallos = 0;
    return bien;
  });
  if (!pinBien) return ko('PIN incorrecto');
  if (!profiles.esDir(p.vault)) { diag.aviso('perfil', `la carpeta del perfil no existe: ${p.vault}`); return ko('La carpeta del Brain de este perfil ya no existe: edítala para elegir otra'); }
  try { activar(p); } catch (err) { diag.error('perfil', err); return ko('No se pudo abrir el perfil: ' + (err && err.message || err)); }
  diag.info('perfil', `perfil abierto (${L.esBrain(p.vault) ? 'Brain' : 'carpeta libre'})`); return ok(estadoPerfiles());
});
ipcMain.handle('prof:create', async (e, d) => { if (!fromWin(e)) return ko('No permitido'); try { const p = await profiles.crear(d || {}); return ok({ id: p.id }); } catch (err) { return ko(err); } });
ipcMain.handle('prof:update', async (e, id, d, pinActual) => {
  if (!fromWin(e)) return ko('No permitido');
  try { const p = await enColaPin(() => profiles.editar(id, d || {}, pinActual)); if (profile && profile.id === id) activar(p); return ok(estadoPerfiles()); } catch (err) { return ko(err); }
});
ipcMain.handle('prof:delete', async (e, id, pin) => {
  if (!fromWin(e)) return ko('No permitido');
  try { const p = await enColaPin(() => profiles.borrar(id, pin)); try { session.fromPartition(profiles.datos(p).partition).clearStorageData(); } catch {} if (profile && profile.id === id) desactivar(); return ok(estadoPerfiles()); } catch (err) { return ko(err); }
});
ipcMain.handle('prof:logout', (e) => { if (!fromWin(e)) return; desactivar(); win.webContents.reload(); });
ipcMain.handle('prof:pickFolder', async (e) => {
  if (!fromWin(e)) return null;
  const r = await dialog.showOpenDialog(win, { title: 'Elige la carpeta de tu Brain', properties: ['openDirectory', 'createDirectory'] });
  return r.canceled ? null : { path: r.filePaths[0], tieneBrain: profiles.tieneBrain(r.filePaths[0]) };
});
// Carpeta nueva o sin estructura: se crea 02-Asignaturas/ (lo único que la app necesita). Solo si la carpeta existe; nunca borra nada.
ipcMain.handle('prof:initBrain', (e, p) => { if (!fromWin(e)) return ko('No permitido'); try { if (!profiles.esDir(p)) throw new Error('La carpeta no existe'); fs.mkdirSync(path.join(p, '02-Asignaturas'), { recursive: true }); return ok(); } catch (err) { return ko(err); } });
ipcMain.handle('subjects', (e) => (fromWin(e) && vault ? cursosMod.asignaturas(vault).map(a => ({ ...a, libre: !L.esBrain(vault) })) : []));
ipcMain.handle('subj:add', (e, sigla, nombre) => {
  if (!fromWin(e) || !vault) return ko('No permitido');
  try {
    if (!L.esBrain(vault)) {   // carpeta libre: una asignatura es una subcarpeta
      const nom = String(nombre || sigla || '').trim().replace(/[\/\\:*?"<>|\x00-\x1f]/g, '_').slice(0, 60); if (!nom || /^\.+$/.test(nom)) throw new Error('Indica el nombre de la asignatura');
      const d = path.join(vault, nom); if (fs.existsSync(d)) throw new Error('Esa carpeta ya existe'); fs.mkdirSync(d); return ok();
    }
    const s = String(sigla || '').trim().toLowerCase(), n = String(nombre || '').trim().slice(0, 80);
    if (!/^[a-z0-9_-]{1,12}$/.test(s)) throw new Error('La sigla debe tener entre 1 y 12 letras, números, - o _');
    if (!n) throw new Error('Indica el nombre de la asignatura');
    const dir = path.join(vault, '02-Asignaturas', s); if (fs.existsSync(path.join(dir, s + '.md'))) throw new Error('Esa asignatura ya existe');
    for (const d of ['apuntes', 'entregas', 'recursos']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    const hoy = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(path.join(dir, s + '.md'), `---\ntype: asignatura\nsigla: "${s.toUpperCase()}"\ntitle: "${n.replace(/"/g, "'")}"\ncurso:\nstatus: pendiente\nupdated: ${hoy}\n---\n## Evaluación\n- ${s.toUpperCase()}, criterios y pesos de evaluación: [pendiente]\n\n## Entregas y exámenes\n- ${s.toUpperCase()}, entregas programadas: [pendiente]\n\n## Registro de cambios\n- ${hoy} ficha creada desde la app\n`);
    return ok();
  } catch (err) { return ko(err); }
});

ipcMain.handle('dash:add', (e, d) => {
  if (!win || win.isDestroyed() || e.sender !== win.webContents || !vault) return { ok: false, msg: 'No permitido' };
  try { return { ok: true, ...dashboard.addEntrega(vault, d || {}, hoyISO()) }; } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
// Dashboard nativo: se recalcula en cada petición a partir de los ficheros del Brain (solo lectura)
ipcMain.handle('dash:data', (e) => {
  if (!fromWin(e)) return { error: 'No permitido' };
  if (!vault) return { error: 'Sin carpeta del Brain' };
  try {
    const d = new Date(), hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, r = dashboard.build(vault, hoy);
    if (!r.ultimaActualizacion && !L.esBrain(vault)) {   // carpeta libre: sin campo «updated», vale la fecha de modificación de los apuntes
      let max = 0; for (const a of L.asignaturasDirs(vault)) for (const f of L.archivos(vault, a.sigla)) { try { max = Math.max(max, fs.statSync(f.abs).mtimeMs); } catch {} }
      if (max) r.ultimaActualizacion = new Date(max).toISOString().slice(0, 10);
    }
    return r;
  }
  catch (e) { return { error: String(e.message || e) }; }
});

// ---- Sincronización con GitHub (git pull --ff-only con reintentos; el DNS puede no estar listo al abrir) ----
const IS_MAC = process.platform === 'darwin', IS_WIN = process.platform === 'win32';
// Ruta de git: en macOS el del sistema; en Windows, si no está en el PATH (una app abierta desde el Explorador no siempre lo ve), se prueban las instalaciones habituales
// (Git for Windows, instalación por usuario y el git que incluye GitHub Desktop); si no, `git` a secas
function buscaGit(plat = process.platform, env = process.env, existe = fs.existsSync, lista = (d) => { try { return fs.readdirSync(d); } catch { return []; } }) {
  if (plat === 'darwin') return '/usr/bin/git';
  if (plat !== 'win32') return 'git';
  const pf = env.ProgramFiles || 'C:\\Program Files', pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', la = env.LOCALAPPDATA || '';
  const c = [path.join(pf, 'Git', 'cmd', 'git.exe'), path.join(pf86, 'Git', 'cmd', 'git.exe'), la && path.join(la, 'Programs', 'Git', 'cmd', 'git.exe')];
  if (la) for (const a of lista(path.join(la, 'GitHubDesktop')).filter(n => /^app-/.test(n)).sort().reverse()) c.push(path.join(la, 'GitHubDesktop', a, 'resources', 'app', 'git', 'cmd', 'git.exe'));
  for (const ruta of c) if (ruta && existe(ruta)) return ruta;
  return 'git';
}
const GIT = buscaGit();
// Entorno de git: sin preguntas (ni HTTPS ni SSH: si hiciera falta una contraseña, falla en vez de colgarse), mensajes en inglés
// (los avisos se reconocen por su texto) y sin ventana de consola en Windows
// cwd: la carpeta del Brain capturada al pedir la operación (nunca la global `vault`, que cambia al cambiar de perfil)
const gitOpts = (timeout, cwd) => ({ cwd, timeout, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
  env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', LANGUAGE: 'C', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes -o ConnectTimeout=15' } });
const gitEn = (cwd, args, timeout = 60000) => (!cwd ? Promise.resolve({ err: new Error('sin carpeta'), out: '' }) : new Promise(res => execFile(GIT, args, gitOpts(timeout, cwd),
  (err, so, se) => res({ err, out: ((so || '') + (se || '')).trim() }))));   // sin carpeta no se ejecuta git (con cwd null correría en la carpeta del proceso)
// Cola de operaciones de git: sincronizar, publicar y el LED no corren a la vez (si no, git falla con «index.lock exists»)
let gitCola = Promise.resolve();
const enCola = (fn) => { const p = gitCola.then(fn, fn); gitCola = p.catch(() => {}); return p; };
// Encola con la carpeta del perfil de ese momento; si al llegar su turno el perfil ya es otro, no se toca nada (`cambio` es lo que se devuelve)
const enColaEn = (dir, fn, cambio) => enCola(() => (!dir || vault !== dir ? cambio : fn(dir)));
const CAMBIO_PERFIL = { ok: false, msg: 'Se cambió de perfil antes de empezar: no se ha hecho nada' };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Conectar el móvil (Ajustes): repositorio y rama del Brain para mostrarlos como QR. Solo eso: nunca credenciales ni tokens.
const enlaceMod = require('./enlace');
ipcMain.handle('movil:enlace', async (e) => {
  if (!fromWin(e)) return { ok: false };
  const dir = vault; if (!dir) return { ok: false, msg: 'Abre primero tu Brain.' };
  const r = await gitEn(dir, ['remote', 'get-url', 'origin'], 15000);
  if (r.err) return { ok: false, msg: 'Esta carpeta no tiene un repositorio remoto (origin): sube tu Brain a GitHub para poder abrirlo en el móvil.' };
  const repo = enlaceMod.repoDeRemoto(r.out.split('\n')[0]);
  if (!repo) return { ok: false, msg: 'El repositorio de esta carpeta no está en GitHub; el móvil solo lee repositorios de GitHub.' };
  const b = await gitEn(dir, ['rev-parse', '--abbrev-ref', 'HEAD'], 15000), rama = !b.err && b.out && b.out !== 'HEAD' ? b.out.split('\n')[0] : 'main';
  try { return { ok: true, repo, branch: rama, enlace: enlaceMod.construyeEnlace({ repo, branch: rama }) }; } catch (x) { return { ok: false, msg: String(x.message || x) }; }
});
const syncing = new Map();   // por carpeta: un pull en curso de un perfil no se devuelve como resultado de otro
async function sync() {
  const dir = vault;
  if (!dir) return { ok: false, msg: 'Sin carpeta del Brain' };
  if (!fs.existsSync(path.join(dir, '.git'))) return { ok: true, msg: 'Carpeta local: no usa GitHub' };
  if (syncing.has(dir)) return syncing.get(dir);
  const git = (args, t) => gitEn(dir, args, t);
  const pr = enColaEn(dir, async () => {
    const before = (await git(['rev-parse', 'HEAD'])).out;
    let r;
    for (let i = 0; i < 4; i++) {
      r = await git(['pull', '--ff-only']);
      if (!r.err) break;
      if (!/resolve host|unable to access|Could not read|timed out/i.test(r.out)) break;  // solo reintenta fallos de red
      await sleep(5000);
    }
    if (r.err && /not possible to fast-forward|diverging branches|divergent branches|need to specify how to reconcile/i.test(r.out)) {
      const c = (await git(['rev-list', '--left-right', '--count', 'HEAD...@{u}'])).out.split(/\s+/).map(Number);   // [commits solo en local, commits solo en GitHub]
      const det = c.length === 2 && c.every(Number.isFinite) ? ` (${c[0]} commit(s) tuyos sin subir y ${c[1]} nuevo(s) en GitHub)` : '';
      return { ok: false, conflicto: true, msg: 'Tu copia local y GitHub han cambiado a la vez' + det + ': la app no mezcla por su cuenta para no perder notas. Publica tus apuntes (se reajustan sobre lo de GitHub) o resuélvelo en una terminal con «git pull --rebase».' };
    }
    if (r.err && /would be overwritten|overwritten by merge|unmerged|unresolved conflict|CONFLICT/i.test(r.out)) {
      const f = (r.out.match(/^\s+(\S.*)$/gm) || []).map(x => x.trim()).slice(0, 3).join(', ');
      return { ok: false, conflicto: true, msg: 'Hay cambios sin guardar en tu copia que chocan con los de GitHub' + (f ? ' (' + f + ')' : '') + ': guárdalos con «Publicar apuntes» o descártalos antes de sincronizar. No se ha tocado nada.' };
    }
    if (r.err) {   // si git ni siquiera arranca o se agota el tiempo, `out` viene vacío: se explica con el error del proceso
      const motivo = r.out.split('\n').slice(-2).join(' ').slice(0, 200) ||
        (r.err.killed ? 'git no respondió en 60 s (¿sin conexión o esperando credenciales?)' : r.err.code === 'ENOENT' ? (IS_WIN ? 'no se encuentra git; instala «Git for Windows» (git-scm.com) y vuelve a abrir la app' : IS_MAC ? 'no se encuentra git; ejecuta «xcode-select --install»' : 'no se encuentra git; instálalo con el gestor de paquetes') : String(r.err.message || r.err.code || 'error desconocido').slice(0, 200));
      return { ok: false, msg: 'No se pudo sincronizar: ' + motivo };
    }
    const after = (await git(['rev-parse', 'HEAD'])).out;
    if (before === after) return { ok: true, msg: 'Al día con GitHub' };
    const n = (await git(['rev-list', '--count', `${before}..${after}`])).out;
    return { ok: true, changed: true, msg: `Descargados ${n} commit(s) nuevos de GitHub` };
  }, CAMBIO_PERFIL).finally(() => { syncing.delete(dir); });
  syncing.set(dir, pr);
  return pr;
}
ipcMain.handle('git:sync', async (e) => {
  if (!fromWin(e)) return { ok: false, msg: 'No permitido' };
  const dir = vault, r = await sync(); if (r.changed && vault === dir) envia('vault:changed');
  if (r.conflicto && win && !win.isDestroyed()) dialog.showMessageBox(win, { type: 'warning', title: 'Conflicto con GitHub', message: 'No se pudo sincronizar: hay un conflicto', detail: r.msg, buttons: ['Entendido'] });   // solo al pulsar sincronizar a mano
  return r;
});

// ---- Terminal integrada (shell de login en la carpeta del Brain; desde ella se puede lanzar `claude`) ----
// Solo acepta mensajes de la ventana principal. Es un shell real con tus permisos: equivale a abrir Terminal.app.
const fromWin = (e) => win && !win.isDestroyed() && e.sender === win.webContents && (!e.senderFrame || esPaginaApp(e.senderFrame.url));   // y solo desde la página de la app, nunca desde otro documento
ipcMain.handle('term:start', (e, cols, rows) => {
  if (!fromWin(e)) return { ok: false };
  if (term) return { ok: true, reused: true };
  if (!pty) return { ok: false, msg: 'node-pty no está disponible en esta compilación' };
  const home = app.getPath('home');
  try {
    const arreglo = require('./ptyfix').aseguraHelper();   // en los zips de macOS el ayudante venía sin permiso de ejecución
    if (arreglo.arreglados.length) console.log('terminal: permiso de ejecución dado a', arreglo.arreglados.join(', '));
    arreglo.fallos.forEach(f => console.error('terminal: no se pudo dar permiso a', f.ruta, f.msg));
    term = pty.spawn(IS_WIN ? 'powershell.exe' : (process.env.SHELL || (IS_MAC ? '/bin/zsh' : '/bin/bash')), IS_WIN ? [] : ['-l', '-i'], {
      name: 'xterm-256color', cols: Math.max(20, cols | 0), rows: Math.max(5, rows | 0), cwd: vault || home,
      env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', PATH: IS_WIN ? (process.env.PATH || '') : `${home}/.local/bin:/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || ''}` },
    });
  } catch (err) { return { ok: false, msg: require('./ptyfix').mensajeError(err) }; }
  term.onData(d => { if (win && !win.isDestroyed()) win.webContents.send('term:data', d); });
  term.onExit(() => { term = null; if (win && !win.isDestroyed()) win.webContents.send('term:exit'); });
  return { ok: true, cwd: vault || home };
});
ipcMain.on('term:write', (e, d) => { if (fromWin(e) && term && typeof d === 'string') term.write(d); });
ipcMain.on('term:resize', (e, c, r) => { if (fromWin(e) && term && c > 0 && r > 0) try { term.resize(c | 0, r | 0); } catch {} });
ipcMain.handle('term:kill', (e) => { if (fromWin(e) && term) { term.kill(); term = null; } });
app.on('before-quit', () => { if (term) try { term.kill(); } catch {} });

// ---- Laboratorio: máquinas virtuales con Vagrant (laboratorio.js) ----
// Las carpetas de los laboratorios van en userData/laboratorios (fuera del Brain, de iCloud y de Git). Una operación de vagrant por laboratorio.
// Nada se ejecuta sin que lo pidas: levantar, parar, destruir (con confirmación) y los comandos de los ejercicios.
const labMod = require('./laboratorio');
const labBase = () => path.join(app.getPath('userData'), 'laboratorios');
const labAjustesF = () => path.join(labBase(), 'ajustes.json');
const labLeeAjustes = () => { try { return JSON.parse(fs.readFileSync(labAjustesF(), 'utf8')) || {}; } catch { return {}; } };
// La salida de vagrant se agrupa cada 120 ms (la descarga de una caja escribe el progreso decenas de veces por segundo)
const labBuf = new Map();
const labEmite = (id, txt) => { const b = labBuf.get(id); if (b) { b.t += txt; return; } labBuf.set(id, { t: txt }); setTimeout(() => { const x = labBuf.get(id); labBuf.delete(id); if (x) envia('lab:salida', id, x.t); }, 120); };
const labEj = new labMod.Ejecutor({
  alComando: (e) => envia('lab:cmd', e),
  alSalida: labEmite,
  alSalir: (id, etiqueta, r) => {
    setTimeout(() => envia('lab:fin', id, etiqueta, { ok: r.ok, code: r.code, cancelado: r.cancelado }), 150);
    try { const dir = labMod.carpeta(labBase(), id); if (fs.existsSync(dir)) fs.writeFileSync(path.join(dir, 'ultimo.log'), labEj.registro(id)); } catch {}
    diag.info('laboratorio', `${id}: vagrant ${etiqueta} → ${r.cancelado ? 'cancelado' : r.ok ? 'bien' : 'código ' + r.code}`);
  },
});
let labVag = null;   // { t, ruta, version, plugins, proveedores }
// Lecturas de estado y comprobaciones: también quedan en el historial de comandos (marcadas como «consulta», salvo `visible`)
const labExec = (bin, args, timeout = 30000, cwd, lab = '', visible = false) => new Promise(res => {
  const h = labEj.registra(lab, bin, args, cwd, { consulta: !visible });
  execFile(bin, args, { timeout, cwd, env: labEj.entorno(), windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, so, se) => { const out = String(so || '') + String(se || ''); h.add(labMod.limpiaAnsi(out)); h.fin(err ? (typeof err.code === 'number' ? err.code : -1) : 0); res({ err, out }); });
});
async function labDetecta(forzar) {
  if (!forzar && labVag && Date.now() - labVag.t < 60000) return labVag;
  const ruta = labMod.buscaVagrant(); let version = '', plugins = null;
  if (ruta) {
    const v = await labExec(ruta, ['--version'], 20000); version = (v.out.match(/Vagrant\s+([\d.]+)/) || [])[1] || '';
    const p = await labExec(ruta, ['plugin', 'list', '--no-color'], 30000); if (!p.err) plugins = labMod.pluginsDe(p.out);
  }
  labVag = { t: Date.now(), ruta, version, plugins, proveedores: labMod.detectaProveedores({ plugins }) };
  return labVag;
}
const labProveedor = (v) => labMod.eligeProveedor(labLeeAjustes().proveedor, v.proveedores);
const labImg = require('./lab-imagenes');   // laboratorios de ISO/OVA/ZIP en VirtualBox
// Usuarios propios por máquina: userData/laboratorios/usuarios.json = { <labId>: { <máquina>: { nombre, sudo, clave, clavePriv } } }
const labUsuariosF = () => path.join(labBase(), 'usuarios.json');
const labUsuariosTodos = () => { try { const j = JSON.parse(fs.readFileSync(labUsuariosF(), 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {}; } catch { return {}; } };
const labUsuariosDe = (id) => { const t = labUsuariosTodos()[id], out = {}; if (t && typeof t === 'object') for (const [maq, u] of Object.entries(t)) { const [err, ok] = labMod.limpiaUsuario(u); if (!err && labMod.NOMBRE_RE.test(maq)) out[maq] = ok; } return out; };   // lo que no valida se ignora
const labPrep = (lab, v, extra) => labMod.prepara(labBase(), lab, { arch: labMod.archDe(), proveedor: labProveedor(v), usuarios: labUsuariosDe(lab.id), ...extra });   // el Vagrantfile se genera para el proveedor y la arquitectura de este equipo
const labVBox = (v) => ((v.proveedores || []).find(p => p.id === 'virtualbox') || {}).ruta || '';
ipcMain.handle('lab:estado', async (e, forzar) => {
  if (!fromWin(e)) return { ok: false };
  const v = await labDetecta(!!forzar), aj = labLeeAjustes();
  return { ok: true, vagrant: { ok: !!(v.ruta && v.version), ruta: v.ruta || '', version: v.version }, plugins: v.plugins || [], proveedores: v.proveedores, preferido: aj.proveedor || 'auto', proveedor: labProveedor(v),
    todos: Object.entries(labMod.PROVEEDORES).map(([id, p]) => ({ id, nombre: p.nombre })), arch: labMod.archDe(), plataforma: process.platform, carpeta: labBase() };
});
ipcMain.handle('lab:ajustes', (e, patch) => {
  if (!fromWin(e) || !patch || typeof patch !== 'object') return { ok: false };
  const a = labLeeAjustes(); if (patch.proveedor === 'auto' || labMod.PROVEEDORES[patch.proveedor]) a.proveedor = patch.proveedor;
  try { fs.mkdirSync(labBase(), { recursive: true }); escribeJSON(labAjustesF(), a); } catch (err) { return { ok: false, msg: String(err.message || err) }; }
  return { ok: true, ...a };
});
// Laboratorios del Brain: notas con «type: laboratorio» en recursos/ o laboratorios/ de cada asignatura, o en 03-Proyectos
async function labDelBrain() {
  if (!vault || !L.esBrain(vault)) return [];
  const files = [];
  for (const d of ['02-Asignaturas', '03-Proyectos']) { try { if (fs.existsSync(path.join(vault, d))) walk(path.join(vault, d), d, files); } catch {} }
  const cand = files.filter(f => /\.md$/i.test(f.rel) && (/^02-Asignaturas\/[^/]+\/(recursos|laboratorios)\/[^/]+\.md$/i.test(f.rel) || /^03-Proyectos\//i.test(f.rel))).slice(0, 600);
  const out = await enParalelo(cand, 8, async (f) => {
    const raw = (await leeApunte(f.abs, f.rel, 512 * 1024)) || ''; if (!/type:\s*["']?laboratorio/i.test(raw)) return null;
    const { meta, body } = parseFrontmatter(String(raw).replace(/\r\n?/g, '\n')); if (String(meta.type || '').toLowerCase() !== 'laboratorio') return null;
    return labMod.labDeNota(meta, body, f.rel);
  });
  return out.filter(Boolean);
}
async function labTodos() { return [...labMod.catalogo(labBase()), ...(await labDelBrain())]; }
async function labBusca(id) { if (typeof id !== 'string') return null; return (await labTodos()).find(l => l.id === id) || null; }
const labAprobF = () => path.join(labBase(), 'aprobados.json');
ipcMain.handle('lab:catalogo', async (e) => {
  if (!fromWin(e)) return { ok: false, labs: [] };
  const v = await labDetecta(false), prov = labProveedor(v), arch = labMod.archDe();
  let labs; try { labs = await labTodos(); } catch (err) { return { ok: false, msg: String(err.message || err), labs: [] }; }
  const vb = labVBox(v); let vmsVB = new Set(); if (vb && labs.some(l => l.tipo === 'imagenes')) vmsVB = labImg.vmsDe((await labExec(vb, ['list', 'vms'], 20000)).out);
  return { ok: true, areas: labMod.AREAS, labs: labs.map(l => {
    let dir = ''; try { dir = labMod.carpeta(labBase(), l.id); } catch {}
    const creadas = l.tipo === 'imagenes' ? l.maquinas.filter(m => vmsVB.has(labImg.nombreVM(l.id, m.nombre))).map(m => m.nombre) : (dir ? labMod.maquinasCreadas(dir) : []);
    return { ...l, vagrantfile: undefined, ram: labMod.ramTotal(l), compat: l.origen === 'brain' ? { ok: true, motivos: [], notas: [] } : labMod.compatibilidad(l, { arch, proveedor: prov }), creadas, ocupado: labEj.ocupado(l.id),
      maquinas: l.maquinas.map(m => ({ nombre: m.nombre, box: m.box, imagen: m.imagen ? { fichero: m.imagen.fichero, tam: m.imagen.tam, formato: m.imagen.formato } : undefined, caja: m.imagen ? m.imagen.fichero : ((labMod.BOXES[m.box] || {}).nombre || m.box), ip: m.ip, ips: m.ips, puertos: m.puertos, ram: m.ram, cpus: m.cpus, windows: !!m.windows, gui: !!m.gui, pasos: l.origen !== 'brain' ? m.pasos : undefined, ostype: m.ostype, script: l.origen !== 'brain' ? m.script : undefined })) };
  }) };
});
ipcMain.handle('lab:vagrantfile', async (e, id, restaurar) => {
  if (!fromWin(e)) return { ok: false }; const lab = await labBusca(id); if (!lab) return { ok: false, msg: 'No encuentro ese laboratorio' };
  if (restaurar && labEj.ocupado(id)) return { ok: false, msg: 'Espera a que termine la operación en marcha' };
  if (lab.tipo === 'imagenes') return { ok: false, msg: 'Este laboratorio usa imágenes de VirtualBox, no un Vagrantfile' };
  try { const v = await labDetecta(false), r = labPrep(lab, v, { restaurar: !!restaurar }); return { ok: true, ...r }; } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
// Un Vagrantfile que viene del Brain es código Ruby que se ejecuta en tu equipo: la primera vez (y cada vez que cambie) se pide confirmación
async function labApruebaBrain(lab, vf) {
  if (lab.origen !== 'brain') return true;
  const h = require('crypto').createHash('sha256').update(vf).digest('hex');
  let ap = {}; try { ap = JSON.parse(fs.readFileSync(labAprobF(), 'utf8')) || {}; } catch {}
  if (ap[lab.id] === h) return true;
  const r = await dialog.showMessageBox(win, { type: 'warning', title: 'Laboratorio de tu Brain', message: `¿Ejecutar el Vagrantfile de «${lab.titulo}»?`, detail: `Viene de ${lab.ruta}. Un Vagrantfile es código Ruby que Vagrant ejecuta en tu equipo con tus permisos: revísalo («Ver Vagrantfile») si no lo has escrito tú.\n\n${vf.slice(0, 1200)}${vf.length > 1200 ? '\n…' : ''}`, buttons: ['Cancelar', 'Ejecutar'], defaultId: 0, cancelId: 0 });
  if (r.response !== 1) return false;
  ap[lab.id] = h; try { fs.mkdirSync(labBase(), { recursive: true }); escribeJSON(labAprobF(), ap); } catch {}
  return true;
}
ipcMain.handle('lab:accion', async (e, id, accion, maquina) => {
  if (!fromWin(e)) return { ok: false }; const lab = await labBusca(id); if (!lab) return { ok: false, msg: 'No encuentro ese laboratorio' };
  if (lab.tipo === 'imagenes') return labAccionImagen(lab, accion, maquina);
  let args; try { args = labMod.argsAccion(accion, maquina || ''); } catch (err) { return { ok: false, msg: String(err.message || err) }; }
  if (maquina && !lab.maquinas.some(m => m.nombre === maquina)) return { ok: false, msg: 'Esa máquina no es de este laboratorio' };
  const v = await labDetecta(false); if (!v.ruta) return { ok: false, msg: 'No encuentro Vagrant en este equipo' };
  if (labEj.ocupado(id)) return { ok: false, msg: 'Ya hay una operación en marcha en este laboratorio' };
  let prep; try { prep = labPrep(lab, v); } catch (err) { return { ok: false, msg: String(err.message || err) }; }
  if (accion === 'destroy') {
    const r = await dialog.showMessageBox(win, { type: 'warning', title: 'Destruir máquinas', message: `¿Destruir ${maquina ? 'la máquina «' + maquina + '»' : 'todas las máquinas'} de «${lab.titulo}»?`, detail: 'Se borran sus discos y todo lo que hayas hecho dentro. La próxima vez se crean de cero (la caja descargada se conserva).', buttons: ['Cancelar', 'Destruir'], defaultId: 0, cancelId: 0 });
    if (r.response !== 1) return { ok: false, cancelado: true };
  }
  if (['up', 'reload', 'provision', 'resume', 'usuario'].includes(accion) && !(await labApruebaBrain(lab, prep.vagrantfile))) return { ok: false, cancelado: true };
  if (accion === 'up') args.push('--provider', labProveedor(v));
  labEj.lanza(id, v.ruta, prep.dir, args, { etiqueta: accion });
  return { ok: true, editado: prep.editado };
});
ipcMain.handle('lab:comando', async (e, id, maquina, comando) => {
  if (!fromWin(e)) return { ok: false }; const lab = await labBusca(id); if (!lab) return { ok: false, msg: 'No encuentro ese laboratorio' };
  if (lab.tipo === 'imagenes') return { ok: false, msg: 'Estas máquinas no tienen consola de Vagrant: se manejan en su ventana de VirtualBox' };
  const m = lab.maquinas.find(x => x.nombre === maquina); if (!m) return { ok: false, msg: 'Esa máquina no es de este laboratorio' };
  let args; try { args = labMod.argsComando(maquina, comando, m.windows); } catch (err) { return { ok: false, msg: String(err.message || err) }; }
  const v = await labDetecta(false); if (!v.ruta) return { ok: false, msg: 'No encuentro Vagrant en este equipo' };
  if (labEj.ocupado(id)) return { ok: false, msg: 'Ya hay una operación en marcha en este laboratorio' };
  let prep; try { prep = labPrep(lab, v); } catch (err) { return { ok: false, msg: String(err.message || err) }; }
  labEj.lanza(id, v.ruta, prep.dir, args, { etiqueta: 'comando' });
  return { ok: true };
});
ipcMain.handle('lab:maquinas', async (e, id) => {
  if (!fromWin(e)) return { ok: false }; const lab = await labBusca(id); if (!lab) return { ok: false, msg: 'No encuentro ese laboratorio' };
  let dir; try { dir = labMod.carpeta(labBase(), id); } catch { return { ok: false }; }
  const todas = Object.fromEntries(lab.maquinas.map(m => [m.nombre, 'not_created']));
  if (lab.tipo === 'imagenes') {
    const v0 = await labDetecta(false), vb = labVBox(v0); if (!vb) return { ok: false, msg: 'No encuentro VirtualBox en este equipo', estados: todas };
    const vms = labImg.vmsDe((await labExec(vb, ['list', 'vms'], 20000)).out), estados = {}, descargados = {};
    for (const m of lab.maquinas) {
      const n = labImg.nombreVM(id, m.nombre); descargados[m.nombre] = fs.existsSync(m.imagen.local || path.join(labImg.dirImagenes(dir), m.imagen.fichero));
      if (!vms.has(n)) { estados[m.nombre] = 'not_created'; continue; }
      const st = labImg.estadoDe((await labExec(vb, ['showvminfo', n, '--machinereadable'], 20000, undefined, id)).out); estados[m.nombre] = labImg.ESTADO_IMG[st] || st || 'unknown';
    }
    return { ok: true, estados, descargados };
  }
  if (!labMod.maquinasCreadas(dir).length) return { ok: true, estados: todas };
  const v = await labDetecta(false); if (!v.ruta) return { ok: false, msg: 'No encuentro Vagrant en este equipo', estados: todas };
  const r = await labExec(v.ruta, ['status', '--machine-readable'], 60000, dir, id);
  const est = labMod.parseStatus(r.out); return { ok: !r.err || Object.keys(est).length > 0, estados: { ...todas, ...est }, msg: r.err ? labMod.limpiaAnsi(r.out).trim().split('\n').slice(-3).join(' ') : '' };
});
// Máquinas de imagen (ISO/OVA/ZIP) en VirtualBox: crear (descarga + importación), iniciar, parar, apagar de golpe y destruir
async function labAccionImagen(lab, accion, maquina) {
  const v = await labDetecta(false), vb = labVBox(v);
  if (!labImg.ACCIONES_IMG[accion]) return { ok: false, msg: 'Acción no permitida' };
  const m = lab.maquinas.find(x => x.nombre === maquina); if (!m) return { ok: false, msg: 'Elige una máquina de este laboratorio' };
  if (!vb) return { ok: false, msg: 'Estas máquinas necesitan VirtualBox y no lo encuentro en este equipo' };
  if (labEj.ocupado(lab.id)) return { ok: false, msg: 'Ya hay una operación en marcha en este laboratorio' };
  if (accion === 'crear' && (m.arch || 'amd64') !== labMod.archDe()) return { ok: false, msg: m.arch === 'arm64' ? 'Esta imagen es para procesadores ARM y este equipo es Intel/AMD' : 'Esta imagen es para procesadores Intel/AMD: VirtualBox no la arranca en un Mac con chip M. Elige una imagen ARM64.' };
  let dirLab; try { dirLab = labMod.carpeta(labBase(), lab.id); fs.mkdirSync(dirLab, { recursive: true }); } catch (err) { return { ok: false, msg: String(err.message || err) }; }
  if (accion === 'destruir') {
    const r = await dialog.showMessageBox(win, { type: 'warning', title: 'Destruir máquina', message: `¿Destruir la máquina «${m.nombre}» de «${lab.titulo}»?`, detail: 'Se borra la máquina de VirtualBox con su disco. El fichero descargado se conserva para crearla otra vez sin volver a bajarlo.', buttons: ['Cancelar', 'Destruir'], defaultId: 0, cancelId: 0 });
    if (r.response !== 1) return { ok: false, cancelado: true };
  }
  const nombre = labImg.nombreVM(lab.id, m.nombre);
  labEj.corre(lab.id, accion === 'crear' ? 'crear' : accion, async (ctx) => {
    if (accion === 'crear') {
      const vms = labImg.vmsDe((await labExec(vb, ['list', 'vms'], 20000)).out);
      const ok = await labImg.crearMaquina(ctx, { vbox: vb, dirLab, labId: lab.id, maquina: m, existentes: vms }); return { code: ok ? 0 : 1 };
    }
    for (const args of labImg.ordenControl(accion, nombre)) { const r = await ctx.ejecuta(vb, args, dirLab); if (r.err || r.code !== 0) return { code: r.code || 1 }; }
    return { code: 0 };
  });
  return { ok: true };
}
// Subir un fichero del equipo a una máquina (vagrant upload): enunciados, APK, instaladores o scripts del profesor
ipcMain.handle('lab:subir', async (e, id, maquina) => {
  if (!fromWin(e)) return { ok: false }; const lab = await labBusca(id); if (!lab || lab.tipo === 'imagenes') return { ok: false, msg: 'Este laboratorio no admite subir ficheros' };
  const m = lab.maquinas.find(x => x.nombre === maquina); if (!m) return { ok: false, msg: 'Elige una máquina de este laboratorio' };
  const v = await labDetecta(false); if (!v.ruta) return { ok: false, msg: 'No encuentro Vagrant en este equipo' };
  if (labEj.ocupado(id)) return { ok: false, msg: 'Ya hay una operación en marcha en este laboratorio' };
  const r = await dialog.showOpenDialog(win, { title: `Subir a la máquina «${maquina}»`, properties: ['openFile'] }); if (r.canceled || !r.filePaths[0]) return { ok: false, cancelado: true };
  const origen = r.filePaths[0], nombre = path.basename(origen).replace(/[^\w.\- ()]/g, '_').slice(0, 120) || 'fichero';
  const destino = m.windows ? `C:\\Users\\vagrant\\Desktop\\${nombre}` : `/home/vagrant/${nombre}`;
  let prep; try { prep = labPrep(lab, v); } catch (err) { return { ok: false, msg: String(err.message || err) }; }
  labEj.lanza(id, v.ruta, prep.dir, ['upload', origen, destino, maquina], { etiqueta: 'subir' });
  return { ok: true, destino };
});
// ---- Guardados (instantáneas) por máquina ----
async function labSnapCtx(id, maquina) {
  const lab = await labBusca(id); if (!lab) return { error: 'No encuentro ese laboratorio' };
  const m = lab.maquinas.find(x => x.nombre === maquina); if (!m) return { error: 'Elige una máquina de este laboratorio' };
  const v = await labDetecta(false), img = lab.tipo === 'imagenes';
  if (img) { const vb = labVBox(v); if (!vb) return { error: 'No encuentro VirtualBox en este equipo' }; return { lab, m, v, img, vb, dir: labMod.carpeta(labBase(), id), vm: labImg.nombreVM(id, maquina) }; }
  if (!v.ruta) return { error: 'No encuentro Vagrant en este equipo' };
  let prep; try { prep = labPrep(lab, v); } catch (err) { return { error: String(err.message || err) }; }
  return { lab, m, v, img, dir: prep.dir };
}
ipcMain.handle('lab:snapshots', async (e, id, maquina) => {
  if (!fromWin(e)) return { ok: false }; const c = await labSnapCtx(id, maquina); if (c.error) return { ok: false, msg: c.error };
  if (c.img) { const r = await labExec(c.vb, labImg.ordenSnapshot('list', c.vm), 30000, c.dir, id, true); return { ok: true, lista: r.err ? [] : labImg.snapshotsDe(r.out) }; }
  if (!labMod.maquinasCreadas(c.dir).includes(maquina)) return { ok: true, lista: [], sinCrear: true };
  let args; try { args = labMod.argsSnapshot('list', maquina); } catch (err) { return { ok: false, msg: String(err.message || err) }; }
  const r = await labExec(c.v.ruta, [...args, '--no-color'], 60000, c.dir, id, true);
  return { ok: true, lista: labMod.parseSnapshots(r.out), msg: r.err && !labMod.parseSnapshots(r.out).length && !/no snapshots/i.test(r.out) ? labMod.limpiaAnsi(r.out).trim().split('\n').slice(-2).join(' ') : '' };
});
ipcMain.handle('lab:snapshot', async (e, id, op, maquina, nombre) => {
  if (!fromWin(e)) return { ok: false }; const c = await labSnapCtx(id, maquina); if (c.error) return { ok: false, msg: c.error };
  if (!['save', 'restore', 'delete'].includes(op)) return { ok: false, msg: 'Acción no permitida' };
  if (!labMod.SNAP_RE.test(String(nombre || ''))) return { ok: false, msg: 'El nombre del guardado solo puede llevar letras, números, punto, guion y guion bajo (máx. 40)' };
  if (labEj.ocupado(id)) return { ok: false, msg: 'Ya hay una operación en marcha en este laboratorio' };
  if (c.img) {
    const estado = labImg.estadoDe((await labExec(c.vb, ['showvminfo', c.vm, '--machinereadable'], 20000, undefined, id)).out);
    if (!estado) return { ok: false, msg: 'La máquina aún no está creada' };
    if (op === 'restore' && (estado === 'running' || estado === 'paused')) return { ok: false, msg: 'Apaga la máquina antes de restaurar un guardado' };
  } else if (!labMod.maquinasCreadas(c.dir).includes(maquina)) return { ok: false, msg: 'La máquina aún no está creada: arráncala primero' };
  if (op !== 'save') {
    const r = await dialog.showMessageBox(win, { type: 'warning', title: op === 'restore' ? 'Restaurar guardado' : 'Borrar guardado', message: op === 'restore' ? `¿Restaurar «${nombre}» en la máquina «${maquina}»?` : `¿Borrar el guardado «${nombre}» de «${maquina}»?`,
      detail: op === 'restore' ? 'La máquina vuelve al estado de ese guardado: se pierde todo lo que hayas hecho en ella desde entonces.' : 'No se puede deshacer.', buttons: ['Cancelar', op === 'restore' ? 'Restaurar' : 'Borrar'], defaultId: 0, cancelId: 0 });
    if (r.response !== 1) return { ok: false, cancelado: true };
  }
  if (c.img) { labEj.corre(id, 'snapshot', async (ctx) => { const r = await ctx.ejecuta(c.vb, labImg.ordenSnapshot(op, c.vm, nombre), c.dir); return { code: r.err ? 1 : r.code }; }); return { ok: true }; }
  let args; try { args = labMod.argsSnapshot(op, maquina, nombre); } catch (err) { return { ok: false, msg: String(err.message || err) }; }
  labEj.lanza(id, c.v.ruta, c.dir, args, { etiqueta: 'snapshot' });
  return { ok: true };
});
// Historial de comandos (vagrant y VBoxManage) para la ventana «Comandos»
ipcMain.handle('lab:historial', (e, id) => (fromWin(e) ? { ok: true, lista: labEj.historia(typeof id === 'string' ? id : '') } : { ok: false, lista: [] }));
ipcMain.handle('lab:cancelar', (e, id) => (fromWin(e) ? { ok: labEj.cancela(id) } : { ok: false }));
ipcMain.handle('lab:registro', (e, id) => (fromWin(e) ? { ok: true, texto: labEj.registro(id), ocupado: labEj.ocupado(id) } : { ok: false }));
ipcMain.handle('lab:carpeta', async (e, id) => {
  if (!fromWin(e)) return { ok: false };
  if (!id) { fs.mkdirSync(labBase(), { recursive: true }); const err = await shell.openPath(labBase()); return err ? { ok: false, msg: err } : { ok: true }; }
  const lab = await labBusca(id); if (!lab) return { ok: false, msg: 'No encuentro ese laboratorio' };
  try { const v = await labDetecta(false), { dir } = labPrep(lab, v); const err = await shell.openPath(dir); return err ? { ok: false, msg: err } : { ok: true }; } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
// Línea para la terminal integrada: entra en la carpeta y abre `vagrant ssh <máquina>` (o `vagrant rdp` en Windows; sin máquina, `vagrant status`)
ipcMain.handle('lab:terminal', async (e, id, maquina) => {
  if (!fromWin(e)) return { ok: false }; const lab = await labBusca(id); if (!lab) return { ok: false, msg: 'No encuentro ese laboratorio' };
  if (lab.tipo === 'imagenes') return { ok: false, msg: 'Estas máquinas se manejan en su ventana de VirtualBox' };
  const m = maquina ? lab.maquinas.find(x => x.nombre === maquina) : null; if (maquina && !m) return { ok: false, msg: 'Esa máquina no es de este laboratorio' };
  try { const v = await labDetecta(false), { dir } = labPrep(lab, v); return { ok: true, linea: labMod.comandoTerminal(dir, v.ruta || 'vagrant', maquina || '', process.platform, !!(m && m.windows)) }; } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
// ---- Consola en pestañas: SSH (varias sesiones a la vez) y pantalla de VirtualBox ----
// Cada pestaña SSH es su propio `vagrant ssh <máquina>` en un pty (no el shell del panel de abajo). La pantalla usa las capturas y el teclado de VBoxManage.
const labCons = require('./lab-consola');
const labSes = new labCons.Sesiones({ pty, alDato: (sid, d) => envia('lab:consolaDato', sid, d), alSalir: (sid, code) => envia('lab:consolaFin', sid, code) });
app.on('before-quit', () => { try { labSes.cierraTodas(); } catch {} });
ipcMain.handle('lab:consolaSsh', async (e, id, maquina, cols, rows) => {
  if (!fromWin(e)) return { ok: false }; const lab = await labBusca(id); if (!lab) return { ok: false, msg: 'No encuentro ese laboratorio' };
  if (lab.tipo === 'imagenes') return { ok: false, msg: 'Estas máquinas no tienen SSH: usa la pestaña «Pantalla»' };
  const m = lab.maquinas.find(x => x.nombre === maquina); if (!m) return { ok: false, msg: 'Esa máquina no es de este laboratorio' };
  if (m.windows) return { ok: false, msg: 'Las máquinas Windows no usan SSH: usa «Pantalla» o «Escritorio remoto»' };
  try {
    const v = await labDetecta(false); if (!v.ruta) return { ok: false, msg: 'No encuentro Vagrant en este equipo' };
    const { dir } = labPrep(lab, v);
    if (!labMod.maquinasCreadas(dir).includes(maquina)) return { ok: false, msg: 'La máquina aún no está creada: arráncala primero' };
    let o = labCons.ordenSsh(dir, v.ruta, maquina);
    const usu = labUsuariosDe(id)[maquina];
    if (usu) {   // entra con el usuario propio de esa máquina (no «vagrant»): hace falta su clave privada
      if (usu.clavePriv && !fs.existsSync(usu.clavePriv)) return { ok: false, msg: `No encuentro la clave privada de «${usu.nombre}»: ${usu.clavePriv}` };
      const cfg = await new Promise(res => execFile(v.ruta, ['ssh-config', maquina], { cwd: dir, timeout: 20000, env: labEj.entorno(), windowsHide: true }, (err, so) => res(err ? null : labCons.parseSshConfig(so))));
      if (!cfg) return { ok: false, msg: 'No pude leer la dirección SSH de la máquina (¿está encendida?)' };
      const c = labCons.ordenSshUsuario({ ...cfg, usuario: usu.nombre, clavePriv: usu.clavePriv, ssh: IS_WIN ? 'ssh.exe' : 'ssh' });
      o = { ...c, cwd: dir };
    }
    try { const a = require('./ptyfix').aseguraHelper(); a.fallos.forEach(f => console.error('consola: no se pudo dar permiso a', f.ruta, f.msg)); } catch {}
    const sid = labSes.abre({ ...o, env: { ...labEj.entorno(), TERM: 'xterm-256color', COLORTERM: 'truecolor' }, cols, rows });
    diag.info('laboratorio', `${id}: consola SSH abierta en ${maquina}`);
    return { ok: true, sid };
  } catch (err) { return { ok: false, msg: String(err.message || err) }; }
});
ipcMain.on('lab:consolaWrite', (e, sid, d) => { if (fromWin(e) && typeof sid === 'string') labSes.escribe(sid, d); });
ipcMain.on('lab:consolaResize', (e, sid, c, r) => { if (fromWin(e) && typeof sid === 'string') labSes.redimensiona(sid, c | 0, r | 0); });
ipcMain.handle('lab:consolaCierra', (e, sid) => ({ ok: fromWin(e) && typeof sid === 'string' ? labSes.cierra(sid) : false }));
// Máquina de VirtualBox de una máquina del laboratorio (Vagrant o imagen). Solo VirtualBox: es el único que tiene capturas y teclado por línea de órdenes
async function labPantallaCtx(e, id, maquina) {
  if (!fromWin(e)) return { error: 'No permitido' };
  const lab = await labBusca(id); if (!lab) return { error: 'No encuentro ese laboratorio' };
  const m = lab.maquinas.find(x => x.nombre === maquina); if (!m) return { error: 'Esa máquina no es de este laboratorio' };
  const v = await labDetecta(false), vb = labVBox(v); if (!vb) return { error: 'La pantalla en la app necesita VirtualBox y no lo encuentro' };
  if (lab.tipo !== 'imagenes' && labProveedor(v) !== 'virtualbox') return { error: 'La pantalla en la app solo funciona con VirtualBox' };
  return { lab, m, vb, vm: labCons.nombreVM(lab.id, m.nombre), env: labEj.entorno() };
}
const vbRun = (vb, args, env, timeout = 10000) => new Promise(res => execFile(vb, args, { timeout, env, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, so, se) => res({ err, out: String(so || '') + String(se || '') })));
const labPantallaOcupada = new Set();
ipcMain.handle('lab:pantalla', async (e, id, maquina) => {
  const c = await labPantallaCtx(e, id, maquina); if (c.error) return { ok: false, msg: c.error };
  if (labPantallaOcupada.has(c.vm)) return { ok: true, repetida: true };   // una captura a la vez por máquina
  labPantallaOcupada.add(c.vm);
  const tmp = path.join(app.getPath('temp'), `brain-pantalla-${process.pid}-${require('crypto').randomBytes(4).toString('hex')}.png`);
  try {
    const r = await vbRun(c.vb, labCons.ordenCaptura(c.vm, tmp), c.env);
    if (r.err) {
      const estado = labCons.estadoVM((await vbRun(c.vb, ['showvminfo', c.vm, '--machinereadable'], c.env, 8000)).out);
      return { ok: false, estado, msg: !estado ? 'La máquina aún no está creada en VirtualBox' : estado === 'running' ? 'No pude capturar la pantalla: ' + labMod.limpiaAnsi(r.out).trim().split('\n').pop() : 'La máquina no está encendida' };
    }
    const png = fs.readFileSync(tmp); return { ok: true, png: 'data:image/png;base64,' + png.toString('base64') };
  } catch (err) { return { ok: false, msg: String(err.message || err) }; }
  finally { labPantallaOcupada.delete(c.vm); try { fs.unlinkSync(tmp); } catch {} }
});
ipcMain.handle('lab:pantallaTecla', async (e, id, maquina, ev) => {
  const c = await labPantallaCtx(e, id, maquina); if (c.error) return { ok: false, msg: c.error };
  const ords = labCons.ordenesTecla(c.vm, ev && typeof ev === 'object' ? { key: String(ev.key || '').slice(0, 20), code: String(ev.code || '').slice(0, 20), ctrl: !!ev.ctrl, alt: !!ev.alt, shift: !!ev.shift, meta: !!ev.meta } : null);
  for (const a of ords) { const r = await vbRun(c.vb, a, c.env, 8000); if (r.err) return { ok: false, msg: 'No pude enviar la tecla' }; }
  return { ok: true, enviadas: ords.length };
});
ipcMain.handle('lab:pantallaCad', async (e, id, maquina) => {
  const c = await labPantallaCtx(e, id, maquina); if (c.error) return { ok: false, msg: c.error };
  const r = await vbRun(c.vb, labCons.ordenCtrlAltSupr(c.vm), c.env, 8000); return { ok: !r.err, msg: r.err ? 'No pude enviar Ctrl+Alt+Supr' : '' };
});
// Enciende la máquina SIN ventana de VirtualBox (la ves en la pestaña). Si ya está encendida no hace nada.
ipcMain.handle('lab:pantallaInicia', async (e, id, maquina) => {
  const c = await labPantallaCtx(e, id, maquina); if (c.error) return { ok: false, msg: c.error };
  const estado = labCons.estadoVM((await vbRun(c.vb, ['showvminfo', c.vm, '--machinereadable'], c.env, 8000)).out);
  if (!estado) return { ok: false, msg: 'La máquina aún no está creada: créala o arráncala desde su laboratorio' };
  if (estado === 'running') return { ok: true, yaEncendida: true };
  if (!['poweroff', 'aborted', 'saved'].includes(estado)) return { ok: false, msg: `La máquina está en estado «${estado}»` };
  const r = await vbRun(c.vb, labCons.ordenIniciarSinVentana(c.vm), c.env, 60000);
  diag.info('laboratorio', `${id}: ${maquina} encendida sin ventana → ${r.err ? 'error' : 'bien'}`);
  return r.err ? { ok: false, msg: 'No se pudo encender: ' + labMod.limpiaAnsi(r.out).trim().split('\n').pop() } : { ok: true };
});
// Elegir una ISO, OVA/OVF o ZIP del propio equipo para una máquina de un laboratorio de imágenes (solo se guarda la ruta: no se copia ni se sube)
ipcMain.handle('lab:elegirImagen', async (e) => {
  if (!fromWin(e)) return { ok: false };
  const r = await dialog.showOpenDialog(win, { title: 'Elige la imagen de la máquina (ISO, OVA, OVF o ZIP)', properties: ['openFile'], filters: [{ name: 'Imágenes de máquina', extensions: ['iso', 'ova', 'ovf', 'zip'] }] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, cancelado: true };
  const f = r.filePaths[0]; let tam = 0; try { tam = fs.statSync(f).size; } catch { return { ok: false, msg: 'No se pudo leer el fichero' }; }
  const nombre = path.basename(f), base = nombre.toLowerCase();
  // pistas del nombre para rellenar el formulario (el alumno puede cambiarlas)
  const arch = /arm64|aarch64/.test(base) ? 'arm64' : 'amd64';
  const ostype = /kali|debian/.test(base) ? (arch === 'arm64' ? (/kali/.test(base) ? 'Debian_arm64' : 'Debian_arm64') : 'Debian_64') : /ubuntu/.test(base) ? (arch === 'arm64' ? 'Ubuntu_arm64' : 'Ubuntu_64') : /win/.test(base) ? (arch === 'arm64' ? 'Windows11_arm64' : 'Windows11_64') : (arch === 'arm64' ? 'Other_arm64' : 'Linux_64');
  return { ok: true, ruta: f, nombre, tam, arch, ostype };
});
// ---- Usuario propio por máquina (se crea al arrancar con un paso idempotente del Vagrantfile) ----
ipcMain.handle('lab:usuarioLee', (e, id) => (fromWin(e) && typeof id === 'string' && /^[a-z0-9][a-z0-9-]{1,59}$/.test(id) ? { ok: true, usuarios: Object.fromEntries(Object.entries(labUsuariosDe(id)).map(([m, u]) => [m, { nombre: u.nombre, sudo: u.sudo, clave: u.clave, clavePriv: u.clavePriv }])) } : { ok: false, usuarios: {} }));
ipcMain.handle('lab:usuarioGuarda', async (e, id, maquina, u) => {
  if (!fromWin(e)) return { ok: false }; const lab = await labBusca(id); if (!lab || lab.tipo === 'imagenes') return { ok: false, msg: 'Este laboratorio no admite usuarios propios' };
  const m = lab.maquinas.find(x => x.nombre === maquina); if (!m) return { ok: false, msg: 'Esa máquina no es de este laboratorio' };
  if (m.windows) return { ok: false, msg: 'Las máquinas Windows aún no admiten usuario propio' };
  const todos = labUsuariosTodos(); const mio = { ...(todos[id] && typeof todos[id] === 'object' ? todos[id] : {}) };
  if (u == null) delete mio[maquina];
  else { const [err, ok] = labMod.limpiaUsuario(u); if (err) return { ok: false, msg: err }; mio[maquina] = ok; }
  if (Object.keys(mio).length) todos[id] = mio; else delete todos[id];
  try { fs.mkdirSync(labBase(), { recursive: true }); const f = labUsuariosF(), tmp = f + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(todos, null, 1), { mode: 0o600 }); fs.renameSync(tmp, f); }
  catch (err) { return { ok: false, msg: 'No se pudo guardar: ' + String(err.message || err) }; }
  try { const v = await labDetecta(false); labPrep(lab, v); } catch {}   // regenera el Vagrantfile (si no lo has editado a mano)
  diag.info('laboratorio', `${id}: ${u == null ? 'usuario quitado' : 'usuario «' + mio[maquina].nombre + '» guardado'} en ${maquina}`);
  return { ok: true, usuario: u == null ? null : mio[maquina] };
});
// Clave pública del equipo (la primera que haya en ~/.ssh) con la ruta de su clave privada
function labMiClave() {
  const dir = path.join(app.getPath('home'), '.ssh');
  for (const n of ['id_ed25519', 'id_ecdsa', 'id_rsa']) {
    try { const pub = fs.readFileSync(path.join(dir, n + '.pub'), 'utf8').trim(); const [err] = labMod.limpiaUsuario({ nombre: 'x', clave: pub }); if (!err && fs.existsSync(path.join(dir, n))) return { ok: true, clave: pub, clavePriv: path.join(dir, n), fichero: n + '.pub' }; } catch {}
  }
  return { ok: false, msg: 'No hay clave SSH en ~/.ssh. Créala en una terminal con: ssh-keygen -t ed25519' };
}
ipcMain.handle('lab:usuarioMiClave', (e) => (fromWin(e) ? labMiClave() : { ok: false }));
ipcMain.handle('lab:usuarioElige', async (e) => {
  if (!fromWin(e)) return { ok: false };
  const r = await dialog.showOpenDialog(win, { title: 'Elige tu clave PÚBLICA (.pub)', defaultPath: path.join(app.getPath('home'), '.ssh'), properties: ['openFile'], filters: [{ name: 'Clave pública', extensions: ['pub'] }, { name: 'Todos', extensions: ['*'] }] });
  if (r.canceled || !r.filePaths[0]) return { ok: false, cancelado: true };
  const f = r.filePaths[0]; let txt = ''; try { if (fs.statSync(f).size > 20000) return { ok: false, msg: 'Ese fichero es demasiado grande para ser una clave pública' }; txt = fs.readFileSync(f, 'utf8').trim(); } catch { return { ok: false, msg: 'No se pudo leer el fichero' }; }
  const [err] = labMod.limpiaUsuario({ nombre: 'x', clave: txt }); if (err) return { ok: false, msg: err };
  const priv = f.replace(/\.pub$/, ''); return { ok: true, clave: txt.replace(/\s+/g, ' '), clavePriv: priv !== f && fs.existsSync(priv) ? priv : '', fichero: path.basename(f) };
});
// Laboratorios propios: se guardan validados en propios.json; al cambiarlos se regenera su Vagrantfile (salvo que lo hayas editado a mano)
ipcMain.handle('lab:guardarPropio', (e, def) => {
  if (!fromWin(e) || !def || typeof def !== 'object') return { ok: false };
  const propios = labMod.leePropios(labBase()); let id = String(def.id || '');
  const existe = propios.findIndex(p => p.id === id);
  if (existe < 0) { const b = 'mio-' + (labMod.slug(def.titulo) || 'lab'); id = b; let n = 2; const usados = new Set([...labMod.LABS.map(l => l.id), ...propios.map(p => p.id)]); while (usados.has(id)) id = `${b}-${n++}`; }
  if (existe >= 0 && labEj.ocupado(id)) return { ok: false, msg: 'Espera a que termine la operación en marcha' };
  const [err, lab] = labMod.limpiaLab({ ...def, id }, 'propio'); if (err) return { ok: false, msg: err };
  try { labMod.vagrantfile(lab); } catch (er) { return { ok: false, msg: String(er.message || er) }; }
  const guardar = { id: lab.id, tipo: lab.tipo, sigla: lab.sigla, titulo: lab.titulo, descripcion: lab.descripcion, maquinas: lab.maquinas, ejercicios: lab.ejercicios };
  if (existe >= 0) propios[existe] = guardar; else propios.push(guardar);
  try { fs.mkdirSync(labBase(), { recursive: true }); escribeJSON(path.join(labBase(), 'propios.json'), propios); } catch (er) { return { ok: false, msg: String(er.message || er) }; }
  diag.info('laboratorio', `${existe >= 0 ? 'cambiado' : 'creado'} el laboratorio propio ${lab.id}`);
  return { ok: true, id: lab.id };
});
ipcMain.handle('lab:borrarPropio', async (e, id) => {
  if (!fromWin(e)) return { ok: false }; const propios = labMod.leePropios(labBase()), i = propios.findIndex(p => p.id === id); if (i < 0) return { ok: false, msg: 'Solo se pueden borrar los laboratorios propios' };
  if (labEj.ocupado(id)) return { ok: false, msg: 'Espera a que termine la operación en marcha' };
  let dir; try { dir = labMod.carpeta(labBase(), id); } catch { return { ok: false }; }
  const vivas = labMod.maquinasCreadas(dir); if (vivas.length) return { ok: false, msg: `Destruye antes sus máquinas (${vivas.join(', ')}): si no, sus discos se quedarían huérfanos en el proveedor.` };
  const r = await dialog.showMessageBox(win, { type: 'warning', title: 'Borrar laboratorio', message: `¿Borrar el laboratorio «${propios[i].titulo}»?`, detail: 'Se borran su definición y su carpeta (Vagrantfile y registro). No tiene máquinas creadas.', buttons: ['Cancelar', 'Borrar'], defaultId: 0, cancelId: 0 });
  if (r.response !== 1) return { ok: false, cancelado: true };
  propios.splice(i, 1); try { escribeJSON(path.join(labBase(), 'propios.json'), propios); fs.rmSync(dir, { recursive: true, force: true }); } catch (er) { return { ok: false, msg: String(er.message || er) }; }
  return { ok: true };
});
app.on('before-quit', () => labEj.cancelaTodo());

// ---- Estado respecto a GitHub (alimenta el LED) ----
// ok = igual que origin · behind = hay commits nuevos en GitHub · ahead = hay cosas sin subir · err = sin conexión
const estado = () => { const dir = vault; return dir ? enColaEn(dir, estadoGit, { state: 'err', msg: 'Se cambió de perfil' }) : Promise.resolve({ state: 'err', msg: 'Sin carpeta del Brain' }); };
// git fetch como mucho una vez por minuto y carpeta: el LED se pide en cada foco de la ventana y cada fetch es una conexión a GitHub
let ultFetch = { dir: null, at: 0, err: false };
async function estadoGit(dir) {
  if (!fs.existsSync(path.join(dir, '.git'))) return { state: 'nogit', msg: 'Carpeta local (sin GitHub)', pend: 0, at: Date.now() };
  const git = (args, t) => gitEn(dir, args, t);
  if (ultFetch.dir !== dir || Date.now() - ultFetch.at >= 60000) { const f = await git(['fetch', '--quiet'], 20000); ultFetch = { dir, at: Date.now(), err: !!f.err }; }
  if (ultFetch.err) return { state: 'err', msg: 'Sin conexión con GitHub' };
  const c = await git(['rev-list', '--left-right', '--count', 'HEAD...@{u}']);
  if (c.err) return { state: 'err', msg: 'La rama no tiene upstream' };
  const [ahead, behind] = c.out.split(/\s+/).map(Number);
  let pend = 0; try { pend = (await cambiosApuntes(dir)).length; } catch {}
  return { state: behind ? 'behind' : (ahead || pend) ? 'ahead' : 'ok', ahead, behind, pend, at: Date.now() };
}
ipcMain.handle('git:status', (e) => (fromWin(e) ? estado() : { state: 'err', msg: 'No permitido' }));

// ---- Publicar apuntes: commit + push SOLO de apuntes/, entregas/ y la ficha de cada asignatura (ver src/publicar.js) ----
const PUB = require('./publicar.js'), PATHSPECS = PUB.PATHSPECS;
const SOSPECHA = /-----BEGIN [A-Z ]*PRIVATE KEY|AKIA[0-9A-Z]{16}|(?:password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S{6,}/i;
async function cambiosApuntes(dir) {
  if (!dir) throw new Error('Sin carpeta del Brain');
  // execFile directo: git() hace trim() y comería el espacio inicial del estado ' M'
  const raw = await new Promise((res, rej) => execFile(GIT, ['-c', 'core.quotePath=false', 'status', '--porcelain', '-z', '-uall', '--', ...PATHSPECS], gitOpts(30000, dir), (e, so) => e ? rej(new Error(String(e.message))) : res(so || '')));
  const files = PUB.parseEstado(raw, (f) => SOSPECHA.test(fs.readFileSync(path.join(dir, f), 'utf8')));
  // Notas que se quedan casi vacías respecto a lo último publicado: se avisa en la lista (no se bloquea)
  if (files.some(f => f.status === 'modificado')) {
    const ns = await new Promise((res) => execFile(GIT, ['-c', 'core.quotePath=false', 'diff', '--numstat', '-z', 'HEAD', '--', ...PATHSPECS], gitOpts(30000, dir), (e, so) => res(e ? '' : so || '')));
    const rec = PUB.recortes(ns);
    for (const f of files) if (rec[f.path]) f.pierde = rec[f.path];
  }
  return files;
}
ipcMain.handle('push:preview', async (e) => { if (!fromWin(e)) return { ok: false, msg: 'No permitido' }; const dir = vault; if (!dir || !L.esBrain(dir)) return { ok: false, msg: 'Publicar apuntes solo está disponible en carpetas con estructura de Brain' }; try { return { ok: true, files: await cambiosApuntes(dir) }; } catch (e) { return { ok: false, msg: String(e.message || e) }; } });
const NET = /resolve host|unable to access|Could not read|timed out|Connection/i;
async function conReintentos(dir, args) { let r; for (let i = 0; i < 4; i++) { r = await gitEn(dir, args); if (!r.err || !NET.test(r.out)) break; await sleep(5000); } return r; }
ipcMain.handle('push:do', (e, message, opts) => (fromWin(e) ? enColaEn(vault, (dir) => publicar(dir, message, opts), CAMBIO_PERFIL) : { ok: false, msg: 'No permitido' }));
// Recuperar notas borradas en esta copia: las vuelve a sacar de lo último publicado (HEAD). Solo rutas que figuran como borradas.
ipcMain.handle('push:recuperar', (e, rutas) => (fromWin(e) ? enColaEn(vault, async (dir) => {
  try {
    const borradas = new Set((await cambiosApuntes(dir)).filter(f => f.status === 'borrado').map(f => f.path));
    const sel = (Array.isArray(rutas) ? rutas : []).map(String).filter(r => borradas.has(r));
    if (!sel.length) return { ok: false, msg: 'No hay notas borradas que recuperar' };
    if (vault !== dir) return CAMBIO_PERFIL;
    const r = await gitEn(dir, ['checkout', 'HEAD', '--', ...sel]);
    if (r.err) return { ok: false, msg: 'git checkout: ' + r.out.slice(0, 200) };
    envia('vault:changed');
    return { ok: true, msg: `Recuperadas ${sel.length} nota(s)` };
  } catch (err) { return { ok: false, msg: String(err.message || err) }; }
}, CAMBIO_PERFIL) : { ok: false, msg: 'No permitido' }));
async function publicar(dir, message, opts = {}) {
  if (!dir || !L.esBrain(dir)) return { ok: false, msg: 'Publicar apuntes solo está disponible en carpetas con estructura de Brain' };
  const git = (args, t) => gitEn(dir, args, t);
  try {
    const files = await cambiosApuntes(dir);
    if (!files.length) return { ok: true, msg: 'No hay notas nuevas que publicar (apuntes, entregas ni fichas)' };
    // Solo se suben las nuevas y modificadas; una nota borrada solo se borra en GitHub si se marcó a mano (ver src/publicar.js)
    const pl = PUB.plan(files, opts && opts.borrar), rutas = [...pl.subir, ...pl.borrar];
    if (!rutas.length) return { ok: true, msg: `Solo hay ${pl.omitidos.length} nota(s) borrada(s) sin marcar: márcalas para borrarlas también en GitHub o pulsa «Recuperar»` };
    const msg = (String(message || '').trim() || PUB.mensaje(rutas.map(p => ({ path: p })))).slice(0, 200);
    if (vault !== dir) return CAMBIO_PERFIL;   // última comprobación antes de escribir en git
    let r;
    if (pl.subir.length) { r = await git(['add', '--', ...pl.subir]); if (r.err) return { ok: false, msg: 'git add: ' + r.out }; }
    if (pl.borrar.length) { r = await git(['rm', '--cached', '--quiet', '--ignore-unmatch', '--', ...pl.borrar]); if (r.err) return { ok: false, msg: 'git rm: ' + r.out }; }
    r = await git(['commit', '-m', msg, '--', ...rutas]); if (r.err) return { ok: false, msg: 'git commit: ' + r.out.slice(0, 200) };   // --only con las rutas exactas: nada más entra en el commit
    r = await conReintentos(dir, ['push']);
    if (r.err && /rejected|non-fast-forward|fetch first/i.test(r.out)) {      // remoto con commits nuevos: rebase de la rama y reintento (nunca force)
      const rb = await conReintentos(dir, ['pull', '--rebase', '--autostash']);
      if (rb.err) { await git(['rebase', '--abort']); return { ok: false, msg: 'Commit hecho en local, pero el remoto ha cambiado y el rebase falló (abortado, nada perdido): ' + rb.out.slice(-160) }; }
      r = await conReintentos(dir, ['push']);
    }
    if (r.err) return { ok: false, msg: 'Commit hecho en local, pero el push falló: ' + r.out.slice(-200) };
    const h = (await git(['rev-parse', '--short', 'HEAD'])).out;
    if (vault === dir) envia('vault:changed');
    return { ok: true, msg: `Publicadas ${rutas.length} nota(s) en GitHub (${h})` + (pl.omitidos.length ? ` · ${pl.omitidos.length} borrada(s) sin publicar` : '') };
  } catch (e) { return { ok: false, msg: String(e.message || e) }; }
}

// ---- Subida de archivos a una asignatura (copia, nunca sobrescribe) ----
ipcMain.handle('upload:info', (e) => (fromWin(e) && vault ? { siglas: siglas(), subs: SUBS } : { siglas: [], subs: SUBS }));
ipcMain.handle('upload:pick', async (e) => {
  if (!fromWin(e)) return [];
  const r = await dialog.showOpenDialog(win, { title: 'Elige archivos para subir', properties: ['openFile', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('upload:copy', (e, sigla, sub, paths) => {
  if (!fromWin(e) || !Array.isArray(paths) || paths.length > 200) return { ok: false, msg: 'No permitido' };
  if (!vault || !siglas().includes(sigla) || !SUBS.includes(sub)) return { ok: false, msg: 'Destino no válido' };
  const base = L.dirAsignatura(vault, sigla); if (!base) return { ok: false, msg: 'Destino no válido' };
  const destDir = L.esBrain(vault) || sub !== 'apuntes' ? path.join(base, sub) : base;   // en una carpeta libre los apuntes van a la propia carpeta de la asignatura
  fs.mkdirSync(destDir, { recursive: true });
  const hechos = [], fallos = [];
  for (const src of paths) {
    try {
      if (typeof src !== 'string' || !path.isAbsolute(src)) throw new Error('ruta no válida');
      if (!fs.statSync(src).isFile()) throw new Error('no es un fichero');
      const ext = path.extname(src), base = path.basename(src, ext);
      let name = base + ext, i = 1;
      for (;;) {   // COPYFILE_EXCL: jamás pisa un fichero existente; si existe, añade -2, -3…
        try { fs.copyFileSync(src, path.join(destDir, name), fs.constants.COPYFILE_EXCL); break; }
        catch (e) { if (e.code !== 'EEXIST') throw e; name = `${base}-${++i}${ext}`; }
      }
      hechos.push(`${sigla}/${sub}/${name}`);
    } catch (e) { fallos.push(`${path.basename(src)}: ${e.message}`); }
  }
  envia('vault:changed');
  return { ok: !fallos.length, hechos, fallos };
});
ipcMain.handle('open:external', (e, url) => { if (fromWin(e) && typeof url === 'string' && /^https?:\/\//i.test(url)) shell.openExternal(url); });

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 820, minHeight: 520, title: 'Brain',
    ...(IS_MAC ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 14 }, vibrancy: 'sidebar', visualEffectState: 'followWindow', backgroundColor: '#00000000' }
      : { backgroundColor: nativeTheme.shouldUseDarkColors ? '#1b1b1e' : '#ffffff', autoHideMenuBar: true }),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  if (!IS_MAC) { const color = () => { if (win && !win.isDestroyed()) win.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#1b1b1e' : '#ffffff'); }; nativeTheme.on('updated', color); win.on('closed', () => nativeTheme.removeListener('updated', color)); }   // el color de la ventana sigue al tema elegido
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  // La ventana principal nunca sale de index.html: un <form> o <area> de un apunte podría llevarla a otro HTML local con acceso a window.brain
  const soloApp = (e, url) => { if (!esPaginaApp(url)) { e.preventDefault(); if (/^https?:\/\//i.test(url)) shell.openExternal(url); } };
  win.webContents.on('will-navigate', soloApp); win.webContents.on('will-redirect', soloApp);
}

app.whenReady().then(async () => {
  if (!UNICA) return;   // otra copia ya está abierta: esta se cierra (la otra viene al frente)
  // Permisos de la sesión de la app: solo avisos del temporizador, copiar al portapapeles y pantalla completa (Electron concede todo por defecto)
  const PERM_APP = new Set(['notifications', 'clipboard-sanitized-write', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(PERM_APP.has(perm)));
  session.defaultSession.setPermissionCheckHandler((_wc, perm) => PERM_APP.has(perm));
  profiles.cargar();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(IS_MAC ? [{ role: 'appMenu' }] : [{ role: 'fileMenu' }]),
    { label: 'Brain', submenu: [
      { label: 'Cambiar de perfil…', click: () => { desactivar(); win.webContents.reload(); } },
      { label: 'Editar perfil…', click: () => win.webContents.send('ui:editprofile') },
      { label: 'Sincronizar con GitHub', accelerator: 'CmdOrCtrl+Shift+S', click: () => win.webContents.send('sync:request') },
      { label: 'Publicar apuntes en GitHub…', accelerator: 'CmdOrCtrl+Shift+P', click: () => win.webContents.send('push:request') },
      // En Windows y Linux, Ctrl+J/R/K son teclas de la terminal (salto de línea, buscar en el historial, borrar): el menú solo las muestra
      // y la ventana las atiende cuando el foco no está en la terminal (app.js y extras.js)
      { label: 'Mostrar u ocultar terminal', accelerator: 'CmdOrCtrl+J', registerAccelerator: IS_MAC, click: () => envia('ui:term') },
      { label: 'Recargar índice', accelerator: 'CmdOrCtrl+R', registerAccelerator: IS_MAC, click: () => envia('vault:changed') },
      { label: 'Buscar…', accelerator: 'CmdOrCtrl+K', registerAccelerator: IS_MAC, click: () => envia('ui:search') },
    ] },
    { role: 'editMenu' },
    // Ver sin «Recargar» (Ctrl+R recargaba la página entera y perdía lo que estuvieras haciendo)
    { label: 'Ver', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }, ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }])] },
    { role: 'windowMenu' },
  ]));
  // Un único perfil sin PIN entra solo (antes de abrir la ventana, para que la interfaz ya lo encuentre activo);
  // con varios perfiles, o con PIN, la persona elige quién es y, si hace falta, pone su PIN
  let l = profiles.lista(), auto = l.length === 1 && !l[0].hasPin && profiles.esDir(l[0].vault) ? profiles.buscar(l[0].id) : null;
  if (HUMO && process.env.BRAIN_HUMO_BRAIN) { const p = await profiles.crear({ name: 'Humo', vault: process.env.BRAIN_HUMO_BRAIN, campusUrl: '' }); auto = profiles.buscar(p.id); }
  if (auto) activar(auto);
  createWindow();
  if (auto && !HUMO) win.webContents.once('did-finish-load', lanzaSync);
  if (HUMO) prueba_humo();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('window-all-closed', () => app.quit());
// ---- prueba de arranque: carga la interfaz real, recorre las pantallas y comprueba que no hay errores de la ventana ni del proceso ----
function prueba_humo() {
  const errores = [], fin = (ok, msg) => { console.log((ok ? 'HUMO_OK ' : 'HUMO_FALLO ') + msg); app.exit(ok ? 0 : 1); };
  setTimeout(() => fin(false, 'tiempo agotado'), process.env.BRAIN_HUMO_LABTAB ? 150000 : 60000);
  win.webContents.on('console-message', (_e, nivel, msg, linea, fuente) => { if (nivel >= 3) errores.push(`${String(fuente).split('/').pop()}:${linea} ${msg}`.slice(0, 200)); });
  win.webContents.on('render-process-gone', (_e, d) => fin(false, 'se cayó la ventana: ' + d.reason));
  process.on('uncaughtException', (e) => errores.push('proceso: ' + (e && e.message)));
  win.webContents.once('did-finish-load', async () => {
    try {
      const js = (c) => win.webContents.executeJavaScript(c), esp = (ms) => new Promise(r => setTimeout(r, ms)); await esp(2500);
      const r = { apuntes: await js('notes.length'), arbol: await js("document.querySelectorAll('#tree .it').length"), pantallas: {} };
      for (const [n, f] of [['inicio', 'home()'], ['notas', 'showNotas()'], ['preguntar', 'showPreguntar()'], ['ajustes', 'showAjustes()'], ['plan', 'showPlan()'], ['dudas', 'showDudas()'], ['estudiar', 'showStudy()'], ['horario', 'showHorario()'], ['avisos', 'showAvisos()'], ['dashboard', 'showDash()'], ['mensajes', 'showMensajes()'], ['laboratorio', 'showLaboratorio()']]) { await js(f); await esp(500); r.pantallas[n] = await js("document.querySelector('#doc').textContent.length"); }
      await js("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }))"); await esp(200); r.paleta = await js("!!document.querySelector('.pal')");
      // BRAIN_HUMO_CAPTURAS=carpeta: guarda capturas del Horario (Semana y Mes) para revisarlas a ojo
      if (process.env.BRAIN_HUMO_CAPTURAS) {
        const dir = process.env.BRAIN_HUMO_CAPTURAS, foto = async (n) => fs.writeFileSync(path.join(dir, n + '.png'), (await win.webContents.capturePage()).toPNG());
        await js("(() => { const p = document.querySelector('.pal'); if (p) p.remove(); if (typeof palAbierta !== 'undefined') palAbierta = null; })()"); win.setSize(1280, 860); await esp(300);
        const modo = (m) => js(`showHorario(); setTimeout(() => { const b = [...document.querySelectorAll('.hmodo button')].find(x => x.textContent === '${m}'); b && b.click(); }, 500)`);
        await modo('Semana'); await esp(1200); await foto('horario-semana');
        await modo('Mes'); await esp(1200); await foto('horario-mes');
        await js("(() => { const c = [...document.querySelectorAll('.hmcel')].find(x => x.querySelector('.hma')) || document.querySelector('.hmcel:not(.fuera)'); c && c.click(); })()"); await esp(400);
        await js("document.querySelector('#doc').scrollTop = 9999"); await esp(200); await foto('horario-mes-dia');
        await js('showLaboratorio()'); await esp(2500); await js("document.querySelector('#doc').scrollTop = 0"); await foto('laboratorio-lista');
        await js("labAbre('he-web')"); await esp(1500); await foto('laboratorio-detalle');
        await js("(() => { const e = document.querySelector('.lab-ejs'); if (e) e.scrollIntoView(); })()"); await esp(300); await foto('laboratorio-ejercicios');
        await js("document.querySelector('#doc').scrollTop = 0"); await js("labComandos('')"); await esp(1200); await foto('laboratorio-comandos'); await js("(document.getElementById('lab-cmdwin')||{remove(){}}).remove(); LAB.cmd = null");
        await modo('Semana');
      }
      // BRAIN_HUMO_LABTAB=<labId>:<máquina>: abre de verdad la pestaña SSH y la de pantalla de una máquina ya creada (ver test/humo-lab.js)
      if (process.env.BRAIN_HUMO_LABTAB) {
        const [lid, maq] = process.env.BRAIN_HUMO_LABTAB.split(':');
        r.lab = await js(String.raw`(async () => { try {
          const esp = (ms) => new Promise(r => setTimeout(r, ms)), o = {};
          await labCarga(false); showLaboratorio(); await esp(500); const l = labDe(${JSON.stringify(lid)}); if (!l) return { error: 'no está el laboratorio' };
          labAbre(l.id); await esp(1500); await labCargaUsuarios(l.id); o.usuario = ((LAB.usu[l.id] || {})[${JSON.stringify(maq)}] || {}).nombre || null;
          o.botones = [...document.querySelectorAll('.lab-maq button')].map(b => b.textContent);
          const m = l.maquinas.find(x => x.nombre === ${JSON.stringify(maq)});
          await labTabsSsh(l, m); await esp(1500); const t = LABT.tabs.find(x => x.tipo === 'ssh'); if (!t) return { ...o, error: 'no se abrió la pestaña SSH' };
          o.barra = [...document.querySelectorAll('.lab-tab')].map(b => b.textContent);
          window.brain.labConsolaWrite(t.sid, 'echo QUIEN_$(id -un)_FIN\n'); let buf = '';
          for (let i = 0; i < 40 && !/QUIEN_\w+_FIN/.test(buf); i++) { await esp(500); const b = t.xt.buffer.active; buf = ''; for (let k = 0; k < b.length; k++) { const ln = b.getLine(k); if (ln) buf += ln.translateToString(true) + '\n'; } }
          o.ssh = (buf.match(/QUIEN_(\w+)_FIN/) || [])[1] || ('sin respuesta: ' + buf.slice(-200));
          await labTabsPantalla(l, m, false); await esp(2500); const p = LABT.tabs.find(x => x.tipo === 'pantalla');
          o.pantalla = !!p && /^data:image\/png/.test(p.img.src || '') && (p.img.src.length > 2000); o.estadoPantalla = p && p.est.textContent;
          p.pantalla.focus(); const ev = (k, c) => p.pantalla.dispatchEvent(new KeyboardEvent('keydown', { key: k, code: c, bubbles: true, cancelable: true })); ev('a', 'KeyA');
          await esp(800); labTabsCierra(p); labTabsCierra(t); o.cerradas = LABT.tabs.length; return o;
        } catch (e) { return { error: String(e && e.stack || e).slice(0, 500) }; } })()`);
        if (!r.lab || r.lab.error || r.lab.ssh !== (process.env.BRAIN_HUMO_LABUSER || 'vagrant') || !r.lab.pantalla || r.lab.cerradas !== 0) return fin(false, 'pestañas del laboratorio: ' + JSON.stringify(r.lab));
      }
      const vacias = Object.entries(r.pantallas).filter(([, n]) => !n).map(([k]) => k);
      if (!r.apuntes || !r.arbol) return fin(false, 'no cargó los apuntes: ' + JSON.stringify(r));
      if (vacias.length) return fin(false, 'pantallas vacías: ' + vacias.join(', '));
      if (!r.paleta) return fin(false, 'la paleta no se abre');
      if (errores.length) return fin(false, 'errores: ' + errores.slice(0, 5).join(' || '));
      fin(true, JSON.stringify(r));
    } catch (e) { fin(false, 'excepción: ' + (e && e.message)); }
  });
}
