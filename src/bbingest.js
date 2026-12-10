// Ingesta desde Blackboard con TU sesión (partición propia de cada perfil): detecta ficheros nuevos, los descarga a
// 02-Asignaturas/<sigla>/_entrada/ (sin sobrescribir) y calcula cambios de notas/estados para el Brain.
// Solo lectura sobre Blackboard. Todo lo que escribe en el Brain lo escribe tras confirmación del usuario en el modal.
const { session, BrowserWindow, app } = require('electron');
const fs = require('fs');
const path = require('path');
const dashboard = require('./dashboard');

const { asignaturas, siglaDeCurso } = require('./cursos');
const L = require('./layout');
const { norm, textoBrain, seguro, guardarFichero, guardarStream, guardarEnlaces, esVideo, HOSTS_VIDEO, isoFecha, casar, cambios, yaEnBrain } = require('./matcher');
// Contexto del perfil activo: { campus, partition, ingestaFile }
let CTX = null;
const VENTANA_DIAS = 45;   // se muestran ficheros creados en los últimos 45 días que no estén ya descargados ni ingestados
class NeedLogin extends Error {}
class ErrorHttp extends Error { constructor(m, status) { super(m); this.status = status; } }   // 403, 404, 5xx… de un curso o elemento: se salta con un aviso
class Cambio extends Error {}   // se cambió de perfil a mitad de una lectura: el resultado se descarta sin escribir nada
let gen = 0;   // sube con cada init(); lo que empezó con otro perfil se descarta
let hechos = new Set();
const saveState = () => { try { if (CTX) fs.writeFileSync(CTX.ingestaFile, JSON.stringify({ hechos: [...hechos].slice(-1500) })); } catch {} };
function init(ctx) { gen++; leyendoNotas = null; CTX = ctx; hechos = new Set(); ultimo = null; notasCache = null; try { hechos = new Set(JSON.parse(fs.readFileSync(ctx.ingestaFile, 'utf8')).hechos || []); } catch {} }
let ultimo = null;   // resultado del último escaneo: el renderer solo puede aplicar lo que está aquí (por id)

// Sesión caducada = 401 o la página de inicio de sesión (redirección fuera del campus o a /webapps/login). Un 403 o un 5xx de un curso
// o de un elemento (curso cerrado, contenido oculto, fallo puntual) no es la sesión: se salta con un aviso y la ingesta sigue.
const LOGIN_URL = /\/webapps\/login|\/login\/?(\?|$)|\/auth-saml\/|\/sso\//i;
async function api(p) {
  const r = await session.fromPartition(CTX.partition).fetch(CTX.campus + p, { credentials: 'include', signal: AbortSignal.timeout(30000) });
  const ct = r.headers.get('content-type') || '', u = String(r.url || '');
  if (r.status === 401 || (u && (!u.startsWith(CTX.campus + '/') || LOGIN_URL.test(u.slice(CTX.campus.length))))) throw new NeedLogin('Sesión de Blackboard no válida');
  if (!r.ok) throw new ErrorHttp(`HTTP ${r.status} en ${p.split('?')[0].slice(0, 80)}`, r.status);
  if (!ct.includes('json')) {   // HTML sin redirección: si es el formulario de entrada, la sesión caducó; si no, un error de esa página
    const t = await r.text().catch(() => '');
    if (/name="user_id"|id="loginForm"|\/webapps\/login|loginFormFull/i.test(t)) throw new NeedLogin('Sesión de Blackboard no válida');
    throw new ErrorHttp(`Respuesta no válida en ${p.split('?')[0].slice(0, 80)}`, r.status);
  }
  return r.json();
}
// Todas las páginas de una lista. Tope de 200 páginas y se corta si nextPage se repite o una página llega vacía (antes podía no terminar)
async function paginas(p) {
  const out = [], vistas = new Set(); let next = p;
  for (let i = 0; next && i < 200 && out.length < 3000; i++) {
    vistas.add(next); const d = await api(next), rs = Array.isArray(d.results) ? d.results : [];
    out.push(...rs); next = d.paging && d.paging.nextPage;
    if (!rs.length || vistas.has(next)) break;
  }
  return out;
}
// Curso cerrado o no disponible para el alumno (si Blackboard lo dice): ni ficheros ni notas
const noDisponible = (r) => [r.availability, r.course && r.course.availability].some(a => a && /^(no|disabled)$/i.test(String(a.available || '')));

