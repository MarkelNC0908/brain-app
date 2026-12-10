// Conector de Moodle: usa TU sesión (la misma que la del navegador) y el servicio AJAX que usa la propia web de Moodle,
// por lo que no hace falta ningún token ni instalar nada. Sin credenciales: la sesión se inicia en una ventana de la app.
const { NeedLogin, entidades, quitaTags, dmy, iso, coma } = require('./lms-comun');
const { siglaDeCurso } = require('./cursos');
const unix = (ms) => Math.floor(ms / 1000);

async function sesskey(ctx, api) {
  if (ctx._sk && Date.now() - ctx._skAt < 5 * 60e3) return ctx._sk;
  const r = await api.fetch('/my/'), html = await r.text();
  if (/\/login\/(index\.php)?(\?|$)/.test(r.url) || !/"sesskey":"/.test(html)) throw new NeedLogin('login');
  ctx._sk = html.match(/"sesskey":"([A-Za-z0-9]+)"/)[1]; ctx._skAt = Date.now(); return ctx._sk;
}
async function ajax(ctx, api, metodo, args) {
  const sk = await sesskey(ctx, api);
  const r = await api.fetch(`/lib/ajax/service.php?sesskey=${sk}&info=${metodo}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify([{ index: 0, methodname: metodo, args }]) });
  if (!r.ok) throw new Error(`Moodle respondió ${r.status}`);
  const j = await r.json(), x = Array.isArray(j) ? j[0] : j;
  // Sesión caducada (p. ej. al reiniciar la app: la cookie de Moodle es de sesión): Moodle lo dice con este código; se pide iniciar sesión
  if (x && x.error && x.exception && /^(servicerequireslogin|requireloginerror|invalidsesskey)$/.test(x.exception.errorcode || '')) { ctx._sk = null; throw new NeedLogin('login'); }
  if (!x || x.error) throw new Error((x && x.exception && x.exception.message) || 'Moodle devolvió un error');
  return x.data;
}
const limpiaNombre = (n) => String(n || '').replace(/\s+(is due|vence|está en fecha de entrega|cierra|closes|opens|abre|está previsto)\.?$/i, '').trim();
// Moodle solo admite limitnum entre 1 y 50 («Limit must be between 1 and 50», visto en el Moodle de la UCM): se pide por páginas
// de 50 y se sigue desde el último evento (aftereventid), con un máximo de 4 páginas
const POR_PAGINA = 50, MAX_PAGINAS = 4;
async function eventos(ctx, api, desdeMs) {
  const todos = []; let despues = 0;
  for (let i = 0; i < MAX_PAGINAS; i++) {
    const args = { timesortfrom: unix(desdeMs), limitnum: POR_PAGINA, limittononsuspendedevents: true };
    if (despues) args.aftereventid = despues;
    const d = await ajax(ctx, api, 'core_calendar_get_action_events_by_timesort', args), ev = (d && d.events) || [];
    todos.push(...ev);
    if (ev.length < POR_PAGINA || !ev[ev.length - 1].id) break;
    despues = ev[ev.length - 1].id;
  }
  return todos;
}

// ---- Lectura de páginas del curso (HTML de Moodle 4.x; comprobado con el Moodle 4.5 de la UCM) ----
// Enlaces a actividades de un tipo (resource, folder, assign, url, forum…) en la página del curso, sin repetir
function actividades(html, mods) {
  const out = [], vistos = new Set(), re = new RegExp(`<a[^>]+href="([^"]*\\/mod\\/(${mods})\\/view\\.php\\?id=(\\d+))[^"]*"[^>]*>([\\s\\S]*?)<\\/a>`, 'gi');
  for (const m of html.matchAll(re)) { const k = m[2] + m[3]; if (vistos.has(k)) continue; vistos.add(k); out.push({ mod: m[2], id: m[3], href: entidades(m[1]), nombre: quitaTags(m[4]) }); }
  return out;
}
// Ficheros de una página de actividad, solo del área indicada (p. ej. «mod_folder/content», «mod_assign/introattachment»).
// En las tareas así no entran las entregas del propio alumno (assignsubmission_file), solo el enunciado.
function ficherosDePagina(html, area, campus) {
  const out = [], vistos = new Set(), host = (() => { try { return new URL(campus).host; } catch { return ''; } })();
  for (const m of html.matchAll(/href="([^"]*\/pluginfile\.php\/[^"]+)"/gi)) {
    const url = entidades(m[1]).replace(/[?&]forcedownload=1/, ''); let u; try { u = new URL(url); } catch { continue; }
    if (u.host !== host || !u.pathname.includes('/' + area + '/')) continue;
    const nombre = (() => { try { return decodeURIComponent(u.pathname.split('/').pop()); } catch { return u.pathname.split('/').pop(); } })();
    if (!nombre || vistos.has(u.pathname)) continue; vistos.add(u.pathname); out.push({ url: u.origin + u.pathname, nombre });
  }
  return out;
}
const ES_VIDEO = /v[ií]deo|youtube|vimeo|panopto|echo|kaltura|grabaci|clase grabada|recording/i;
// Foro de avisos del curso (el «Avisos»/«Novedades» que crea Moodle): se elige por nombre y, si no, el primero de la página
const FORO_AVISOS = /avisos|anuncios|novedades|tabl[oó]n|announcements|news/i;
function discusiones(html) {
  const out = [];
  for (const tr of html.split(/<tr\b/i).slice(1)) {
    const d = (tr.match(/discuss\.php\?d=(\d+)/) || [])[1], t = tr.match(/<a[^>]*discuss\.php\?d=\d+[^>]*>([\s\S]*?)<\/a>/), ts = +((tr.match(/data-timestamp="?(\d{9,})/) || [])[1] || 0);
    const titulo = t ? quitaTags(t[1]) : ''; if (d && titulo && !out.some(x => x.d === d)) out.push({ d, titulo, ts });
  }
  return out;
}
// Fila del informe de calificaciones de Moodle 4.x: el tipo («Tarea», «Ítem manual», «Asistencia») va en una etiqueta aparte
// y el nombre en .rowtitle; si no hay .rowtitle (versiones anteriores) se usa la celda entera
function filaCalificacion(tr) {
  const n = tr.match(/class="[^"]*column-itemname[^"]*"[^>]*>([\s\S]*?)<\/t[hd]>/i), g = tr.match(/class="[^"]*column-grade[^"]*"[^>]*>([\s\S]*?)<\/td>/i), rg = tr.match(/class="[^"]*column-range[^"]*"[^>]*>([\s\S]*?)<\/td>/i);
  if (!n || !g) return null;
  const celda = n[1], rt = celda.match(/class="rowtitle"[^>]*>([\s\S]*?)<\/div>/i), nombre = quitaTags(rt ? rt[1] : celda);
  const tipo = ((celda.match(/<span[^>]*title="([^"]+)"[^>]*>/i) || [])[1] || (celda.match(/<img[^>]*alt="([^"]+)"/i) || [])[1] || '').trim();
  const asistencia = /\/attendance\//.test(celda) || /^asistencia$/i.test(tipo);
  const total = /total del curso|course total/i.test(nombre) || /column-itemname[^"]*\b(baggb|baggt)\b/.test(tr) || /^c[aá]lculo total$/i.test(tipo);
  const gt = quitaTags(g[1]), rgt = rg ? quitaTags(rg[1]) : '', partes = rgt.split(/\s*[–—]\s*|\s+-\s+/), max = partes.length === 2 ? parseFloat(partes[1].replace(',', '.')) : NaN;
  const nota = /^-?\d+(?:[.,]\d+)?$/.test(gt) ? parseFloat(gt.replace(',', '.')) : NaN;
  return { nombre, tipo, asistencia, total, nota, max, sinCalificar: !gt || gt === '-' };
}

// Página de una tarea (mod/assign): estado de la entrega y de la calificación por la clase CSS de la celda (no depende del idioma),
// nota «8,75 / 10,00» y plazo del bloque de fechas («Cierre: viernes, 4 de diciembre de 2026, 09:00»; también «Fecha de entrega», «Due»)
const MESES = { enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10, noviembre: 11, diciembre: 12, january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7, august: 8, september: 9, october: 10, november: 11, december: 12 };
function estadoTarea(html) {
  const fechas = quitaTags((html.match(/data-region="activity-dates"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/i) || html.match(/data-region="activity-dates"[^>]*>([\s\S]{0,800})/i) || [])[1] || '');
  const m = fechas.match(/(?:cierre|fecha de entrega|vencimiento|fecha l[ií]mite|due|closes?)\s*:\s*(?:[^,\d]+,\s*)?(\d{1,2})\s+(?:de\s+)?([a-záéíóú]+)\s+(?:de\s+)?(\d{4})/i);
  const mes = m && MESES[m[2].toLowerCase()], fecha = mes ? `${m[1].padStart(2, '0')}/${String(mes).padStart(2, '0')}/${m[3]}` : '';
  const enviado = /class="[^"]*\bsubmissionstatussubmitted\b/.test(html), borrador = /class="[^"]*\bsubmissionstatusdraft\b/.test(html), hayEstado = /class="[^"]*\bsubmissionstatus|Todav[ií]a no se han realizado env[ií]os|No attempt|Nothing has been submitted/i.test(html);
  const calificado = /class="[^"]*\bsubmissiongraded\b/.test(html);
  const n = quitaTags(html).match(/(?:Calificaci[oó]n|Grade)\s+(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/i);
  if (!hayEstado && !fecha) return null;   // tarea sin entrega en línea ni plazo (p. ej. un test hecho en clase): no aporta nada al dashboard
  const nota = calificado && n ? `${coma(parseFloat(n[1].replace(',', '.')))}/${coma(parseFloat(n[2].replace(',', '.')))}` : '';
  return { fecha, estado: nota ? 'Calificado' : enviado ? 'Enviado' : borrador ? 'Borrador (no enviado)' : 'No enviado', nota };
}
const clave = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

module.exports = {
  id: 'moodle', etiqueta: 'Moodle',
  configurado: (ctx) => !!ctx.campus,
  loginUrl: (ctx) => ctx.campus + '/login/index.php',
  async cursos(ctx, api) {
    const d = await ajax(ctx, api, 'core_course_get_enrolled_courses_by_timeline_classification', { offset: 0, limit: 0, classification: 'all', sort: 'fullname', customfieldname: '', customfieldvalue: '' });
    return ((d && d.courses) || []).map(c => ({ courseId: String(c.id), nombre: c.fullname || c.shortname }));
  },
  // Novedades: plazos del calendario (14 días atrás en adelante) y avisos publicados en el foro de avisos de cada curso (últimos 30 días)
  async novedades(ctx, api) {
    const ev = await eventos(ctx, api, Date.now() - 14 * 864e5);
    const out = ev.map(e => ({ key: `${e.id}|${e.timesort}`, fecha: dmy(e.timesort * 1000), curso: (e.course && e.course.fullname) || '', texto: `${limpiaNombre(e.activityname || e.name)} · vence ${dmy(e.timesort * 1000)}`, href: e.url || '' }));
    try { out.push(...await module.exports.avisosForo(ctx, api)); } catch (e) { if (e instanceof NeedLogin) throw e; }   // si falla el foro, quedan los plazos
    return out;
  },
  async avisosForo(ctx, api, dias = 30) {
    // Qué foro es el de avisos en cada curso: se averigua una vez cada 12 h (cuesta leer la página de cada curso)
    if (!ctx._foros || Date.now() - ctx._forosAt > 12 * 3600e3) {
      const foros = [];
      for (const c of await module.exports.cursos(ctx, api)) {
        const r = await api.fetch(`/course/view.php?id=${c.courseId}`); if (!r.ok) continue;
        const foros_ = actividades(await r.text(), 'forum'), f = foros_.find(x => FORO_AVISOS.test(x.nombre)) || foros_[0]; if (f) foros.push({ id: f.id, curso: c.nombre });
      }
      ctx._foros = foros; ctx._forosAt = Date.now();
    }
    const out = [], desde = Date.now() / 1000 - dias * 86400;
    for (const f of ctx._foros) {
      const r = await api.fetch(`/mod/forum/view.php?id=${f.id}`); if (!r.ok) continue;
      for (const x of discusiones(await r.text())) if (!x.ts || x.ts >= desde) out.push({ key: `foro|${x.d}`, fecha: x.ts ? dmy(x.ts * 1000) : '', curso: f.curso, texto: `📣 ${x.titulo}`, href: `${ctx.campus}/mod/forum/discuss.php?d=${x.d}` });
    }
    return out;
  },
  async plazos(ctx, api, _cursos, asig) {
    const ev = await eventos(ctx, api, Date.now());
    return ev.filter(e => e.timesort * 1000 >= Date.now() - 864e5).map(e => ({ sigla: siglaDeCurso((e.course && e.course.fullname) || '', asig), titulo: limpiaNombre(e.activityname || e.name), fecha: iso(e.timesort * 1000) })).filter(p => p.sigla && p.titulo);
  },
  // Ficheros del curso: recursos, ficheros dentro de carpetas y enunciados adjuntos a las tareas (no las entregas del alumno);
  // los enlaces a vídeos y grabaciones se anotan como enlace (no se pueden bajar)
  async ficheros(ctx, api, cursos) {
    const out = [];
    for (const c of cursos) {
      const r = await api.fetch(`/course/view.php?id=${c.courseId}`); if (!r.ok) continue; const html = await r.text(), base = { courseId: c.courseId, ruta: '', creado: '', sigla: c.sigla };
      for (const a of actividades(html, 'resource')) if (a.nombre) out.push({ ...base, id: `${c.courseId}/${a.id}`, contentId: a.id, nombre: a.nombre });
      for (const a of actividades(html, 'folder|assign')) {
        let p; try { p = await api.fetch(`/mod/${a.mod}/view.php?id=${a.id}`); } catch (e) { if (e instanceof NeedLogin) throw e; continue; }
        if (!p.ok) continue;
        for (const f of ficherosDePagina(await p.text(), a.mod === 'folder' ? 'mod_folder/content' : 'mod_assign/introattachment', ctx.campus || api.campus))
          out.push({ ...base, id: `${c.courseId}/${a.mod[0]}${a.id}/${f.nombre}`, contentId: a.id, nombre: f.nombre, url: f.url, ruta: a.nombre });
      }
      for (const a of actividades(html, 'url|kalvidres|panopto|hvp'))
        if (a.nombre && ES_VIDEO.test(a.nombre + ' ' + a.href)) out.push({ ...base, id: `${c.courseId}/u${a.id}`, tipo: 'enlace', video: true, contentId: a.id, nombre: a.nombre, url: a.href, curso: c.nombre });
    }
    return out;   // Moodle no expone la fecha de subida en la página: el filtro es «lo que aún no has descargado»
  },
  async descargar(ctx, api, f, signal) {
    let r;
    if (f.url) {   // fichero de una carpeta o enunciado de una tarea: enlace directo a pluginfile, solo del propio campus
      const campus = new URL(ctx.campus || api.campus), u = new URL(f.url);
      if (u.protocol !== 'https:' || u.host !== campus.host || !/\/pluginfile\.php\//.test(u.pathname)) throw new Error('Enlace de fichero fuera del campus');
      r = await api.fetch(u.href, { signal });
    } else {
      r = await api.fetch(`/mod/resource/view.php?id=${f.contentId}`, { signal });
      if ((r.headers.get('content-type') || '').includes('text/html')) {   // a veces Moodle enseña una página con el enlace al fichero
        if (/\/login\/(index\.php)?(\?|$)/.test(r.url || '')) throw new NeedLogin('login');
        // solo el fichero del recurso (área mod_resource/content) y del propio campus: el primer pluginfile de la página puede ser el favicon o el logo
        const m = ficherosDePagina(await r.text(), 'mod_resource/content', ctx.campus || api.campus)[0]; if (!m) throw new Error('Moodle no ofreció el fichero');
        r = await api.fetch(m.url, { signal });
      }
    }
    if (/\/login\/(index\.php)?(\?|$)/.test(r.url || '')) throw new NeedLogin('login');
    if (!r.ok || (r.headers.get('content-type') || '').includes('text/html')) throw new Error(`Moodle no entregó el fichero (HTTP ${r.status})`);
    const cd = r.headers.get('content-disposition') || '', fn = (cd.match(/filename\*=UTF-8''([^;]+)/i) || [])[1], fn2 = (cd.match(/filename="?([^";]+)"?/i) || [])[1];
    const nombre = fn ? decodeURIComponent(fn) : fn2 || decodeURIComponent((r.url || '').split('?')[0].split('/').pop() || f.nombre);
    // Si la cabecera trae caracteres corruptos (�), se usa el nombre del enlace con la extensión del fichero real
    const ext = ((r.url || '').split('?')[0].match(/\.[A-Za-z0-9]{2,5}$/) || [])[0] || '';
    return { resp: r, nombre: /�|ï¿½/.test(nombre) ? (f.nombre + (/\.[A-Za-z0-9]{2,5}$/.test(f.nombre) ? '' : ext)) : nombre };
  },
  // Informe de calificaciones del usuario. Para «Ingestar novedades», solo lo calificado; con { todas: true } (pantalla Notas) también lo pendiente.
  // Fuera la asistencia, el total del curso y lo que no es una nota numérica (p. ej. el «Ítem manual PROCEDENCIA» de la UCM)
  // Además se lee cada tarea del curso: así llegan al dashboard las enviadas sin nota («Entregado») y las no enviadas con su plazo («Por hacer»)
  async notas(ctx, api, curso, { todas = false } = {}) {
    const r = await api.fetch(`/grade/report/user/index.php?id=${curso.courseId}`); if (!r.ok) return [];
    if (/\/login\/(index\.php)?(\?|$)/.test(r.url || '')) throw new NeedLogin('login');
    const filas = [];
    for (const tr of (await r.text()).split(/<tr\b/i).slice(1)) {
      const f = filaCalificacion(tr); if (!f || !f.nombre || f.asistencia || f.total) continue;
      if (!isNaN(f.nota) && !isNaN(f.max) && f.max > 0) filas.push({ nombre: f.nombre, fecha: '', estado: 'Calificado', nota: `${coma(f.nota)}/${coma(f.max)}`, tipo: f.tipo });
      else if (todas && f.sinCalificar && !isNaN(f.max)) filas.push({ nombre: f.nombre, fecha: '', estado: '', nota: 'Sin calificar', tipo: f.tipo });
    }
    let tareas = []; try { tareas = await module.exports.tareas(ctx, api, curso); } catch (e) { if (e instanceof NeedLogin) throw e; }   // si falla, quedan las calificaciones
    for (const t of tareas) {
      const f = filas.find(x => clave(x.nombre) === clave(t.nombre));
      if (f) { f.fecha = f.fecha || t.fecha; if (f.estado !== 'Calificado') { f.estado = t.estado; if (t.nota) f.nota = t.nota; } }
      else if (t.estado !== 'Calificado' || t.nota) filas.push({ nombre: t.nombre, fecha: t.fecha, estado: t.estado, nota: t.nota || (todas ? 'Sin calificar' : ''), tipo: 'Tarea' });
    }
    return filas;
  },
  async tareas(ctx, api, curso) {
    const c = await api.fetch(`/course/view.php?id=${curso.courseId}`); if (!c.ok) return [];
    const out = [];
    for (const a of actividades(await c.text(), 'assign')) {
      const p = await api.fetch(`/mod/assign/view.php?id=${a.id}`); if (!p.ok) continue;
      const e = estadoTarea(await p.text()); if (e && a.nombre) out.push({ nombre: a.nombre, ...e });
    }
    return out;
  },
  _actividades: actividades, _ficherosDePagina: ficherosDePagina, _discusiones: discusiones, _filaCalificacion: filaCalificacion, _estadoTarea: estadoTarea,
};
