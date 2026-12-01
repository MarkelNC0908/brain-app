// Conector de Moodle contra HTML con la forma del Moodle 4.5 de la UCM (datos inventados):
// ficheros de carpetas y enunciados de tareas, avisos del foro, informe de calificaciones, entidades HTML y nombre de carpeta por curso
const M = require('../src/moodle.js');
const { entidades, NeedLogin } = require('../src/lms-comun.js');
const { nombreCarpeta, siglaDeCurso, asignaturas } = require('../src/cursos.js');
const fs = require('fs'), os = require('os'), path = require('path');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const C = 'https://m.test/moodle';

// --- entidades
t('&ndash; y tildes', entidades('0&ndash;10 Pol&iacute;tica &#x2014; &#39;a&#39;') === "0–10 Política — 'a'");
t('&amp; se decodifica una sola vez', entidades('&amp;lt; &amp;amp;') === '&lt; &amp;');
t('entidad desconocida se deja', entidades('&foo;') === '&foo;');

// --- página del curso
const curso = `<a href="${C}/mod/resource/view.php?id=11" class="aalink"><span class="instancename">Tema 1<span class="accesshide "> Archivo</span></span></a>
<a href="${C}/mod/resource/view.php?id=11">Tema 1</a>
<a href="${C}/mod/folder/view.php?id=21"><span class="instancename">Bibliografía Tema 1</span></a>
<a href="${C}/mod/assign/view.php?id=31"><span class="instancename">Caso 1</span></a>
<a href="${C}/mod/url/view.php?id=41"><span class="instancename">Grabación clase 3</span></a>
<a href="${C}/mod/url/view.php?id=42"><span class="instancename">Constitución española</span></a>
<a href="${C}/mod/forum/view.php?id=51"><span class="instancename">Avisos</span></a>`;
const acts = M._actividades(curso, 'resource|folder|assign');
t('actividades sin repetir y sin «Archivo» oculto', acts.length === 3 && acts[0].nombre === 'Tema 1' && acts[1].mod === 'folder');
const carpeta = `<a href="${C.replace('/moodle', '')}/moodle/pluginfile.php/9/mod_folder/content/0/ONU%20Bar%C3%B3metro.pdf?forcedownload=1">x</a>
<a href="https://otro.test/pluginfile.php/9/mod_folder/content/0/fuera.pdf">x</a>`;
const ff = M._ficherosDePagina(carpeta, 'mod_folder/content', C);
t('fichero de carpeta con nombre decodificado y solo del campus', ff.length === 1 && ff[0].nombre === 'ONU Barómetro.pdf' && !/forcedownload/.test(ff[0].url));
const tarea = `<a href="${C}/pluginfile.php/7/mod_assign/introattachment/0/Caso_01.pdf?forcedownload=1">e</a>
<a href="${C}/pluginfile.php/7/assignsubmission_file/submission_files/1/Mi%20entrega.pdf?forcedownload=1">m</a>`;
const ft = M._ficherosDePagina(tarea, 'mod_assign/introattachment', C);
t('tarea: el enunciado sí, la entrega del alumno no', ft.length === 1 && ft[0].nombre === 'Caso_01.pdf');