async function cursos() {
  const rs = (await paginas('/learn/api/public/v1/users/me/courses?limit=50&expand=course&fields=courseId,availability,course.name,course.availability')).filter(r => !noDisponible(r));
  const asig = asignaturas(CTX.vault);
  return rs.map(r => { const n = (r.course && r.course.name) || '', sg = siglaDeCurso(n, asig); return sg ? { courseId: r.courseId, sigla: sg, nombre: n } : null; }).filter(Boolean);
}

// ---- ficheros nuevos ----
// Fecha con la que un elemento entra en la ventana de días: la más reciente entre creación y modificación. Los cursos copiados de
// años anteriores traen elementos «creados» hace años que el profesor publica ahora (Blackboard avisa «Se ha añadido nuevo contenido
// a su curso» y solo cambia la fecha de modificación): con la de creación se quedaban fuera (HE, diciembre de 2026).
const fechaElemento = (it) => [it.created, it.modified].filter(Boolean).sort().pop() || '';
// Ficheros metidos dentro del cuerpo de un documento de Ultra: no son adjuntos (la API de adjuntos no los devuelve), van como
// <a data-bbfile="{…linkName, mimeType…}" href="https://<campus>/bbcswebdav/…/xid-…">. Solo se aceptan enlaces del propio campus,
// para no mandar la sesión a otro sitio.
const EXT_MIME = { 'application/pdf': '.pdf', 'application/zip': '.zip', 'application/x-zip-compressed': '.zip', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx', 'text/plain': '.txt' };
const desEnt = (s) => String(s || '').replace(/&quot;/g, '"').replace(/&#0*39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
function embebidos(body, campus) {
  const out = [], vistos = new Set();
  for (const m of String(body || '').matchAll(/<a\b[^>]*\bdata-bbfile\s*=\s*("[^"]*"|'[^']*')[^>]*>/gi)) {
    const tag = m[0]; let j = {};
    try { j = JSON.parse(desEnt(m[1].slice(1, -1))); } catch {}
    const hm = tag.match(/\bhref\s*=\s*("[^"]*"|'[^']*')/i);
    const url = desEnt(hm ? hm[1].slice(1, -1) : '') || j.resourceUrl || '';
    if (!campus || !url.startsWith(campus.replace(/\/+$/, '') + '/')) continue;
    const xid = (url.match(/\/(xid-[\w-]+)/) || [])[1] || url.replace(/[?#].*$/, '');
    if (vistos.has(xid)) continue; vistos.add(xid);
    let nombre = String(j.linkName || j.displayName || '').trim() || 'fichero';
    if (!/\.[a-z0-9]{2,5}$/i.test(nombre) && EXT_MIME[j.mimeType]) nombre += EXT_MIME[j.mimeType];
    out.push({ xid, url, nombre, mime: j.mimeType || '' });
  }
  return out;
}
async function ficheros(vault, cs, desde, avisos = [], g = gen) {
  const out = [];
  for (const c of cs) {
    const brain = textoBrain(vault, c.sigla); let entrada = [];
    try { entrada = fs.readdirSync(L.dirEntrada(vault, c.sigla)).map(norm); } catch {}
    const pila = [{ id: null, ruta: '' }];
    while (pila.length) {
      const { id, ruta } = pila.pop(); let items;
      try { items = await paginas(`/learn/api/public/v1/courses/${c.courseId}/contents${id ? `/${id}/children` : ''}?limit=100&fields=id,title,created,modified,hasChildren,contentHandler,body,availability`); }
      catch (e) { if (e instanceof NeedLogin || !(e instanceof ErrorHttp || e.name === 'TimeoutError')) throw e; avisos.push(`${c.sigla.toUpperCase()}${ruta ? ' › ' + ruta : ''}: se salta (${e.message})`); continue; }
      if (g !== gen) throw new Cambio('perfil');
      for (const it of items) {
        const h = (it.contentHandler || {}).id || '', fecha = fechaElemento(it);
        if (it.hasChildren || h === 'resource/x-bb-folder') { pila.push({ id: it.id, ruta: (ruta ? ruta + '/' : '') + it.title }); continue; }
        if (/externallink|blti-link/.test(h)) {   // enlaces y herramientas externas: solo interesan los que llevan a vídeos (YouTube, Panopto, Collaborate…)
          const url = (it.contentHandler || {}).url || '', key = `${c.courseId}/${it.id}/enlace`;
          if (fecha && fecha >= desde && !hechos.has(key) && (HOSTS_VIDEO.test(url) || HOSTS_VIDEO.test(it.title || '') || /blti/.test(h) && HOSTS_VIDEO.test(url + ' ' + (it.title || ''))))
            out.push({ id: key, tipo: 'enlace', video: true, sigla: c.sigla, courseId: c.courseId, nombre: it.title || 'Vídeo', url: url || `${CTX.campus}/ultra/courses/${c.courseId}/outline`, curso: c.nombre, ruta, creado: fecha, enEntrada: false, ingestado: !!url && brain.includes(norm(url)) });
          continue;
        }
        if (!fecha || fecha < desde || /courselink/.test(h)) continue;
        for (const e of embebidos(it.body, CTX.campus)) {   // ficheros dentro del cuerpo (documentos de Ultra)
          const key = `${c.courseId}/${it.id}/${e.xid}`; if (hechos.has(key)) continue;
          const n = norm(e.nombre);
          out.push({ id: key, sigla: c.sigla, courseId: c.courseId, contentId: it.id, url: e.url, nombre: e.nombre, ruta, creado: fecha, mime: e.mime, video: esVideo(e.nombre, e.mime), size: 0, enEntrada: entrada.includes(n), ingestado: yaEnBrain(brain, e.nombre) });
        }
        let atts = []; try { atts = (await api(`/learn/api/public/v1/courses/${c.courseId}/contents/${it.id}/attachments`)).results || []; } catch (e) { if (e instanceof NeedLogin) throw e; }
        for (const a of atts) {
          const key = `${c.courseId}/${it.id}/${a.id}`; if (hechos.has(key)) continue;
          const n = norm(a.fileName || it.title), enEntrada = entrada.includes(n), ingestado = yaEnBrain(brain, a.fileName || it.title);
          const nombre = a.fileName || it.title, video = esVideo(nombre, a.mimeType); let size = 0;
          if (video) { try { const hd = await session.fromPartition(CTX.partition).fetch(`${CTX.campus}/learn/api/public/v1/courses/${c.courseId}/contents/${it.id}/attachments/${a.id}/download`, { method: 'HEAD', credentials: 'include', signal: AbortSignal.timeout(6000) }); size = +(hd.headers.get('content-length') || 0); } catch {} }   // tamaño (si el servidor lo da)
          out.push({ id: key, sigla: c.sigla, courseId: c.courseId, contentId: it.id, attId: a.id, nombre, ruta, creado: fecha, mime: a.mimeType || '', video, size, enEntrada, ingestado });
        }
      }
    }
  }
  return out.sort((a, b) => a.creado < b.creado ? 1 : -1);
}
let abortar = null, onProg = null;
async function descargar(vault, f, idx, n) {
  // embebido en un documento: su enlace bbcswebdav del campus (redirige a la descarga firmada); adjunto: la API de adjuntos
  const u = f.url && !f.attId ? f.url : `${CTX.campus}/learn/api/public/v1/courses/${f.courseId}/contents/${f.contentId}/attachments/${f.attId}/download`;
  const r = await session.fromPartition(CTX.partition).fetch(u, { credentials: 'include', signal: abortar && abortar.signal });
  const ct = r.headers.get('content-type') || '';
  if (!r.ok || ct.includes('text/html')) throw new Error(`El campus no entregó el fichero (HTTP ${r.status})`);
  return guardarStream(vault, f.sigla, f.nombre, r, { ruta: f.ruta, signal: abortar && abortar.signal, onProgress: (h, t) => onProg && onProg({ nombre: f.nombre, hecho: h, total: t, idx, n }) });
}

// ---- notas y estados (página «Libro de calificaciones» de cada curso) ----
// Lector posicional del texto de la página: nombre del elemento y, detrás, sus datos (fecha, estado, intentos, nota). Página en español
// o en inglés; opt.mdy: fechas «m/d/aa» (Blackboard en inglés de EE. UU.), se guardan como «d/m/aa» como el resto.
// Lo que tiene pinta de dato («–/10», «7/10», «85 %», una letra A-F, una fecha, «Fecha de entrega: …») nunca abre una fila nueva.
const ESTADOS_EN = { graded: 'Calificado', submitted: 'Enviado', 'not submitted': 'No enviado', late: 'Atrasado', overdue: 'Vencido', unopened: 'Sin abrir', 'not started': 'Sin abrir', draft: 'Borrador', 'in progress': 'En curso', 'needs grading': 'Necesita calificación', exempt: 'Exento', completed: 'Completado', complete: 'Completado', 'not completed': 'Sin entregar', continuous: 'Continuo' };
function parseNotas(texto, opt = {}) {
  const toks = texto.split(/[\n\t]+/).map(s => s.trim()).filter(Boolean), i0 = toks.findIndex(t => /^(Resultados|Results|Grades?)$/i.test(t));
  const fechaRe = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:,?\s+\d{1,2}:\d{2}.*)?$/, fechaEtq = /^(?:Fecha de entrega|Fecha l[ií]mite|Vencimiento|Vence|Due(?: date)?|Fecha)\s*:?\s*(\d{1,2}\/\d{1,2}\/\d{2,4})\b/i;
  const nota = /^(\d+(?:[.,]\d+)?\/\d+(?:[.,]\d+)?|Sin calificar|Ungraded|Not graded)$/i, sinNota = /^[-–—]+\s*\/\s*\d+(?:[.,]\d+)?$/, pct = /^(\d+(?:[.,]\d+)?)\s*%$/, letra = /^[A-F][+-]?$/;
  const intento = /^(Se entreg|No se entreg|Intento\s+\d+|Intentos? posibles|\d+ intentos? posibles|Borrador guardado|Attempt\s+\d+|\d+ attempts?|Unlimited attempts|Attempts? (allowed|possible)|No attempts?|Submitted on|Draft saved)/i;   // anotaciones de la fila anterior («No se entregó ningún intento», «Intento 2 iniciado (0 atrasado)», «Intentos posibles ilimitados»…), no son un elemento nuevo
  const estado = /^(Calificado|Enviado|Sin enviar|Sin abrir|No enviado|Sin entregar|Atrasado|Entregado|Pendiente|Completado|Vencido|Borrador|En curso|Necesita calificaci[oó]n|Exento|Continuo|Graded|Submitted|Not submitted|Late|Overdue|Unopened|Not started|Draft|In progress|Needs grading|Exempt|Completed?|Not completed|Continuous)$/i;   // «Sin abrir»: tarea publicada que aún no has empezado
  const aFecha = (m) => { const [d, mes] = opt.mdy ? [m[2], m[1]] : [m[1], m[2]]; return `${+d}/${+mes}/${m[3]}`; };   // siempre día/mes
  const rows = []; let cur = null;
  // 1.0.32: Blackboard añade bajo cada elemento «Calificación final: 10 puntos de 10 puntos posibles» (y el total del curso) y marca las entregas tardías con «(Atrasado)» entre el nombre y la fecha
  const totalBB = /^(Calificaci[oó]n final|Final grade|Overall grade)\b/i, tarde = /^\((?:atrasado|tarde|late)\)$/i;
  const cierra = (v) => { cur.nota = v; rows.push(cur); cur = null; };
  for (const tk of toks.slice(i0 + 1)) {
    if (/^(Vista|View)$/i.test(tk) || totalBB.test(tk)) continue;
    const ant = cur || rows[rows.length - 1];   // sin fila abierta, los datos sueltos son de la última fila
    if (tarde.test(tk)) { if (ant) ant.atrasado = true; continue; }   // no es un elemento nuevo: es de la fila en curso
    const fm = tk.match(fechaRe) || ((tk.match(fechaEtq) || [])[1] || '').match(fechaRe);
    if (fm) { if (ant && (cur || !ant.fecha)) ant.fecha = aFecha(fm); continue; }
    const esNota = nota.test(tk) || sinNota.test(tk) || pct.test(tk) || (cur && letra.test(tk));
    if (!cur) { if (esNota || estado.test(tk) || intento.test(tk)) { if (ant && esNota && ant.nota == null) ant.nota = tk; if (ant && estado.test(tk) && !ant.estado) ant.estado = ESTADOS_EN[tk.toLowerCase()] || tk; continue; } cur = { nombre: tk }; continue; }
    if (intento.test(tk)) cur.intentos = tk;
    else if (nota.test(tk)) cierra(/^(Ungraded|Not graded)$/i.test(tk) ? 'Sin calificar' : tk);
    else if (sinNota.test(tk)) cierra('Sin calificar');   // «–/10»: sin calificar todavía
    else if (pct.test(tk)) cierra(`${tk.match(pct)[1]}/100`);
    else if (letra.test(tk)) { cur.letra = tk; cierra(tk); }
    else if (estado.test(tk)) { const e = ESTADOS_EN[tk.toLowerCase()] || tk; if (cur.estado) { rows.push(cur); cur = { nombre: tk }; } else cur.estado = e; }
    else { rows.push(cur); cur = { nombre: tk }; }   // un texto desconocido es una fila nueva (la anterior no traía nota)
  }
  if (cur && (cur.estado || cur.fecha)) rows.push(cur);
  return rows;
}
// Cabecera de la tabla y paginador, en español o en inglés
const CABECERA = (t) => /Nombre del elemento|Item name/i.test(t) && /Resultados|Results|Grades?\b/.test(t), PAGINADOR = /P[aá]gina\s*\d+\s*de\s*\d+|Page\s*\d+\s*of\s*\d+/i;
// Lee el libro de calificaciones del curso: { t: texto, mdy: fechas mes/día (página en inglés de EE. UU.) }. Si no se sabe el idioma, día/mes.
async function leerNotas(c) {
  const win = new BrowserWindow({ show: false, webPreferences: { partition: CTX.partition, contextIsolation: true, sandbox: true, nodeIntegration: false } });
  try {
    await win.loadURL(`${CTX.campus}/ultra/courses/${c.courseId}/grades`).catch(() => {});
    const t0 = Date.now(); let ult = '', iguales = 0, mdy = false;
    while (Date.now() - t0 < 40000) {
      if (!win.webContents.getURL().startsWith(CTX.campus + '/ultra/') && Date.now() - t0 > 6000) throw new NeedLogin('login');
      try {
        const [lang, t] = await win.webContents.executeJavaScript(`[document.documentElement.lang || navigator.language || '', document.body.innerText]`);
        mdy = /^en[-_]us$/i.test(String(lang).trim());
        if (CABECERA(t)) {
          // la cabecera de la tabla sale antes que las filas: se espera al paginador («Página 1 de 1»), que aparece cuando las filas ya están; si no sale nunca (curso vacío), se acepta el texto cuando lleva 6 s sin cambiar
          if (PAGINADOR.test(t)) return { t, mdy };
          if (t === ult) { if (++iguales >= 6) return { t, mdy }; } else { ult = t; iguales = 0; }
        }
      } catch {}
      await new Promise(r => setTimeout(r, 1000));
    }
    if (ult) return { t: ult, mdy };
    throw new Error(`La página de notas de ${c.sigla.toUpperCase()} no cargó`);
  } finally { if (!win.isDestroyed()) win.destroy(); }
}

async function escanear(vault, hoy) {
  ultimo = null;
  if (!CTX || !CTX.campus) return { ok: false, msg: 'Añade la URL de tu campus en el perfil' };
  CTX.vault = vault; const g = gen, c0 = CTX, vale = () => g === gen && c0 === CTX;   // si se cambia de perfil a mitad, se descarta todo
  try {
    const cs = await cursos(), desde = new Date(Date.now() - VENTANA_DIAS * 864e5).toISOString(), avisos = [];
    if (!vale()) throw new Cambio('perfil');
    const fs_ = await ficheros(vault, cs, desde, avisos, g), cam = [];
    for (const c of cs) {
      if (!vale()) throw new Cambio('perfil');
      try { const l = await leerNotas(c), filas = parseNotas(l.t, { mdy: l.mdy }); cam.push(...cambios(vault, hoy, filas, c.sigla)); }
      catch (e) { if (e instanceof NeedLogin || e instanceof Cambio) throw e; avisos.push(`${c.sigla.toUpperCase()}: ${e.message}`); }
    }
    if (!vale()) throw new Cambio('perfil');
    cam.forEach((x, i) => { x.id = 'c' + i; });
    ultimo = { ficheros: fs_, cambios: cam }; return { ok: true, ficheros: fs_, cambios: cam, avisos };
  } catch (e) {
    if (e instanceof Cambio || !vale()) return { ok: false, msg: 'Se cambió de perfil durante la revisión' };
    return e instanceof NeedLogin ? { ok: false, login: true } : { ok: false, msg: String(e.message || e) };
  }
}
async function aplicar(vault, hoy, idsFicheros, idsCambios, descartar) {
  if (!ultimo) return { ok: false, msg: 'Primero hay que escanear' };
  const res = { descargados: [], errores: [], cambios: [], descartados: 0, enlaces: 0 }, g = gen;
  abortar = new AbortController();
  const sel = ultimo.ficheros.filter(f => idsFicheros.includes(f.id)), bajar = sel.filter(f => f.tipo !== 'enlace');
  let k = 0;
  for (const f of bajar) {
    k++;
    try { const r = await descargar(vault, f, k, bajar.length); if (g !== gen) return { ok: false, msg: 'Se cambió de perfil durante la descarga' }; res.descargados.push(r); hechos.add(f.id); }
    catch (e) { if (g !== gen) return { ok: false, msg: 'Se cambió de perfil durante la descarga' }; if (e instanceof NeedLogin) return { ok: false, login: true }; res.errores.push(`${f.nombre}: ${abortar.signal.aborted ? 'cancelada' : e.message}`); if (abortar.signal.aborted) break; }
  }
  const porAsig = {}; for (const f of sel.filter(f => f.tipo === 'enlace')) (porAsig[f.sigla] ||= []).push(f);
  for (const [sg, lst] of Object.entries(porAsig)) { try { res.enlaces += guardarEnlaces(vault, sg, lst).n; lst.forEach(f => hechos.add(f.id)); } catch (e) { res.errores.push(`enlaces de ${sg}: ${e.message}`); } }
  for (const c of ultimo.cambios.filter(c => idsCambios.includes(c.id))) {
    try { dashboard.move(vault, c.card, c.col, c.nota, hoy, c.tipo === 'crear' ? { creada: true } : undefined); res.cambios.push(`${c.sigla.toUpperCase()} · ${c.titulo}`); } catch (e) { res.errores.push(`${c.titulo}: ${e.message}`); }
  }
  for (const f of ultimo.ficheros.filter(f => descartar.includes(f.id))) { hechos.add(f.id); res.descartados++; }
  abortar = null; saveState(); res.ok = true; return res;
}
const cancelar = () => { if (abortar) abortar.abort(); };
const setProgreso = (cb) => { onProg = cb; };

// ---- Notas del curso tal como las muestra Blackboard (pantalla «Notas» de la app) ----
// Lee el libro de calificaciones de cada curso con la sesión del perfil y lo guarda en la carpeta de datos de la app (fuera del Brain y de Git).
// Solo lectura: no cambia nada en Blackboard ni en el Brain.
const num = (s) => parseFloat(String(s).replace(',', '.'));
function filaNota(r) {
  const m = (r.nota || '').match(/^(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)$/);
  return { nombre: r.nombre, estado: r.estado || '', fecha: isoFecha(r.fecha), nota: m ? num(m[1]) : null, max: m ? num(m[2]) : null, notaTexto: m ? `${m[1]}/${m[2]}` : '', sinCalificar: /^Sin calificar$/i.test(r.nota || '') };
}
// El texto de la página mete ruido entre las filas: paginador («Página 1 de 1»), «La calificación está completa.» (marca de la fila anterior) y la asistencia (no es un trabajo ni un examen)
const RUIDO_NOTAS = /^(la calificaci[oó]n est[aá] (in)?completa\.?|calificaci[oó]n final\b.*|final grade\b.*|p[aá]gina(\s+\d+)?(\s+de\s+\d+)?|page(\s+\d+)?(\s+of\s+\d+)?|(de|of)\s+\d+|\d+)$/i;
const ANOT_NOTAS = /^(\((?:atrasado|tarde|late)\)|No se entreg[oó] ning[uú]n intento|Se entreg|Intento\s+\d+|Intentos? posibles|\d+ intentos? posibles|Borrador guardado|Sin abrir)$|^(No se entreg|Se entreg|Intento\s+\d+|Intentos? posibles|Attempt\s+\d+|Unlimited attempts|Draft saved)/i;
function limpiaFilas(filas) {
  const out = [];
  for (const r of filas || []) {
    const n = String(r.nombre || '').trim(), p = out[out.length - 1];
    if (RUIDO_NOTAS.test(n)) { if (/est[aá] completa/i.test(n) && p) p.completa = true; continue; }
    if (ANOT_NOTAS.test(n)) {   // una anotación que quedó como fila (datos guardados con el lector anterior): sus datos son de la fila anterior
      if (p) { if (!p.estado && /^Sin abrir$/i.test(n)) p.estado = 'Sin abrir'; if (!p.estado && r.estado) p.estado = r.estado; if (!p.fecha && r.fecha) p.fecha = r.fecha; if (p.nota == null && r.nota != null) { p.nota = r.nota; p.max = r.max; p.notaTexto = r.notaTexto; } if (!p.sinCalificar && r.sinCalificar) p.sinCalificar = true; }
      continue;
    }
    if (/^asistencia$/i.test(n) || /^continuo$/i.test(r.estado || '')) continue;
    out.push(r);
  }
  return out;
}
// Qué notas son nuevas o han cambiado respecto a la lectura anterior (solo de cursos que ya estaban en ella: la primera lectura es el punto de partida y no avisa)
// Clave: curso + nombre + orden entre los elementos con ese mismo nombre (dos «Test» con notas distintas avisaban de «nota nueva» en cada lectura)
const clavesFilas = (sigla, filas) => { const n = new Map(); return (filas || []).map(f => { const k = sigla + '|' + f.nombre, i = (n.get(k) || 0) + 1; n.set(k, i); return [k + '#' + i, f]; }); };
function cambiosNotas(prev, nuevo) {
  const antes = new Map(), cursos = new Set(); for (const c of prev || []) { cursos.add(c.sigla); for (const [k, f] of clavesFilas(c.sigla, c.filas)) antes.set(k, f); }
  const out = [];
  for (const c of nuevo || []) { if (!cursos.has(c.sigla)) continue; for (const [k, f] of clavesFilas(c.sigla, c.filas)) {
    if (f.nota == null) continue; const a = antes.get(k), base = { sigla: c.sigla, nombre: f.nombre, nota: f.nota, max: f.max, notaTexto: f.notaTexto };
    if (!a || a.nota == null) out.push({ ...base, tipo: 'nueva' }); else if (a.nota !== f.nota || a.max !== f.max) out.push({ ...base, tipo: 'cambiada', antes: a.notaTexto });
  } }
  return out;
}
let notasCache = null;
// El aviso de «nota nueva» guardado por un lector anterior puede traer filas que no son elementos («(Atrasado)», «Calificación final: …»)
const limpiaAviso = (u) => { if (!u || !Array.isArray(u.lista)) return u || null; const lista = u.lista.filter(x => !RUIDO_NOTAS.test(String(x.nombre || '').trim()) && !ANOT_NOTAS.test(String(x.nombre || '').trim())); return lista.length ? { ...u, lista } : null; };
function notasEstado() {
  if (!CTX) return { status: 'no-aplica' };
  if (!CTX.campus) return { status: 'sin-campus' };
  if (!notasCache) { try { notasCache = JSON.parse(fs.readFileSync(CTX.notasFile, 'utf8')); } catch { notasCache = { cursos: [], leido: null }; } }
  return { status: notasCache.leido ? 'ok' : 'nunca', leido: notasCache.leido, ultimosCambios: limpiaAviso(notasCache.ultimosCambios), cursos: (notasCache.cursos || []).map(c => ({ ...c, filas: limpiaFilas(c.filas) })) };
}
let leyendoNotas = null;
async function notasLeer(vault) {
  if (!CTX || !CTX.campus) return { ok: false, msg: 'Añade la URL de tu campus en el perfil' };
  if (leyendoNotas) return leyendoNotas;
  const g = gen, c0 = CTX, vale = () => g === gen && c0 === CTX;   // perfil con el que empezó: si cambia, no se escribe nada
  const p = (async () => {
    CTX.vault = vault; const cursosOut = [], avisos = []; notasEstado();   // carga lo guardado para no perderlo si una lectura sale incompleta
    const cache0 = notasCache;
    try {
      for (const c of await cursos()) {
        if (!vale()) throw new Cambio('perfil');
        try {
          const l = await leerNotas(c), txt = l.t, completo = PAGINADOR.test(txt), filas = limpiaFilas(parseNotas(txt, { mdy: l.mdy }).map(filaNota)), prev = ((notasCache && notasCache.cursos) || []).find(x => x.sigla === c.sigla);
          if (!filas.length && !completo && prev && (prev.filas || []).length) { cursosOut.push({ ...prev, antiguo: true }); continue; }   // lectura incompleta: no se pierde lo que ya se había leído
          cursosOut.push({ sigla: c.sigla, nombre: c.nombre, filas, ...(filas.length ? {} : { muestra: txt.slice(Math.max(0, txt.search(/Nombre del elemento|Item name/i)), Math.max(0, txt.search(/Nombre del elemento|Item name/i)) + 700) }) }); }   // sin filas: se guarda un trozo del texto de la página para poder ver por qué
        catch (e) { if (e instanceof NeedLogin || e instanceof Cambio) throw e; avisos.push(`${c.sigla.toUpperCase()}: ${e.message}`); }
      }
      if (!vale()) throw new Cambio('perfil');
      if (!cursosOut.length) return { ok: false, msg: avisos[0] || 'Blackboard no devolvió ningún curso que coincida con tus asignaturas' };
      notasCache = cache0; const cambios = notasCache && notasCache.leido ? cambiosNotas(notasCache.cursos, cursosOut) : [];
      notasCache = { leido: new Date().toISOString(), cursos: cursosOut, ultimosCambios: cambios.length ? { fecha: new Date().toISOString(), lista: cambios } : (notasCache && notasCache.ultimosCambios) || null };
      try { fs.writeFileSync(c0.notasFile, JSON.stringify(notasCache)); } catch {}
      return { ok: true, avisos, cambios, ...notasEstado() };
    } catch (e) {
      if (e instanceof Cambio || !vale()) return { ok: false, msg: 'Se cambió de perfil durante la lectura' };
      return e instanceof NeedLogin ? { ok: false, login: true } : { ok: false, msg: String(e.message || e) };
    }
  })().finally(() => { if (leyendoNotas === p) leyendoNotas = null; });
  leyendoNotas = p; return p;
}
module.exports = { init, notasEstado, notasLeer, _filaNota: filaNota, _cambiosNotas: cambiosNotas, _limpiaFilas: limpiaFilas, escanear, aplicar, cancelar, setProgreso, _parseNotas: parseNotas, _casar: casar, _isoFecha: isoFecha, _cambios: cambios, _embebidos: embebidos, _fechaElemento: fechaElemento, _ficheros: ficheros, _init: (ctx) => { gen++; CTX = ctx; hechos = new Set(); }, _paginas: paginas, _cursos: cursos, NeedLogin };
