// Dashboard nativo: calcula estado de entregas y notas leyendo fichas y notas de entregas del Brain (solo lectura).
// Fuente de verdad: 02-Asignaturas/<sigla>/<sigla>.md (sección «Entregas y exámenes» y, en BRS, «Fechas») y entregas/*.md.
let fs = null, path = null;
try { fs = require('fs'); path = require('path'); } catch {}
let L = null; try { L = require('./layout'); } catch {}   // solo en el escritorio: sabe dónde están las asignaturas de cada carpeta
const RE_APUNTE = /\.(md|markdown|txt)$/i;   // en el WebView del móvil no hay Node: build() usa el lector `io` que se le pase

// Las asignaturas son las carpetas de 02-Asignaturas con su ficha <sigla>/<sigla>.md (cada usuario tiene las suyas)
const hayMd = (io, rel) => io.list(rel).some(f => RE_APUNTE.test(f) && !/^README\.md$/i.test(f));
// Devuelve el nombre REAL de cada carpeta (en Linux «BRS» y «brs» son distintas): se lee con él y la minúscula solo sirve de identificador
const listaSiglas = (io) => { const vis = new Set(); return io.list('').filter(n => /^[a-z0-9_-]{1,12}$/i.test(n) && !vis.has(n.toLowerCase()) && (io.read(n + '/' + n + '.md') || io.read(n + '/' + n.toLowerCase() + '.md') || hayMd(io, n + '/apuntes') || hayMd(io, n + '/entregas')) && vis.add(n.toLowerCase())); };
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const clean = (s) => s.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, '$2$1').replace(/\*\*/g, '').replace(/`/g, '').trim();
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

// Valor de una línea «clave: valor» de la cabecera: si va entre comillas, hasta la comilla de cierre (un «#» dentro no es comentario);
// si no, el comentario empieza en « #». Así «title: "Práctica C# avanzada"» ya no se corta en «Práctica C».
const valorYaml = (v) => { v = String(v).trim(); const q = v.match(/^(["'])(.*)\1(?:\s+#.*)?$/); return q ? q[2] : v.replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '').trim(); };
function front(txt) {
  const m = String(txt).replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---/); const o = {};   // sin el BOM que dejan algunos editores de Windows
  if (m) for (const l of m[1].split(/\r?\n/)) { const kv = l.match(/^([\w-]+):\s*(.*)$/); if (kv) o[kv[1]] = valorYaml(kv[2]); }
  return o;
}
function section(txt, heading) {
  const i = txt.search(new RegExp('^## ' + heading, 'mi')); if (i < 0) return [];
  const rest = txt.slice(i).split(/\r?\n/).slice(1); const out = [];
  for (const l of rest) { if (/^## /.test(l)) break; if (l.startsWith('- ')) out.push(l); }
  return out;
}
const num = (s) => parseFloat(s.replace(',', '.'));
function grade(s) {
  const m = s && s.match(/(\d+(?:[.,]\d+)?)\s*(?:\/|\bsobre\b)\s*(\d+(?:[.,]\d+)?)/i);   // «8,5/10» o «8,5 sobre 10»
  return m ? { nota: num(m[1]), max: num(m[2]), texto: `${m[1]}/${m[2]}` } : null;
}
function keys(sigla, date, title) {
  // 14 primeras letras + todos los números del título (sin el paréntesis): «Test UD-7 parte 1» y «… parte 2» ya no se toman por la misma.
  // Si el título es todo paréntesis («(Atrasado)») se usa entero: antes quedaba vacío y casaba con cualquier otro de esa fecha
  const t = norm(title), s0 = t.replace(/\s*\(.*$/, ''), sin = s0.trim() ? s0 : t, k = [`${sigla}|${date}|${sin.slice(0, 14)}|${(sin.match(/\d+/g) || []).join('.')}`];
  const p = t.match(/practica\s*(\d+)/); if (p) k.push(`${sigla}|${date}|p${p[1]}${/defensa/.test(t) ? 'd' : ''}`);
  return k;
}
function estadoDeTexto(r) {
  const l = norm(r);
  const i = r.search(/calificad[oa]|corregid[oa]|\bnota\b/i), g = grade(i >= 0 ? r.slice(i) : '');
  if (g) return { col: 'done', g };
  // la negación va primero: «no entregada» contiene «entregad»
  if (/pendiente de entregar|sin entregar|por entregar|pendiente de entrega|\b(?:no|sin)\s+(?:se\s+)?(?:ha\s+)?(?:entregad|enviad|completad|present)/.test(l)) return { col: 'todo', g: null };
  if (/calificad[oa] como completa|completa\b/.test(l) && !/incompleta/.test(l)) return { col: 'done', g: null };
  if (/\b(?:calificad|corregid)[oa]s?\b|\bnota\s+\d/.test(l) && !/sin calificar|sin corregir|pendiente de (?:calificar|correccion|corregir)/.test(l)) return { col: 'done', g: null };   // corregida aunque la nota no venga en formato N/M
  if (/entregad|completad/.test(l)) return { col: 'sent', g: null };
  return { col: 'todo', g: null };
}
// Marcas que deja move() en la línea de la ficha: « → estado de «Título»: Corregido 8/10 (cambiado desde la app, …)».
// Cada marca solo vale para la entrega cuyo título lleva (en una línea con varias, solo para esa parte).
const RE_MARCA = /\s*→ estado de «([^»]*)»: (Por hacer|En curso|Entregado|Corregido)(?: (\d+(?:[.,]\d+)?\/\d+(?:[.,]\d+)?))? \(cambiado desde la app[^)]*\)/g;
const COLDE = { 'Por hacer': 'todo', 'En curso': 'doing', 'Entregado': 'sent', 'Corregido': 'done' };
function marcas(txt) { const mk = []; const base = String(txt).replace(RE_MARCA, (x, tag, c, nota) => { mk.push({ tag, col: COLDE[c], g: grade(nota || '') }); return ''; }); return { base, mk }; }
const signif = (t) => norm(String(t || '')).replace(/[^a-z0-9]/g, '').length >= 4;   // «(x)» o «P2» no bastan para casar
const mismoTitulo = (tag, titulo) => signif(tag) && norm(titulo).slice(0, 40).trim() === norm(tag).trim();   // la marca guarda los 40 primeros caracteres
const conMarca = (mk, titulo, e) => { const m = mk.filter(x => mismoTitulo(x.tag, titulo)).pop(); return m ? { col: m.col, g: m.g || (m.col === 'done' && e.col === 'done' ? e.g : null) } : e; };
// Títulos que no son una entrega: solo paréntesis/corchetes o una etiqueta de estado del campus («(Atrasado)», «Sin entregar»)
const RE_ESTADO_SOLO = /^(?:atrasad[oa]|pendiente|entregad[oa]|calificad[oa]|corregid[oa]|completad[oa]|completo|sin entregar|sin enviar|no enviado|sin abrir|sin calificar|vencid[oa]|en curso|por hacer|hecho|nuevo|borrador)s?$/;
function tituloRaro(t) {
  const n = norm(String(t || '')).trim(), sin = n.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  return sin.replace(/ /g, '').length < 2 || RE_ESTADO_SOLO.test(n.replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim());
}

// ---- Lectura flexible: no hace falta seguir el formato de un Brain concreto ----
// Fechas ISO (2026-11-22, con hora opcional) o dd/mm/aaaa, dd-mm-aaaa, dd.mm.aaaa
function extraeFecha(l) {
  const ok = (y, m, d) => { const x = new Date(+y, +m - 1, +d); return x.getFullYear() === +y && x.getMonth() === +m - 1 && x.getDate() === +d; };   // descarta 2026-02-31
  let m = l.match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}:\d{2}))?/);
  if (m && ok(m[1], m[2], m[3])) return { iso: `${m[1]}-${m[2]}-${m[3]}`, hora: m[4] || '', resto: l.replace(m[0], ' '), pos: m.index };
  m = l.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})\b(?:\s+(\d{1,2}:\d{2}))?/);
  if (m && ok(m[3], m[2], m[1])) return { iso: `${m[3]}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}`, hora: m[4] || '', resto: l.replace(m[0], ' '), pos: m.index };
  return null;
}
// «- [ ] Entregar práctica 2 (2026-11-22)», «- 22/11/2026: Examen», «- BRS, 2026-11-22: Entrega…» → {titulo, fecha, hora, col, g}
function lineaGenerica(l) {
  const cb = l.match(/^\s*-\s*\[( |x|X)\]\s*/); let t = cb ? l.slice(cb[0].length) : l.replace(/^\s*-\s*/, '');
  if (!cb && !/^\s*-\s/.test(l)) return null;
  const { base, mk } = marcas(t.replace(/\s*\[(verificado|pendiente|supuesto)\]\s*$/i, ''));   // la marca de la app lleva su propia fecha: fuera antes de contar fechas
  t = clean(base).replace(/^[A-Z]{2,6},\s*/, '');
  const f = extraeFecha(t); if (!f) return null;
  // Descarta frases descriptivas («…publicado a 2026-10-19: ninguna», listas con varias fechas): la fecha debe encabezar la línea, cerrarla o ir entre paréntesis
  if ((t.match(/\d{4}-\d{2}-\d{2}|\b\d{1,2}[\/.-]\d{1,2}[\/.-]\d{4}\b/g) || []).length > 1) return null;
  if (!(f.pos <= 25 || t.length - f.pos < 28 || /\([^)]*\d[^)]*\)\s*$/.test(t))) return null;
  let titulo = f.resto.split(/\s+[—→]\s+/)[0].split(';')[0].replace(/\(\s*\)/g, '').replace(/^[\s:,\-–—·()\[\]]+|[\s:,\-–—·()\[\]]+$/g, '').replace(/\s{2,}/g, ' ').trim();
  if ((titulo.match(/\(/g) || []).length > (titulo.match(/\)/g) || []).length) titulo += ')';
  if (titulo.length < 3 || /^(ninguna|ninguno|sin\b|no hay|publicad[oa]s?\b|contenido\b|sesiones\b)/i.test(titulo) || /ninguna publicada/i.test(titulo) || esInformativa(titulo)) return null; titulo = titulo.slice(0, 120);
  const e = conMarca(mk, titulo, cb ? { col: cb[1] === ' ' ? 'todo' : 'sent', g: null } : estadoDeTexto(f.resto));
  return { titulo, fecha: f.iso, hora: f.hora, col: e.col, g: e.g };
}
// Línea de «Entregas y exámenes» de la ficha → lista de entregas (varias si es «A, B y C — completados»).
// Formato del Brain de referencia primero y, si no encaja, lectura flexible. La usan build() y move() para que casen igual.
const RE_LINEA = /^-\s*([A-Z]+),\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}:\d{2}))?(?:\s*\([^)]*\))?\s*[:,]\s*(.+)$/;
function lineaFicha(l) {
  const m = l.match(RE_LINEA);
  if (!m) { const g2 = lineaGenerica(l); return g2 ? [{ ...g2, plural: false }] : []; }
  const { base, mk } = marcas(m[4].replace(/\s*\[(verificado|pendiente|supuesto)\]\s*$/i, ''));
  const rest = clean(base), head = rest.split(/\s+[—→]\s+/)[0].split(';')[0].replace(/\s*\((?:publicad|visto)[^)]*\)?/i, '').trim();
  const e = estadoDeTexto(rest), pts = (head.match(/\((\d+)\s*(?:pts?|puntos)\b/i) || [])[1];
  let titulo = head.replace(/\s*\((\d+)\s*(?:pts?|puntos)[^)]*\)?/i, '').trim();
  if ((titulo.match(/\(/g) || []).length > (titulo.match(/\)/g) || []).length) titulo = titulo.replace(/\s*\([^)]*$/, '').trim() || titulo + ')';   // «Trabajo 4 (pendiente» → «Trabajo 4»
  if (esInformativa(titulo)) return [];   // «- NC, 2026-11-16: el usuario descargó material…» es un dato, no una entrega
  const plural = /completados|entregados/.test(norm(rest)) && /,| y /.test(titulo);
  return (plural ? titulo.split(/,\s*|\s+y\s+/).filter(Boolean) : [titulo]).map(n => { const x = conMarca(mk, n, e); return { titulo: n, fecha: m[2], hora: m[3] || '', col: x.col, g: x.g, pts: pts ? +pts : null, plural }; });
}
// Líneas que cuentan algo que pasó y no son entregas: «el usuario descargó material…», «se ingestaron las sesiones…».
// Se mira cómo EMPIEZA el texto: «parcial de las Clases 2 y 3, según el usuario» sí es una entrega.
const RE_INFORMATIVA = /^(?:el|la)\s+(?:usuari[oa]|alumn[oa]|estudiante|profesor[a]?)\b|^se\s+(?:ingest|descarg|revis|actualiz|añad|public|sub)|^(?:ingestad|descargad|revisad|actualizad|añadid)[oa]s?\b|^(?:descarg|ingest)[óo]\b/i;
const esInformativa = (titulo) => RE_INFORMATIVA.test(String(titulo || '').trim());
// Líneas de viñeta de todas las secciones cuyo encabezado (##/###) encaje con la expresión
function seccionesRe(txt, re) {
  const out = []; let dentro = false;
  for (const l of txt.split(/\r?\n/)) { const h = l.match(/^#{2,3}\s+(.*)$/); if (h) { dentro = re.test(h[1]); continue; } if (dentro && /^\s*-\s/.test(l)) out.push(l); }
  return out;
}
const RE_ENTREGAS = /^(Entregas|Ex[aá]menes|Pruebas|Tareas|Trabajos|Pr[aá]cticas)/i, RE_CALENDARIO = /^(Fechas|Calendario|Plazos)/i;

// io = { read(rel) → texto|'' , list(rel) → [nombres], stat?(rel) → {abs, mtime, size} } con rutas relativas a 02-Asignaturas (p. ej. 'brs/brs.md'); por defecto lee del disco
const statDe = (abs) => { try { const st = fs.statSync(abs); return { abs, mtime: st.mtimeMs, size: st.size }; } catch { return null; } };
function fsIO(vault) {
  if (L && !L.esBrain(vault)) {
    // carpeta libre: los apuntes de «<sigla>/apuntes/<rel>» están en <carpeta de la asignatura>/<rel>
    const io = L.carpetaIO(vault); let dirs = null;
    io.stat = (rel) => { const p = rel.split('/'); if (p[1] !== 'apuntes') return null; dirs = dirs || new Map(L.asignaturasDirs(vault).map(a => [a.sigla, a.dir])); const d = dirs.get(p[0]); return d ? statDe(path.join(d, ...p.slice(2))) : null; };
    return io;
  }
  const abs = (rel) => path.join(vault, '02-Asignaturas', rel);
  return { read: (rel) => read(abs(rel)), list: (rel) => { try { return fs.readdirSync(abs(rel)); } catch { return []; } }, stat: (rel) => statDe(abs(rel)) };
}
// Lo que build() saca de cada apunte (recuento y líneas con fecha), guardado por ruta + fecha de modificación + tamaño:
// así no se releen ni se vuelven a analizar en cada recálculo del dashboard los apuntes que no han cambiado
const CACHE = new Map();
function leeApunte(io, rel) {
  let st = null; try { st = io.stat ? io.stat(rel) : null; } catch {}
  const c = st && CACHE.get(st.abs); if (c && c.mtime === st.mtime && c.size === st.size) return c.d;
  const t = io.read(rel), tareas = [];
  for (const l of t.split(/\r?\n/)) { if (!/^\s*-\s/.test(l)) continue; const g2 = lineaGenerica(l); if (g2) tareas.push({ ...g2, cb: /^\s*-\s*\[( |x|X)\]/.test(l) }); }
  const d = { palabras: (t.match(/\S+/g) || []).length, ver: (t.match(/\[verificado\]/gi) || []).length, sup: (t.match(/\[supuesto\]/gi) || []).length, pen: (t.match(/\[pendiente\]/gi) || []).length, upd: front(t).updated || '', tareas };
  if (st) { if (CACHE.size > 5000) CACHE.clear(); CACHE.set(st.abs, { mtime: st.mtime, size: st.size, d }); }
  return d;
}
// En una carpeta libre, una línea con fecha sin casilla solo es tarea si parece una entrega o examen y no es de hace más de un año
const RE_VERBO = /\b(?:entreg|examen|parcial|prueba|test|quiz|defensa|presenta|plazo|practica|trabajo|tarea|ejercicio|recuperac|evaluac|final)/;
function build(vault, hoy, io) {
  io = io || fsIO(vault); hoy = hoy || '';
  const items = []; const seen = new Set(); const updates = []; const errores = [];
  const add = (it) => {
    if (tituloRaro(it.titulo) || esInformativa(it.titulo)) return false;   // «(Atrasado)», «el usuario descargó…»: no son entregas
    const ks = keys(it.sigla, it.fecha || '', it.titulo); if (ks.some(k => seen.has(k))) return false; ks.forEach(k => seen.add(k)); items.push(it); return true;
  };

  const DIRS = listaSiglas(io), SIG = DIRS.map(d => d.toLowerCase()), libre = !!(L && vault && !L.esBrain(vault));   // carpeta libre: sin fichas ni entregas, las fechas están en los propios apuntes
  const haceUnAno = hoy ? `${+hoy.slice(0, 4) - 1}${hoy.slice(4)}` : '';
  const contenido = [];
  DIRS.forEach((d, iS) => {
    const s = SIG[iS], S = s.toUpperCase();   // d: nombre real de la carpeta (para leer); s: identificador en minúsculas (para fuente y move)
    // 1) Notas de entregas (estructuradas)
    const files = io.list(d + '/entregas').filter(f => f.endsWith('.md') && f !== 'README.md');
    for (const f of files) {
      const t = io.read(d + '/entregas/' + f), fm = front(t);
      if (fm.updated) updates.push(fm.updated);
      if (fm.type !== 'entrega') continue;
      const titulo = clean((fm.title || f).replace(/^[A-Z0-9][A-Z0-9-]*\s*·\s*(Entrega\s*·\s*)?/, ''));   // la sigla de una carpeta de apuntes lleva guiones («GESTION-DE-R»)
      const st = (fm.status || '').toLowerCase(), g = grade(fm.grade);
      const col = /calific|corregid/.test(st) ? 'done' : /entregad/.test(st) ? 'sent' : /curso/.test(st) ? 'doing' : /pendiente|todo|por-hacer/.test(st) ? 'todo' : (g ? 'done' : 'todo');
      const gg = col === 'done' ? g : null;   // una nota guardada no cuenta si la tarjeta se movió fuera de Corregido
      const pm = t.match(/^weight:[^\n#]*#\s*(.+)$/m);   // el peso suele venir como comentario del campo («Forma parte del 50 % de…»)
      const fd = fm.due ? extraeFecha(fm.due) : null;   // «due: 2026-11-22 23:59» → fecha y hora por separado
      add({ sigla: S, titulo, fecha: fd ? fd.iso : null, hora: fd ? fd.hora : '', tipo: fm.kind || '', col, nota: gg ? gg.nota : null, max: gg ? gg.max : null, notaTexto: gg ? gg.texto : '', peso: fm.weight || (pm ? clean(pm[1]) : ''), fuente: `${s}/entregas/${f}` });
    }
    // 2) Líneas de la ficha
    const fichaRel = io.read(d + '/' + d + '.md') ? d + '/' + d + '.md' : d + '/' + s + '.md', ficha = io.read(fichaRel); const ffm = front(ficha); if (ffm.updated) updates.push(ffm.updated);
    const poner = (titulo, fecha, hora, col, g, pts, tipo, extra) => add({ sigla: S, titulo, fecha, hora: hora || '', tipo: tipo || '', col, nota: g ? g.nota : null, max: g ? g.max : null, notaTexto: g ? g.texto : '', puntos: pts || null, fuente: `${s}/${s}.md`, ...extra });
    for (const l of seccionesRe(ficha, RE_ENTREGAS)) for (const p of lineaFicha(l)) poner(p.titulo, p.fecha, p.hora, p.col, p.g, p.pts);
    // Calendario de la ficha (Fechas, Calendario, Plazos): lo que ya pasó se queda como pasado (en «Entregado», sin contar como vencido),
    // pero solo si empieza nombrando una entrega o examen («Defensa Práctica 1»): «la Clase 5 dice que el parcial…» es una nota, no una fecha
    for (const l of seccionesRe(ficha, RE_CALENDARIO)) { const g2 = lineaGenerica(l); if (!g2) continue; const pas = g2.fecha < hoy; if (pas && !RE_VERBO.test(norm(g2.titulo).split(/\s+/).slice(0, 3).join(' '))) continue; poner(g2.titulo, g2.fecha, g2.hora, pas ? 'sent' : 'todo', null, null, 'calendario', pas ? { pasada: true } : null); }
    // 3) Tareas con casilla y fecha dentro de los apuntes («- [ ] Repasar tema 3 (2026-12-01)») y 4) resumen del contenido, en una sola pasada
    let n = 0, palabras = 0, ver = 0, sup = 0, pen = 0, act = '';
    for (const f of io.list(d + '/apuntes').filter(f => RE_APUNTE.test(f) && !/^README\.md$/i.test(f))) {
      const a = leeApunte(io, d + '/apuntes/' + f); n++; palabras += a.palabras; ver += a.ver; sup += a.sup; pen += a.pen; if (a.upd && a.upd > act) act = a.upd;
      for (const g2 of a.tareas) {
        if (!(g2.cb || (libre && g2.fecha >= haceUnAno && RE_VERBO.test(norm(g2.titulo))))) continue;
        add({ sigla: S, titulo: g2.titulo, fecha: g2.fecha, hora: g2.hora, tipo: 'tarea', col: g2.col, nota: null, max: null, notaTexto: '', fuente: `${s}/apuntes/${f}` });
      }
    }
    const tit = (ffm.title || '').trim();
    contenido.push({ sigla: S, nombre: tit || S, apuntes: n, palabras, verificados: ver, supuestos: sup, pendientes: pen, actualizado: act || null, ficha: !!ficha });
  });
  items.sort((a, b) => (a.fecha || '9999') < (b.fecha || '9999') ? -1 : 1);
  items.forEach((it, i) => { it.id = i + 1; it.vencida = (it.col === 'todo' || it.col === 'doing') && !!it.fecha && it.fecha < hoy; });

  const asig = SIG.map(s => {
    const S = s.toUpperCase(), a = items.filter(i => i.sigla === S && !i.pasada);   // las fechas del calendario ya pasadas no cuentan como entregas
    const notas = a.filter(i => i.nota != null && i.max).map(i => i.nota / i.max * 10);
    const prox = a.filter(i => i.col === 'todo' && i.fecha && i.fecha >= hoy)[0];
    const ct = contenido.find(c => c.sigla === S) || {};
    return { sigla: S, nombre: ct.nombre || S, apuntes: ct.apuntes || 0, actualizado: ct.actualizado || null, total: a.length, entregadas: a.filter(i => i.col === 'sent' || i.col === 'done').length, corregidas: a.filter(i => i.col === 'done').length,
      pendientes: a.filter(i => i.col === 'todo' || i.col === 'doing').length, vencidas: a.filter(i => i.vencida).length,
      notaMedia: notas.length ? +(notas.reduce((x, y) => x + y, 0) / notas.length).toFixed(2) : null, nNotas: notas.length, proxima: prox ? { titulo: prox.titulo, fecha: prox.fecha } : null };
  });
  contenido.forEach(c => { if (c.actualizado) updates.push(c.actualizado); });
  const ult2 = updates.filter(Boolean).sort().pop() || null;
  return { items, asig, contenido, ultimaActualizacion: ult2, hoy, generado: new Date().toISOString(), errores };
}

// ---- Escritura: mover una tarjeta de columna y reflejarlo en el Brain ----
const STATUS = { todo: 'pendiente', doing: 'en-curso', sent: 'entregada', done: 'corregida' };
const COLNAME = { todo: 'Por hacer', doing: 'En curso', sent: 'Entregado', done: 'Corregido' };
// Cambia campos de la cabecera. Devuelve null si la nota no tiene cabecera «---» (no se puede anotar nada).
// El BOM que dejan algunos editores de Windows se quita para encontrar la cabecera y se vuelve a poner al escribir.
function setFront(txt, kv) {
  const bom = txt.startsWith('﻿') ? '﻿' : '', sin = bom ? txt.slice(1) : txt; let hay = false;
  const out = sin.replace(/^---\r?\n([\s\S]*?)\r?\n---/, (m, body) => {
    let b = body; hay = true;
    for (const [k, v] of Object.entries(kv)) { const re = new RegExp('^' + k + ':.*$', 'm'); b = re.test(b) ? b.replace(re, () => `${k}: ${v}`.trimEnd()) : b + `\n${`${k}: ${v}`.trimEnd()}`; }
    return `---\n${b}\n---`;
  });
  return hay ? bom + out : null;
}
const slug = (t) => norm(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50);
const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function move(vault, card, col, nota, hoy, opts) {
  const s = String(card && card.sigla || '').toLowerCase();
  const base = L ? L.dirAsignatura(vault, s) : null;
  if (!/^[a-z0-9_-]{1,12}$/.test(s) || !base) throw new Error('Asignatura no válida');
  if (!STATUS[col]) throw new Error('Columna no válida');
  if (nota && !/^\d+(?:[.,]\d+)?\/\d+(?:[.,]\d+)?$/.test(nota)) throw new Error('La nota debe tener formato 8,5/10');
  const titulo = String(card.titulo || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 160), fecha = /^\d{4}-\d{2}-\d{2}$/.test(card.fecha || '') ? card.fecha : '';
  if (!titulo) throw new Error('Tarjeta sin título');
  let notePath, created = false;
  const m = String(card.fuente || '').match(new RegExp('^' + s + '/entregas/([^/\\\\]+\\.md)$'));   // también «práctica final.md»
  if (m && m[1] === path.basename(m[1]) && !m[1].startsWith('..')) {
    notePath = path.join(base, 'entregas', m[1]);
    if (!fs.existsSync(notePath)) throw new Error('No existe la nota de la entrega');
  } else {
    // Tarjeta que solo existe como línea de la ficha: se crea su nota de entrega con la plantilla del Brain
    if (tituloRaro(titulo) || esInformativa(titulo)) throw new Error(`«${titulo.slice(0, 40)}» no parece el título de una entrega`);   // «(Atrasado)», «el usuario descargó…»
    notePath = path.join(base, 'entregas', `${fecha || 'sin-fecha'}-${slug(titulo)}.md`);
    if (fs.existsSync(notePath)) throw new Error('Ya existe una nota con ese nombre');
    fs.mkdirSync(path.dirname(notePath), { recursive: true });
    const kind = /defensa/i.test(titulo) ? 'defensa' : /test|quiz/i.test(titulo) ? 'test' : /examen|parcial/i.test(titulo) ? 'examen' : /pr[aá]ctica/i.test(titulo) ? 'practica' : 'actividad';
    fs.writeFileSync(notePath, `---\ntype: entrega\nsigla: "${s.toUpperCase()}"\ntitle: "${s.toUpperCase()} · Entrega · ${titulo.replace(/"/g, "'")}"\nkind: ${kind}\ndue: ${fecha}\nweight:\nstatus: pendiente\ngrade:\nupdated: ${hoy}\n---\n## Enunciado (resumen; el original queda en _entrada/ o en el campus)\n- ${s.toUpperCase()}, nota creada desde la app Brain el ${hoy} al mover la tarjeta; el detalle está en [[${s}]] [supuesto]\n`);
    created = true;
  }
  const kv = { status: STATUS[col], updated: hoy }; if (col === 'done' && nota) kv.grade = nota;
  const notaTxt = fs.readFileSync(notePath, 'utf8'), eolN = /\r\n/.test(notaTxt) ? '\r\n' : '\n';   // se respeta el fin de línea (CRLF en Windows) para no reescribir el fichero entero
  const nuevo = setFront(notaTxt.replace(/\r\n/g, '\n'), kv);
  if (nuevo == null) throw new Error('La nota de la entrega no tiene cabecera (---): no se ha cambiado nada');   // antes se anotaba en la ficha sin haber cambiado la nota
  fs.writeFileSync(notePath, nuevo.replace(/\n/g, eolN));
  // Ficha: registro de cambios y marca de estado actual en su línea (para que no se contradigan)
  const fps = [path.join(base, s + '.md'), path.join(base, path.basename(base) + '.md')], fp = fps.find(f => fs.existsSync(f)) || fps[0];   // en Linux la ficha puede ser «BRS/BRS.md»
  let ficha = read(fp); const eolF = /\r\n/.test(ficha) ? '\r\n' : '\n'; ficha = ficha.replace(/\r\n/g, '\n');
  if (ficha) {
    const nn = path.basename(notePath, '.md'), tag = `«${titulo.slice(0, 40)}»`;
    const marca = ` → estado de ${tag}: ${COLNAME[col]}${col === 'done' && nota ? ' ' + nota : ''} (cambiado desde la app, ${hoy}; nota [[${nn}]])`;
    // La marca solo va a la línea de ESTA tarjeta: misma fecha (si la tiene) y mismas claves que usa build(); en una línea con
    // varias entregas la marca lleva el título de la parte y al leer solo afecta a esa. Una entrega recién añadida no toca ninguna línea.
    const kc = (f) => keys(s, f, titulo), esta = (p) => (!fecha || p.fecha === fecha) && signif(p.titulo) && signif(titulo) && keys(s, p.fecha, p.titulo).some(k => kc(p.fecha).includes(k));
    const lines = ficha.split('\n'); let inSec = false, tocada = !!(opts && opts.creada);
    for (let i = 0; i < lines.length && !tocada; i++) {
      const h = lines[i].match(/^#{2,3}\s+(.*)$/); if (h) { inSec = RE_ENTREGAS.test(h[1]); continue; }
      if (inSec && /^\s*-\s/.test(lines[i]) && lineaFicha(lines[i]).some(esta)) {
        const tg = lines[i].match(/\s*\[(verificado|pendiente|supuesto)\]\s*$/i); const cuerpo = tg ? lines[i].slice(0, tg.index) : lines[i];
        const prev = new RegExp('\\s*→ estado de ' + escRe(tag) + ':[^→\\[]*?\\(cambiado desde la app[^)]*\\)');
        lines[i] = cuerpo.replace(prev, '') + marca + (tg ? ' ' + tg[0].trim() : ''); tocada = true;
      }
    }
    ficha = lines.join('\n');
    const regLinea = `- ${hoy} ${tag} ${opts && opts.creada ? 'añadida en' : 'movida a'} ${COLNAME[col]} desde la app Brain${col === 'done' && nota ? ' (nota ' + nota + ')' : ''}\n`;
    // con función de reemplazo: un «$'» o «$&» del título no se expande
    ficha = /^## Registro de cambios\r?\n/m.test(ficha) ? ficha.replace(/^## Registro de cambios\r?\n/m, (h) => h + regLinea) : ficha.replace(/\s*$/, () => '\n\n## Registro de cambios\n' + regLinea);   // si la ficha aún no tiene la sección, se crea
    fs.writeFileSync(fp, ficha.replace(/\n/g, eolF));
  }
  return { ok: true, nota: path.relative(vault, notePath), created };
}
// Añadir una entrega desde cero (para quien aún no tiene ninguna en su Brain): crea su nota en entregas/ y lo anota en la ficha
function addEntrega(vault, d, hoy) {
  const titulo = String(d && d.titulo || '').trim(); if (titulo.length < 2) throw new Error('Escribe el título de la entrega');
  if (tituloRaro(titulo) || esInformativa(titulo)) throw new Error('Ese título no parece una entrega: escribe su nombre (p. ej. «Práctica 2»)');
  const fecha = String(d.fecha || '').trim(); if (fecha && !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error('La fecha debe tener formato AAAA-MM-DD');
  return move(vault, { sigla: d.sigla, titulo, fecha, fuente: 'nueva' }, d.col || 'todo', d.nota || '', hoy, { creada: true });
}
if (typeof module !== 'undefined' && module.exports) module.exports = { build, move, addEntrega, _int: { keys, lineaFicha, tituloRaro, extraeFecha } }; else window.DashboardCore = { build };
