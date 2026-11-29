// Ventana «Publicar apuntes» (1.0.24): las notas borradas salen con una casilla sin marcar, no se envían salvo que se marquen
// (con confirmación) y «Recuperar borradas» las pide de vuelta; aviso si una nota pierde muchas líneas.
const __V = process.env.BRAIN_DIR || require('path').resolve(__dirname, 'fixtures/brain-demo');
if (!require('fs').existsSync(__V + '/02-Asignaturas')) { console.log('ok 0 ko 0 (omitido: no hay Brain)'); process.exit(0); }
const { arranca, sleep } = require('./harness.js');
(async () => {
  const files = [
    { path: '02-Asignaturas/brs/entregas/2026-12-27-entrega-practica-3.md', status: 'modificado', warn: false },
    { path: '02-Asignaturas/brs/entregas/2026-11-29-defensa-practica-2.md', status: 'modificado', warn: false, pierde: 87 },
    { path: '02-Asignaturas/brs/entregas/2026-10-11-practica-1.md', status: 'borrado', warn: false },
    { path: '02-Asignaturas/brs/entregas/2026-11-22-practica-2.md', status: 'borrado', warn: false },
  ];
  const envios = [], recuperados = []; let lista = files;
  const { w, errores } = await arranca({ brain: {
    pushPreview: async () => ({ ok: true, files: lista }),
    pushDo: async (msg, opts) => { envios.push(opts); return { ok: true, msg: 'Publicadas' }; },
    pushRecuperar: async (r) => { recuperados.push(...r); lista = files.filter(f => f.status !== 'borrado'); return { ok: true, msg: `Recuperadas ${r.length} nota(s)` }; },
  } });
  let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
  const $ = (s) => w.document.querySelector(s), click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  w.eval('openPush()'); await sleep(150);
  const cajas = [...w.document.querySelectorAll('#p-list input[data-borrar]')];
  t('una casilla por nota borrada, sin marcar', cajas.length === 2 && cajas.every(c => !c.checked));
  t('aviso de nota que pierde líneas', /pierde 87 líneas/.test($('#p-list').textContent) && /pierde mucho texto/.test($('#p-res').textContent));
  t('aviso de borradas y botón Recuperar visible', /2 nota\(s\) borrada\(s\)/.test($('#p-res').textContent) && !$('#p-rec').hidden);
  t('se puede publicar lo demás', !$('#p-go').disabled);
  click($('#p-go')); await sleep(100);
  t('sin marcar no se envía ningún borrado', envios.length === 1 && Array.isArray(envios[0].borrar) && envios[0].borrar.length === 0);
  // Marcar una y cancelar la confirmación: no se envía
  w.eval('openPush()'); await sleep(150);
  let preguntas = 0; w.confirm = () => { preguntas++; return false; };
  const c1 = w.document.querySelector('#p-list input[data-borrar]'); c1.checked = true; c1.dispatchEvent(new w.Event('change'));
  click($('#p-go')); await sleep(100);
  t('marcar una pide confirmación y cancelar no envía', preguntas === 1 && envios.length === 1);
  w.confirm = () => true; click($('#p-go')); await sleep(100);
  t('al confirmar se envía solo la marcada', envios.length === 2 && envios[1].borrar.join() === '02-Asignaturas/brs/entregas/2026-10-11-practica-1.md');
  // Recuperar
  w.eval('openPush()'); await sleep(150); click($('#p-rec')); await sleep(250);
  t('Recuperar pide las dos borradas', recuperados.length === 2 && recuperados.every(r => /practica-1|practica-2\.md/.test(r)));
  t('tras recuperar ya no hay casillas ni botón', !w.document.querySelector('#p-list input[data-borrar]') && $('#p-rec').hidden && /Recuperadas 2/.test($('#p-res').textContent));
  console.log('errores', errores.length, errores.slice(0, 2), 'ok', ok, 'ko', ko); process.exit(0);
})();
