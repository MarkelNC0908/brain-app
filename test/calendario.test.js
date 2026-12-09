// Calendario (calendario.js): leer un Excel de horario por semanas, pasarlo a la tabla del Brain, cambiar un día y las actividades propias.
// El Excel de prueba se construye aquí con jszip imitando el de la U-tad (fechas como fórmulas con valor guardado, franjas «17:30 - 20:00»,
// códigos «BARS(ON)_Susana», festivos en gris y una leyenda «Claves» con el nombre de cada módulo).
const JSZip = require('jszip'), vm = require('vm'), fs = require('fs'), path = require('path');
const C = require('../src/calendario.js'), cursos = require('../src/cursos.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };

// serial de Excel (base 1900) de una fecha ISO
const serial = (iso) => Math.round((Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000);
async function libro() {
  const ss = [], sid = (s) => { let i = ss.indexOf(s); if (i < 0) { ss.push(s); i = ss.length - 1; } return i; };
  const filas = [];   // [fila, [[col, valor, estilo]]]  estilo: 0 normal, 1 gris (festivo), 2 color de asignatura
  filas.push([3, [['A', 'Módulos'], ['B', 'Normativa de Ciberseguridad'], ['C', 'Hacking ético'], ['D', 'Bastionado de Redes &amp; Sistemas']]]);
  filas.push([5, [['A', 'Claves'], ['B', 'NOCI'], ['C', 'HAET'], ['D', 'BARS']]]);
  // semana 1: 2026-09-07 (lunes festivo en gris; martes BRS Susana; miércoles NC online; jueves BRS Sara / HE; viernes vacío y sin color)
  const sem = (r, lunes, b1, b2) => {
    filas.push([r, [['B', 'Horas'], ['C', serial(lunes), 0, 'f'], ['D', serial(lunes) + 1, 0, 'f'], ['E', serial(lunes) + 2, 0, 'f'], ['F', serial(lunes) + 3, 0, 'f'], ['G', serial(lunes) + 4, 0, 'f']]]);
    filas.push([r + 1, [['B', '17:30 - 20:00'], ...b1]]); filas.push([r + 2, [['B', '20:00 - 22:00'], ...b2]]);
  };
  sem(11, '2026-09-07', [['C', null, 1], ['D', 'BARS_Susana', 2], ['E', 'NOCI(ON)_Santi', 2], ['F', 'BARS_Sara', 2]], [['D', 'BARS_Susana', 2], ['E', 'NOCI(ON)_Santi', 2], ['F', 'HAET_Eduardo', 2]]);
  sem(14, '2026-09-14', [['C', 'HAET_Eduardo', 2], ['D', 'HAET_Eduardo', 2], ['E', 'NOCI_Santi', 2], ['F', 'BARS_Sara', 2], ['G', 'HAET_Eduardo', 2]], [['C', 'HAET_Eduardo', 2], ['D', 'HAET_Eduardo', 2], ['F', 'BARS_Sara', 2], ['G', 'HAET_Eduardo', 2]]);
  sem(17, '2026-09-21', [], []);   // semana vacía al final: no entra
  const celda = ([col, v, st, f], r) => {
    const ref = col + r, s = st ? ` s="${st}"` : '';
    if (v == null) return `<c r="${ref}"${s}/>`;
    if (typeof v === 'number') return f ? `<c r="${ref}"${s}><f>${col}${r}-1</f><v>${v}</v></c>` : `<c r="${ref}"${s}><v>${v}</v></c>`;
    return `<c r="${ref}"${s} t="s"><v>${sid(v)}</v></c>`;
  };
  const sheet = `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${filas.map(([r, cs]) => `<row r="${r}">${cs.map(c => celda(c, r)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  const zip = new JSZip();
  zip.file('xl/workbook.xml', '<workbook xmlns:r="r"><sheets><sheet name="GRUPO A" sheetId="1" r:id="rId1"/><sheet name="Oculta" sheetId="2" state="hidden" r:id="rId2"/><sheet name="Horas" sheetId="3" r:id="rId3"/></sheets></workbook>');
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships><Relationship Id="rId1" Type="ws" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="ws" Target="worksheets/sheet1.xml"/><Relationship Id="rId3" Type="ws" Target="/xl/worksheets/sheet3.xml"/></Relationships>');
  zip.file('xl/worksheets/sheet1.xml', sheet);
  zip.file('xl/worksheets/sheet3.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Total</t></is></c></row></sheetData></worksheet>');
  zip.file('xl/sharedStrings.xml', `<sst>${ss.map(s => `<si><t>${s}</t></si>`).join('')}</sst>`);
  zip.file('xl/styles.xml', '<styleSheet><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor theme="0" tint="-0.34998626667073579"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFA9D18E"/></patternFill></fill></fills><cellXfs count="3"><xf numFmtId="0" fillId="0"/><xf numFmtId="0" fillId="2" applyFill="1"/><xf numFmtId="0" fillId="3" applyFill="1"/></cellXfs></styleSheet>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

(async () => {
  const lib = await C.leerLibro(await libro());
  t('hojas visibles (la oculta no)', lib.hojas.map(h => h.nombre).join() === 'GRUPO A,Horas');
  const res = C.resumenHojas(lib), hA = res[0];
  t('semanas y fechas', hA.semanas === 3 && hA.desde === '2026-09-07' && hA.hasta === '2026-09-25' && res[1].semanas === 0);
  t('franjas de las etiquetas', hA.franjas.join() === '17:30–20:00,20:00–22:00');
  const cods = Object.fromEntries(hA.codigos.map(c => [c.codigo, c]));
  t('códigos con profesoras', cods.BARS && cods.BARS.profes.sort().join() === 'Sara,Susana' && cods.HAET.profes.join() === 'Eduardo');
  t('textos de la leyenda (con entidades XML)', cods.BARS.textos.includes('Bastionado de Redes & Sistemas') && cods.NOCI.textos.includes('Normativa de Ciberseguridad'));
  t('celda «X(ON)_Profe»', JSON.stringify(C.celdaClase('NOCI(ON)_Santi')) === JSON.stringify({ codigo: 'NOCI', on: true, profe: 'Santi' }) && C.celdaClase('  ') === null && C.celdaClase('Examen final').codigo === 'Examen final');

  const asig = [{ sigla: 'brs', nombre: 'Bastionado de Redes y Sistemas' }, { sigla: 'he', nombre: 'Hacking Ético' }, { sigla: 'nc', nombre: 'Normativas de Ciberseguridad' }];
  t('sigla propuesta por la leyenda', C.sugerirSigla(cods.BARS, asig, cursos, null) === 'brs' && C.sugerirSigla(cods.HAET, asig, cursos, null) === 'he' && C.sugerirSigla(cods.NOCI, asig, cursos, null) === 'nc');
  t('la de la importación anterior manda', C.sugerirSigla(cods.HAET, asig, cursos, { HAET: '' }) === '' && C.sugerirSigla({ codigo: 'he', textos: [] }, asig, cursos, null) === 'he');

  const mapa = { BARS: 'brs', HAET: 'he', NOCI: 'nc' };
  const md = C.aMarkdown(C.semanasDeHoja(lib.hojas[0], lib.base1904), { hoja: 'GRUPO A', mapa, gris: 'Festivo nac./CAM', vacio: 'Festivo U-tad', origen: 'cal.xlsx', hoy: '2026-12-09' });
  const cel = C.celdasDe(md);
  t('festivo gris y día vacío', cel['2026-09-07'] === '**Festivo nac./CAM**' && cel['2026-09-11'] === '*Festivo U-tad*');
  t('profesora solo si la asignatura la cambia', cel['2026-09-08'] === 'BRS Susana' && cel['2026-09-14'] === 'HE');
  t('online y bloques distintos', cel['2026-09-09'] === 'NC (ON)' && cel['2026-09-10'] === 'BRS Sara / HE');
  t('bloque sin clase = «—»', cel['2026-09-16'] === 'NC / —');
  t('la semana vacía del final no entra', !('2026-09-21' in cel) && Object.keys(cel).length === 10);
  t('franjas escritas en el calendario', /- Bloque 1: 17:30 – 20:00/.test(md) && /- Bloque 2: 20:00 – 22:00/.test(md));
  const cfg = C.configPrevia(md);
  t('ajustes guardados para la próxima vez', cfg && cfg.hoja === 'GRUPO A' && cfg.mapa.BARS === 'brs' && cfg.gris === 'Festivo nac./CAM');
  const md2 = C.aMarkdown(C.semanasDeHoja(lib.hojas[0], lib.base1904), { hoja: 'GRUPO A', mapa: { ...mapa, HAET: '' }, origen: 'cal.xlsx', hoy: '2026-12-09' });
  t('código sin asignatura se deja tal cual', C.celdasDe(md2)['2026-09-14'] === 'HAET' && C.celdasDe(md2)['2026-09-07'] === '**Festivo**');

  // lo lee igual la pantalla Horario (bloque <parse-horario> de app.js, el mismo que copia el móvil)
  const app = fs.readFileSync(path.resolve(__dirname, '../src/app.js'), 'utf8'), blk = app.split('// <parse-horario>')[1].split('// </parse-horario>')[0];
  const ctx = {}; vm.runInNewContext(blk + '\nthis.parseHorario = parseHorario;', ctx);
  const h = ctx.parseHorario(md, md);
  t('Horario: franjas desde el calendario', h.franjas.join() === '17:30–20:00,20:00–22:00');
  t('Horario: festivos', h.dias['2026-09-07'].festivo === 'Festivo nac./CAM' && h.dias['2026-09-11'].festivo === 'Festivo U-tad');
  t('Horario: clases', h.dias['2026-09-10'].bloques.length === 2 && h.dias['2026-09-10'].bloques[0].extra === 'Sara' && h.dias['2026-09-09'].bloques[0].on === true && h.dias['2026-09-16'].bloques[1] === null);
  t('Horario: día marcado a mano «*Puente*»', ctx.parseHorario('| 2026-12-07 *Puente* |', '').dias['2026-12-07'].festivo === 'Puente');

  // cambiar un día
  const md3 = C.cambiaDia(md, '2026-09-11', 'HE (ON)');
  t('cambiar un día', C.celdasDe(md3)['2026-09-11'] === 'HE (ON)' && C.diferencias(md, md3).length === 1);
  t('cambiar un día que no está', C.cambiaDia(md, '2030-01-01', 'HE') === null);
  t('sin romper la tabla', C.celdasDe(C.cambiaDia(md, '2026-09-08', 'BRS | x\ny'))['2026-09-08'] === 'BRS x y');
  t('respeta CRLF', /\r\n/.test(C.cambiaDia(md.replace(/\n/g, '\r\n'), '2026-09-08', 'PPS')) && !/[^\r]\n/.test(C.cambiaDia(md.replace(/\n/g, '\r\n'), '2026-09-08', 'PPS')));
  const dif = C.diferencias('| 2026-09-07 AFI | 2026-09-08 HE |', '| 2026-09-07 AFI | 2026-09-08 PPS | 2026-09-09 NC |');
  t('diferencias', dif.length === 2 && dif[0].antes === 'HE' && dif[0].despues === 'PPS' && dif[1].antes === null);

  // actividades propias
  let a = C.cambiaActividades('', 'nueva', '', { fecha: '2026-12-12', hora: '9:00', sigla: 'brs', titulo: 'Repasar UD8 · test' });
  t('actividad nueva con cabecera', /^# Curso · actividades/.test(a) && a.includes('- 2026-12-12 09:00 · BRS · Repasar UD8 - test [verificado]'));
  a = C.cambiaActividades(a, 'nueva', '', { fecha: '2026-12-10', titulo: 'Tutoría' });
  let L = C.parseActividades(a);
  t('leer actividades ordenadas', L.length === 2 && L[0].titulo === 'Tutoría' && L[0].sigla === '' && L[0].hora === '' && L[1].hora === '09:00' && L[1].sigla === 'BRS');
  a = C.cambiaActividades(a, 'editar', L[0].raw, { fecha: '2026-12-11', hora: '18:00', sigla: 'he', titulo: 'Tutoría con Eduardo' });
  L = C.parseActividades(a); t('editar actividad', L[0].fecha === '2026-12-11' && L[0].sigla === 'HE' && L.length === 2);
  a = C.cambiaActividades(a, 'borrar', L[1].raw); L = C.parseActividades(a); t('borrar actividad', L.length === 1 && L[0].titulo === 'Tutoría con Eduardo');
  const lanza = (f) => { try { f(); return false; } catch { return true; } };
  t('validación', lanza(() => C.lineaActividad({ fecha: '12/12/2026', titulo: 'x' })) && lanza(() => C.lineaActividad({ fecha: '2026-12-12', titulo: '  ' })) && lanza(() => C.lineaActividad({ fecha: '2026-12-12', hora: '25', titulo: 'x' })) && lanza(() => C.lineaActividad({ fecha: '2026-12-12', sigla: '../x', titulo: 'x' })));
  t('borrar una que ya no está', lanza(() => C.cambiaActividades(a, 'borrar', '- 2020-01-01 · nada')));

  // escribir y elegir el calendario en el Brain
  const tmp = fs.mkdtempSync(path.join(require('os').tmpdir(), 'brain-cal-'));
  t('sin calendario', C.archivoCalendario(tmp) === null);
  C.escribe(path.join(tmp, '01-Curso', 'calendario-grupo-a.md'), md); fs.writeFileSync(path.join(tmp, '01-Curso', 'calendario-z.md'), 'x');
  t('el primero por nombre', C.archivoCalendario(tmp) === 'calendario-grupo-a.md' && C.leeSi(path.join(tmp, '01-Curso', 'calendario-grupo-a.md')) === md && !fs.readdirSync(path.join(tmp, '01-Curso')).some(f => /tmp-/.test(f)));
  fs.rmSync(tmp, { recursive: true, force: true });

  // no es un .xlsx
  let err = ''; try { await C.leerLibro(Buffer.from('hola')); } catch (e) { err = String(e.message); } t('archivo que no es Excel', !!err);
  const z = new JSZip(); z.file('a.txt', 'x'); err = ''; try { await C.leerLibro(await z.generateAsync({ type: 'nodebuffer' })); } catch (e) { err = String(e.message); } t('zip que no es Excel', /no es un libro de Excel/.test(err));

  // el Excel real del curso, si está en el equipo (no va en el repositorio)
  const real = process.env.BRAIN_XLSX;
  if (real && fs.existsSync(real)) { const lr = await C.leerLibro(fs.readFileSync(real)), rr = C.resumenHojas(lr); t('Excel real: GRUPO A y B', rr.filter(x => x.semanas > 30).length >= 2); }
  console.log(`ok ${ok} ko ${ko}`); process.exit(ko ? 1 : 0);
})().catch(e => { console.log('FALLA excepción', e.stack); console.log(`ok ${ok} ko ${ko + 1}`); process.exit(1); });
