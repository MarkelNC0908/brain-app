const __V = process.env.BRAIN_DIR || require('path').resolve(__dirname, 'fixtures/brain-demo');
if (!require('fs').existsSync(__V + '/02-Asignaturas')) { console.log('ok 0 ko 0 (omitido: no hay Brain)'); process.exit(0); }
// La carpeta del Brain cambia sola a menudo (iCloud, git…): la app no debe repintar ni cambiar de pantalla si los apuntes no han cambiado
const { arranca, sleep } = require('./harness.js');
(async () => {
  let cambia = null;   // función que modifica el índice que devuelve window.brain.index
  const { w, errores, notes } = await arranca();
  const base = w.brain.index; w.brain.index = async () => { const r = await base(); if (cambia) r.notes = cambia(r.notes.map(n => Object.assign({}, n))); return r; };
  let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
  const $ = (s) => w.document.querySelector(s), aviso = async () => { w.__cb.onChanged(); await sleep(300); };
  // Inicio: un aviso sin cambios no repinta
  w.eval('home()'); await sleep(200); const h1 = $('#doc h1'); await aviso();
  t('Inicio no se repinta si no cambia nada', $('#doc h1') === h1);
  // apunte: sin cambios no se repinta; con cambios se repinta sin perder la posición
  const p = notes[0].path; w.eval(`go(${JSON.stringify(p)})`); await sleep(200);
  const marca = w.document.createElement('i'); marca.id = 'marca'; $('#doc').append(marca); await aviso();
  t('el apunte no se repinta si no cambia', !!$('#marca') && w.eval('current') === p);
  w.eval("doc.scrollTop = 120"); cambia = (ns) => { ns[0].body += '\n\nlínea nueva'; return ns; }; await aviso();
  t('si el apunte cambia se repinta en el sitio', !$('#marca') && w.eval('current') === p && /línea nueva/.test($('#doc').textContent));
  // el apunte desaparece un momento (iCloud): no se salta al Inicio
  cambia = (ns) => ns.slice(1); await aviso();
  t('si el apunte desaparece no se va al Inicio', w.eval('current') === p && w.eval('view') === 'notes');
  cambia = null; await aviso();
  // página de una asignatura
  w.eval("goSubject('brs')"); await sleep(200); cambia = (ns) => { ns[1].body += ' x'; return ns; }; await aviso();
  t('la página de la asignatura se queda', w.eval('hist[hp]') === '@brs' && /BRS/.test($('#doc h1').textContent));
  // Simulacros y otras pantallas
  w.eval('showSimulacros()'); await sleep(200); cambia = (ns) => { ns[2].body += ' y'; return ns; }; await aviso();
  t('Simulacros se queda', w.eval('view') === 'simulacros' && /Simulacros/.test($('#doc h1').textContent));
  w.eval('showHorario()'); await sleep(200); cambia = (ns) => { ns[2].body += ' z'; return ns; }; await aviso();
  t('Horario se queda', w.eval('view') === 'horario');
  // al pulsar un apunte cualquiera, se abre y se queda abierto tras varios avisos
  const q = notes[3].path; w.eval(`go(${JSON.stringify(q)})`); await sleep(100); for (let i = 0; i < 3; i++) await aviso();
  t('el apunte abierto sigue abierto', w.eval('current') === q && w.eval('view') === 'notes');
  console.log('errores', errores.length, errores.slice(0, 2), 'ok', ok, 'ko', ko); process.exit(errores.length ? 1 : 0);
})();
