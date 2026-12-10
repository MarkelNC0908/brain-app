// Calendario (calendario.js): Excel que descomprimido pasa de 50 MB, escritura con reintentos sin dejar temporales y
// actividades que conservan los saltos de línea de Windows y solo tocan líneas que son actividades.
const JSZip = require('jszip'), fs = require('fs'), os = require('os'), path = require('path'), C = require('../src/calendario.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sis-cal-'));
(async () => {
  try {
    // bomba zip: workbook.xml de 51 MB que comprimido ocupa muy poco
    const z = new JSZip(); z.file('xl/workbook.xml', '<workbook>' + ' '.repeat(51 * 1024 * 1024) + '</workbook>');
    const buf = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    t('el .xlsx de prueba es pequeño', buf.length < 2 * 1024 * 1024);
    let err = null; try { await C.leerLibro(buf); } catch (e) { err = e; }
    t('rechaza un XML de más de 50 MB descomprimido', err && /50 MB/.test(err.message));
    const z2 = new JSZip(); z2.file('xl/workbook.xml', '<workbook><sheets></sheets></workbook>');
    let r2 = null; try { r2 = await C.leerLibro(await z2.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })); } catch (e) { r2 = e; }
    t('un libro pequeño se sigue leyendo', r2 && Array.isArray(r2.hojas));

    // actividades con CRLF
    const md = '# Curso · actividades · Mis actividades\r\n\r\n- 2026-12-12 18:00 · BRS · Repasar la UD8 [verificado]\r\n- 2026-12-13 · Otra [verificado]\r\n';
    const acts = C.parseActividades(md), a0 = acts.find(a => a.titulo.startsWith('Repasar'));
    const ed = C.cambiaActividades(md, 'editar', a0.raw, { fecha: '2026-12-14', hora: '19:00', sigla: 'BRS', titulo: 'Repasar la UD9' });
    t('editar conserva CRLF', /UD9 \[verificado\]\r\n/.test(ed) && !/[^\r]\n/.test(ed));
    const bo = C.cambiaActividades(md, 'borrar', acts[1].raw);
    t('borrar conserva CRLF', !/Otra/.test(bo) && !/[^\r]\n/.test(bo));
    t('nueva conserva CRLF', !/[^\r]\n/.test(C.cambiaActividades(md, 'nueva', '', { fecha: '2026-12-20', titulo: 'Nueva' })));
    t('nueva con LF sigue en LF', !/\r/.test(C.cambiaActividades('- 2026-12-13 · Otra [verificado]\n', 'nueva', '', { fecha: '2026-12-20', titulo: 'Nueva' })));
    let e1 = null; try { C.cambiaActividades(md, 'borrar', '# Curso · actividades · Mis actividades'); } catch (e) { e1 = e; }
    t('no borra una línea que no es una actividad (la cabecera)', e1 && /No se encontró la actividad/.test(e1.message));
    let e2 = null; try { C.cambiaActividades(md, 'editar', '', { fecha: '2026-12-14', titulo: 'x' }); } catch (e) { e2 = e; }
    t('raw vacío → No se encontró la actividad', e2 && /No se encontró la actividad/.test(e2.message));

    // escritura: reintentos ante EPERM/EBUSY y sin restos si falla
    const f = path.join(tmp, '01-Curso', 'actividades.md'); let n = 0;
    C.escribe(f, 'uno', (a, b) => { if (++n <= 2) { const e = new Error('ocupado'); e.code = n === 1 ? 'EPERM' : 'EBUSY'; throw e; } fs.renameSync(a, b); });
    t('reintenta ante EPERM/EBUSY y escribe', fs.readFileSync(f, 'utf8') === 'uno' && n === 3);
    let e3 = null; try { C.escribe(f, 'dos', () => { const e = new Error('roto'); e.code = 'EIO'; throw e; }); } catch (e) { e3 = e; }
    t('si no puede, lanza el error', e3 && e3.code === 'EIO');
    t('y borra el temporal (el original intacto)', fs.readdirSync(path.dirname(f)).join() === 'actividades.md' && fs.readFileSync(f, 'utf8') === 'uno');
    let m = 0, e4 = null; try { C.escribe(f, 'tres', () => { m++; const e = new Error('x'); e.code = 'EPERM'; throw e; }); } catch (e) { e4 = e; }
    t('EPERM permanente: se rinde tras unos reintentos', e4 && e4.code === 'EPERM' && m === 9 && fs.readdirSync(path.dirname(f)).length === 1);
  } catch (e) { ko++; console.log('FALLA excepción', e && e.stack); }
  finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
  console.log(`ok ${ok} ko ${ko}`); process.exit(ko ? 1 : 0);
})();
