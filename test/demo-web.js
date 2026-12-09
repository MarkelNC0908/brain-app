// Demo web de Brain para probar la interfaz en un navegador (p. ej. como artefacto de claude.ai): la interfaz REAL (index.html, app.js, extras.js…)
// con un `window.brain` simulado. El dashboard y el calendario usan los módulos de verdad (dashboard.js, layout.js, calendario.js) sobre un
// sistema de ficheros en memoria con el Brain de ejemplo de las pruebas (test/fixtures/brain-demo); lo que se cambia se guarda en el navegador
// (localStorage) y «Restablecer demo» lo deja como al principio. Sin red, sin campus, sin git.
// Uso: node test/demo-web.js <carpeta-de-salida>
const fs = require('fs'), path = require('path');
const APP = path.resolve(__dirname, '..'), SRC = path.join(APP, 'src'), FIX = path.join(__dirname, 'fixtures', 'brain-demo');
const out = path.resolve(process.argv[2] || path.join(APP, 'dist', 'demo-web'));
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });

// 1) ficheros del Brain de ejemplo (+ algunos extra para que haya de todo: actividades, un banco de test)
const ficheros = {};
(function lee(d, rel) { for (const n of fs.readdirSync(d)) { const a = path.join(d, n), r = rel ? rel + '/' + n : n; if (fs.statSync(a).isDirectory()) lee(a, r); else if (/\.(md|txt)$/.test(n)) ficheros['/brain/' + r] = fs.readFileSync(a, 'utf8'); } })(FIX, '');
const hoy = new Date(), iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, mas = (n) => { const d = new Date(hoy); d.setDate(d.getDate() + n); return iso(d); };
ficheros['/brain/01-Curso/actividades.md'] = `# Curso · actividades · Mis actividades\n\nActividades añadidas desde la app (pantalla Horario). Una por línea: fecha, hora (opcional), asignatura (opcional) y qué es.\n\n- ${mas(1)} 18:00 · BRS · Repasar la UD8 [verificado]\n- ${mas(3)} · Tutoría de la práctica [verificado]\n`;
// calendario alrededor de hoy (4 semanas atrás y 8 adelante) para que Horario, «Hoy toca» y la vista Mes tengan clases estos días
{
  const lun = new Date(hoy); lun.setDate(lun.getDate() - ((lun.getDay() + 6) % 7) - 28);
  const patron = ['AFI', 'HE', 'PPS / BRS', 'BRS Sara', 'INC (ON)'], filas = [];
  for (let s = 0; s < 13; s++) {
    const celdas = [];
    for (let k = 0; k < 5; k++) { const d = new Date(lun); d.setDate(d.getDate() + s * 7 + k); celdas.push(`${iso(d)} ${s === 6 && k === 4 ? '**Festivo**' : (s + k) % 9 === 8 ? 'NC' : patron[k]}`); }
    filas.push(`| ${s + 1} | ${celdas.join(' | ')} |`);
  }
  ficheros['/brain/01-Curso/calendario-demo.md'] = `# Curso · calendario · Calendario de ejemplo\n\n- Bloque 1: 17:30 – 20:00\n- Bloque 2: 20:00 – 22:00\n\n| Sem | Lunes | Martes | Miércoles | Jueves | Viernes |\n|---|---|---|---|---|---|\n${filas.join('\n')}\n\n> Calendario generado para la demo. «X / Y» = bloque 1 / bloque 2; (ON) = online; en negrita, festivo.\n`;
}
// entregas próximas para Avisos, Inicio, Dashboard y el Plan de examen
const entrega = (sig, dias, titulo, kind, status) => { const f = mas(dias); ficheros[`/brain/02-Asignaturas/${sig}/entregas/${f}-${titulo.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.md`] = `---\ntype: entrega\nsigla: "${sig.toUpperCase()}"\ntitle: "${sig.toUpperCase()} · Entrega · ${titulo}"\nkind: ${kind}\ndue: ${f}\nweight:\nstatus: ${status}\ngrade: \nupdated: ${mas(-2)}\n---\n## Enunciado\n- ${titulo} (entrega de ejemplo de la demo) [supuesto]\n`; };
entrega('brs', 2, 'Actividad UD9', 'practica', 'pendiente');
entrega('he', 5, 'Práctica 2 XSS', 'practica', 'en-curso');
entrega('inc', 9, 'Examen final', 'examen', 'pendiente');
entrega('pps', 13, 'Práctica SSDLC', 'practica', 'pendiente');
ficheros['/brain/02-Asignaturas/brs/recursos/test-ud8-demo.md'] = `---\ntitle: BRS · test · UD8 (demo)\ntype: test\nsigla: BRS\npreguntas_por_intento: 4\nminutos: 5\n---\n# BRS · test · UD8 (demo)\n\n## ¿Qué herramienta gestiona dispositivos móviles de una empresa?\n- [x] MDM\n- [ ] IDS\n- [ ] SIEM\n> MDM = Mobile Device Management.\n\n## ¿Qué es el «jailbreak»?\n- [x] Saltarse las restricciones del sistema operativo del móvil\n- [ ] Un tipo de cifrado\n- [ ] Una copia de seguridad\n\n## Relaciona cada término\n- BYOD => Usar el dispositivo propio en el trabajo\n- COPE => Dispositivo de la empresa con uso personal\n\n## ¿Qué protege el arranque seguro?\n- [x] Que solo arranque software firmado\n- [ ] La batería\n- [ ] La pantalla de bloqueo\n`;

