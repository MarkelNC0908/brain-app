// Perfiles (profiles.js): PIN con scrypt asíncrono compatible con los hashes guardados y la dirección iCal secreta fuera de la lista de perfiles.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sis-perf-'));
require.cache[require.resolve('electron')] = { id: 'electron', filename: 'electron', loaded: true, exports: { app: { getPath: () => tmp } } };   // sin Electron: userData en una carpeta temporal
const P = require('../src/profiles.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
(async () => {
  try {
    // hash guardado por las versiones anteriores (scryptSync)
    const salt = crypto.randomBytes(16).toString('hex'), viejo = { pin: { salt, hash: crypto.scryptSync('1234', salt, 32).toString('hex') } };
    const r = P.pinOk(viejo, '1234');
    t('pinOk es asíncrono (no congela la app)', r && typeof r.then === 'function');
    t('acepta el PIN con un hash antiguo', await r === true);
    t('rechaza un PIN incorrecto', await P.pinOk(viejo, '9999') === false && await P.pinOk(viejo, '') === false);
    t('sin PIN, entra', await P.pinOk({ pin: null }, '') === true);

    // iCal: fuera de la lista, dentro del perfil activo y conservada al editar con el campo vacío
    P.cargar(); const brain = path.join(tmp, 'brain'); fs.mkdirSync(path.join(brain, '02-Asignaturas'), { recursive: true });
    const url = 'https://campus.ejemplo.es/calendar/export?token=SECRETO123';
    const p = await P.crear({ name: 'Ana', vault: brain, lms: 'ical', icalUrl: url, pin: '4321' });
    const l = P.lista()[0];
    t('la lista de perfiles no lleva la dirección iCal', !('icalUrl' in l) && !JSON.stringify(P.lista()).includes('SECRETO123') && l.icalGuardada === true);
    t('el perfil activo sí la lleva', P.vistaActiva(p).icalUrl === url);
    t('el PIN nuevo se guarda con hash', p.pin && p.pin.hash.length === 64 && await P.pinOk(p, '4321'));
    let e1 = null; try { await P.editar(p.id, { name: 'Ana', vault: brain, lms: 'ical', icalUrl: '' }, '0000'); } catch (e) { e1 = e; }
    t('editar con PIN incorrecto falla', e1 && /PIN actual incorrecto/.test(e1.message));
    const ed = await P.editar(p.id, { name: 'Ana B', vault: brain, lms: 'ical', icalUrl: '' }, '4321');
    t('editar con el campo iCal vacío conserva la guardada', ed.icalUrl === url && ed.name === 'Ana B' && await P.pinOk(ed, '4321'));
    const ed2 = await P.editar(p.id, { name: 'Ana B', vault: brain, lms: 'ical', icalUrl: 'webcal://otro.es/c.ics' }, '4321');
    t('editar con otra dirección la cambia', ed2.icalUrl === 'https://otro.es/c.ics');
    const ed3 = await P.editar(p.id, { name: 'Ana B', vault: brain, lms: 'blackboard', campusUrl: '' , pin: '' }, '4321');
    t('al pasar a otro campus se quita la dirección y el PIN vacío lo quita', ed3.icalUrl === '' && ed3.pin === null);
    const guardado = fs.readFileSync(path.join(tmp, 'profiles.json'), 'utf8'); t('profiles.json se escribe', /Ana B/.test(guardado));
    let e2 = null; try { await P.borrar(p.id, ''); } catch (e) { e2 = e; } t('borrar sin PIN (ya quitado) funciona', !e2 && P.lista().length === 0);
  } catch (e) { ko++; console.log('FALLA excepción', e && e.stack); }
  finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
  console.log(`ok ${ok} ko ${ko}`); process.exit(ko ? 1 : 0);
})();
