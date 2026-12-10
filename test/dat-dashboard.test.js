// Revisión del dashboard (1.0.32): la marca de estado va solo a la línea de la misma tarjeta (y a su parte en una línea plural),
// BOM y notas sin cabecera, títulos que no son entregas, due con hora, carpeta libre con fechas antiguas, «Fechas» pasadas,
// carpetas en mayúsculas (Linux), $& en el registro, caché de apuntes y estados de git con D en «Publicar apuntes».
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const D = require('../src/dashboard.js'), P = require('../src/publicar.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-dat-'));
const escribe = (base, rel, txt) => { const f = path.join(base, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); };
const lee = (base, rel) => fs.readFileSync(path.join(base, rel), 'utf8');
const HOY = '2026-12-09';

try {
  // ---- 1) La marca solo va a la línea de la misma tarjeta ----
  const v = path.join(tmp, 'brain'); fs.mkdirSync(path.join(v, '00-Indice'), { recursive: true });
  const FICHA = `---\ntitle: BRS\n---\n## Entregas y exámenes\n- BRS, 2026-11-22: Práctica 2 (10 pts) — pendiente [verificado]\n- BRS, 2026-11-29: Actividad UD7 — pendiente [verificado]\n- BRS, 2026-11-29: Defensa Práctica 2 — pendiente [verificado]\n- BRS, 2026-09-11 23:59: Quiz introductorio, Quiz trivial y Quiz repaso — completados [verificado]\n\n## Registro de cambios\n- 2026-11-01 ficha creada\n`;
  escribe(v, '02-Asignaturas/brs/brs.md', FICHA);
  escribe(v, '02-Asignaturas/brs/entregas/2026-11-29-atrasado.md', '---\ntype: entrega\ntitle: "BRS · Entrega · (Atrasado)"\ndue: 2026-11-29\nstatus: pendiente\n---\n');
  D.move(v, { sigla: 'BRS', titulo: 'Defensa Práctica 2', fecha: '2026-11-29', fuente: 'brs/brs.md' }, 'done', '8/10', HOY);
  let l = lee(v, '02-Asignaturas/brs/brs.md').split('\n');
  t('la marca va a la línea de la defensa', /Defensa Práctica 2 — pendiente → estado de «Defensa Práctica 2»: Corregido 8\/10/.test(l.find(x => /Defensa/.test(x))));
  t('no va a «Práctica 2» (otra fecha) ni a «Actividad UD7» (misma fecha)', !/→ estado/.test(l.find(x => /: Práctica 2/.test(x))) && !/→ estado/.test(l.find(x => /Actividad UD7/.test(x))));
  const antes = lee(v, '02-Asignaturas/brs/brs.md');
  D.move(v, { sigla: 'BRS', titulo: '(Atrasado)', fecha: '2026-11-29', fuente: 'brs/entregas/2026-11-29-atrasado.md' }, 'sent', '', HOY);
  const despues = lee(v, '02-Asignaturas/brs/brs.md');
  t('un título «(Atrasado)» no casa con cualquier línea de su fecha', despues.split('\n').filter(x => /→ estado/.test(x)).length === 1 && /movida a Entregado/.test(despues) && antes.split('\n').length + 1 === despues.split('\n').length);

  // ---- 2) Línea plural: la marca solo afecta a su parte ----
  D.move(v, { sigla: 'BRS', titulo: 'Quiz introductorio', fecha: '2026-09-11', fuente: 'brs/brs.md' }, 'done', '10/10', HOY);
  const it = D.build(v, HOY).items, q = (n) => it.find(i => i.titulo === n) || {};
  t('la marca de la línea plural va con el título de la parte', /«Quiz introductorio»: Corregido 10\/10/.test(lee(v, '02-Asignaturas/brs/brs.md')));
  t('la parte marcada pasa a Corregido con su nota', q('Quiz introductorio').col === 'done' && q('Quiz introductorio').notaTexto === '10/10');
  t('las otras partes no se llevan la nota', q('Quiz trivial').col === 'sent' && q('Quiz trivial').nota == null && q('Quiz repaso').col === 'sent' && q('Quiz repaso').nota == null);
  t('la defensa sale corregida y la práctica 2 sigue pendiente', q('Defensa Práctica 2').col === 'done' && q('Práctica 2').col === 'todo');
  t('la nota «(Atrasado)» no sale como entrega', !it.some(i => i.titulo === '(Atrasado)'));
  // Una marca de «Por hacer» manda sobre el texto «entregada» de la línea
  D.move(v, { sigla: 'BRS', titulo: 'Quiz trivial', fecha: '2026-09-11', fuente: 'brs/brs.md' }, 'todo', '', HOY);
  const it2 = D.build(v, HOY).items;
  t('«Por hacer» marcado en una parte gana a «completados»', it2.find(i => i.titulo === 'Quiz trivial').col === 'todo' && it2.find(i => i.titulo === 'Quiz introductorio').col === 'done');
  // Marca de un título que no es el de la línea (las que dejaba la versión anterior): se ignora
  const io0 = { read: (r) => (r === 'x/x.md' ? '## Entregas\n- X, 2026-10-01: Práctica 9 — pendiente → estado de «Otra cosa distinta»: Corregido 9/10 (cambiado desde la app, 2026-11-01; nota [[n]])\n' : ''), list: (r) => (r === '' ? ['x'] : []) };
  t('una marca con otro título no cambia la línea', D.build('', HOY, io0).items[0].col === 'todo');

  // addEntrega (opts.creada) no toca líneas existentes
  const fAntes = lee(v, '02-Asignaturas/brs/brs.md').split('\n').filter(x => /^- BRS/.test(x)).join('\n');
  D.addEntrega(v, { sigla: 'BRS', titulo: 'Actividad UD7', fecha: '2026-11-29', col: 'sent' }, HOY);
  const fDesp = lee(v, '02-Asignaturas/brs/brs.md');
  t('addEntrega no marca la línea que ya existía', fDesp.split('\n').filter(x => /^- BRS/.test(x)).join('\n') === fAntes && /«Actividad UD7» añadida en Entregado/.test(fDesp));

  // ---- 3) BOM y nota sin cabecera ----
  escribe(v, '02-Asignaturas/brs/entregas/bom.md', '﻿---\ntype: entrega\ntitle: "BRS · Entrega · Test BOM 1"\ndue: 2026-12-20\nstatus: pendiente\n---\ncuerpo\n');
  D.move(v, { sigla: 'BRS', titulo: 'Test BOM 1', fecha: '2026-12-20', fuente: 'brs/entregas/bom.md' }, 'sent', '', HOY);
  const bom = lee(v, '02-Asignaturas/brs/entregas/bom.md');
  t('con BOM el estado sí cambia y el BOM se conserva', bom.startsWith('﻿---\n') && /status: entregada/.test(bom) && (bom.match(/^﻿?---$/gm) || []).length === 2);
  escribe(v, '02-Asignaturas/brs/entregas/sin-cabecera.md', 'Solo texto, sin cabecera\n');
  const fichaAntes = lee(v, '02-Asignaturas/brs/brs.md'); let err = '';
  try { D.move(v, { sigla: 'BRS', titulo: 'Sin cabecera', fecha: '', fuente: 'brs/entregas/sin-cabecera.md' }, 'sent', '', HOY); } catch (e) { err = e.message; }
  t('sin cabecera: error y la ficha no se anota', /cabecera/.test(err) && lee(v, '02-Asignaturas/brs/brs.md') === fichaAntes && lee(v, '02-Asignaturas/brs/entregas/sin-cabecera.md') === 'Solo texto, sin cabecera\n');

  // ---- 4) Títulos que no son entregas ----
  const lanza = (f) => { try { f(); return false; } catch { return true; } };
  t('addEntrega rechaza «(Atrasado)»', lanza(() => D.addEntrega(v, { sigla: 'BRS', titulo: '(Atrasado)', fecha: '2026-12-01' }, HOY)));
  t('addEntrega rechaza «Sin entregar»', lanza(() => D.addEntrega(v, { sigla: 'BRS', titulo: 'Sin entregar', fecha: '2026-12-01' }, HOY)));
  t('addEntrega rechaza «el usuario descargó…»', lanza(() => D.addEntrega(v, { sigla: 'BRS', titulo: 'el usuario descargó material', fecha: '2026-12-01' }, HOY)));
  t('move (ingesta) no crea una nota «(Atrasado)»', lanza(() => D.move(v, { sigla: 'BRS', titulo: '(Atrasado)', fecha: '2026-12-02', fuente: 'bb' }, 'todo', '', HOY, { creada: true })) && !fs.existsSync(path.join(v, '02-Asignaturas/brs/entregas/2026-12-02-atrasado.md')));
  t('«[TFC] Entrega final» sí es un título válido', !D._int.tituloRaro('[TFC] Entrega Trabajo Fin de Curso') && D._int.tituloRaro('(Atrasado)') && D._int.tituloRaro('Pendiente'));
  const io4 = { read: (r) => ({ 'nc/entregas/a.md': '---\ntype: entrega\ntitle: "NC · Entrega · el usuario descargó material de las Sesiones 3 y 4"\ndue: 2026-11-16\nstatus: corregida\n---\n', 'nc/entregas/b.md': '---\ntype: entrega\ntitle: "NC · Entrega · BIA"\ndue: 2026-11-21 23:59\nstatus: entregada\n---\n' })[r] || '', list: (r) => (r === '' ? ['nc'] : r === 'nc/entregas' ? ['a.md', 'b.md'] : []) };
  const it4 = D.build('', HOY, io4).items;
  t('nota de entregas/ informativa fuera', it4.length === 1 && it4[0].titulo === 'BIA');
  // ---- 5) due con hora ----
  t('due con hora: fecha y hora por separado', it4[0].fecha === '2026-11-21' && it4[0].hora === '23:59');

  // ---- 8) Títulos entre paréntesis no comparten clave ----
  const k = D._int.keys;
  t('«(Atrasado)» y «(Sin entregar)» tienen claves distintas', !k('X', '2026-11-23', '(Atrasado)').some(x => k('X', '2026-11-23', '(Sin entregar)').includes(x)));
  t('«Práctica 2 (UD3)» sigue casando con «Práctica 2»', k('X', '2026-11-22', 'Práctica 2 (UD3)').some(x => k('X', '2026-11-22', 'Práctica 2').includes(x)));

  // ---- 9) «Fechas» ya pasadas se ven como pasadas ----
  const io9 = { read: (r) => (r === 'brs/brs.md' ? '## Fechas\n- BRS, 2026-10-18: Defensa Práctica 1 [verificado]\n- BRS, 2026-11-23: la Clase 5 dice que el parcial se hizo ese día [supuesto]\n- BRS, 2027-01-17: Defensa Práctica 3 [verificado]\n' : ''), list: (r) => (r === '' ? ['brs'] : []) };
  const r9 = D.build('', HOY, io9), pas = r9.items.find(i => i.titulo === 'Defensa Práctica 1');
  t('una fecha pasada sigue en el tablero, como pasada y no vencida', pas && pas.col === 'sent' && pas.pasada && !pas.vencida && pas.tipo === 'calendario');
  t('la futura sigue en Por hacer', r9.items.find(i => i.titulo === 'Defensa Práctica 3').col === 'todo');
  t('una nota narrativa del pasado no sale', !r9.items.some(i => /Clase 5/.test(i.titulo)));
  t('lo pasado no cuenta como entregado en la asignatura', r9.asig[0].entregadas === 0 && r9.asig[0].total === 1);

  // ---- 10) Carpetas en mayúsculas (Linux distingue mayúsculas) ----
  const F10 = { 'BRS/BRS.md': '---\ntitle: Bastionado\n---\n## Entregas\n- BRS, 2026-12-20: Práctica 3 — pendiente\n', 'BRS/entregas/p4.md': '---\ntype: entrega\ntitle: "BRS · Entrega · Práctica 4"\ndue: 2027-01-20\nstatus: pendiente\n---\n', 'BRS/apuntes/t1.md': '- [ ] Repasar tema 1 (2026-12-15)\n' };
  const io10 = { read: (r) => F10[r] || '', list: (r) => (r === '' ? ['BRS'] : r === 'BRS/entregas' ? ['p4.md'] : r === 'BRS/apuntes' ? ['t1.md'] : []) };
  const r10 = D.build('', HOY, io10);
  t('carpeta «BRS»: se leen ficha, entregas y apuntes', r10.items.length === 3 && r10.contenido[0].nombre === 'Bastionado' && r10.contenido[0].apuntes === 1);
  t('el identificador sigue en minúsculas', r10.items.find(i => i.titulo === 'Práctica 4').fuente === 'brs/entregas/p4.md' && r10.items.every(i => i.sigla === 'BRS'));

  // ---- 11) «$&» y «$'» en el título no se expanden al crear el registro ----
  escribe(v, '02-Asignaturas/he/he.md', '---\ntitle: HE\n---\n## Entregas y exámenes\n');
  D.addEntrega(v, { sigla: 'HE', titulo: "Reto $& y $' final", fecha: '2026-12-20' }, HOY);
  t('registro con el título literal', /«Reto \$& y \$' final» añadida en Por hacer/.test(lee(v, '02-Asignaturas/he/he.md')));

  // ---- 6) Carpeta sin Brain: fechas históricas no son tareas vencidas ----
  const lib = path.join(tmp, 'apuntes-libres');
  escribe(lib, 'Mates/tema1.md', '# Tema 1\n- 2019-05-01: Examen final de 2019\n- 2026-11-30: Entrega del trabajo de grupo\n- 2026-11-30: Comida con Ana\n- [ ] Repasar derivadas (2020-01-10)\n');
  const tl = D.build(lib, HOY).items.map(i => i.titulo);
  t('libre: fuera la fecha de hace años y la que no es entrega', !tl.some(x => /2019|Comida/.test(x)));
  t('libre: dentro la entrega reciente y la casilla', tl.some(x => /Entrega del trabajo/.test(x)) && tl.some(x => /Repasar derivadas/.test(x)));

  // ---- 12) Una sola lectura por apunte y caché por ruta + fecha + tamaño ----
  const raiz = path.join(tmp, 'cache'); escribe(raiz, '02-Asignaturas/pps/apuntes/a.md', '---\nupdated: 2026-12-01\n---\n- [ ] Lab 1 (2026-12-20) [verificado]\n');
  const real = (r) => { try { return fs.readFileSync(path.join(raiz, '02-Asignaturas', r), 'utf8'); } catch { return ''; } };
  let lecturas = 0; const io12 = { read: (r) => { if (/apuntes\//.test(r)) lecturas++; return real(r); }, list: (r) => { try { return fs.readdirSync(path.join(raiz, '02-Asignaturas', r)); } catch { return []; } }, stat: (r) => { const st = fs.statSync(path.join(raiz, '02-Asignaturas', r)); return { abs: path.join(raiz, r), mtime: st.mtimeMs, size: st.size }; } };
  const c1 = D.build('', HOY, io12);
  t('primera vez: una lectura por apunte', lecturas === 1 && c1.items.length === 1 && c1.contenido[0].verificados === 1 && c1.contenido[0].actualizado === '2026-12-01');
  D.build('', HOY, io12);
  t('sin cambios: no se vuelve a leer', lecturas === 1);
  escribe(raiz, '02-Asignaturas/pps/apuntes/a.md', '- [ ] Lab 1 (2026-12-20)\n- [ ] Lab 2 (2026-12-27)\n'); fs.utimesSync(path.join(raiz, '02-Asignaturas/pps/apuntes/a.md'), new Date(), new Date(Date.now() + 5000));
  const c3 = D.build('', HOY, io12);
  t('si cambia, se relee', lecturas === 2 && c3.items.length === 2);

  // ---- 7) Publicar: cualquier estado con D es un borrado ----
  const raw = [' M a.md', ' D b.md', 'MD c.md', 'AD d.md', 'DU e.md', 'UD f.md', 'DD g.md', 'M  h.md', '?? i.md'].join('\0') + '\0';
  const st = Object.fromEntries(P.parseEstado(raw).map(f => [f.path, f.status]));
  t('MD, AD, DU, UD, DD y « D» son borrados', ['b.md', 'c.md', 'd.md', 'e.md', 'f.md', 'g.md'].every(f => st[f] === 'borrado'));
  t('M y ?? siguen como modificado y nuevo', st['a.md'] === 'modificado' && st['h.md'] === 'modificado' && st['i.md'] === 'nuevo');
  t('un borrado MD sin marcar no se publica', P.plan(P.parseEstado(raw), []).subir.every(f => !/^[b-g]\.md$/.test(f)));
  // Con git de verdad: cambio guardado en el índice y fichero borrado después (MD)
  const g = path.join(tmp, 'git'); fs.mkdirSync(g);
  const git = (a) => execFileSync('git', ['-c', 'user.name=P', '-c', 'user.email=p@example.invalid', ...a], { cwd: g, encoding: 'utf8' });
  git(['init', '-q']); escribe(g, '02-Asignaturas/brs/entregas/x.md', 'uno\n'); git(['add', '-A']); git(['commit', '-q', '-m', 'i']);
  escribe(g, '02-Asignaturas/brs/entregas/x.md', 'dos\n'); git(['add', '-A']); fs.unlinkSync(path.join(g, '02-Asignaturas/brs/entregas/x.md'));
  const e7 = P.parseEstado(git(['status', '--porcelain', '-z', '-uall', '--', ...P.PATHSPECS]));
  t('git real: MD sale como borrado y no se sube sin marcar', e7.length === 1 && e7[0].status === 'borrado' && P.plan(e7, []).subir.length === 0);
} finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
console.log('ok', ok, 'ko', ko);