// 2) el sistema de ficheros en memoria y los módulos de Node que usa la demo
const modulo = (nombre, archivo) => `__def(${JSON.stringify(nombre)}, function (module, exports, require) {\n${fs.readFileSync(path.join(SRC, archivo), 'utf8')}\n});\n`;
const nodeShim = `// Mini «Node» para la demo: fs en memoria (guardado en localStorage), path POSIX y require de los módulos incluidos
(function () {
  const K = 'brain-demo-fs-v1', ORIG = window.__FICHEROS_DEMO;
  let F; try { F = JSON.parse(localStorage.getItem(K) || 'null'); } catch { F = null; } if (!F || typeof F !== 'object') F = JSON.parse(JSON.stringify(ORIG));
  const guarda = () => { try { localStorage.setItem(K, JSON.stringify(F)); } catch {} };
  window.__demoReset = () => { try { localStorage.removeItem(K); localStorage.removeItem('brain-demo-dash'); } catch {} location.reload(); };
  const norm = (p) => { const s = String(p).split('/'), o = []; for (const x of s) { if (!x || x === '.') continue; if (x === '..') o.pop(); else o.push(x); } return '/' + o.join('/'); };
  const esDir = (p) => { p = norm(p); const pre = p === '/' ? '/' : p + '/'; return Object.keys(F).some(k => k.startsWith(pre)) || DIRS.has(p); };
  const DIRS = new Set();
  const err = (code, p) => { const e = new Error(code + ': ' + p); e.code = code; return e; };
  const fs = {
    existsSync: (p) => { p = norm(p); return p in F || esDir(p); },
    readFileSync: (p) => { p = norm(p); if (!(p in F)) throw err('ENOENT', p); return F[p]; },
    writeFileSync: (p, d) => { F[norm(p)] = String(d); guarda(); window.__demoCambio && window.__demoCambio(); },
    mkdirSync: (p) => { DIRS.add(norm(p)); },
    renameSync: (a, b) => { a = norm(a); b = norm(b); F[b] = F[a]; delete F[a]; guarda(); window.__demoCambio && window.__demoCambio(); },
    unlinkSync: (p) => { delete F[norm(p)]; guarda(); },
    statSync: (p) => { p = norm(p); if (p in F) return { isDirectory: () => false, isFile: () => true, size: F[p].length, mtimeMs: Date.now() }; if (esDir(p)) return { isDirectory: () => true, isFile: () => false, size: 0, mtimeMs: Date.now() }; throw err('ENOENT', p); },
    readdirSync: (p, o) => { p = norm(p); const pre = p === '/' ? '/' : p + '/', nombres = new Map();
      for (const k of Object.keys(F)) if (k.startsWith(pre)) { const r = k.slice(pre.length), n = r.split('/')[0]; nombres.set(n, nombres.get(n) || r.includes('/')); }
      for (const d of DIRS) if (d.startsWith(pre)) { const n = d.slice(pre.length).split('/')[0]; if (n) nombres.set(n, true); }
      if (!nombres.size && !esDir(p)) throw err('ENOENT', p);
      const l = [...nombres.keys()].sort(); return o && o.withFileTypes ? l.map(n => ({ name: n, isDirectory: () => nombres.get(n), isFile: () => !nombres.get(n) })) : l; },
    promises: {},
  };
  const pathM = { sep: '/', join: (...a) => norm(a.join('/')), resolve: (...a) => norm(a.join('/')), dirname: (p) => norm(String(p).replace(/\\/[^/]*$/, '') || '/'), basename: (p, e) => { let b = String(p).split('/').pop(); if (e && b.endsWith(e)) b = b.slice(0, -e.length); return b; }, extname: (p) => { const b = String(p).split('/').pop(), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i) : ''; }, relative: (a, b) => { a = norm(a); b = norm(b); return b.startsWith(a + '/') ? b.slice(a.length + 1) : b; }, isAbsolute: (p) => String(p).startsWith('/'), normalize: norm, posix: null };
  pathM.posix = pathM;
  const defs = {}, cache = { fs, path: pathM, jszip: function () { throw new Error('En la demo no se pueden leer Excel'); } };
  window.__def = (n, f) => { defs[n] = f; };
  window.__req = function req(n) { const k = n.replace(/^\\.\\/(.*?)(\\.js)?$/, './$1'); if (k in cache) return cache[k]; if (n in cache) return cache[n]; const f = defs[k]; if (!f) throw new Error('módulo no incluido: ' + n); const m = { exports: {} }; cache[k] = m.exports; f(m, m.exports, req); cache[k] = m.exports; return m.exports; };
  window.__demoFS = fs; window.__demoF = () => F;
})();
`;
fs.writeFileSync(path.join(out, 'demo-datos.js'), 'window.__FICHEROS_DEMO = ' + JSON.stringify(ficheros) + ';\n');
fs.writeFileSync(path.join(out, 'demo-node.js'), nodeShim + modulo('./layout', 'layout.js') + modulo('./dashboard', 'dashboard.js') + modulo('./calendario', 'calendario.js'));