// --- ficheros() de punta a punta con una API simulada
(async () => {
  const paginas = { '/course/view.php?id=5': curso, '/mod/folder/view.php?id=21': carpeta, '/mod/assign/view.php?id=31': tarea };
  const api = { campus: C, fetch: async (u) => ({ ok: true, url: C + u, text: async () => paginas[u] || '' }) };
  const fich = await M.ficheros({ campus: C }, api, [{ courseId: '5', nombre: 'Curso', sigla: 'cu' }]);
  const n = (x) => fich.filter(f => f.nombre === x);
  t('ficheros: recurso, carpeta y enunciado', n('Tema 1').length === 1 && n('ONU Barómetro.pdf').length === 1 && n('Caso_01.pdf').length === 1 && !n('Mi entrega.pdf').length);
  t('ficheros: ruta = carpeta o tarea de origen', n('ONU Barómetro.pdf')[0].ruta === 'Bibliografía Tema 1' && n('Caso_01.pdf')[0].ruta === 'Caso 1');
  t('ficheros: solo el enlace de vídeo, no los demás enlaces', fich.filter(f => f.tipo === 'enlace').map(f => f.nombre).join() === 'Grabación clase 3');
  t('ids distintos y estables', new Set(fich.map(f => f.id)).size === fich.length && n('Caso_01.pdf')[0].id === '5/a31/Caso_01.pdf');

  // descargar(): enlace directo solo a pluginfile del propio campus
  const llam = []; const apiD = { campus: C, fetch: async (u) => { llam.push(u); return { ok: true, url: u, status: 200, headers: new Map([['content-type', 'application/pdf']]) }; } };
  apiD.fetch.headers = null;
  const r1 = await M.descargar({ campus: C }, { campus: C, fetch: async (u) => ({ ok: true, url: u, status: 200, headers: { get: (h) => (h === 'content-type' ? 'application/pdf' : '') } }) }, n('Caso_01.pdf')[0]);
  t('descarga directa del enunciado', r1.nombre === 'Caso_01.pdf');
  let e = null; try { await M.descargar({ campus: C }, apiD, { url: 'https://malo.test/pluginfile.php/1/x.pdf' }); } catch (x) { e = x; }
  t('descarga: rechaza enlaces fuera del campus', e && /fuera del campus/.test(e.message) && !llam.length);

  // --- foro de avisos
  const foro = `<table><tr class="discussion" data-region="discussion-list-item" data-discussionid="129561"><td><a href="${C}/mod/forum/discuss.php?d=129561" class="w-100">Orden presentaciones proyecto final</a></td><td><time data-timestamp="${Math.floor(Date.now() / 1000) - 86400}">ayer</time></td></tr>
<tr data-discussionid="100"><td><a href="${C}/mod/forum/discuss.php?d=100">Aviso viejo</a><span data-timestamp="1600000000"></span></td></tr></table>`;
  t('discusiones: id, título y fecha', M._discusiones(foro).length === 2 && M._discusiones(foro)[0].titulo === 'Orden presentaciones proyecto final');
  const apiF = { campus: C, fetch: async (u, o) => {
    if (u === '/my/') return { url: C + '/my/', ok: true, text: async () => '"sesskey":"k1"' };
    if (u.startsWith('/lib/ajax')) { const m = JSON.parse(o.body)[0].methodname; return { ok: true, json: async () => [{ error: false, data: m.includes('enrolled') ? { courses: [{ id: 5, fullname: 'Curso' }] } : { events: [] } }] }; }
    return { ok: true, url: C + u, text: async () => (u.includes('course/view') ? curso : u.includes('forum/view.php?id=51') ? foro : '') };
  } };
  const nov = await M.novedades({ campus: C }, apiF);
  t('novedades: avisos del foro de los últimos 30 días', nov.length === 1 && nov[0].key === 'foro|129561' && nov[0].texto === '📣 Orden presentaciones proyecto final' && nov[0].curso === 'Curso');

  // --- calificaciones (forma del informe de Moodle 4.5)
  const fila = (tipo, icono, nombre, nota, rango) => `<tr><th class="level2 item column-itemname"><div class="item"><img src="${C}/theme/image.php/boost/${icono}/1/monologo" alt="${tipo}" /><div><span class="d-block text-uppercase small " title="${tipo}">${tipo}</span><div class="rowtitle"><a href="#">${nombre}</a></div></div></div></th><td class="column-grade">${nota}</td><td class="column-range">${rango}</td></tr>`;
  const informe = '<table>' + fila('Tarea', 'assign', 'CASO 01 DE REALIZACI&Oacute;N', '8,75', '0&ndash;10') + fila('Tarea', 'assign', 'Caso individual', '-', '0&ndash;10') + fila('Asistencia', 'attendance', 'Asistencia', '4,09', '0&ndash;10')
    + fila('Ítem manual', 'core', 'PROCEDENCIA', '26-900860', '26-900860&ndash;') + fila('Cálculo total', 'core', 'Total del curso', '91,67', '0&ndash;100') + fila('Tarea', 'assign', 'Test inicial', '', '&ndash;') + '</table>';
  const apiN = { fetch: async (u) => ({ ok: true, url: C + u, text: async () => informe }) };
  const solo = await M.notas({ campus: C }, apiN, { courseId: '5' }), todas = await M.notas({ campus: C }, apiN, { courseId: '5' }, { todas: true });
  t('notas: nombre sin «Tarea» delante y rango 0–10 bien leído', solo.length === 1 && solo[0].nombre === 'CASO 01 DE REALIZACIÓN' && solo[0].nota === '8,75/10');
  t('notas: fuera asistencia, total y el ítem PROCEDENCIA', !todas.some(f => /Asistencia|Total|PROCEDENCIA/.test(f.nombre)));
  t('notas (pantalla): las pendientes como «Sin calificar»; sin rango, fuera', todas.length === 2 && todas[1].nombre === 'Caso individual' && todas[1].nota === 'Sin calificar');
  let el = null; try { await M.notas({}, { fetch: async () => ({ ok: true, url: C + '/login/index.php', text: async () => '' }) }, { courseId: '5' }); } catch (x) { el = x; } t('notas: redirigido al login → NeedLogin', el instanceof NeedLogin);

  // --- página de una tarea (forma del Moodle 4.5 de la UCM)
  const pagTarea = (fechas, estadoCls, estadoTxt, califCls, extra = '') => `<div data-region="activity-dates" class="activity-dates"><div><strong>Apertura:</strong> lunes, 5 de octubre de 2026, 00:00</div><div><strong>Cierre:</strong> ${fechas}</div></div></div>
<table><tr><th class="cell c0">Estado de la entrega</th><td class="${estadoCls} cell c1 lastcol">${estadoTxt}</td></tr><tr><th class="cell c0">Estado de la calificación</th><td class="${califCls} cell c1 lastcol">x</td></tr>${extra}</table>`;
  let e1 = M._estadoTarea(pagTarea('viernes, 4 de diciembre de 2026, 09:00', 'submissionstatussubmitted', 'Enviado para calificar', 'submissionnotgraded'));
  t('tarea enviada sin nota', e1.estado === 'Enviado' && e1.fecha === '04/12/2026' && !e1.nota);
  e1 = M._estadoTarea(pagTarea('jueves, 8 de octubre de 2026, 23:55', '', 'Todavía no se han realizado envíos', 'submissionnotgraded'));
  t('tarea no enviada con plazo', e1.estado === 'No enviado' && e1.fecha === '08/10/2026');
  e1 = M._estadoTarea(pagTarea('viernes, 16 de octubre de 2026, 23:59', 'submissionstatussubmitted', 'Enviado', 'submissiongraded', '<tr><th>Calificación</th><td class="cell c1">8,75 / 10,00</td></tr>'));
  t('tarea calificada con su nota', e1.estado === 'Calificado' && e1.nota === '8,75/10');
  t('tarea sin entrega en línea ni plazo: se ignora', M._estadoTarea('<div>Test hecho en clase</div>') === null);
  const Mt = require('../src/matcher.js');
  t('emparejado: «Entrega caso 1» y «Entrega Caso 4 - Globalia» son distintas', Mt.jaccard('Entrega caso 1', 'Entrega Caso 4 - Globalia') < 0.6 && Mt.clave('Entrega caso 1') !== Mt.clave('Entrega Caso 4 - Globalia'));
  t('emparejado: «CASO 01» casa con «Caso 01» y no con «Caso 02»', Mt.clave('CASO 01 DE REALIZACIÓN') === Mt.clave('Caso 01 de realización') && Mt.clave('Caso 01') !== Mt.clave('Caso 02'));

  // --- carpeta por curso
  const cursos = ['POLITICA TURISTICA Grado en Turismo - Grupo A', 'DERECHO DEL TRABAJO Y DE LA SEGURIDAD SOCIAL EN EL SECTOR TURISTICO Grupo A (Clases teóricas y/o prácticas)', 'DETERMINACION DE COSTES EN LA EMPRESA TURISTICA Grupo C -Turno Intermedio- (Clases', 'Redes: TCP/IP? <avanzado>'];
  t('nombreCarpeta: sin grupo, grado ni paréntesis', nombreCarpeta(cursos[0]) === 'Politica turistica' && nombreCarpeta(cursos[1]) === 'Derecho del trabajo y de la seguridad social en el sector turistico' && nombreCarpeta(cursos[2]) === 'Determinacion de costes en la empresa turistica');
  t('nombreCarpeta: sin caracteres prohibidos en Windows', !/[\\/:*?"<>|]/.test(nombreCarpeta(cursos[3])) && nombreCarpeta(cursos[3]).length > 0);
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'moodle-carp-'));
  for (const c of cursos.slice(0, 3)) fs.mkdirSync(path.join(d, nombreCarpeta(c), 'entregas'), { recursive: true });
  const asig = asignaturas(d);
  t('cada curso vuelve a casar con la carpeta creada para él', cursos.slice(0, 3).every(c => asig.find(a => a.sigla === siglaDeCurso(c, asig)).nombre === nombreCarpeta(c)));
  fs.rmSync(d, { recursive: true, force: true });
  console.log('ok', ok, 'ko', ko);
})().catch(e => { console.log('FALLA excepción', e); console.log('ok', ok, 'ko', ko + 1); });
