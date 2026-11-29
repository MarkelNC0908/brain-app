// Revisión de la lógica (1.0.22): un caso por cada fallo encontrado en lectores y cálculos. Con el código de la 1.0.21 fallan.
// REV_SRC permite apuntar a otra carpeta src/ (p. ej. la versión anterior) para comprobar que estas pruebas la pillan.
const fs = require('fs'), os = require('os'), path = require('path');
const SRC = process.env.REV_SRC || path.resolve(__dirname, '../src');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const intenta = (n, f) => { try { t(n, f()); } catch (e) { t(n + ' (' + e.message + ')', false); } };
const { JSDOM } = require('jsdom');

(async () => {
  // 1) chips de estado: con /g y .test() se saltaba uno de cada dos nodos
  intenta('chips en nodos seguidos', () => {
    const dom = new JSDOM('<div id="d"><p>Dato largo [verificado]</p><p>Otro [supuesto]</p><p>Tercero [pendiente]</p><p>Cuarto [verificado]</p></div>', { runScripts: 'outside-only' });
    dom.window.eval("function el(t, c, x) { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }" + fs.readFileSync(SRC + '/lectura.js', 'utf8'));
    dom.window.eval("lecChips(document.getElementById('d'))");
    return dom.window.document.querySelectorAll('span.chip').length === 4;
  });

  // 2) asignatura de un curso: cadenas vacías o genéricas no deben caer en una asignatura al azar
  const C = require(SRC + '/cursos.js'), asig = [['afi', 'Análisis Forense Informático'], ['brs', 'Bastionado de Redes y Sistemas'], ['inc', 'Incidentes en Ciberseguridad'], ['he', 'Hacking Ético']].map(([sigla, nombre]) => ({ sigla, nombre }));
  t('curso vacío → nada', C.siglaDeCurso('', asig) === '');
  t('curso «(2026-27)» → nada', C.siglaDeCurso('(2026-27)', asig) === '');
  t('curso «de» → nada', C.siglaDeCurso('de', asig) === '');
  t('curso «Seguridad» → nada', C.siglaDeCurso('Seguridad', asig) === '');
  t('curso de verdad sigue encajando', C.siglaDeCurso('Bastionado de Redes y Sistemas (2026-27)', asig) === 'brs' && C.siglaDeCurso('Hacking Ético', asig) === 'he');

  // 3, 5, 6, 14, 15, 18) dashboard con un lector en memoria
  const D = require(SRC + '/dashboard.js');
  const ficha = `---\ntitle: "BRS · Ficha"\n---\n## Entregas y exámenes\n- BRS, 2026-12-05: Práctica 9, no entregada [pendiente]\n- BRS, 2026-10-05: Práctica 1, calificada [verificado]\n- BRS, 2026-10-06: Trabajo 3, corregido con un 8,5 sobre 10 [verificado]\n- BRS, 2026-12-01: Test UD-7 parte 1 [pendiente]\n- BRS, 2026-12-01: Test UD-7 parte 2 [pendiente]\n- BRS, 2026-12-20: Trabajo 4 (pendiente; ya se verá [pendiente]\n- 2026-02-31: Entrega imposible\n`;
  const fic = { 'brs/brs.md': ficha, 'brs/entregas/a.md': '﻿---\ntype: entrega\ntitle: "BRS · Entrega · Práctica C# avanzada"\ndue: 2026-12-12\nstatus: pendiente\n---\n', 'brs/entregas/b.md': '---\ntype: entrega\ntitle: "BRS · Entrega · Proyecto final"\ndue: 2026-11-01\nstatus: en-curso\n---\n' };
  const io = { read: (r) => fic[r] || '', list: (r) => (r === '' ? ['brs'] : r === 'brs/entregas' ? ['a.md', 'b.md'] : []) };
  const its = D.build(null, '2026-11-28', io).items, de = (re) => its.find(i => re.test(i.titulo));
  intenta('«no entregada» queda por hacer', () => de(/Práctica 9/).col === 'todo');
  intenta('«calificada» sin nota es corregida', () => de(/Práctica 1/).col === 'done');
  intenta('«8,5 sobre 10» es nota', () => de(/Trabajo 3/).col === 'done' && de(/Trabajo 3/).nota === 8.5 && de(/Trabajo 3/).max === 10);
  t('dos tests del mismo día con distinto número', its.filter(i => /Test UD-7/.test(i.titulo)).length === 2);
  intenta('cabecera con BOM y «#» entre comillas', () => !!de(/Práctica C# avanzada/));
  t('fecha imposible descartada', !its.some(i => /imposible/.test(i.titulo)));
  intenta('«En curso» con plazo pasado vence', () => de(/Proyecto final/).vencida === true);
  intenta('paréntesis sin cerrar', () => de(/Trabajo 4/).titulo === 'Trabajo 4');

  // 4, 16, 17) mover una tarjeta: fichero con tildes, saltos de línea en el título y CRLF
  const V = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rev-')), B = path.join(V, '02-Asignaturas', 'brs');
  fs.mkdirSync(path.join(B, 'entregas'), { recursive: true }); fs.mkdirSync(path.join(B, 'apuntes'), { recursive: true });
  fs.writeFileSync(path.join(B, 'brs.md'), '---\r\ntitle: "BRS"\r\n---\r\n## Entregas y exámenes\r\n- BRS, 2026-12-10: Práctica final [pendiente]\r\n');
  fs.writeFileSync(path.join(B, 'entregas', 'práctica final.md'), '---\r\ntype: entrega\r\ntitle: "BRS · Entrega · Práctica final"\r\ndue: 2026-12-10\r\nstatus: pendiente\r\n---\r\nTexto\r\n');
  intenta('mover usa la nota con tildes y no crea otra', () => { const r = D.move(V, { sigla: 'BRS', titulo: 'Práctica final', fecha: '2026-12-10', fuente: 'brs/entregas/práctica final.md' }, 'sent', '', '2026-11-28'); return !r.created && fs.readdirSync(path.join(B, 'entregas')).length === 1 && /status: entregada/.test(fs.readFileSync(path.join(B, 'entregas', 'práctica final.md'), 'utf8')); });
  t('mover respeta CRLF en la nota', !/[^\r]\n/.test(fs.readFileSync(path.join(B, 'entregas', 'práctica final.md'), 'utf8')));
  t('mover respeta CRLF en la ficha', !/[^\r]\n/.test(fs.readFileSync(path.join(B, 'brs.md'), 'utf8')));
  intenta('un salto de línea en el título no mete claves', () => { const r = D.move(V, { sigla: 'BRS', titulo: 'Nueva\nstatus: corregida', fecha: '2026-12-11', fuente: 'nueva' }, 'todo', '', '2026-11-28'); const txt = fs.readFileSync(path.join(V, r.nota), 'utf8'); return (txt.match(/^status:/gm) || []).length === 1 && /status: pendiente/.test(txt); });
  fs.rmSync(V, { recursive: true, force: true });

  // 7, 8, 20) simulacros
  const S = require(SRC + '/simulacros.js');
  intenta('rango «diap. 16-17 · …»', () => { const q = S.simParsea('## diap. 16-17 · ¿Pregunta?\n- [x] a\n- [ ] b')[0]; return q.diap === '16-17' && q.q === '¿Pregunta?'; });
  intenta('rango con guion largo', () => S.simParsea('## diap. 3–4 · Otra\n- [x] a\n- [ ] b')[0].diap === '3–4');
  intenta('preguntas por intento negativas → al menos 1', () => S.simPorIntento({ preguntas_por_intento: '-5' }, 10) === 1 && S.simPorIntento({}, 10) === 10);
  intenta('fallos huérfanos fuera', () => { const qs = S.simParsea('## P1\n- [x] a\n- [ ] b'), banco = { n: { path: 'b.md' }, qs }, st = { fallos: {} }; S.simFallo(st, S.simId('b.md', qs[0]), 'b.md', '2026-11-01'); S.simFallo(st, 'viejo', 'renombrado.md', '2026-11-01'); return S.simVivos(st, [banco]).length === 1 && S.simPurga(st, [banco]) === 1 && Object.keys(st.fallos).length === 1; });

  // 11) Preguntar con siglas de dos letras
  const R = require(SRC + '/respuestas.js');
  t('sigla «AD» cuenta', R.toks('¿Qué es AD?').includes('ad'));
  t('«de» y «la» siguen fuera', R.toks('de la red').join() === 'red');

  // 12, 13) iCal: DUE manda en las tareas y TZID se respeta
  const I = require(SRC + '/ical.js');
  const ev = I._parseIcs('BEGIN:VCALENDAR\nBEGIN:VTODO\nSUMMARY:T\nDTSTART:20261201T100000Z\nDUE:20261227T100000Z\nEND:VTODO\nBEGIN:VEVENT\nSUMMARY:E\nDTSTART;TZID=America/New_York:20261210T200000\nEND:VEVENT\nEND:VCALENDAR');
  intenta('VTODO usa DUE', () => ev[0].fecha.toISOString() === '2026-12-27T10:00:00.000Z');
  intenta('TZID de Nueva York', () => ev[1].fecha.toISOString() === '2026-12-11T01:00:00.000Z');

  // 16b) temas importados con claves del prototipo
  const A = require(SRC + '/apariencia.js'), n = A.apNormaliza({ fondo: 'constructor', fuente: 'toString', anim: 'hasOwnProperty' });
  t('tema con claves del prototipo', n.fondo === A.AP_DEF.fondo && n.fuente === A.AP_DEF.fuente && n.anim === A.AP_DEF.anim);

  // 19) Word: tabuladores y saltos dentro del párrafo
  const E = require(SRC + '/extraer.js');
  t('Word con tabulador', E._xmlOffice('<w:p><w:r><w:t>Nombre</w:t><w:tab/><w:t>Valor</w:t></w:r></w:p>', 'w') === 'Nombre Valor');

  // 9, 10, 21, 22) en la interfaz (solo con la src de la app: el arnés carga ../src)
  if (!process.env.REV_SRC) {
    const { arranca, sleep } = require('./harness');
    const { w, notes } = await arranca();
    intenta('acertar una nueva no cuenta como fallo', () => { const c = w.eval('buildCards()[0]'); w.eval(`P.cards[${JSON.stringify(c.id)}] = { b: 1, s: 1, fl: false }`); const a = w.eval(`falladaUltima(buildCards()[0])`); w.eval(`P.cards[${JSON.stringify(c.id)}].fl = true`); return a === false && w.eval('falladaUltima(buildCards()[0])') === true; });
    intenta('las tarjetas se rehacen al editar un apunte', () => { const n0 = w.eval('buildCards().length'); w.eval("notes[0].body += '\\n- BRS, Término nuevo de prueba: una definición suficientemente larga para contar.'"); return w.eval('buildCards().length') === n0 + 1; });
    intenta('repaso por día natural', () => { const o = w.eval('(() => { const o = { b: 1 }; programa(o); return o; })()'), d = new w.Date(o.next); return d.getHours() === 0 && d.getMinutes() === 0; });
    intenta('sin botón fijo del parcial de INC', () => { w.eval('showStudy()'); return ![...w.document.querySelectorAll('#doc button')].some(b => /Parcial INC \(23 nov\)/.test(b.textContent)); });
    // 22: con dos PDF, «pág.» va al manual y «diap.» a la presentación
    const nota = notes.find(x => x.sigla === 'BRS');
    w.eval(`RECURSOS = [{ path: '02-Asignaturas/brs/recursos/p.md', title: 'Presentación', meta: { location: '02-Asignaturas/brs/_entrada/UD1 presentacion.pdf' }, body: '[[${nota.base}]]' }, { path: '02-Asignaturas/brs/recursos/m.md', title: 'Manual', meta: { location: '02-Asignaturas/brs/_entrada/Manual Tema 1.pdf' }, body: '[[${nota.base}]]' }]; recursosT = Date.now();`);
    w.eval(`go(${JSON.stringify(nota.path)})`); await sleep(300);
    w.eval("doc.append(Object.assign(document.createElement('p'), { textContent: 'Ver diap. 3 y pág. 5' }))"); await w.eval(`pdfEnlaces(byPath.get(${JSON.stringify(nota.path)}))`);
    const tit = [...w.document.querySelectorAll('#doc a.diap-a')].map(a => a.title);
    t('diap. → presentación, pág. → manual', tit.some(x => /página 3 de UD1 presentacion/.test(x)) && tit.some(x => /página 5 de Manual Tema 1/.test(x)));
  }
  console.log(`ok ${ok} ko ${ko}`); process.exit(0);
})().catch(e => { console.log('FALLA excepción', e && e.stack); console.log(`ok ${ok} ko ${ko + 1}`); process.exit(0); });