// 3) window.brain simulado: lo que hace main.js, sobre el fs en memoria
const mock = `// window.brain de la demo: mismas funciones que src/preload.js. Las no simuladas responden «No disponible en la demo».
(function () {
  const V = '/brain', fs = window.__demoFS, dashboard = window.__req('./dashboard'), cal = window.__req('./calendario');
  const isoDe = (d) => \`\${d.getFullYear()}-\${String(d.getMonth() + 1).padStart(2, '0')}-\${String(d.getDate()).padStart(2, '0')}\`, hoy = () => isoDe(new Date());
  const cb = {}, avisa = (k, ...a) => { for (const f of cb[k] || []) try { f(...a); } catch (e) { console.error(e); } };
  // como el vigilante de ficheros de main.js: tras escribir en el Brain, «vault:changed» (con un pequeño retraso)
  let tCambio = null; window.__demoCambio = () => { clearTimeout(tCambio); tCambio = setTimeout(() => avisa('onChanged'), 250); };
  const front = (raw) => { const m = String(raw).replace(/^\\ufeff/, '').match(/^---\\r?\\n([\\s\\S]*?)\\r?\\n---\\r?\\n?/), meta = {}; if (m) for (const l of m[1].split(/\\r?\\n/)) { const kv = l.match(/^([\\w-]+):\\s*(.*)$/); if (kv) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, ''); } return { meta, body: m ? String(raw).slice(m[0].length) : String(raw) }; };
  const lista = (dir) => { try { return fs.readdirSync(dir); } catch { return []; } };
  function notas() {
    const out = [];
    for (const s of lista(V + '/02-Asignaturas')) for (const sub of ['apuntes']) for (const f of lista(\`\${V}/02-Asignaturas/\${s}/\${sub}\`)) {
      if (!f.endsWith('.md')) continue; const rel = \`02-Asignaturas/\${s}/\${sub}/\${f}\`, { meta, body } = front(fs.readFileSync(V + '/' + rel)), h = body.match(/^#\\s+(.+)$/m);
      out.push({ path: rel, base: f.replace(/\\.md$/, ''), ext: 'md', title: meta.title || (h && h[1]) || f, sigla: (meta.sigla || s).toUpperCase(), type: meta.type || '', updated: meta.updated || '', meta, body, externo: false, borrador: /NO sale de las diapositivas del profe/i.test(body) });
    }
    return out;
  }
  const NOMBRES = { afi: 'Análisis Forense Informático', brs: 'Bastionado de Redes y Sistemas', he: 'Hacking Ético', inc: 'Incidentes de Ciberseguridad', nc: 'Normativa de Ciberseguridad', pps: 'Puesta en Producción Segura' };
  const ahora = new Date().toISOString(), hace = (h) => new Date(Date.now() - h * 36e5).toISOString(), largo = (d) => new Date(Date.now() - d * 864e5).toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
  const bb = { status: 'ok', msg: 'Revisado (demo)', lastCheck: ahora, novedades: [
    { key: 'n1', sigla: 'BRS', texto: 'Nuevo contenido: «UD9 · Bastionado de redes inalámbricas.pdf»', fecha: largo(0), visto: false },
    { key: 'n2', sigla: 'INC', texto: 'Calificación publicada: Juego 2 · 9/10', fecha: largo(1), visto: false },
    { key: 'n3', sigla: 'HE', texto: 'Anuncio: la práctica 2 se entrega por el campus', fecha: largo(2), visto: true } ] };
  const notasBB = { status: 'ok', leido: hace(2), cursos: [
    { sigla: 'brs', nombre: 'BRS', filas: [{ nombre: 'Test UD-4 Bastionado Físico', estado: 'Calificado', fecha: '2026-10-22', nota: 8.5, max: 10, notaTexto: '8,5/10', sinCalificar: false }, { nombre: 'Práctica 1', estado: 'Calificado', fecha: '2026-10-11', nota: 9, max: 10, notaTexto: '9/10' }, { nombre: 'Práctica 2', estado: 'Enviado', fecha: '2026-11-22', nota: null, sinCalificar: true }, { nombre: 'Actividad UD7', estado: 'Sin abrir', fecha: '2026-11-29', nota: null, sinCalificar: true }] },
    { sigla: 'inc', nombre: 'INC', filas: [{ nombre: 'Prueba Parcial I', estado: 'Calificado', fecha: '2026-11-23', nota: 6.6, max: 10, notaTexto: '6,6/10', atrasado: true }, { nombre: 'Juego 1', estado: 'Calificado', fecha: '2026-12-04', nota: 10, max: 10, notaTexto: '10/10' }] },
    { sigla: 'nc', nombre: 'NC', filas: [{ nombre: 'Campaña de concienciación', estado: 'Calificado', fecha: '2026-11-18', nota: 8, max: 10, notaTexto: '8/10' }] } ],
    ultimosCambios: { fecha: hace(2), lista: [{ sigla: 'inc', nombre: 'Juego 1', nota: 10, max: 10, notaTexto: '10/10', tipo: 'nueva' }] } };
  const msgs = { status: 'ok', msg: '', sinLeer: 1, leido: hace(1), cursos: [{ sigla: 'BRS', nombre: 'Bastionado de Redes y Sistemas', conversaciones: [{ id: 'c1', courseId: 'k1', asunto: 'Defensa de la práctica 2', remitente: 'Profesora de BRS', destinatario: 'todos', texto: 'Las defensas serán el sábado por orden de lista.', actualizada: hace(5), sinLeer: 1, total: 1 }] }] };
  const ajustes = {};
  const brain = {
    platform: 'darwin',
    index: async () => ({ ok: true, root: V, modo: 'brain', notes: notas() }),
    subjects: async () => lista(V + '/02-Asignaturas').map(s => ({ sigla: s, nombre: NOMBRES[s] || s.toUpperCase(), libre: false })),
    dashData: async () => { try { return dashboard.build(V, hoy()); } catch (e) { return { error: String(e.message || e) }; } },
    dashMove: async (card, col, nota) => { try { return dashboard.move(V, card, col, nota || '', hoy()); } catch (e) { return { ok: false, msg: String(e.message || e) }; } },
    dashAdd: async (d) => { try { return { ok: true, ...dashboard.addEntrega(V, d || {}, hoy()) }; } catch (e) { return { ok: false, msg: String(e.message || e) }; } },
    horarioData: async () => { const dir = V + '/01-Curso', calf = lista(dir).filter(f => /^calendario.*\\.md$/i.test(f)).sort()[0], acts = cal.parseActividades(fs.existsSync(dir + '/actividades.md') ? fs.readFileSync(dir + '/actividades.md') : ''); if (!calf) return { ok: false, msg: 'No hay calendario', editable: true, acts }; return { ok: true, fuente: '01-Curso/' + calf, cal: fs.readFileSync(dir + '/' + calf), curso: fs.existsSync(dir + '/curso.md') ? fs.readFileSync(dir + '/curso.md') : '', editable: true, acts }; },
    calElegir: async () => ({ ok: false, msg: 'En la demo no se puede abrir un Excel: prueba «➕ Clase», «Cambiar días» y las actividades.' }),
    calImportar: async () => ({ ok: false, msg: 'No disponible en la demo' }),
    calDia: async (fecha, texto, quitar) => { const dir = V + '/01-Curso', calf = lista(dir).filter(f => /^calendario.*\\.md$/i.test(f)).sort()[0]; if (!calf) return { ok: false, msg: 'No hay calendario' }; try { const md = cal.cambiaDia(fs.readFileSync(dir + '/' + calf), String(fecha || ''), String(texto || '').slice(0, 200), quitar ? { quitar: true } : { anadir: true }); if (md == null) return { ok: false, msg: quitar ? 'Ese día no es uno añadido a mano' : 'Elige al menos una asignatura' }; fs.writeFileSync(dir + '/' + calf, md); return { ok: true }; } catch (e) { return { ok: false, msg: String(e.message || e) }; } },
    calActividad: async (accion, raw, a) => { const f = V + '/01-Curso/actividades.md'; try { const md = cal.cambiaActividades(fs.existsSync(f) ? fs.readFileSync(f) : '', accion, raw, a); if (md == null) return { ok: false, msg: 'No se encontró la actividad' }; fs.writeFileSync(f, md); return { ok: true }; } catch (e) { return { ok: false, msg: String(e.message || e) }; } },
    recursosLista: async () => { const out = []; for (const s of lista(V + '/02-Asignaturas')) for (const f of lista(\`\${V}/02-Asignaturas/\${s}/recursos\`)) { if (!f.endsWith('.md')) continue; const rel = \`02-Asignaturas/\${s}/recursos/\${f}\`, { meta, body } = front(fs.readFileSync(V + '/' + rel)); out.push({ path: rel, base: f.replace(/\\.md$/, ''), title: meta.title || f, sigla: (meta.sigla || s).toUpperCase(), meta, body }); } return out; },
    bbState: async () => ({ ...bb, sinVer: bb.novedades.filter(n => !n.visto).length }),
    bbSeen: async () => { bb.novedades.forEach(n => { n.visto = true; }); return brain.bbState(); },
    bbCheck: async () => brain.bbState(), bbLogin: async () => ({ ok: false, msg: 'En la demo no hay campus' }),
    bbiScan: async () => ({ ok: true, ficheros: [{ id: 'f1', nombre: 'UD9 · Bastionado de redes inalámbricas.pdf', sigla: 'brs', size: 2400000, tipo: 'fichero', fecha: hoy(), carpeta: 'UD9' }, { id: 'f2', nombre: 'Clase 7 · Lecciones aprendidas.pdf', sigla: 'inc', size: 1800000, tipo: 'fichero', fecha: hoy() }], cambios: [], avisos: [] }),
    bbiApply: async () => ({ ok: false, msg: 'En la demo no se descarga nada' }),
    notasState: async () => notasBB, notasLeer: async () => ({ ok: true, ...notasBB }),
    mensajesState: async () => msgs, mensajesCheck: async () => msgs, mensajesHilo: async () => ({ ok: true, data: { mensajes: [{ autor: 'Profesora de BRS', fecha: hace(5), texto: 'Las defensas serán el sábado por orden de lista.' }], participantes: ['Profesora de BRS', 'Grupo A'] } }),
    status: async () => ({ state: 'nogit', msg: 'Demo (sin GitHub)', pend: 0, at: Date.now() }),
    iaEstado: async () => ({ ok: false, ollama: { ok: false, modelos: [], defecto: 'qwen2.5:7b' }, gemini: { clave: false, cifrada: true, modelos: [], defecto: '' } }),
    ajustesGet: async () => ({ ok: true, ...ajustes }), ajustesSet: async (k, v) => { ajustes[k] = v; return { ok: true }; },
    enlacesLista: async () => ({ ok: true, campus: 'https://campus.ejemplo.edu', lista: [] }),
    external: async (u) => { try { window.open(u, '_blank', 'noopener'); } catch {} },
    logLeer: async () => ({ ok: true, lineas: ['(demo) sin registro'] }), logEvento: async () => {}, logError: async () => {},
    fondosLista: async () => ({ ok: true, fondos: [] }), uploadInfo: async () => ({ siglas: [], subs: [] }),
    actEstado: async () => ({ ok: true, version: 'demo', estado: 'al-dia' }),
  };
  window.brain = new Proxy(brain, { get: (t, k) => { if (k in t) return t[k]; if (/^on[A-Z]/.test(String(k))) return (f) => { (cb[k] = cb[k] || []).push(f); }; return async () => ({ ok: false, msg: 'No disponible en la demo' }); } });
})();
`;
fs.writeFileSync(path.join(out, 'demo-brain.js'), mock);

