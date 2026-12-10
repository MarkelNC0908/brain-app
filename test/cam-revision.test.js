// Revisión de los conectores de campus (2026-12-09): sesión caducada frente a 403/5xx, calificativos al casar entregas, lector de notas
// (datos que no abren filas, inglés y fechas m/d), avisos con nombres repetidos, cambio de perfil a mitad de lectura, «ya en tus apuntes»,
// tope de la ingesta automática, favicon de Moodle, ids estables y sesión caducada en Canvas, nombres de fichero, tiempos máximos y paginación.
const Module = require('module'), fs = require('fs'), os = require('os'), path = require('path');
let Ventana = function () {};
const electron = { session: {}, BrowserWindow: function (...a) { return Ventana(...a); }, app: {}, Notification: { isSupported: () => false } };
const orig = Module._load; Module._load = function (r, ...a) { if (r === 'electron') return electron; return orig.call(this, r, ...a); };
const B = require('../src/bbingest.js'), M = require('../src/matcher.js'), Mo = require('../src/moodle.js'), C = require('../src/canvas.js'), I = require('../src/ical.js'), campus = require('../src/campus.js');
const { NeedLogin } = require('../src/lms-comun.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cam-revision-')), CAMPUS = 'https://bb.test';
const json = (o, st = 200, url = '') => ({ ok: st < 300, status: st, url, headers: { get: (k) => (k === 'content-type' ? 'application/json' : null) }, json: async () => o, text: async () => JSON.stringify(o) });
const html = (txt, st = 200, url = '') => ({ ok: st < 300, status: st, url, headers: { get: (k) => (k === 'content-type' ? 'text/html' : null) }, json: async () => { throw new Error('html'); }, text: async () => txt });

