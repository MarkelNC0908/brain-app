// Campus virtuales: elige el conector según el tipo de campus del perfil (Blackboard, Moodle, Canvas o calendario iCal)
// y le da la misma interfaz de «avisos» e «ingesta» que usa la app.
const { session, BrowserWindow, Notification } = require('electron');
const fs = require('fs');
const { asignaturas, siglaDeCurso, nombreCarpeta } = require('./cursos');
const M = require('./matcher');
const dashboard = require('./dashboard');
const { NeedLogin } = require('./lms-comun');
const L = require('./layout');
const R = require('./diagnostico');
const SC = require('./sesion-campus');

const TIPOS = { blackboard: 'Blackboard', moodle: 'Moodle', canvas: 'Canvas', ical: 'Calendario iCal' };
const VENTANA_DIAS = 45;
const MAX_AUTO = 200 * 1048576;   // la ingesta automática no baja nada de más de 200 MB (ni vídeos de tamaño desconocido)
const PLAZO_API = 30000;   // tiempo máximo de cada petición al campus (las descargas, que llevan su propia señal, no lo tienen)

function crear(ad) {
  // ---------------- AVISOS (novedades) ----------------
  let cfg = null, st = vacio(), running = null, loginWin = null, gen = 0;   // gen: sube con cada init(); lo que empezó con otro perfil se descarta
  function vacio() { return { seen: [], novedades: [], lastCheck: null, status: 'nunca', msg: 'Sin revisar todavía', baseline: false }; }
  const save = () => { try { if (cfg) fs.writeFileSync(cfg.stateFile, JSON.stringify(st)); } catch {} };
  const api = (c) => ({ campus: c.campus, fetch: (u, o = {}) => { const url = /^https?:/i.test(u) ? u : c.campus + u, op = { ...o, signal: o.signal || AbortSignal.timeout(PLAZO_API) }; return c.partition ? session.fromPartition(c.partition).fetch(url, { credentials: 'include', redirect: 'follow', ...op }) : fetch(url, op); } });
  const state = () => ({ status: st.status, msg: st.msg, lastCheck: st.lastCheck, novedades: st.novedades, sinVer: st.novedades.filter(n => !n.visto).length });
  const notificar = (t, b, click) => { try { if (!Notification.isSupported()) return; const n = new Notification({ title: t, body: b }); if (click) n.on('click', click); n.show(); } catch {} };

  const avisos = {
    init(ctx) {
      gen++; cfg = ctx; st = vacio(); running = null; try { if (ctx.partition) SC.protegeSesion(ctx.partition); } catch {} try { st = { ...st, ...JSON.parse(fs.readFileSync(ctx.stateFile, 'utf8')) }; } catch {}
      if (!ad.configurado(ctx)) { st.status = 'sin-campus'; st.msg = ad.sinSesion ? 'Añade la dirección de tu calendario iCal en el perfil' : 'Añade la URL de tu campus en el perfil para recibir avisos'; }
      if (loginWin && !loginWin.isDestroyed()) loginWin.destroy();
    },
    async check({ onClick, silencioso } = {}) {
      if (!cfg || !ad.configurado(cfg)) return state();
      if (running) return running;
      const g = gen, c = cfg, st0 = st, vale = () => g === gen;
      const p = (async () => {
        const st = st0;   // el estado del perfil con el que empezó la revisión
        try {
          const items = (await ad.novedades(c, api(c))).map(i => ({ ...i, sigla: (siglaDeCurso(i.curso || '', c.asignaturas()) || '').toUpperCase() || (i.curso || '·').slice(0, 14) }));
          if (!vale()) return state();
          st.lastCheck = new Date().toISOString();
          const vistas = new Set(st.seen), nuevas = items.filter(i => !vistas.has(i.key));
          if (!st.baseline) { st.baseline = true; st.msg = `${ad.etiqueta} enlazado: ${items.length} elementos como punto de partida`; }   // primera revisión: sin avisos
          else if (nuevas.length) {
            st.novedades = [...nuevas.map(i => ({ ...i, detectado: st.lastCheck, visto: false })), ...st.novedades].slice(0, 40);
            st.msg = `${nuevas.length} novedad(es) nueva(s) en ${ad.etiqueta}`;
            if (!silencioso) notificar(`${ad.etiqueta}: ${nuevas.length} novedad${nuevas.length > 1 ? 'es' : ''}`, nuevas.slice(0, 3).map(i => `${i.sigla} · ${i.texto}`).join('\n'), onClick);
          } else st.msg = `Sin novedades en ${ad.etiqueta}`;
          st.seen = [...new Set([...items.map(i => i.key), ...st.seen])].slice(0, 400); st.status = 'ok';
        } catch (e) {
          if (!vale()) return state();
          st.lastCheck = new Date().toISOString();
          if (e instanceof NeedLogin) { st.status = 'login'; st.msg = `Inicia sesión en ${ad.etiqueta} para recibir avisos`; }
          else { st.status = 'error'; st.msg = `Error al revisar ${ad.etiqueta}: ${String(e.message || e).slice(0, 120)}`; }
        } finally { if (vale()) save(); }
        return state();
      })().finally(() => { if (running === p) running = null; });
      running = p; return p;
    },
    state,
    marcarVistas() { st.novedades.forEach(n => { n.visto = true; }); save(); return state(); },
    abrir(onClosed) {   // devuelve { ok, msg } para que la pantalla diga por qué no se abre
      if (!cfg) { R.aviso('sesion', 'Iniciar sesión pulsado sin perfil activo'); return { ok: false, msg: 'No hay ningún perfil activo' }; }
      if (!ad.loginUrl) { R.aviso('sesion', `${ad.etiqueta} no usa inicio de sesión`); return { ok: false, msg: `${ad.etiqueta} no necesita iniciar sesión` }; }
      if (!ad.configurado(cfg)) { R.aviso('sesion', `Iniciar sesión pulsado sin URL de ${ad.etiqueta} en el perfil`); return { ok: false, msg: `Falta la URL de ${ad.etiqueta} en tu perfil (✎ Editar perfil)` }; }
      if (loginWin && !loginWin.isDestroyed()) { R.info('sesion', 'la ventana de inicio de sesión ya estaba abierta: se trae al frente'); if (loginWin.isMinimized()) loginWin.restore(); loginWin.show(); loginWin.focus(); return { ok: true, yaAbierta: true }; }
      loginWin = new BrowserWindow({ width: 1100, height: 800, title: ad.etiqueta, webPreferences: { partition: cfg.partition, contextIsolation: true, sandbox: true, nodeIntegration: false } });
      R.vigilaVentana(loginWin, 'sesion');
      const lw = loginWin; SC.manejaPopups(lw, cfg.campus || (ad.loginUrl && ad.loginUrl(cfg)), (url) => R.carga(lw, url, 'sesion'), (url) => R.aviso('sesion', `ventana emergente fuera de la app: ${R.limpiaUrl(url)}`));
      R.carga(loginWin, ad.loginUrl(cfg), 'sesion'); loginWin.on('closed', () => { loginWin = null; if (onClosed) onClosed(); });
      return { ok: true };
    },
  };

  // ---------------- INGESTA (ficheros, notas y plazos) ----------------
  let ctx = null, hechos = new Set(), ultimo = null, abortar = null, onProg = null, genI = 0, ocupado = null;   // ocupado: 'manual' o 'auto' (no se cruzan)
  // Ingesta automática: cursos ya leídos alguna vez (la primera pasada de un curso solo toma lo que hay como punto de partida, no baja nada)
  // y ficheros que vio entonces o después. Aparte de «hechos»: lo que la automática no baja sigue saliendo en la revisión manual.
  let autoCursos = new Set(), autoVistos = new Set();
  const saveH = () => { try { if (ctx) fs.writeFileSync(ctx.ingestaFile, JSON.stringify({ hechos: [...hechos].slice(-1500), autoCursos: [...autoCursos], autoVistos: [...autoVistos].slice(-5000) })); } catch {} };
  // Pantalla «Notas» con campus que no son Blackboard (Moodle, Canvas): mismo formato y misma caché (notasFile, fuera del Brain) que bbingest.
  // Solo lectura. La primera lectura es el punto de partida: no avisa de notas «nuevas».
  let notasCache = null, leyendoNotas = null;
  const BB = () => require('./bbingest');   // reutiliza filaNota y cambiosNotas (mismo formato de filas que la pantalla ya pinta)
  function notasEstado() {
    if (!ctx || !ad.notas) return { status: 'no-aplica' };
    if (!ad.configurado(ctx)) return { status: 'sin-campus', campus: ad.etiqueta };
    if (!notasCache) { try { notasCache = JSON.parse(fs.readFileSync(ctx.notasFile, 'utf8')); } catch { notasCache = { cursos: [], leido: null }; } }
    return { status: notasCache.leido ? 'ok' : 'nunca', campus: ad.etiqueta, leido: notasCache.leido, ultimosCambios: notasCache.ultimosCambios || null, cursos: notasCache.cursos || [] };
  }
  async function notasLeer(vault) {
    if (!ctx || !ad.notas) return { ok: false, msg: `${ad.etiqueta} no ofrece notas` };
    if (!ad.configurado(ctx)) return { ok: false, msg: 'Añade la URL de tu campus en el perfil' };
    if (leyendoNotas) return leyendoNotas;
    const c0 = ctx, g = genI;
    const p = (async () => {
      notasEstado(); const a = api(c0), asig = asignaturas(vault), out = [], avisosN = [];
      try {
        const cursos = (await ad.cursos(c0, a)).map(c => ({ ...c, sigla: siglaDeCurso(c.nombre, asig) })).filter(c => c.sigla);
        if (!cursos.length) return { ok: false, msg: `Ningún curso de ${ad.etiqueta} coincide con tus asignaturas: crea una carpeta por asignatura (en «Ingestar novedades» puedes crearlas a partir de tus cursos)` };
        for (const c of cursos) {
          try { out.push({ sigla: c.sigla, nombre: c.nombre, filas: (await ad.notas(c0, a, c, { todas: true })).map(BB()._filaNota) }); }
          catch (e) { if (e instanceof NeedLogin) throw e; avisosN.push(`${c.sigla.toUpperCase()}: ${e.message}`); }
        }
        if (g !== genI || c0 !== ctx) return { ok: false, msg: 'Se cambió de perfil durante la lectura' };
        const cambiosN = notasCache && notasCache.leido ? BB()._cambiosNotas(notasCache.cursos, out) : [];
        notasCache = { leido: new Date().toISOString(), cursos: out, ultimosCambios: cambiosN.length ? { fecha: new Date().toISOString(), lista: cambiosN } : (notasCache && notasCache.ultimosCambios) || null };
        try { fs.writeFileSync(c0.notasFile, JSON.stringify(notasCache)); } catch {}
        return { ok: true, avisos: avisosN, cambios: cambiosN, ...notasEstado() };
      } catch (e) { return e instanceof NeedLogin ? { ok: false, login: true } : { ok: false, msg: String(e.message || e) }; }
    })().finally(() => { if (leyendoNotas === p) leyendoNotas = null; });
    leyendoNotas = p; return p;
  }
  // Lee el campus y prepara la lista de ficheros y cambios (no toca «ultimo»: la usan la revisión manual y la automática)
  async function leer(vault, hoy) {
    if (!ctx || !ad.configurado(ctx)) return { ok: false, msg: ad.sinSesion ? 'Añade la dirección de tu calendario iCal en el perfil' : 'Añade la URL de tu campus en el perfil' };
    const a = api(ctx), asig = asignaturas(vault), g = genI, c0 = ctx;
    try {
      let cursos = [], ficheros = [], cambios = [], avisosTxt = [], sinCasar = [];
      if (ad.cursos) {
        const todos = (await ad.cursos(c0, a)).map(c => ({ ...c, sigla: siglaDeCurso(c.nombre, asig) }));
        cursos = todos.filter(c => c.sigla);
        // Cursos del campus sin carpeta de asignatura: la pantalla ofrece crearlas (antes salía una lista vacía sin explicación)
        sinCasar = todos.filter(c => !c.sigla).map(c => ({ courseId: c.courseId, nombre: c.nombre, carpeta: nombreCarpeta(c.nombre) }));
        if (sinCasar.length && !L.esBrain(vault)) avisosTxt.push(cursos.length ? `${sinCasar.length} curso(s) de ${ad.etiqueta} no coinciden con ninguna carpeta de asignatura` : `Ningún curso de ${ad.etiqueta} coincide con las carpetas de tu carpeta de apuntes`);
      }
      if (ad.ficheros) {
        const desde = new Date(Date.now() - VENTANA_DIAS * 864e5).toISOString(), propias = {};
        for (const f of await ad.ficheros(c0, a, cursos, desde)) {
          if (hechos.has(f.id) || (f.idAntiguo && hechos.has(f.idAntiguo))) continue;   // idAntiguo: id con el que se guardó en versiones anteriores
          const cache = propias[f.sigla] ||= { brain: M.textoBrain(vault, f.sigla), entrada: (() => { try { return fs.readdirSync(L.dirEntrada(vault, f.sigla)).map(M.norm); } catch { return []; } })() };
          const n = M.norm(f.nombre); ficheros.push({ ...f, video: f.video || M.esVideo(f.nombre), enEntrada: cache.entrada.includes(n), ingestado: M.yaEnBrain(cache.brain, f.nombre) || (!!f.url && f.tipo === 'enlace' && cache.brain.includes(M.norm(f.url))) });
        }
        ficheros.sort((x, y) => (x.creado < y.creado ? 1 : -1));
      }
      if (ad.notas) for (const c of cursos) { try { cambios.push(...M.cambios(vault, hoy, await ad.notas(c0, a, c), c.sigla)); } catch (e) { if (e instanceof NeedLogin) throw e; avisosTxt.push(`${c.sigla.toUpperCase()}: ${e.message}`); } }
      if (ad.plazos) {   // plazos que el campus anuncia y el Brain aún no tiene: se proponen como entregas «Por hacer»
        const items = dashboard.build(vault, hoy).items;
        for (const p of await ad.plazos(c0, a, cursos, asig)) {
          if (!p.sigla || !p.fecha || p.fecha < hoy) continue; const S = p.sigla.toUpperCase();
          const fila = { nombre: p.titulo, fecha: p.fecha.split('-').reverse().join('/') };
          if (M.casar(fila, items.filter(i => i.sigla === S)) || cambios.some(c => c.sigla === p.sigla && M.parecido(c.titulo, p.titulo))) continue;
          cambios.push({ tipo: 'crear', sigla: p.sigla, titulo: p.titulo, col: 'todo', nota: '', card: { sigla: S, titulo: p.titulo, fecha: p.fecha, fuente: 'campus' }, bb: p.titulo, plazo: true });
        }
      }
      cambios.forEach((x, i) => { x.id = 'c' + i; });
      if (g !== genI || c0 !== ctx) return { ok: false, msg: 'Se cambió de perfil durante la revisión' };
      return { ok: true, ficheros, cambios, avisos: avisosTxt, sinCasar, cursosIds: cursos.map(c => String(c.courseId)) };
    } catch (e) { return e instanceof NeedLogin ? { ok: false, login: true } : { ok: false, msg: String(e.message || e) }; }
  }
  async function aplicarSel(vault, hoy, lista, idsF, idsC, descartar, opt = {}) {
    const res = { descargados: [], errores: [], cambios: [], descartados: 0, enlaces: 0 }, a = api(ctx), g = genI, cambio = () => ({ ok: false, msg: 'Se cambió de perfil durante la ingesta' });
    abortar = new AbortController();
    const sel = lista.ficheros.filter(f => idsF.includes(f.id)), bajar = sel.filter(f => f.tipo !== 'enlace'); let k = 0;
    for (const f of bajar) {
      k++;
      try {
        const d = await ad.descargar(ctx, a, f, abortar.signal);   // { resp, nombre }: se guarda por trozos, con progreso y cancelación
        res.descargados.push(await M.guardarStream(vault, f.sigla, d.nombre || f.nombre, d.resp, { ruta: f.ruta, signal: abortar.signal, max: opt.max, onProgress: (h, t) => onProg && onProg({ nombre: f.nombre, hecho: h, total: t, idx: k, n: bajar.length }) })); hechos.add(f.id);
      } catch (e) { if (g !== genI) return cambio(); if (e instanceof NeedLogin) return { ok: false, login: true }; res.errores.push(`${f.nombre}: ${abortar.signal.aborted ? 'cancelada' : e.message}`); if (abortar.signal.aborted) break; }
      if (g !== genI) return cambio();
    }
    const porAsig = {}; for (const f of sel.filter(f => f.tipo === 'enlace')) (porAsig[f.sigla] ||= []).push(f);
    for (const [sg, lst] of Object.entries(porAsig)) { try { res.enlaces += M.guardarEnlaces(vault, sg, lst).n; lst.forEach(f => hechos.add(f.id)); } catch (e) { res.errores.push(`enlaces de ${sg}: ${e.message}`); } }
    abortar = null;
    for (const c of lista.cambios.filter(c => idsC.includes(c.id))) {
      try { dashboard.move(vault, c.card, c.col, c.nota, hoy, c.tipo === 'crear' ? { creada: true } : undefined); res.cambios.push(`${c.sigla.toUpperCase()} · ${c.titulo}`); } catch (e) { res.errores.push(`${c.titulo}: ${e.message}`); }
    }
    for (const f of lista.ficheros.filter(f => descartar.includes(f.id))) { hechos.add(f.id); res.descartados++; }
    saveH(); res.ok = true; return res;
  }
  const ingesta = {
    init(c) {
      genI++; if (abortar) try { abortar.abort(); } catch {} ctx = c; hechos = new Set(); autoCursos = new Set(); autoVistos = new Set(); ultimo = null; notasCache = null; leyendoNotas = null; ocupado = null;
      try { const j = JSON.parse(fs.readFileSync(c.ingestaFile, 'utf8')); hechos = new Set(j.hechos || []); autoCursos = new Set(j.autoCursos || []); autoVistos = new Set(j.autoVistos || []); } catch {}
    },
    ...(ad.notas && ad.cursos ? { notasEstado, notasLeer } : {}),
    async escanear(vault, hoy) {
      if (ocupado) return { ok: false, msg: 'La ingesta automática está trabajando: vuelve a intentarlo en un momento' };
      ultimo = null; ocupado = 'manual'; const g = genI;
      try { const r = await leer(vault, hoy); if (r.ok) ultimo = { ficheros: r.ficheros, cambios: r.cambios, sinCasar: r.sinCasar }; return r.ok ? { ...r, sinCasar: L.esBrain(vault) ? [] : r.sinCasar } : r; }
      finally { if (g === genI) ocupado = null; }
    },
    // Crea en una carpeta de apuntes (no en un Brain) una subcarpeta por cada curso elegido de la última revisión. Nunca borra ni sobrescribe.
    crearCarpetas(vault, ids) {
      if (!ultimo || !ultimo.sinCasar) return { ok: false, msg: 'Primero hay que revisar el campus' };
      if (L.esBrain(vault)) return { ok: false, msg: 'En un Brain las asignaturas se crean en 02-Asignaturas con su ficha' };
      const creadas = [], errores = [];
      for (const c of ultimo.sinCasar.filter(x => ids.includes(x.courseId))) {
        const dir = require('path').join(vault, c.carpeta);
        try { if (fs.existsSync(dir)) errores.push(`${c.carpeta}: ya existe`); else { fs.mkdirSync(require('path').join(dir, 'entregas'), { recursive: true }); creadas.push(c.carpeta); } } catch (e) { errores.push(`${c.carpeta}: ${e.message}`); }   // con «entregas/» la carpeta ya cuenta como asignatura aunque aún no tenga apuntes
      }
      return { ok: true, creadas, errores };
    },
    cancelar() { if (abortar) abortar.abort(); },
    setProgreso(cb) { onProg = cb; },
    async aplicar(vault, hoy, idsF, idsC, descartar) {
      if (!ultimo) return { ok: false, msg: 'Primero hay que escanear' };
      if (ocupado) return { ok: false, msg: 'La ingesta automática está trabajando: vuelve a intentarlo en un momento' };
      ocupado = 'manual'; const g = genI; try { return await aplicarSel(vault, hoy, ultimo, idsF, idsC, descartar); } finally { if (g === genI) ocupado = null; }
    },
    // Ingesta automática (opción de Ajustes): lee el campus y aplica lo mismo que viene marcado por defecto en el panel —ficheros que aún
    // no tienes, enlaces de vídeo nuevos y cambios de entregas y notas— salvo las entregas con el plazo ya vencido, que siguen esperando a
    // que las marques. Nada de más de 200 MB (se corta la descarga si el campus no dio el tamaño) ni vídeos de tamaño desconocido.
    // La primera pasada de cada curso no baja ficheros: lo que ya hay es el punto de partida (Moodle no da fechas y bajaría el curso entero);
    // sigue disponible en la revisión manual. No borra ni sobrescribe nada. Si hay una ingesta manual en curso, no hace nada.
    async auto(vault, hoy) {
      if (ocupado) return { ok: false, ocupado: true };
      ocupado = 'auto'; const g = genI;
      try {
        const r = await leer(vault, hoy); if (!r.ok) return r;
        const curso = (x) => String(x.courseId || x.sigla || ''), nuevos = new Set([...(r.cursosIds || []), ...r.ficheros.map(curso)].filter(k => k && !autoCursos.has(k)));
        const f = r.ficheros.filter(x => !nuevos.has(curso(x)) && !autoVistos.has(x.id) && (x.tipo === 'enlace' ? !x.ingestado : !x.enEntrada && !x.ingestado && !(x.size > MAX_AUTO) && !(x.video && !x.size)));
        const c = r.cambios.filter(x => !x.vencida);
        nuevos.forEach(k => autoCursos.add(k)); r.ficheros.forEach(x => autoVistos.add(x.id));   // lo que no se baja ahora queda para la revisión manual
        if (!f.length && !c.length) { saveH(); return { ok: true, descargados: [], cambios: [], enlaces: 0, errores: [], sinCasar: r.sinCasar.length, puntoDePartida: nuevos.size }; }
        const res = await aplicarSel(vault, hoy, r, f.map(x => x.id), c.map(x => x.id), [], { max: MAX_AUTO });
        return { ...res, sinCasar: r.sinCasar.length, puntoDePartida: nuevos.size };
      } finally { if (g === genI) ocupado = null; }
    },
  };
  return { avisos, ingesta };
}

// Blackboard conserva sus módulos específicos (lectura de «Actividad» y del libro de calificaciones); el resto usa conectores
const cache = {};
function para(tipo) {
  if (tipo === 'moodle' || tipo === 'canvas' || tipo === 'ical') return cache[tipo] ||= crear(require('./' + tipo));
  return cache.blackboard ||= { avisos: require('./blackboard'), ingesta: require('./bbingest') };
}
module.exports = { para, TIPOS, crear };
