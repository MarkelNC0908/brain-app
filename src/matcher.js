// Lógica común a todos los campus: cruce de lo que dice el campus con el Brain y guardado seguro de ficheros descargados.
const fs = require('fs');
const path = require('path');
const dashboard = require('./dashboard');
const L = require('./layout');
const norm = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Texto de fichas y notas de la asignatura (para saber si un fichero ya se ingestó)
function textoBrain(vault, s) {
  const base = L.dirAsignatura(vault, s); if (!base) return '';
  let t = ''; const leer = (p) => { try { t += '\n' + fs.readFileSync(p, 'utf8'); } catch {} };
  if (L.esBrain(vault)) { leer(path.join(base, s + '.md')); for (const d of ['recursos', 'apuntes', 'entregas']) { try { for (const f of fs.readdirSync(path.join(base, d))) if (f.endsWith('.md')) leer(path.join(base, d, f)); } catch {} } }
  else for (const f of L.archivos(vault, s)) { if (f.texto) leer(f.abs); t += '\n' + f.rel; }   // carpeta libre: contenido y nombres de los apuntes
  return norm(t);
}
// Nombre de fichero válido en macOS, Windows y Linux: sin caracteres prohibidos, máx. 150 caracteres recortando la base (la extensión se
// conserva), sin puntos ni espacios al final (Windows los quita) y con «_» delante de los nombres reservados de Windows (CON, NUL, COM1…)
const RESERVADOS_WIN = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const seguro = (n) => {
  const s = path.basename(String(n)).replace(/[\/\\:*?"<>|!$`\x00-\x1f]/g, '_').replace(/[.\s]+$/, '');
  let ext = path.extname(s); if (ext.length > 16 || /\s/.test(ext)) ext = '';
  let base = s.slice(0, s.length - ext.length).slice(0, 150 - ext.length).replace(/[.\s]+$/, '');
  if (!base) return ext && !RESERVADOS_WIN.test(ext.slice(1)) ? 'fichero' + ext : 'fichero';
  if (RESERVADOS_WIN.test(base.split('.')[0].trim())) base = '_' + base;
  return base + ext;
};
// ¿El fichero ya aparece en el Brain? Por su nombre como palabra completa (no basta con que «tema 1» salga en un texto cualquiera):
// con extensión, al menos 5 caracteres; sin extensión (recursos de Moodle), al menos 15
function yaEnBrain(brain, nombre) {
  const n = norm(String(nombre || '').trim()); if (!n || !brain) return false;
  if (n.length < (/\.[a-z0-9]{2,5}$/.test(n) ? 5 : 15)) return false;
  for (let i = brain.indexOf(n); i >= 0; i = brain.indexOf(n, i + 1)) { const a = brain[i - 1] || ' ', b = brain[i + n.length] || ' '; if (!/[a-z0-9]/.test(a) && !/[a-z0-9]/.test(b)) return true; }
  return false;
}
// Guarda un fichero en 02-Asignaturas/<sigla>/_entrada/ sin sobrescribir nunca (si existe, añade -2, -3…). Devuelve la ruta relativa al Brain.
function guardarFichero(vault, sigla, nombre, buf) {
  const dir = L.dirEntrada(vault, sigla); if (!dir) throw new Error('Asignatura no válida'); fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(seguro(nombre)), base = path.basename(seguro(nombre), ext); let name = base + ext, i = 1;
  for (;;) { try { fs.writeFileSync(path.join(dir, name), buf, { flag: 'wx' }); break; } catch (e) { if (e.code !== 'EEXIST') throw e; name = `${base}-${++i}${ext}`; } }
  return path.relative(vault, path.join(dir, name)).split(path.sep).join('/');
}
// ---- vídeos y descargas grandes ----
const VIDEO = /\.(mp4|m4v|mov|webm|mkv|avi|mpe?g|wmv|flv|ogv|3gp)$/i;
const esVideo = (nombre, mime) => VIDEO.test(String(nombre || '')) || /^video\//i.test(String(mime || ''));
const HOSTS_VIDEO = /youtu\.?be|vimeo|panopto|echo360|kaltura|bbcollab|collaborate|stream\.microsoft|sharepoint\.com.*\/video|loom\.com|mediasite|ensemble|yuja|vídeo|video|grabaci|recording|clase grabada/i;
const LIMITE = 8 * 1024 * 1024 * 1024;   // 8 GB por fichero
const fmtTam = (b) => !b ? '' : b >= 1073741824 ? (b / 1073741824).toFixed(1).replace('.', ',') + ' GB' : (Math.round(b / 1048576) || 1) + ' MB';
// Guarda una respuesta HTTP en la carpeta de dirDestino (en un Brain, 02-Asignaturas/<sigla>/_entrada/) por trozos (un vídeo no cabe en memoria), con progreso y cancelación.
// Nunca sobrescribe, comprueba el espacio libre y no deja ficheros a medias si se corta o se cancela.
// Carpeta donde se guarda un fichero del campus. En un Brain, _entrada/ (de ahí lo procesa Claude a apuntes).
// En una carpeta de apuntes (sin Brain) _entrada/ no se ve en la app, así que va a la carpeta de la asignatura y, si el fichero
// venía de una carpeta o una tarea del curso, a una subcarpeta con ese nombre (máx. 3 niveles, nombres saneados, nunca fuera de la asignatura)
function dirDestino(vault, sigla, ruta) {
  if (L.esBrain(vault)) return L.dirEntrada(vault, sigla);
  const base = L.dirAsignatura(vault, sigla); if (!base) return null;
  const partes = String(ruta || '').split(/[\/]+/).map(x => seguro(x).replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 80)).filter(x => x && x !== 'fichero' && !/^_?entrada$|^entregas$/i.test(x)).slice(0, 3);
  const dir = path.resolve(base, ...partes);
  return dir === base || dir.startsWith(base + path.sep) ? dir : base;
}
async function guardarStream(vault, sigla, nombre, resp, opt = {}) {
  const dir = dirDestino(vault, sigla, opt.ruta); if (!dir) throw new Error('Asignatura no válida'); fs.mkdirSync(dir, { recursive: true });
  const total = +(resp.headers.get('content-length') || 0);
  if (total > LIMITE) throw new Error('Fichero de más de 8 GB: descárgalo a mano');
  const max = opt.max || LIMITE, txtMax = opt.max ? `Fichero de más de ${fmtTam(opt.max)}: descárgalo a mano` : 'Fichero de más de 8 GB';   // opt.max: tope de la ingesta automática
  if (total > max) throw new Error(txtMax);
  try { const st = fs.statfsSync(dir); if (total && total > st.bavail * st.bsize - 200 * 1024 * 1024) throw new Error('No hay espacio suficiente en el disco para este fichero'); } catch (e) { if (/espacio/.test(e.message)) throw e; }
  const ext = path.extname(seguro(nombre)), base = path.basename(seguro(nombre), ext); let i = 1, fd, name;
  for (;;) { name = i === 1 ? base + ext : `${base}-${i}${ext}`; try { fd = fs.openSync(path.join(dir, name), 'wx'); break; } catch (e) { if (e.code !== 'EEXIST') throw e; i++; } }   // wx: jamás sobrescribe
  const abs = path.join(dir, name); let hecho = 0, t = 0;
  try {
    for await (const chunk of resp.body) {
      if (opt.signal && opt.signal.aborted) throw new Error('Descarga cancelada');
      fs.writeSync(fd, chunk); hecho += chunk.length; if (hecho > max) throw new Error(txtMax);
      if (opt.onProgress && Date.now() - t > 150) { t = Date.now(); opt.onProgress(hecho, total); }
    }
    fs.closeSync(fd); fd = null; if (opt.onProgress) opt.onProgress(hecho, total || hecho);
  } catch (e) { try { if (fd != null) fs.closeSync(fd); } catch {} try { fs.unlinkSync(abs); } catch {} throw e; }
  return path.relative(vault, abs).split(path.sep).join('/');
}
// Enlaces a vídeos que no se pueden bajar automáticamente (YouTube, Panopto, Collaborate…): se anotan en <asignatura>/recursos/videos-del-campus.md
function guardarEnlaces(vault, sigla, enlaces) {
  const base = L.dirAsignatura(vault, sigla); if (!base) throw new Error('Asignatura no válida');
  const dir = path.join(base, 'recursos'); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'videos-del-campus.md'); let txt = ''; try { txt = fs.readFileSync(f, 'utf8'); } catch {}
  if (!txt) txt = '---\ntype: recurso\ntitle: "Vídeos del campus"\n---\n# Vídeos del campus\nEnlaces a vídeos que el campus no permite descargar de forma automática.\n\n';
  let n = 0; for (const e of enlaces) { if (!e.url || txt.includes(e.url)) continue; txt += `- [${String(e.nombre).replace(/[\[\]]/g, '')}](${e.url}) · ${e.curso || ''}${e.creado ? ' · ' + String(e.creado).slice(0, 10) : ''}\n`; n++; }
  if (n) fs.writeFileSync(f, txt); return { n, ruta: path.relative(vault, f).split(path.sep).join('/') };
}
// ---- cruce de entregas y notas del campus con las del Brain ----
// Fecha «d/m/aaaa» del campus a AAAA-MM-DD; con mdy, «m/d/aaaa» (páginas en inglés de EE. UU.)
const isoFecha = (s, mdy) => { const m = (s || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/); if (!m) return ''; const y = m[3].length === 2 ? '20' + m[3] : m[3], [d, mes] = mdy ? [m[2], m[1]] : [m[1], m[2]]; if (+mes > 12 || +d > 31) return ''; return `${y}-${mes.padStart(2, '0')}-${d.padStart(2, '0')}`; };
// Los números de una cifra cuentan («Entrega caso 1» y «Entrega caso 4» son entregas distintas; antes se quedaban en «entrega caso» y se confundían)
const toks = (s) => norm(s).replace(/ud[\s-]*(\d)/g, 'ud$1').replace(/[^a-z0-9]+/g, ' ').split(' ').filter(t => t.length > 1 || /\d/.test(t)).map(t => (/^\d+$/.test(t) ? String(+t) : t));
// Clave «tipo + número» de una entrega. Admite una palabra en medio («Entrega caso 4», «Práctica nº 2») y el caso numerado de Moodle («Caso 01»); el número sin ceros a la izquierda
const clave = (s) => { const m = norm(s).match(/(test|actividad|practica|juego|quiz|tarea|entrega|defensa|examen|caso)\s*(?:(?:caso|n[o.]?|numero|num|parte)\s*)?(?:ud[\s-]*)?(\d+)([a-z]?)\b/); return m ? m[1] + (+m[2]) + m[3] : ''; };
// Calificativos que hacen de una entrega otra distinta: «Defensa Práctica 2» no es «Práctica 2», ni «Recuperación Examen 1» es «Examen 1»
const CALIF = /\b(defensa|recuperacion|extraordinari[ao]|enunciado|correccion|revision|solucion(?:es|ario)?)\b/g;
const calificativos = (s) => [...new Set((norm(s).match(CALIF) || []).map(x => x.replace(/^extraordinari.*/, 'extraordinaria').replace(/^solucion.*/, 'solucion')))].sort().join('|');
function jaccard(a, b) { const A = new Set(toks(a)), B = new Set(toks(b)); let n = 0; A.forEach(t => B.has(t) && n++); return n / ((A.size + B.size - n) || 1); }
const parecido = (a, b) => jaccard(a, b) >= 0.6 && calificativos(a) === calificativos(b);   // mismo título salvo detalles (y mismos calificativos)
const dias = (a, b) => Math.abs((new Date(a) - new Date(b)) / 864e5);
const num = (t) => { const m = (t || '').match(/(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)/); return m ? [parseFloat(m[1].replace(',', '.')), parseFloat(m[2].replace(',', '.'))] : null; };