(async () => {
  // 13) nombres de fichero
  t('13 reservado de Windows con «_»', M.seguro('CON.txt') === '_CON.txt' && M.seguro('nul') === '_nul' && M.seguro('com1.tar.gz') === '_com1.tar.gz');
  const largo = M.seguro('a'.repeat(300) + '.pdf'); t('13 recorta la base y conserva la extensión', largo.length === 150 && largo.endsWith('.pdf'));
  t('13 sin puntos ni espacios al final', M.seguro('Tema 1. . ') === 'Tema 1' && M.seguro('..') === 'fichero' && M.seguro('') === 'fichero');

  // 2) calificativos
  const items = [{ titulo: 'Práctica 2', fecha: '2026-11-22' }, { titulo: 'Examen 1', fecha: '2026-11-10' }];
  t('2 «Defensa Práctica 2» no casa con «Práctica 2»', M.casar({ nombre: 'Defensa Práctica 2', fecha: '29/11/2026' }, items) === null);
  t('2 «Recuperación Examen 1» no casa con «Examen 1»', M.casar({ nombre: 'Recuperación Examen 1' }, items) === null);
  t('2 «Práctica 2» sigue casando', M.casar({ nombre: 'Práctica 2', fecha: '22/11/2026' }, items) === items[0]);
  t('2 la defensa casa con la defensa', M.casar({ nombre: 'Defensa práctica nº 2' }, [{ titulo: 'Defensa Práctica 2' }]) !== null);

  // 6) ya en tus apuntes
  const brain = M.norm('Apuntes del tema 1 y del tema 10. Fuente: UD5 - Bastionado servidores.pdf (diap. 4)');
  t('6 «Tema 1» sin extensión no cuenta por aparecer en un texto', !M.yaEnBrain(brain, 'Tema 1'));
  t('6 el nombre real con extensión sí', M.yaEnBrain(brain, 'UD5 - Bastionado servidores.pdf'));
  t('6 con límites de palabra', !M.yaEnBrain(M.norm('ver subtema1.pdf'), 'tema1.pdf'));

  // 3) y 10) lector de notas
  const f3 = B._parseNotas('Nombre del elemento\nResultados\nTest UD-1\n12/10/26\nCalificado\n–/10\nPráctica 3\nFecha de entrega: 27/12/26\nSin abrir\nSin calificar\nQuiz\nCalificado\n85 %\nEnsayo\nCalificado\nB\nPágina 1 de 1').map(B._filaNota);
  t('3 «–/10», «85 %», letra y «Fecha de entrega:» no abren filas', f3.map(f => f.nombre).join('|') === 'Test UD-1|Práctica 3|Quiz|Ensayo');
  t('3 «–/10» = sin calificar; «85 %» = 85/100', f3[0].sinCalificar && f3[2].nota === 85 && f3[2].max === 100);
  t('3 fecha de «Fecha de entrega:» en su fila', f3[1].fecha === '2026-12-27' && f3[1].estado === 'Sin abrir');
  const en = B._parseNotas('Item name\nResults\nQuiz 1\n11/12/26\nGraded\n8/10\nEssay\n(Late)\nNot submitted\nUngraded\nPage 1 of 1', { mdy: true }).map(B._filaNota);
  t('10 página en inglés: estados traducidos', en.length === 2 && en[0].estado === 'Calificado' && en[1].estado === 'No enviado' && en[1].sinCalificar);
  t('10 fecha m/d en inglés de EE. UU.', en[0].fecha === '2026-11-12');
  t('10 sin saber el idioma, día/mes', B._parseNotas('Nombre del elemento\nResultados\nX\n11/12/26\nCalificado\n8/10')[0].fecha === '11/12/26' && M.isoFecha('11/12/26') === '2026-12-11' && M.isoFecha('11/12/26', true) === '2026-11-12');

  // 4) mismos nombres
  const prev = [{ sigla: 'he', filas: [{ nombre: 'Test', nota: 7, max: 10, notaTexto: '7/10' }, { nombre: 'Test', nota: 9, max: 10, notaTexto: '9/10' }] }];
  t('4 dos elementos con el mismo nombre no avisan si no cambian', B._cambiosNotas(prev, JSON.parse(JSON.stringify(prev))).length === 0);
  const nuevo = JSON.parse(JSON.stringify(prev)); nuevo[0].filas[1].nota = 10; nuevo[0].filas[1].notaTexto = '10/10';
  const cn = B._cambiosNotas(prev, nuevo); t('4 y sí del que cambia, con su nota anterior', cn.length === 1 && cn[0].antes === '9/10');

  // 1) y 15) Blackboard: 401/login frente a 403/5xx; paginación
  let rutas = {}; electron.session.fromPartition = () => ({ fetch: async (u, o) => { t._sig = t._sig || !!(o && o.signal); const p = u.replace(CAMPUS, ''); const k = Object.keys(rutas).find(x => p.startsWith(x)); return k ? rutas[k](u) : json({ results: [] }); } });
  B._init({ campus: CAMPUS, partition: 'p', ingestaFile: path.join(tmp, 'i.json'), notasFile: path.join(tmp, 'n.json'), vault: tmp });
  let n = 0; rutas = { '/bucle': () => { n++; return json({ results: [{ id: n }], paging: { nextPage: '/bucle?x' } }); } };
  const pg = await B._paginas('/bucle'); t('15 nextPage repetido: se corta', pg.length === 2 && n === 2);
  n = 0; rutas = { '/vacia': () => { n++; return json({ results: [], paging: { nextPage: '/vacia?p=' + n } }); } };
  await B._paginas('/vacia'); t('15 página vacía: se corta', n === 1);
  t('11 las peticiones a la API de Blackboard llevan tiempo máximo', t._sig === true);
  const intenta = async (f) => { try { await f(); return null; } catch (e) { return e; } };
  rutas = { '/x': () => json({}, 403) }; let e = await intenta(() => B._paginas('/x')); t('1 un 403 no es sesión caducada', e && !(e instanceof B.NeedLogin) && e.status === 403);
  rutas = { '/x': () => json({}, 401) }; e = await intenta(() => B._paginas('/x')); t('1 un 401 sí', e instanceof B.NeedLogin);
  rutas = { '/x': () => html('<form id="loginForm">', 200, CAMPUS + '/webapps/login/?action=relogin') }; e = await intenta(() => B._paginas('/x')); t('1 redirección al login: sesión caducada', e instanceof B.NeedLogin);
  rutas = { '/x': () => html('<h1>Error</h1>', 500, CAMPUS + '/x') }; e = await intenta(() => B._paginas('/x')); t('1 un 500 en HTML no es sesión caducada', e && !(e instanceof B.NeedLogin));
  const base = '/learn/api/public/v1/courses/_1_1/contents', reciente = new Date().toISOString();
  rutas = { [base + '/cerrada/children']: () => json({}, 403), [base + '/abierta/children']: () => json({ results: [{ id: 'd', title: 'Doc', created: reciente, contentHandler: { id: 'resource/x-bb-file' } }] }),
    [base + '/d/attachments']: () => json({ results: [{ id: 'a1', fileName: 'Tema 2.pdf', mimeType: 'application/pdf' }] }),
    [base]: () => json({ results: [{ id: 'cerrada', title: 'Cerrada', hasChildren: true }, { id: 'abierta', title: 'Abierta', hasChildren: true }] }) };
  const avisos = [], fi = await B._ficheros(tmp, [{ courseId: '_1_1', sigla: 'he', nombre: 'HE' }], new Date(Date.now() - 864e5).toISOString(), avisos);
  t('1 la carpeta con 403 se salta con aviso y la ingesta sigue', fi.length === 1 && fi[0].nombre === 'Tema 2.pdf' && avisos.length === 1 && /Cerrada/.test(avisos[0]));
  rutas = { '/learn/api/public/v1/users/me/courses': () => json({ results: [{ courseId: '_1_1', course: { name: 'Hacking Ético' } }, { courseId: '_2_1', availability: { available: 'No' }, course: { name: 'Hacking Ético 2025' } }, { courseId: '_3_1', course: { name: 'Hacking Ético viejo', availability: { available: 'Disabled' } } }] }) };
  const vb = path.join(tmp, 'vb'); fs.mkdirSync(path.join(vb, '02-Asignaturas', 'he', 'apuntes'), { recursive: true }); fs.writeFileSync(path.join(vb, '02-Asignaturas', 'he', 'he.md'), '---\ntitle: "HE · ficha · Hacking Ético"\n---\n');
  B._init({ campus: CAMPUS, partition: 'p', ingestaFile: path.join(tmp, 'i.json'), notasFile: path.join(tmp, 'n.json'), vault: vb });
  const cs = await B._cursos(); t('1 cursos no disponibles fuera', cs.length === 1 && cs[0].courseId === '_1_1');

  // 5) cambio de perfil durante la lectura de notas: no se escribe nada
  let soltar; const espera = new Promise(r => { soltar = r; });
  Ventana = function () { let u = ''; return { loadURL: async (x) => { u = x; }, isDestroyed: () => false, destroy() {}, webContents: { getURL: () => u, executeJavaScript: async () => { await espera; return ['es-ES', 'Nombre del elemento\nResultados\nTest\nCalificado\n7/10\nPágina 1 de 1']; } } }; };
  const nf1 = path.join(tmp, 'n1.json'), nf2 = path.join(tmp, 'n2.json');
  B.init({ campus: CAMPUS, partition: 'p1', ingestaFile: path.join(tmp, 'i1.json'), notasFile: nf1 });
  const pr = B.notasLeer(vb); await new Promise(r => setTimeout(r, 50));
  B.init({ campus: CAMPUS, partition: 'p2', ingestaFile: path.join(tmp, 'i2.json'), notasFile: nf2 }); soltar();
  const rl = await pr; t('5 se descarta sin escribir', !rl.ok && /perfil/.test(rl.msg) && !fs.existsSync(nf1) && !fs.existsSync(nf2));
  const rl2 = await B.notasLeer(vb); t('5 el perfil nuevo lee y guarda en su fichero', rl2.ok && fs.existsSync(nf2) && !fs.existsSync(nf1));

  // 7) tope de 200 MB al guardar (la automática lo pasa como max)
  const resp = (len, trozos) => ({ headers: { get: (h) => (h === 'content-length' ? len : null) }, body: (async function* () { for (let i = 0; i < trozos; i++) yield Buffer.alloc(1024); })() });
  e = await intenta(() => M.guardarStream(vb, 'he', 'grande.zip', resp(String(5000), 1), { max: 2048 })); t('7 tamaño anunciado mayor que el tope: no se baja', e && /2048|MB|descárgalo/.test(e.message));
  e = await intenta(() => M.guardarStream(vb, 'he', 'sin-tamano.zip', resp(null, 5), { max: 2048 })); t('7 sin tamaño: se corta al pasar el tope y no queda a medias', e && !fs.existsSync(path.join(vb, '02-Asignaturas', 'he', '_entrada', 'sin-tamano.zip')));
  const ad = { id: 'sim', etiqueta: 'Moodle', configurado: () => true, cursos: async () => [{ courseId: '1', nombre: 'Hacking Ético' }], descargar: async () => ({ resp: resp('10', 1) }), ficheros: async () => fichs };
  let fichs = [{ id: 'a', nombre: 'Viejo.pdf', sigla: 'he', courseId: '1' }];
  const { ingesta } = campus.crear(ad); ingesta.init({ campus: 'https://m.test', ingestaFile: path.join(tmp, 'auto.json'), notasFile: path.join(tmp, 'auto-n.json') });
  const a0 = await ingesta.auto(vb, '2026-12-09'); t('7 primera pasada: punto de partida', a0.ok && a0.descargados.length === 0);
  fichs = [...fichs, { id: 'b', nombre: 'Enorme.zip', sigla: 'he', courseId: '1', size: 300 * 1048576 }, { id: 'c', nombre: 'Nuevo.pdf', sigla: 'he', courseId: '1' }];
  const a1 = await ingesta.auto(vb, '2026-12-09'); t('7 después baja lo nuevo salvo lo de más de 200 MB', a1.ok && a1.descargados.length === 1 && /Nuevo/.test(a1.descargados[0]));

  // 9) Moodle: el recurso, no el favicon
  const pedidos = [], mApi = { campus: 'https://m.test', fetch: async (u) => { pedidos.push(u); if (/view\.php/.test(u)) return new Response('<link rel="icon" href="https://m.test/pluginfile.php/1/theme_boost/favicon/64x64/favicon.ico"><a href="https://otro.test/pluginfile.php/9/mod_resource/content/1/x.pdf">x</a><a href="https://m.test/pluginfile.php/55/mod_resource/content/2/Tema%201.pdf">Tema 1</a>', { headers: { 'content-type': 'text/html' } });
    return new Response('%PDF', { headers: { 'content-type': 'application/pdf' } }); } };
  await Mo.descargar({ campus: 'https://m.test' }, mApi, { contentId: '7', nombre: 'Tema 1' });
  t('9 baja el fichero del recurso del campus', pedidos[1] === 'https://m.test/pluginfile.php/55/mod_resource/content/2/Tema%201.pdf');

  // 12) y 14) Canvas
  const cResp = { '/api/v1/courses/1/modules?include[]=items&per_page=50': [{ name: 'M', items: [{ type: 'Page', url: '/api/v1/courses/1/pages/p' }] }], '/api/v1/courses/1/pages/p': { page_id: 5, title: 'Guía', body: 'x', updated_at: '2026-12-01T00:00:00Z' },
    '/api/v1/courses/1/assignments?per_page=100': [{ id: 8, name: 'PEC', description: '<p>Enunciado largo de la práctica número uno.</p>', updated_at: '2026-12-02T00:00:00Z' }] };
  let estado = 200; const cApi = { campus: 'https://c.test', fetch: async (u) => { if (estado !== 200) return new Response('{}', { status: estado }); const v = cResp[u]; return v ? new Response(JSON.stringify(v), { headers: { 'content-type': 'application/json' } }) : new Response('[]', { status: 200 }); } };
  const cf = await C.ficheros({}, cApi, [{ courseId: '1', sigla: 'he', nombre: 'HE' }], '');
  t('12 ids de páginas y enunciados sin fecha de cambio', cf.some(f => f.id === '1/p:5' && f.idAntiguo === '1/p:5:2026-12-01T00:00:00Z') && cf.some(f => f.id === '1/a:8'));
  estado = 401; e = await intenta(() => C.notas({}, cApi, { courseId: '1' })); t('14 Canvas notas: 401 = iniciar sesión', e instanceof NeedLogin);
  e = await intenta(() => C.plazos({}, cApi, [{ courseId: '1', sigla: 'he' }])); t('14 Canvas plazos: 401 = iniciar sesión', e instanceof NeedLogin);
  estado = 403; t('14 un 403 sigue sin ser sesión', (await C.notas({}, cApi, { courseId: '1' })).length === 0);

  // 11) tiempo máximo en iCal y en la API de los conectores
  const f0 = global.fetch; let sig = null; global.fetch = async (_u, o) => { sig = o && o.signal; return new Response('BEGIN:VCALENDAR\nEND:VCALENDAR'); };
  await I.novedades({ icalUrl: 'https://cal.test/x.ics' }); t('11 iCal con tiempo máximo', !!sig);
  sig = null; const c2 = campus.crear({ ...ad, cursos: async (_c, a) => { await a.fetch('/x'); return []; } }).ingesta; c2.init({ campus: 'https://m.test', ingestaFile: path.join(tmp, 'c2.json'), notasFile: path.join(tmp, 'c2n.json') });
  await c2.escanear(vb, '2026-12-09'); t('11 peticiones de los conectores con tiempo máximo', !!sig); global.fetch = f0;

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('ok', ok, 'ko', ko);
})().catch(e => { console.log('FALLA excepción', e); console.log('ok', ok, 'ko', ko + 1); });
