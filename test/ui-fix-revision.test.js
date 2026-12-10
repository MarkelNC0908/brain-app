const __V = process.env.BRAIN_DIR || require('path').resolve(__dirname, 'fixtures/brain-demo');
if (!require('fs').existsSync(__V + '/02-Asignaturas')) { console.log('ok 0 ko 0 (omitido: no hay Brain)'); process.exit(0); }
// Arreglos de la revisión de interfaz: pomodoro y partida, simulacro del plan, intento a medias, Detener de Preguntar, lateral estable,
// cambio de día, reloj del temporizador, Subir/Publicar sin bloqueo, teclado, id de los apuntes y preguntas de los bancos
const { arranca, sleep } = require('./harness.js');
(async () => {
  const BANCO = { path: '02-Asignaturas/brs/recursos/test-fix.md', base: 'test-fix', title: 'BRS · Test · Fix', sigla: 'BRS', meta: { type: 'test', preguntas_por_intento: '10' },
    body: '## ¿Repetida?\n- [x] Sí\n- [ ] No\n\n## ¿Repetida?\n- [x] Otra\n- [ ] Nada\n\n## ¿Varias correctas?\n- [x] A\n- [x] B\n- [ ] C\n\n## ¿Tercera?\n- [x] Bien\n- [ ] Mal' };
  let soltar = null, trozo = null, dashN = 0, movidas = [];
  const { w, errores } = await arranca({ iaEst: { ok: true, ollama: { ok: false, modelos: [], defecto: 'x' }, gemini: { clave: true, cifrada: true, modelos: ['g1'], defecto: 'g1' } }, brain: {
    recursosLista: async () => [BANCO],
    iaPreguntar: (d) => new Promise(r => { trozo = (t) => w.__trozo({ id: d.id, t: 'chunk', txt: t }); soltar = () => r({ ok: true, fuentes: [] }); }),
    copyFiles: async () => { throw new Error('disco lleno'); }, pushDo: async () => null, pushPreview: async () => ({ ok: true, files: [{ status: 'modificado', path: '02-Asignaturas/brs/apuntes/x.md' }] }),
    uploadInfo: async () => ({ siglas: ['brs'], subs: ['_entrada'] }), dashMove: async (card, col) => { movidas.push([card.titulo, col]); return { ok: true, nota: 'x.md' }; },
  } });
  let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
  const D = w.document, $ = (s) => D.querySelector(s), $$ = (s) => [...D.querySelectorAll(s)], tx = (s) => ($(s) || { textContent: '' }).textContent;
  const click = (e) => e.dispatchEvent(new w.MouseEvent('click', { bubbles: true })), boton = (re, sel = 'button') => $$(sel).find(b => re.test(b.textContent));
  const tecla = (e, key) => e.dispatchEvent(new w.KeyboardEvent('keydown', { key, bubbles: true }));
  for (const s of ['#doc', '#tree']) { let y = 0; Object.defineProperty($(s), 'scrollTop', { get: () => y, set: (v) => { y = v; }, configurable: true }); }   // jsdom no desplaza
  const origDash = w.brain.dashData; w.brain.dashData = async () => { dashN++; return origDash(); };

  // 1 · el pomodoro no borra un test en marcha
  w.eval('showStudy()'); await sleep(50); click(boton(/Test rápido/)); await sleep(50);
  const enJuego = () => !!$('.qcard .opt') && w.eval('S') !== null;
  t('test rápido en marcha', enJuego());
  w.eval("pomoS = { fase: 'foco', sigla: '', min: 1, fin: Date.now() - 1000, resto: 0, pausa: false, msg: '' }; pomoTick()");
  t('1 · al acabar el pomodoro sigue la partida', enJuego());

  // 9 · el reloj grande del panel avanza
  w.eval("pomoAbierto = true; pomoInicia('', 25)"); const r0 = tx('.pomo-t'); w.eval('pomoS.fin -= 65000; actualizaPill()');
  t('9 · reloj grande actualizado', r0 && tx('.pomo-t') !== r0 && tx('.pomo-t') === tx('#pomo-pill').replace(/^\S+\s/, ''));
  w.eval("pomoS = { fase: null, sigla: '', min: 25, fin: 0, resto: 0, pausa: false, msg: '' }; pomoAbierto = false; pintaPomo()");

  // 2, 3 y 4 · plan: casillas sin cerrar «Apuntes incluidos», simulacro que sobrevive al Brain y a salir de la pantalla
  w.eval('showPlan()'); await sleep(200);
  const det = $('.pl-det'); det.open = true; det.dispatchEvent(new w.Event('toggle')); $('#doc').scrollTop = 420;
  const cb = $('.pl-t input'); cb.checked = true; cb.dispatchEvent(new w.Event('change', { bubbles: true }));
  t('3 · la casilla conserva el desplegable abierto y la posición', $('.pl-det') && $('.pl-det').open && $('#doc').scrollTop === 420);
  const bs = boton(/Empezar simulacro/);
  if (bs && !bs.disabled) {
    click(bs); await sleep(30); click($('.qcard .opt')); await sleep(10);
    w.eval('firmaDash = null'); await w.eval('loadDash()'); await sleep(20);
    t('2 · el simulacro sigue tras cambiar el Brain', !!$('#sim-t') && w.eval('simAct.resp[0]') !== null);
    w.eval('showDash()'); await sleep(50); w.eval('showPlan()'); await sleep(50);
    const cont = boton(/Continuar el simulacro/); t('4 · el plan ofrece continuar el simulacro', !!cont && /a medias/.test(tx('#doc')));
    if (cont) { click(cont); await sleep(30); t('4 · continúa con lo contestado', !!$('#sim-t') && !!$('.opt.sel')); }
    click(boton(/Entregar ya/)); await sleep(20); w.eval('firmaDash = null'); await w.eval('loadDash()'); await sleep(20);
    t('2 · el resultado del simulacro no se borra al cambiar el Brain', !!$('.pl-res'));
  } else t('simulacro del plan disponible', false);

  // 13 · bancos: id con el banco, enunciado repetido y preguntas con varias [x]
  const qs = w.eval('simParsea')(BANCO.body), id = w.eval('simId');
  t('13 · se cuentan las preguntas saltadas', qs.length === 3 && qs.saltadas === 1);
  t('13 · el enunciado repetido tiene otro id; el primero conserva el de siempre', id(BANCO.path, qs[0]) !== id(BANCO.path, qs[1]) && id(BANCO.path, qs[0]) === id(BANCO.path, { q: '¿Repetida?' }) && id('otro.md', qs[0]) !== id(BANCO.path, qs[0]));
  w.eval('showSimulacros()'); await sleep(200);
  t('13 · aviso en la pantalla del banco', /1 pregunta del banco no se usa/.test(tx('#doc')));
  // 4 · intento a medias conservado
  click(boton(/^Todas$/)); await sleep(30); click($('.sim-op input')); w.eval('showDash()'); await sleep(30); w.eval('showSimulacros()'); await sleep(50);
  const c2 = boton(/Continuar el simulacro/); t('4 · Simulacros ofrece continuar', !!c2 && /1 de 3 respondidas/.test(tx('#doc')));
  if (c2) { click(c2); await sleep(20); t('4 · la respuesta sigue marcada', $$('.sim-op input').some(x => x.checked)); }
  // 8 · repetir los fallos no entra en «Últimas notas»
  w.eval('simCorrige(false)'); await sleep(20); const nInt = () => w.eval(`simLee().bancos['${BANCO.path}'].intentos.length`);
  t('8 · un intento guardado', nInt() === 1);
  const rep = boton(/Repetir solo los fallos/); if (rep) { click(rep); await sleep(20); t('8 · modo propio', w.eval('SIMA.modo') === 'fallos'); w.eval('simCorrige(false)'); await sleep(20); t('8 · sin intento nuevo en el historial', nInt() === 1); } else t('hay fallos que repetir', false);

  // 5 · «⏹ Detener» no se rehace con cada trozo
  w.eval("showPreguntar()"); await sleep(100); const inp = $('#rs-q'); inp.value = 'inyección SQL'; click(boton(/^Buscar$/)); await sleep(50);
  const red = boton(/Redactar la respuesta/); if (red) {
    click(red); await sleep(20); const det1 = boton(/Detener/); trozo('Hola '); trozo('mundo'); await sleep(10);
    t('5 · el mismo botón Detener durante el streaming', !!det1 && det1.isConnected && /Hola mundo/.test(tx('#ia-vivo')));
    soltar(); await sleep(20); t('5 · al terminar se pinta la barra normal', !boton(/Detener/) && !$('#ia-vivo'));
  } else t('IA disponible en Preguntar', false);

  // 6 · el lateral conserva los grupos plegados y la posición
  w.eval('home()'); await sleep(30); const g = $('#tree .grp'); click(g); $('#tree').scrollTop = 150; w.eval('buildTree()');
  t('6 · grupo plegado y posición tras rehacer el lateral', $('#tree .grp').nextElementSibling.hidden === true && $('#tree').scrollTop === 150);
  click($('#tree .grp')); w.eval('buildTree()'); t('6 · se puede volver a desplegar', $('#tree .grp').nextElementSibling.hidden === false);

  // 7 · cambio de día
  w.eval("dash = Object.assign({}, dash, { hoy: '2026-11-17' })"); const n0 = dashN; w.dispatchEvent(new w.Event('focus')); await sleep(50);
  t('7 · al volver a la ventana con otro día se recalcula', dashN > n0 && w.eval('dash.hoy') === '2026-11-18');

  // 11 · teclado
  t('11 · apuntes del lateral con Tab', $$('#tree .it').length > 0 && $$('#tree .it').every(a => a.tabIndex === 0 && a.getAttribute('role') === 'link'));
  const card = $('.home .card'); t('11 · tarjetas de Inicio con Tab', card && card.tabIndex === 0); tecla(card, 'Enter'); await sleep(20);
  t('11 · Enter abre la asignatura', w.eval('hist[hp]') === '@' + card.dataset.s);
  const ap = $('#doc .list .it'); t('11 · apuntes de la asignatura con Tab', ap && ap.tabIndex === 0); tecla(ap, ' '); await sleep(20); t('11 · Espacio abre el apunte', !!w.eval('current'));
  w.eval('home()'); await sleep(50); t('11 · «Hoy toca» con Tab', $$('#hoy .hoy-e, #hoy .hoy-c').every(x => x.tabIndex === 0));
  w.eval('showDash()'); await sleep(100); const mv = $('.kc .kc-mv');
  t('11 · tablero con «Mover a…»', !!mv && mv.options.length === 4);
  if (mv) { mv.value = mv.options[1].value; mv.dispatchEvent(new w.Event('change', { bubbles: true })); await sleep(50); t('11 · «Mover a…» mueve la tarjeta', movidas.length === 1 || !$('#gmodal').hidden); $('#gmodal').hidden = true; }
  click($('#upbtn')); await sleep(30); t('Subir abierto', !$('#modal').hidden); tecla(D.body, 'Escape'); t('11 · Escape cierra Subir', $('#modal').hidden);
  // 10 · Subir y Publicar sin bloquearse
  click($('#upbtn')); await sleep(30); w.eval("addPaths(['/tmp/a.pdf'])"); click($('#m-go')); await sleep(30);
  t('10 · Subir avisa del fallo', /disco lleno/.test(tx('#m-msg'))); tecla(D.body, 'Escape');
  click($('#pushbtn')); await sleep(30); click($('#p-go')); await sleep(30);
  t('10 · Publicar sin respuesta no se queda bloqueado', /Sin respuesta/.test(tx('#p-res')) && !$('#p-go').disabled);
  tecla(D.body, 'Escape'); t('11 · Escape cierra Publicar', $('#pmodal').hidden);

  // 12 · un apunte no puede poner id ni name
  const h = w.eval('render')('<span id="doc" name="q">x</span>\n\n## Título');
  t('12 · sin id ni name en el apunte', !/id=|name=/.test(h) && /Título/.test(h));

  console.log('errores', errores.length, errores.slice(0, 2), 'ok', ok, 'ko', ko); process.exit(0);
})();
