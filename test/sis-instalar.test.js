// Instalar (instalar.js): no sustituir una carpeta que no es solo de la app, comprobar permisos escribiendo de verdad y, en Linux,
// volver a abrir la app si no se pudo apartar la versión anterior.
const fs = require('fs'), os = require('os'), path = require('path'), I = require('../src/instalar.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sis-inst-')), esperar = async (f, ms = 8000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (f()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
(async () => {
  try {
    // entradas ajenas
    const nueva = path.join(tmp, 'nueva'), dest = path.join(tmp, 'dest'); for (const d of [nueva, dest]) fs.mkdirSync(d);
    for (const n of ['Brain', 'resources', 'LICENSE']) fs.writeFileSync(path.join(nueva, n), 'x');
    fs.writeFileSync(path.join(dest, 'Brain'), 'x'); fs.writeFileSync(path.join(dest, 'license'), 'x');
    t('Linux distingue mayúsculas', I._entradasAjenas('linux', dest, nueva).join() === 'license');
    t('Windows no distingue mayúsculas', I._entradasAjenas('win32', dest, nueva).length === 0);
    fs.writeFileSync(path.join(dest, 'mi-trabajo.docx'), 'x');
    t('detecta ficheros que no son de la app', I._entradasAjenas('win32', dest, nueva).join() === 'mi-trabajo.docx');
    // permisos de verdad
    t('puedeEscribir en una carpeta propia (y no deja el fichero)', I._puedeEscribir(tmp) && !fs.readdirSync(tmp).some(n => n.startsWith('.brain-permiso')));
    if (process.platform !== 'win32' && process.getuid && process.getuid() !== 0) {
      const ro = path.join(tmp, 'ro'); fs.mkdirSync(ro); fs.chmodSync(ro, 0o555);
      t('puedeEscribir: carpeta de solo lectura → no', !I._puedeEscribir(ro)); fs.chmodSync(ro, 0o755);
    }
    // preparar en Linux con la app en una carpeta con cosas ajenas (p. ej. Descargas): se niega y no deja restos
    if (process.platform !== 'win32') {
      const JSZip = require('jszip'), z = new JSZip(), pj = Buffer.from(JSON.stringify({ version: '9.8.7' }));
      z.file('Brain-linux-x64/Brain', '#!/bin/sh\n', { unixPermissions: 0o755 }); z.file('Brain-linux-x64/resources/app/package.json', pj);
      const desc = path.join(tmp, 'Descargas'); fs.mkdirSync(desc); const zip = path.join(desc, 'Brain-linux-x64.zip'); fs.writeFileSync(zip, await z.generateAsync({ type: 'nodebuffer', platform: 'UNIX' }));
      const temp = path.join(tmp, 'temp'); fs.mkdirSync(temp);
      const base = { plat: 'linux', arch: 'x64', zip, empaquetada: true, temp, esperada: '9.8.7' };
      fs.writeFileSync(path.join(desc, 'Brain'), 'x');   // la app suelta en Descargas, junto al zip y a otras cosas
      const mal = await I.preparar({ ...base, exe: path.join(desc, 'Brain') });
      t('Linux: se niega si la carpeta de la app tiene cosas ajenas', !mal.ok && /no son de la app/.test(mal.msg) && /Brain-linux-x64\.zip/.test(mal.msg) && /a mano/.test(mal.msg));
      t('Linux: y no deja la carpeta temporal', fs.readdirSync(temp).filter(n => n.startsWith('brain-upd-')).length === 0);
      const inst = path.join(tmp, 'inst', 'Brain'); fs.mkdirSync(inst, { recursive: true }); fs.writeFileSync(path.join(inst, 'Brain'), 'x'); fs.mkdirSync(path.join(inst, 'resources'));
      const bien = await I.preparar({ ...base, exe: path.join(inst, 'Brain') });
      t('Linux: carpeta solo de la app → prepara', bien.ok); if (bien.ok) fs.rmSync(bien.stage, { recursive: true, force: true });
      // script de Linux: si no puede apartar la versión anterior (carpeta padre de solo lectura), vuelve a abrir la app vieja
      if (process.getuid && process.getuid() !== 0) {
        const padre = path.join(tmp, 'padre'), d2 = path.join(padre, 'Brain'), marca = path.join(tmp, 'reabierta'); fs.mkdirSync(d2, { recursive: true });
        fs.writeFileSync(path.join(d2, 'Brain'), `#!/bin/sh\necho si > "${marca}"\n`, { mode: 0o755 }); fs.chmodSync(padre, 0o555);
        const script = path.join(tmp, 'instalar-l.sh'); fs.writeFileSync(script, I.scriptDe('linux').texto, { mode: 0o755 });
        const dorm = require('child_process').spawn('sleep', ['0.5']), log = path.join(tmp, 'l.log');
        I.lanzar({ plat: 'linux', script, nueva: path.join(tmp, 'no-existe'), dest: d2, stage: path.join(tmp, 'sx'), pid: dorm.pid, relanzar: true, log });
        t('Linux: si falla mv, vuelve a abrir la versión anterior', await esperar(() => fs.existsSync(marca)) && /no se pudo apartar/.test(fs.readFileSync(log, 'utf8')) && fs.existsSync(path.join(d2, 'Brain')));
        fs.chmodSync(padre, 0o755);
      }
    }
  } catch (e) { ko++; console.log('FALLA excepción', e && e.stack); }
  finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
  console.log(`ok ${ok} ko ${ko}`); process.exit(ko ? 1 : 0);
})();
