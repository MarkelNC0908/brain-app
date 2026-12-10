// Calendario del curso (pantalla Horario): importar el horario desde un Excel (.xlsx), cambiar un día a mano y guardar actividades propias.
// Todo se escribe en el Brain, en 01-Curso/: el calendario en calendario*.md (tabla «| Sem | Lunes | … |» con celdas «AAAA-MM-DD SIGLA»,
// la que ya lee la app y el móvil) y las actividades en actividades.md (una por línea). Sin red: el .xlsx se lee aquí con jszip.
//
// Formato de Excel que entiende (el de la U-tad y cualquiera parecido): por cada semana, una fila con las fechas de lunes a viernes
// (números de fecha de Excel, también si son fórmulas como «=C11+7») y debajo una fila por franja cuya etiqueta es la hora
// («17:30 - 20:00»). Cada celda de franja lleva un código de asignatura con, opcionalmente, «(ON)» y la profesora tras «_»
// («BARS(ON)_Susana»). Una celda vacía y gris es un festivo; vacía y sin color, un día sin clase.
const fs = require('fs'), path = require('path');
const JSZip = require('jszip');

// ---------- Lectura del .xlsx ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const desXml = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e] != null ? ENT[e] : m));
const attrs = (s) => { const o = {}; for (const m of String(s).matchAll(/([\w:]+)="([^"]*)"/g)) o[m[1]] = desXml(m[2]); return o; };
const textoSi = (si) => desXml([...String(si).matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map(m => m[1]).join(''));
const colNum = (ref) => { let n = 0; for (const ch of ref.replace(/\d+$/, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n; };

// ¿El relleno es gris? (tema 0/1 oscurecido con tint negativo, o un RGB con los tres canales casi iguales y no blanco)
function esGris(fill) {
  const pf = String(fill).match(/<patternFill([^>]*)>([\s\S]*?)<\/patternFill>/); if (!pf || attrs(pf[1]).patternType !== 'solid') return false;
  const fg = (pf[2].match(/<fgColor([^>]*)\/?>/) || [])[1]; if (!fg) return false;
  const a = attrs(fg);
  if (a.theme != null) return (a.theme === '0' || a.theme === '1') && parseFloat(a.tint || '0') < -0.05;
  if (a.rgb) { const h = a.rgb.slice(-6), [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); return Math.max(r, g, b) - Math.min(r, g, b) <= 12 && r < 0xF0; }
  return !!a.indexed && ['22', '23', '55'].includes(a.indexed);   // grises de la paleta antigua de Excel
}

const MAX_XML = 50 * 1024 * 1024;
const tamDescomprimido = (f) => { const d = f && f._data; return d && Number.isFinite(d.uncompressedSize) ? d.uncompressedSize : 0; };
async function leerLibro(buf) {
  // cada XML se lee entero en memoria: un .xlsx de 30 MB puede descomprimir a gigas (bomba zip). JSZip guarda el tamaño declarado en _data
  const zip = await JSZip.loadAsync(buf), lee = async (p) => { const f = zip.file(p); if (!f) return ''; if (tamDescomprimido(f) > MAX_XML) throw new Error(`«${p}» ocupa más de 50 MB descomprimido: no parece un calendario`); return f.async('string'); };
  const wb = await lee('xl/workbook.xml'); if (!wb) throw new Error('El archivo no es un libro de Excel (.xlsx)');
  const rels = {}; for (const m of (await lee('xl/_rels/workbook.xml.rels')).matchAll(/<Relationship\s([^>]*?)\/?>/g)) { const a = attrs(m[1]); rels[a.Id] = a.Target; }
  const ss = [...(await lee('xl/sharedStrings.xml')).matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => textoSi(m[1]));
  const st = await lee('xl/styles.xml'), fills = [...((st.match(/<fills[^>]*>([\s\S]*?)<\/fills>/) || [])[1] || '').matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map(m => esGris(m[1]));
  const xfs = [...((st.match(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || '').matchAll(/<xf\s([^>]*?)\/?>/g)].map(m => !!fills[+(attrs(m[1]).fillId || 0)]);
  const base1904 = /date1904="(1|true)"/.test(wb), hojas = [];
  for (const m of wb.matchAll(/<sheet\s([^>]*?)\/?>/g)) {
    const a = attrs(m[1]); if (a.state && a.state !== 'visible') continue;   // las hojas ocultas no se ofrecen
    let t = rels[a['r:id']] || ''; if (!t) continue; t = t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '');
    const xml = await lee(t), celdas = new Map();
    for (const c of xml.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ca = attrs(c[1]), cuerpo = c[2] || '', v = (cuerpo.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let val = null;
      if (ca.t === 's' && v != null) val = ss[+v] != null ? ss[+v] : '';
      else if (ca.t === 'inlineStr') val = textoSi(cuerpo);
      else if (ca.t === 'str' || ca.t === 'e') val = v != null ? desXml(v) : '';
      else if (ca.t === 'b') val = v === '1';
      else if (v != null && v !== '') val = Number(v);
      celdas.set(ca.r, { v: typeof val === 'string' ? val.trim() : val, gris: !!xfs[+(ca.s || 0)] });
    }
    hojas.push({ nombre: a.name || 'Hoja', celdas });
  }
  return { hojas, base1904 };
}

// ---------- De la hoja al calendario ----------
const serialAIso = (n, base1904) => { const d = new Date(Date.UTC(base1904 ? 1904 : 1899, base1904 ? 0 : 11, base1904 ? 1 : 30) + Math.round(n) * 86400000); return d.toISOString().slice(0, 10); };
const RE_FRANJA = /(\d{1,2})[:.h](\d{2})\s*(?:-|–|—|a)\s*(\d{1,2})[:.h](\d{2})/i;
const hhmm = (h, m) => `${String(+h).padStart(2, '0')}:${m}`;
// «BARS(ON)_Susana» → { codigo: 'BARS', on: true, profe: 'Susana' }; cualquier otro texto se toma entero como código
function celdaClase(txt) {
  const s = String(txt || '').replace(/\s+/g, ' ').trim(); if (!s) return null;
  const on = /\((ON|online|on-line)\)/i.test(s), sin = s.replace(/\s*\((ON|online|on-line)\)\s*/ig, ' ').trim();
  const i = sin.indexOf('_'), codigo = (i > 0 ? sin.slice(0, i) : sin).trim(), profe = i > 0 ? sin.slice(i + 1).replace(/_/g, ' ').trim() : '';
  return codigo ? { codigo, on, profe } : null;
}
// Busca semanas: filas con ≥ 3 fechas seguidas (de día en día) y, debajo, las filas de franja horaria
function semanasDeHoja(hoja, base1904) {
  const filas = new Map();
  for (const [ref, c] of hoja.celdas) { const r = +ref.replace(/^[A-Z]+/, ''), col = colNum(ref); if (!filas.has(r)) filas.set(r, new Map()); filas.get(r).set(col, c); }
  const nums = [...filas.keys()].sort((a, b) => a - b), semanas = [], franjas = [];
  const filaFechas = (r) => { const out = []; if (!filas.has(r)) return out; for (const [col, c] of [...filas.get(r)].sort((a, b) => a[0] - b[0])) if (typeof c.v === 'number' && c.v > 36000 && c.v < 73000 && Number.isInteger(c.v)) out.push({ col, iso: serialAIso(c.v, base1904), n: c.v }); return out.filter((x, i, a) => (a[i + 1] && a[i + 1].n === x.n + 1) || (a[i - 1] && a[i - 1].n === x.n - 1)); };
  for (let i = 0; i < nums.length; i++) {
    const fechas = filaFechas(nums[i]); if (fechas.length < 3) continue;
    const col0 = fechas[0].col, bloques = [];
    for (let r = nums[i] + 1; r <= nums[i] + 8; r++) {
      const fila = filas.get(r) || new Map(); if (r !== nums[i] + 1 && filaFechas(r).length >= 3) break;
      let fr = null; for (const [col, c] of fila) if (col < col0 && typeof c.v === 'string' && RE_FRANJA.test(c.v)) { const m = c.v.match(RE_FRANJA); fr = hhmm(m[1], m[2]) + '–' + hhmm(m[3], m[4]); }
      if (!fr) { if (bloques.length) break; continue; }
      if (!franjas[bloques.length]) franjas[bloques.length] = fr;
      bloques.push(fechas.map(f => { const c = fila.get(f.col); return { clase: c && typeof c.v === 'string' ? celdaClase(c.v) : null, gris: !!(c && c.gris) }; }));
    }
    if (!bloques.length) continue;
    // la fila de fechas suele tener otro color: el gris de festivo se mira solo en las celdas de franja
    semanas.push({ dias: fechas.map((f, k) => ({ iso: f.iso, bloques: bloques.map(b => b[k].clase), gris: bloques.some(b => b[k].gris && !b[k].clase) })) });
  }
  return { semanas, franjas };
}

// Resumen de cada hoja para elegir (las que no parecen un calendario se ofrecen igual, con 0 semanas)
function resumenHojas(libro) {
  return libro.hojas.map(h => {
    const { semanas, franjas } = semanasDeHoja(h, libro.base1904), cod = new Map();
    for (const s of semanas) for (const d of s.dias) for (const b of d.bloques) if (b) { const x = cod.get(b.codigo) || { codigo: b.codigo, n: 0, profes: new Set() }; x.n++; if (b.profe) x.profes.add(b.profe); cod.set(b.codigo, x); }
    const todas = semanas.flatMap(s => s.dias.map(d => d.iso)).sort();
    return { nombre: h.nombre, semanas: semanas.length, desde: todas[0] || '', hasta: todas[todas.length - 1] || '', franjas,
      codigos: [...cod.values()].map(x => ({ codigo: x.codigo, n: x.n, profes: [...x.profes], textos: textosJunto(h, x.codigo) })).sort((a, b) => b.n - a.n) };
  });
}
// Textos de la misma columna que una celda con el código exacto (la leyenda «Claves»: nombre del módulo, profesorado…)
function textosJunto(hoja, codigo) {
  for (const [ref, c] of hoja.celdas) if (c.v === codigo) { const col = ref.replace(/\d+$/, ''), out = []; for (const [r2, c2] of hoja.celdas) if (r2.replace(/\d+$/, '') === col && r2 !== ref && typeof c2.v === 'string' && c2.v.length > 4 && !RE_FRANJA.test(c2.v) && !c2.v.includes('_')) out.push(c2.v); return out.slice(0, 4); }
  return [];
}
// Sigla propuesta para un código: la que ya se usó, el propio código si es una asignatura, o el nombre de la leyenda
function sugerirSigla(cod, asig, cursos, previo) {
  const siglas = asig.map(a => a.sigla), c = String(cod.codigo).toLowerCase();
  if (previo && previo[cod.codigo] != null) return previo[cod.codigo];
  if (siglas.includes(c)) return c;
  for (const t of cod.textos || []) { const s = cursos.siglaDeCurso(t, asig); if (s) return s; }
  const s2 = cursos.siglaDeCurso(`(_${String(cod.codigo).toUpperCase()}_A)`, asig); return s2 || '';
}

// ---------- Escribir el calendario en Markdown ----------
const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes'];
const limpiaCelda = (s) => String(s || '').replace(/[|\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
// opts = { hoja, mapa: { CODIGO: 'brs' | '' (= el código tal cual) }, gris: 'Festivo', vacio: 'Sin clase', origen: 'archivo.xlsx', hoy }
function aMarkdown(semanasYFranjas, opts) {
  const { semanas, franjas } = semanasYFranjas, mapa = opts.mapa || {}, gris = limpiaCelda(opts.gris) || 'Festivo', vacio = limpiaCelda(opts.vacio) || 'Sin clase';
  // la profesora solo se anota en las asignaturas que la cambian a lo largo del curso (BRS: Susana o Sara)
  const profes = new Map(); for (const s of semanas) for (const d of s.dias) for (const b of d.bloques) if (b && b.profe) { const k = b.codigo; if (!profes.has(k)) profes.set(k, new Set()); profes.get(k).add(b.profe); }
  const txtBloque = (b) => { if (!b) return null; const sig = (mapa[b.codigo] || b.codigo).toUpperCase().replace(/\s+/g, '-'); return [sig, b.on ? '(ON)' : '', profes.has(b.codigo) && profes.get(b.codigo).size > 1 ? b.profe : ''].filter(Boolean).join(' '); };
  const conClase = semanas.filter(s => s.dias.some(d => d.bloques.some(Boolean)));
  const primera = semanas.indexOf(conClase[0]), ultima = semanas.indexOf(conClase[conClase.length - 1]);
  const usadas = primera < 0 ? [] : semanas.slice(primera, ultima + 1), filas = [];
  usadas.forEach((s, i) => {
    const celdas = [];
    for (let k = 0; k < 5; k++) {
      const d = s.dias[k]; if (!d) { celdas.push(''); continue; }
      const t = d.bloques.map(txtBloque);
      let txt; if (t.every(x => !x)) txt = d.gris ? `**${gris}**` : `*${vacio}*`; else if (t.every(x => x === t[0])) txt = t[0]; else txt = t.map(x => x || '—').join(' / ');
      celdas.push(`${d.iso} ${limpiaCelda(txt)}`);
    }
    filas.push(`| ${i + 1} | ${celdas.join(' | ')} |`);
  });
  const cfg = { hoja: opts.hoja || '', mapa, gris, vacio };
  return [
    `# Curso · calendario · ${limpiaCelda(opts.hoja) || 'Horario'}`, '',
    `Calendario día a día importado con la app desde la hoja «${limpiaCelda(opts.hoja)}» de \`${limpiaCelda(opts.origen)}\` el ${opts.hoy} [verificado].`, '',
    ...franjas.map((f, i) => `- Bloque ${i + 1}: ${f.replace('–', ' – ')}`),
    `- Una sigla sola = todos los bloques; «X / Y» = bloque 1 / bloque 2; \`—\` = ese bloque sin clase; \`(ON)\` = sesión online.`,
    `- **${gris}** = celda gris en el Excel; *${vacio}* = celda vacía y sin color.`,
    `- Los cambios hechos a mano en la app (Horario › Cambiar días) se guardan en esta tabla; si se vuelve a importar el Excel, se sustituyen.`, '',
    `<!-- brain-calendario ${JSON.stringify(cfg).replace(/--/g, '- -')} -->`, '',
    `| Sem | ${DIAS.join(' | ')} |`, '|---|---|---|---|---|---|', ...filas, '',
  ].join('\n');
}
// Ajustes de la importación anterior (hoja, códigos → siglas, textos de festivo), guardados en un comentario del propio calendario
function configPrevia(md) { const m = String(md || '').match(/<!-- brain-calendario (\{[\s\S]*?\}) -->/); if (!m) return null; try { return JSON.parse(m[1]); } catch { return null; } }

// Mapa fecha → texto de la celda, para comparar el calendario actual con el nuevo
function celdasDe(md) {
  const out = {};
  for (const l of String(md || '').split(/\r?\n/)) { if (!/^\s*\|/.test(l)) continue; for (const c of l.split('|')) { const m = c.trim().match(/^(\d{4}-\d{2}-\d{2})\s*(.*)$/); if (m) out[m[1]] = m[2].trim(); } }
  return out;
}
function diferencias(antes, despues) {
  const a = celdasDe(antes), d = celdasDe(despues), out = [];
  for (const f of [...new Set([...Object.keys(a), ...Object.keys(d)])].sort()) if ((a[f] || '') !== (d[f] || '')) out.push({ fecha: f, antes: a[f] == null ? null : a[f], despues: d[f] == null ? null : d[f] });
  return out;
}
// Cambia una celda de la tabla. Devuelve el Markdown nuevo o null si la fecha no está en el calendario.
// Días fuera de la tabla semanal (un sábado, un día de recuperación, fuera del curso): van en una tabla aparte al final del calendario,
// con celdas «AAAA-MM-DD SIGLA» como las demás, así que el lector de la app y el del móvil los ven sin cambios. Importar el Excel la regenera (sale en la lista de cambios).
const MARCA_EXTRA = '<!-- brain-dias-extra -->';
const CAB_EXTRA = ['## Días añadidos a mano', '', MARCA_EXTRA, '', '| Día |', '|---|'];
function cambiaDia(md, fecha, texto, opts = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw new Error('Fecha no válida');
  const t = limpiaCelda(texto); let hecho = false;
  const nl = /\r\n/.test(md) ? '\r\n' : '\n';
  let lineas = String(md).split(/\r?\n/);
  const iExtra = lineas.findIndex(l => l.trim() === MARCA_EXTRA);
  // quitar un día añadido a mano: se borra su fila (los de la tabla semanal se quedan como «sin clase»)
  if (opts.quitar) {
    if (iExtra < 0) return null;
    const i = lineas.findIndex((l, k) => k > iExtra && /^\s*\|/.test(l) && l.split('|').some(c => c.trim().startsWith(fecha)));
    if (i < 0) return null; lineas.splice(i, 1); return lineas.join(nl);
  }
  lineas = lineas.map(l => {
    if (hecho || !/^\s*\|/.test(l) || !l.includes(fecha)) return l;
    return l.split('|').map(c => { if (!hecho && c.trim().startsWith(fecha)) { hecho = true; return ` ${fecha}${t ? ' ' + t : ''} `; } return c; }).join('|');
  });
  if (hecho) return lineas.join(nl);
  if (!opts.anadir || !t) return null;
  const fila = `| ${fecha} ${t} |`;
  if (iExtra < 0) { while (lineas.length && lineas[lineas.length - 1].trim() === '') lineas.pop(); lineas.push('', ...CAB_EXTRA, fila, ''); return lineas.join(nl); }
  // en orden de fecha dentro de la tabla de días añadidos
  let fin = iExtra + 1; while (fin < lineas.length && (lineas[fin].trim() === '' && fin === iExtra + 1 || /^\s*\|/.test(lineas[fin]))) fin++;
  let pos = fin;
  for (let k = iExtra + 1; k < fin; k++) { const m = lineas[k].match(/\|\s*(\d{4}-\d{2}-\d{2})/); if (m && m[1] > fecha) { pos = k; break; } }
  lineas.splice(pos, 0, fila); return lineas.join(nl);
}
// ¿está la fecha en la tabla de días añadidos a mano?
function esDiaExtra(md, fecha) {
  const l = String(md || '').split(/\r?\n/), i = l.findIndex(x => x.trim() === MARCA_EXTRA);
  return i >= 0 && l.slice(i + 1).some(x => /^\s*\|/.test(x) && x.split('|').some(c => c.trim().startsWith(fecha)));
}

// ---------- Actividades propias: 01-Curso/actividades.md ----------
// «- 2026-12-12 18:00 · BRS · Repasar la UD8» (hora y asignatura opcionales)
const RE_ACT = /^\s*-\s*(\d{4}-\d{2}-\d{2})(?:\s+(\d{1,2}:\d{2}))?\s*·\s*(?:([A-Za-z0-9-]{2,16})\s*·\s*)?(.+?)\s*(?:\[(?:verificado|pendiente|supuesto)\])?\s*$/;
function parseActividades(md) {
  const out = [];
  String(md || '').split(/\r?\n/).forEach((l, i) => { const m = l.match(RE_ACT); if (m) out.push({ linea: i, raw: l, fecha: m[1], hora: m[2] ? m[2].padStart(5, '0') : '', sigla: m[3] ? m[3].toUpperCase() : '', titulo: m[4].trim() }); });
  return out.sort((a, b) => (a.fecha + a.hora < b.fecha + b.hora ? -1 : 1));
}
const CABECERA_ACT = ['# Curso · actividades · Mis actividades', '', 'Actividades añadidas desde la app (pantalla Horario). Una por línea: fecha, hora (opcional), asignatura (opcional) y qué es.', ''].join('\n');
function lineaActividad(a) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.fecha || '')) throw new Error('Pon una fecha');
  if (a.hora && !/^\d{1,2}:\d{2}$/.test(a.hora)) throw new Error('La hora debe ser HH:MM');
  const titulo = limpiaCelda(a.titulo).replace(/\s*·\s*/g, ' - ').slice(0, 160); if (!titulo) throw new Error('Escribe qué actividad es');
  const sigla = String(a.sigla || '').trim(); if (sigla && !/^[A-Za-z0-9-]{2,16}$/.test(sigla)) throw new Error('Asignatura no válida');
  return `- ${a.fecha}${a.hora ? ' ' + a.hora.padStart(5, '0') : ''} · ${sigla ? sigla.toUpperCase() + ' · ' : ''}${titulo} [verificado]`;
}
// accion: 'nueva' (a), 'borrar' (raw = línea exacta), 'editar' (raw + a)
// Conserva los saltos de línea del fichero (CRLF si se editó en Windows). Solo se borran o editan líneas que son actividades (RE_ACT)
function cambiaActividades(md, accion, raw, a) {
  const nl = /\r\n/.test(String(md || '')) ? '\r\n' : '\n';
  let lineas = String(md || '').split(/\r?\n/); if (!String(md || '').trim()) lineas = CABECERA_ACT.split('\n');
  if (accion === 'nueva') { while (lineas.length && lineas[lineas.length - 1] === '') lineas.pop(); lineas.push(lineaActividad(a), ''); return lineas.join(nl); }
  if (accion !== 'borrar' && accion !== 'editar') throw new Error('Acción no válida');
  raw = String(raw || '').replace(/\r$/, ''); if (!RE_ACT.test(raw)) throw new Error('No se encontró la actividad');
  const i = lineas.indexOf(raw); if (i < 0) throw new Error('La actividad ya no está en el archivo (¿se cambió fuera de la app?)');
  if (accion === 'borrar') lineas.splice(i, 1); else lineas[i] = lineaActividad(a);
  return lineas.join(nl);
}

// ---------- Ficheros del Brain ----------
const DIR = '01-Curso';
// El calendario que lee la pantalla Horario: el primer calendario*.md de 01-Curso
function archivoCalendario(vault) { const d = path.join(vault, DIR); try { return fs.readdirSync(d).filter(f => /^calendario[^/\\]*\.md$/i.test(f)).sort()[0] || null; } catch { return null; } }
// Escritura atómica (temporal + renombrar). En Windows rename falla un momento con EPERM/EBUSY/EACCES si el antivirus, el indexador
// u Obsidian tienen el fichero abierto: se reintenta; si no se consigue, se borra el temporal (no queda basura en 01-Curso)
const pausa = (ms) => { const fin = Date.now() + ms; while (Date.now() < fin) { /* espera */ } };
function escribe(abs, txt, renombra = fs.renameSync) {
  fs.mkdirSync(path.dirname(abs), { recursive: true }); const tmp = abs + '.tmp-' + process.pid;
  try {
    fs.writeFileSync(tmp, txt, 'utf8');
    for (let i = 0; ; i++) { try { renombra(tmp, abs); return; } catch (e) { if (i < 8 && ['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { pausa(25 * (i + 1)); continue; } throw e; } }
  } catch (e) { try { fs.unlinkSync(tmp); } catch {} throw e; }
}
const leeSi = (abs) => { try { return fs.readFileSync(abs, 'utf8'); } catch { return ''; } };

module.exports = { leerLibro, semanasDeHoja, resumenHojas, sugerirSigla, aMarkdown, configPrevia, celdasDe, diferencias, cambiaDia, esDiaExtra, parseActividades, cambiaActividades, lineaActividad, celdaClase, archivoCalendario, escribe, leeSi, DIR };