// 4) la interfaz real: index.html sin CSP de Electron, scripts propios copiados al lado, sin la terminal (xterm) ni la pantalla de perfiles
const vend = { '../node_modules/marked/lib/marked.umd.js': 'marked.umd.js', '../node_modules/dompurify/dist/purify.min.js': 'purify.min.js', '../node_modules/qrcode-generator/dist/qrcode.js': 'qrcode.js' };
let html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8').replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '').replace(/<link rel="stylesheet" href="\.\.\/node_modules[^>]*>/g, '');
const copiados = new Set();
html = html.replace(/<script src="([^"]+)"><\/script>/g, (_m, src) => {
  if (/xterm|addon-fit|perfiles-ui/.test(src)) return '';
  if (vend[src]) { fs.copyFileSync(path.join(SRC, src), path.join(out, vend[src])); return `<script src="${vend[src]}"></script>`; }
  fs.copyFileSync(path.join(SRC, src), path.join(out, src)); copiados.add(src); return `<script src="${src}"></script>`;
});
fs.copyFileSync(path.join(SRC, 'style.css'), path.join(out, 'style.css'));
const banda = `<div id="demo-banda" style="position:fixed;z-index:9999;right:12px;bottom:12px;display:flex;gap:8px;align-items:center;padding:6px 8px 6px 12px;border-radius:99px;background:#0a84ff;color:#fff;font:12px -apple-system,BlinkMacSystemFont,sans-serif;box-shadow:0 2px 10px #0004">Demo de prueba · datos de ejemplo<button onclick="__demoReset()" style="border:0;border-radius:99px;padding:3px 10px;background:#fff;color:#0a84ff;cursor:pointer;font:inherit">Restablecer</button></div>`;
html = html.replace(/<title>[^<]*<\/title>/, '<title>Brain · demo</title>\n<meta name="claude:search" content="Demo interactiva de una app de apuntes para estudiantes: lateral con asignaturas y apuntes, dashboard de entregas tipo kanban, avisos, horario semanal y mensual editable, notas, simulacros de test y temporizador de estudio. Funciona en el navegador con datos de ejemplo para probar la interfaz.">')
  .replace(/<body([^>]*)>/, `<body$1>\n${banda}`)
  .replace(/(<script src="marked\.umd\.js"><\/script>)/, '<script src="demo-datos.js"></script>\n<script src="demo-node.js"></script>\n<script src="demo-brain.js"></script>\n$1');
fs.writeFileSync(path.join(out, 'index.html'), html);
console.log('Demo en', out, '·', Object.keys(ficheros).length, 'ficheros del Brain de ejemplo ·', copiados.size, 'scripts de la app');
