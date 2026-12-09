const __V = process.env.BRAIN_DIR || require('path').resolve(__dirname, 'fixtures/brain-demo');
if (!require('fs').existsSync(__V + '/02-Asignaturas')) { console.log('ok 0 ko 0 (omitido: no hay Brain)'); process.exit(0); }
// Horario 1.0.32: vista Mes interactiva (clases, actividades y entregas por día; al pulsar, detalle con botones), «➕ Clase» en otro día
// (sábado o fuera del calendario), quitar un día añadido y que un cambio del Brain no borre un formulario a medias.
const { arranca, sleep } = require('./harness.js');
const CAL = '- Bloque 1: 17:30 – 20:00\n- Bloque 2: 20:00 – 22:00\n\n| Sem | Lunes | Martes | Miércoles | Jueves | Viernes |\n|---|---|---|---|---|---|\n| 1 | 2026-11-16 AFI | 2026-11-17 HE | 2026-11-18 NC / BRS | 2026-11-19 BRS Sara | 2026-11-20 *Festivo U-tad* |\n| 2 | 2026-11-23 PPS | 2026-11-24 HE | 2026-11-25 NC | 2026-11-26 BRS | 2026-11-27 INC (ON) |\n\n## Días añadidos a mano\n\n<!-- brain-dias-extra -->\n\n| Día |\n|---|\n| 2026-11-28 HE |\n';
(async () => {
  let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
  const llam = [];
  const acts = [{ raw: '- 2026-11-18 18:00 · BRS · Repasar UD8 [verificado]', fecha: '2026-11-18', hora: '18:00', sigla: 'BRS', titulo: 'Repasar UD8' }, { raw: '- 2026-11-18 · Tutoría [verificado]', fecha: '2026-11-18', hora: '', sigla: '', titulo: 'Tutoría' }];
  const brain = {
    horarioData: async () => ({ ok: true, cal: CAL, curso: '', fuente: '01-Curso/calendario-grupo-a.md', editable: true, acts }),
    calElegir: async () => ({ cancelado: true }), calImportar: async () => ({ ok: true }),
    calDia: async (f, txt, quitar) => { llam.push(['dia', f, txt, quitar]); return { ok: true }; },
    calActividad: async (ac, raw, a) => { llam.push(['act', ac, raw, a]); return { ok: true }; },
  };
  try { require('jsdom'); } catch {}
  const { w, errores } = await arranca({ brain });
  w.confirm = () => true;
  const $ = (s) => w.document.querySelector(s), $$ = (s) => [...w.document.querySelectorAll(s)], btn = (txt) => $$('#doc button').find(b => b.textContent.includes(txt));
  w.showHorario(); await sleep(300);
  btn('Mes').click(); await sleep(50);
  const celdas = $$('.hmcel');
  t('cuadrícula de mes con semanas completas', celdas.length % 7 === 0 && celdas.length >= 28 && $$('.hmdh').length === 7);
  const c18 = celdas.find(c => c.getAttribute('aria-label').startsWith('miércoles, 18 de noviembre'));
  t('el día muestra sus clases', c18 && [...c18.querySelectorAll('.hmc')].map(x => x.textContent).join(',') === 'NC,BRS');
  t('y si tiene actividades', c18.querySelector('.hma') && c18.querySelector('.hma').textContent.includes('2'));
  t('etiqueta accesible con las actividades', /2 actividad/.test(c18.getAttribute('aria-label')));
  const c20 = celdas.find(c => c.getAttribute('aria-label').includes('20 de noviembre'));
  t('festivo marcado', c20.classList.contains('off') && c20.textContent.includes('Festivo U-tad'));
  const c28 = celdas.find(c => c.getAttribute('aria-label').includes('28 de noviembre'));
  t('sábado añadido a mano', c28.classList.contains('extra') && c28.textContent.includes('HE'));
  c18.click(); await sleep(50);
  t('detalle del día al pulsarlo', $('.hdet') && $('.hdet').textContent.includes('Repasar UD8') && $('.hdet').textContent.includes('Tutoría') && $$('.hdet .hcls').length === 2);
  t('celda elegida', $$('.hmcel.hsel').length === 1);
  t('recuerda la vista', w.localStorage.getItem('brain.horModo') === 'mes');
  // poner clase un domingo sin clase desde el detalle
  const c29 = $$('.hmcel').find(c => c.getAttribute('aria-label').includes('29 de noviembre')); c29.click(); await sleep(50);
  t('día sin clase: «Añadir clase»', btn('Añadir clase'));
  btn('Añadir clase').click(); await sleep(50);
  const f = $('.hdet .hform'); t('editor en el detalle, en modo clase', f && f.querySelector('select').value === 'clase');
  // un cambio del Brain mientras se rellena no borra el formulario
  const sel = f.querySelector('.hfb select'); sel.value = 'he'; sel.dispatchEvent(new w.Event('change'));
  const marca = $('.hdet .hform'); w.__cb.onChanged && w.__cb.onChanged(); await w.loadDash(); await sleep(100);
  t('el formulario no se repinta', $('.hdet .hform') === marca && $('.hdet .hfb select').value === 'he');
  btn('Guardar').click(); await sleep(100);
  t('guarda la clase en el domingo', llam.some(l => l[0] === 'dia' && l[1] === '2026-11-29' && l[2] === 'HE' && !l[3]));
  // quitar el sábado añadido
  $$('.hmcel').find(c => c.getAttribute('aria-label').includes('28 de noviembre')).click(); await sleep(50);
  t('etiqueta «Añadido a mano»', $('.hdet').textContent.includes('Añadido a mano'));
  btn('Cambiar clases').click(); await sleep(50);
  btn('Quitar este día').click(); await sleep(100);
  t('quita el día añadido', llam.some(l => l[0] === 'dia' && l[1] === '2026-11-28' && l[3] === true));
  // «➕ Clase» de la cabecera: elegir día
  btn('➕ Clase').click(); await sleep(50);
  const fe = $('.hactf input[type=date]'); t('formulario con fecha', !!fe);
  fe.value = '2026-12-05'; fe.dispatchEvent(new w.Event('change')); await sleep(50);
  t('al elegir el día sale el editor', $('.hactf .hform') && $('.hactf').textContent.includes('sin clase en el calendario'));
  const s2 = $('.hactf .hfb select'); s2.value = 'brs'; s2.dispatchEvent(new w.Event('change'));
  $$('.hactf button').find(b => b.textContent === 'Guardar').click(); await sleep(100);
  t('guarda la clase del otro día', llam.some(l => l[0] === 'dia' && l[1] === '2026-12-05' && l[2] === 'BRS'));
  // vista Semana: el domingo sale si hay entrega o clase
  btn('Semana').click(); await sleep(50);
  t('vuelve a la semana', $$('.hday').length >= 5 && !$('.hmes'));
  t('sin errores', !errores.length); if (errores.length) console.log(errores.join('\n'));
  console.log(`ok ${ok} ko ${ko}`); process.exit(ko ? 1 : 0);
})().catch(e => { console.log('FALLA excepción', e.stack); console.log('ok 0 ko 1'); process.exit(1); });
