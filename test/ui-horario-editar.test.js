const __V = process.env.BRAIN_DIR || require('path').resolve(__dirname, 'fixtures/brain-demo');
if (!require('fs').existsSync(__V + '/02-Asignaturas')) { console.log('ok 0 ko 0 (omitido: no hay Brain)'); process.exit(0); }
// Horario editable: importar el Excel (vista previa con los días que cambian), cambiar un día a mano y actividades propias; en el móvil, solo lectura
const { arranca, sleep } = require('./harness.js');
const CAL = '- Bloque 1: 17:30 – 20:00\n- Bloque 2: 20:00 – 22:00\n\n| Sem | Lunes | Martes | Miércoles | Jueves | Viernes |\n|---|---|---|---|---|---|\n| 1 | 2026-11-16 AFI | 2026-11-17 HE | 2026-11-18 NC | 2026-11-19 BRS Sara | 2026-11-20 *Festivo U-tad* |\n| 2 | 2026-11-23 INC | 2026-11-24 HE | 2026-11-25 NC | 2026-11-26 BRS Sara | 2026-11-27 BRS Sara |\n';
(async () => {
  let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
  const llam = [];
  let acts = [{ raw: '- 2026-11-18 18:00 · BRS · Repasar UD8 [verificado]', fecha: '2026-11-18', hora: '18:00', sigla: 'BRS', titulo: 'Repasar UD8' }, { raw: '- 2026-11-21 · Estudiar [verificado]', fecha: '2026-11-21', hora: '', sigla: '', titulo: 'Estudiar' }];
  const brain = {
    horarioData: async () => ({ ok: true, cal: CAL, curso: '', fuente: '01-Curso/calendario-grupo-a.md', editable: true, acts }),
    calElegir: async () => { llam.push(['elegir']); return { ok: true, archivo: 'Calendario v13.xlsx', destino: '01-Curso/calendario-grupo-a.md', previo: { hoja: 'GRUPO B', gris: 'Festivo nac./CAM', vacio: 'Festivo U-tad' },
      hojas: [{ nombre: 'GRUPO A', semanas: 46, desde: '2026-09-07', hasta: '2027-07-23', franjas: ['17:30–20:00', '20:00–22:00'], codigos: [{ codigo: 'BARS', n: 93, profes: ['Susana', 'Sara'], textos: ['Bastionado de Redes y Sistemas'], sigla: 'brs' }, { codigo: 'XXXX', n: 2, profes: [], textos: [], sigla: '' }] },
        { nombre: 'GRUPO B', semanas: 46, desde: '2026-09-07', hasta: '2027-07-23', franjas: [], codigos: [{ codigo: 'HAET', n: 60, profes: ['Javier'], textos: ['Hacking ético'], sigla: 'he' }] }] }; },
    calImportar: async (o, guardar) => { llam.push(['importar', JSON.parse(JSON.stringify(o)), guardar]); return guardar ? { ok: true, cambios: 2, destino: '01-Curso/calendario-grupo-a.md' } : { ok: true, nuevo: false, destino: '01-Curso/calendario-grupo-a.md', cambios: [{ fecha: '2026-12-14', antes: 'AFI', despues: 'PPS' }, { fecha: '2026-12-16', antes: 'PPS', despues: 'AFI' }] }; },
    calDia: async (f, txt) => { llam.push(['dia', f, txt]); return { ok: true }; },
    calActividad: async (ac, raw, a) => { llam.push(['act', ac, raw, a]); return { ok: true }; },
  };
  const { w, errores } = await arranca({ brain });
  const $ = (s) => w.document.querySelector(s), $$ = (s) => [...w.document.querySelectorAll(s)], btn = (txt) => $$('button').find(b => b.textContent.includes(txt));
  w.showHorario(); await sleep(300);
  t('botones de editar', btn('Importar Excel') && btn('Actividad') && btn('Cambiar días'));
  t('franjas desde el propio calendario', $$('.hbl small').some(s => s.textContent === '17:30–20:00'));
  const dias = $$('.hday');
  t('semana con sábado porque hay una actividad', dias.length === 7 && $('.hgrid').classList.contains('h7'));
  t('festivo en cursiva', dias[4].textContent.includes('Festivo U-tad') && dias[4].classList.contains('off'));
  t('actividades en su día', dias[2].querySelector('.hact') && dias[2].querySelector('.hact').textContent.includes('18:00 · BRS · Repasar UD8') && dias[5].querySelector('.hact'));

  // importar
  btn('Importar Excel').click(); await sleep(150);
  t('elige el Excel', llam.some(l => l[0] === 'elegir'));
  t('panel de importación con la hoja de la vez anterior', $('.himp') && $('.himp select').value === 'GRUPO B' && $('.himp').textContent.includes('HAET'));
  const vista = llam.filter(l => l[0] === 'importar' && !l[2]);
  t('vista previa con los textos de festivo anteriores', vista.length === 1 && vista[0][1].hoja === 'GRUPO B' && vista[0][1].mapa.HAET === 'he' && vista[0][1].gris === 'Festivo nac./CAM');
  t('lista de días que cambian', $('.hdiff') && $('.hdiff').textContent.includes('2026-12-14') && $('.himp').textContent.includes('cambian 2 día(s)'));
  const selH = $('.himp select'); selH.value = 'GRUPO A'; selH.dispatchEvent(new w.Event('change')); await sleep(100);
  t('cambiar de hoja vuelve a comparar', llam.filter(l => l[0] === 'importar' && !l[2]).pop()[1].hoja === 'GRUPO A' && $('.himp').textContent.includes('BARS'));
  const selC = $$('.hcod select')[1]; t('código sin asignatura: «Dejar»', selC.value === '' && selC.options[0].textContent.includes('Dejar «XXXX»'));
  selC.value = 'pps'; selC.dispatchEvent(new w.Event('change')); await sleep(100);
  t('elegir la asignatura de un código', llam.filter(l => l[0] === 'importar' && !l[2]).pop()[1].mapa.XXXX === 'pps');
  btn('Guardar calendario').click(); await sleep(200);
  const g = llam.find(l => l[0] === 'importar' && l[2]);
  t('guardar', g && g[1].hoja === 'GRUPO A' && g[1].mapa.BARS === 'brs' && !$('.himp') && $('.hmsg') && $('.hmsg').textContent.includes('Publicar apuntes'));

  // cambiar un día
  btn('Cambiar días').click(); await sleep(50);
  const cam = $$('.hcam'); t('botón «Cambiar» en cada día (y «➕ Clase» en sábado y domingo sin clase)', cam.length === 7 && cam[5].textContent.includes('Clase') && cam[6].textContent.includes('Clase'));
  cam[0].click(); await sleep(50);
  const f = $('.hday .hform'); t('editor del día', f && f.querySelector('select').value === 'clase' && f.querySelectorAll('.hfb').length === 2);
  const [s1, s2] = [...f.querySelectorAll('.hfb select')], ons = [...f.querySelectorAll('.hfb input[type=checkbox]')], exs = [...f.querySelectorAll('.hfb input:not([type])')];
  t('rellenado con lo que había', s1.value === 'afi' && s2.value === 'afi');
  s2.value = 'inc'; ons[1].checked = true; exs[1].value = 'Jorge | x'; [...f.querySelectorAll('button')].find(b => b.textContent === 'Guardar').click(); await sleep(150);
  t('guardar día con dos bloques', JSON.stringify(llam.filter(l => l[0] === 'dia').pop()) === JSON.stringify(['dia', '2026-11-16', 'AFI / INC (ON) Jorge x']));
  $$('.hcam')[1].click(); await sleep(50);
  const f2 = $('.hday .hform'), modo = f2.querySelector('select'); modo.value = 'festivo'; modo.dispatchEvent(new w.Event('change'));
  [...f2.querySelectorAll('button')].find(b => b.textContent === 'Guardar').click(); await sleep(150);
  t('marcar festivo', JSON.stringify(llam.filter(l => l[0] === 'dia').pop()) === JSON.stringify(['dia', '2026-11-17', '**Festivo**']));
  $$('.hcam')[2].click(); await sleep(50);
  const f3 = $('.hday .hform'); [...f3.querySelectorAll('.hfb select')].forEach(s => { s.value = ''; }); [...f3.querySelectorAll('button')].find(b => b.textContent === 'Guardar').click(); await sleep(50);
  t('sin ninguna asignatura no guarda', f3.querySelector('.err').textContent.includes('Sin clase') && llam.filter(l => l[0] === 'dia').length === 2);

  // actividades
  btn('Actividad').click(); await sleep(50);
  const fa = $('.hactf'); t('formulario de actividad con la fecha de hoy', fa && fa.querySelector('input[type=date]').value === '2026-11-18');
  fa.querySelector('.hti').value = 'Examen UD8'; fa.querySelector('input[type=time]').value = '17:30'; fa.querySelector('select').value = 'brs';
  [...fa.querySelectorAll('button')].find(b => b.textContent === 'Guardar').click(); await sleep(150);
  t('nueva actividad', JSON.stringify(llam.filter(l => l[0] === 'act').pop()) === JSON.stringify(['act', 'nueva', '', { fecha: '2026-11-18', hora: '17:30', sigla: 'brs', titulo: 'Examen UD8' }]) && !$('.hactf'));
  $$('.hact')[0].querySelector('button').click(); await sleep(50);
  const fe = $('.hactf'); t('editar actividad: formulario relleno', fe && fe.querySelector('.hti').value === 'Repasar UD8' && fe.querySelector('select').value === 'brs');
  [...fe.querySelectorAll('button')].find(b => b.textContent === 'Guardar').click(); await sleep(150);
  t('editar guarda con la línea original', llam.filter(l => l[0] === 'act').pop()[1] === 'editar' && llam.filter(l => l[0] === 'act').pop()[2] === acts[0].raw);
  w.confirm = () => true; [...$$('.hact')[0].querySelectorAll('button')].find(b => b.textContent === '✕').click(); await sleep(150);
  t('borrar actividad', llam.filter(l => l[0] === 'act').pop()[1] === 'borrar');
  $$('.hday')[3].querySelector('.hdh .hmini').click(); await sleep(50);
  t('«+» de un día abre la actividad con esa fecha', $('.hactf input[type=date]').value === '2026-11-19');

  // Hoy toca (Inicio): la actividad de hoy
  w.home(); await sleep(300);
  t('Hoy toca muestra la actividad de hoy', $('#hoy') && $('#hoy').textContent.includes('Repasar UD8'));

  // móvil / carpeta sin Brain: solo lectura
  const m = await arranca({ brain: { horarioData: async () => ({ ok: true, cal: CAL, curso: '', fuente: 'x', editable: false, acts: [] }) } });
  m.w.showHorario(); await sleep(300);
  t('sin Brain o en el móvil: sin botones', ![...m.w.document.querySelectorAll('button')].some(b => /Importar Excel|Cambiar días/.test(b.textContent)) && m.w.document.querySelector('#doc').textContent.includes('solo lectura') && m.w.document.querySelectorAll('.hday').length === 5);
  t('sin errores', !errores.length && !m.errores.length); if (errores.length || m.errores.length) console.log(errores.concat(m.errores).join('\n'));
  console.log(`ok ${ok} ko ${ko}`); process.exit(ko ? 1 : 0);
})().catch(e => { console.log('FALLA excepción', e.stack); console.log('ok 0 ko 1'); process.exit(1); });