function casar(row, items) {
  const iso = isoFecha(row.fecha); let mejor = null, ms = 0;
  for (const it of items) {
    let sc = jaccard(row.nombre, it.titulo);
    const kr = clave(row.nombre), ki = clave(it.titulo);
    if (kr && ki && kr !== ki) continue;   // «Test UD-6» y «Test UD-5·6» son entregas distintas aunque se parezcan
    if (calificativos(row.nombre) !== calificativos(it.titulo)) continue;   // la defensa o la recuperación de una entrega no es la entrega
    if (kr && kr === ki && (!iso || !it.fecha || dias(iso, it.fecha) <= 14)) sc = Math.max(sc, 0.9);
    if (sc > ms) { ms = sc; mejor = it; }
  }
  return ms >= 0.6 ? mejor : null;
}
// Fila del libro de calificaciones que es una entrega sin completar: ni enviada ni calificada, no exenta, y con plazo o con un estado/intento que lo diga
// («Sin abrir», «Sin enviar», «No se entregó ningún intento», «Intentos posibles ilimitados»…). Las columnas calculadas (total, media) y la asistencia no cuentan.
const RE_NO_ENTREGA = /^(total|media|promedio|nota final|calificaci[oó]n final|asistencia)\b/i;
const RE_PEND_ESTADO = /^(sin abrir|sin enviar|sin entregar|no enviado|pendiente|vencido|atrasado|borrador|en curso)$/i;
const RE_PEND_INTENTO = /^(No se entreg|Intentos? posibles|\d+ intentos? posibles|Borrador guardado)/i;
function pendiente(r, hoy) {
  const nombre = String(r.nombre || '').trim();
  if (nombre.length < 2 || RE_NO_ENTREGA.test(nombre) || /exento|continuo|calificado|completado|necesita calificaci/i.test(r.estado || '') || /^Se entreg/i.test(r.intentos || '')) return null;
  const fecha = isoFecha(r.fecha);
  if (!fecha && !RE_PEND_ESTADO.test(r.estado || '') && !RE_PEND_INTENTO.test(r.intentos || '')) return null;
  return { fecha, vencida: !!fecha && fecha < hoy };
}
function cambios(vault, hoy, filas, sigla) {
  const items = dashboard.build(vault, hoy).items.filter(i => i.sigla === sigla.toUpperCase()), out = [];
  for (const r of filas) {
    if (/^asistencia$/i.test(r.nombre)) continue;
    const etq = r.letra ? `${r.nombre} (nota ${r.letra})` : r.nombre;   // campus con notas en letras (Canvas «letter_grade»): la letra se ve en el panel
    const graded = /calificado/i.test(r.estado || '') && r.nota && !/sin calificar/i.test(r.nota);
    const col = graded ? 'done' : ((/enviado|entregado/i.test(r.estado || '') && !/^(no|sin)\b/i.test(r.estado || '')) || /^Se entreg/i.test(r.intentos || '')) ? 'sent' : null;   // «No enviado» no es una entrega
    if (!col) {   // sin entregar en el campus: si el Brain aún no la tiene, se propone como entrega «Por hacer»
      const p = pendiente(r, hoy); if (!p) continue;
      if (casar(r, items) || out.some(x => x.sigla === sigla && parecido(x.titulo, r.nombre))) continue;   // ya está en el dashboard (en cualquier columna): no se toca
      out.push({ tipo: 'crear', sigla, titulo: r.nombre, col: 'todo', nota: '', card: { sigla: sigla.toUpperCase(), titulo: r.nombre, fecha: p.fecha, fuente: 'bb' }, bb: etq, plazo: true, pendiente: true, vencida: p.vencida, sinFecha: !p.fecha });
      continue;
    }
    const it = casar(r, items);
    if (it) {
      if (it.col === col) { const a = num(r.nota), b = it.nota != null ? [it.nota, it.max] : null; if (col !== 'done' || (a && b && a[0] === b[0] && a[1] === b[1])) continue; }
      else if (it.col === 'done' && col === 'sent') continue;   // nunca se degrada una entrega ya corregida
      out.push({ tipo: 'actualizar', sigla, titulo: it.titulo, col, nota: graded ? r.nota : '', antes: it.col, card: { sigla: it.sigla, titulo: it.titulo, fecha: it.fecha, fuente: it.fuente }, bb: etq });
    } else out.push({ tipo: 'crear', sigla, titulo: r.nombre, col, nota: graded ? r.nota : '', card: { sigla: sigla.toUpperCase(), titulo: r.nombre, fecha: isoFecha(r.fecha), fuente: 'bb' }, bb: etq });
  }
  return out;
}

module.exports = { yaEnBrain, calificativos, parecido, esVideo, HOSTS_VIDEO, fmtTam, guardarStream, dirDestino, guardarEnlaces, norm, textoBrain, seguro, guardarFichero, isoFecha, casar, cambios, num, jaccard, clave };
