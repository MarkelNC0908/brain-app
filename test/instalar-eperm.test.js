// 1.0.25: «EPERM, Permission denied: '…\Temp\brain-upd-…'» al pulsar Instalar en Windows (dato del alumno, 2026-11-29).
// Si un paso de preparar() fallaba, el borrado de la carpeta temporal lanzaba EPERM (antivirus con el Brain.exe recién extraído)
// y ese error tapaba el motivo real. Aquí se simula que rmSync falla siempre con EPERM.
const fs = require('fs'), os = require('os'), path = require('path');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const rmReal = fs.rmSync; let bloquea = false, intentos = 0;
fs.rmSync = function (p, o) { if (bloquea && /brain-upd-/.test(String(p))) { intentos++; const e = new Error(`EPERM, Permission denied: '${p}'`); e.code = 'EPERM'; throw e; } return rmReal.call(fs, p, o); };
const I = require('../src/instalar.js');
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-eperm-')), JSZip = require('jszip');
  const plat = process.platform === 'darwin' ? 'darwin' : 'linux', arch = plat === 'darwin' ? 'arm64' : 'x64', zipName = plat === 'darwin' ? 'Brain-macos-arm64.zip' : 'Brain-linux-x64.zip';
  if ((process.platform === 'darwin' && process.arch !== 'arm64') || process.platform === 'win32') { console.log('ok 0 ko 0 (omitido en este sistema)'); return; }
  // App «instalada» de mentira
  const inst = path.join(tmp, 'inst'); let exe;
  if (plat === 'darwin') { fs.mkdirSync(path.join(inst, 'Brain.app', 'Contents', 'MacOS'), { recursive: true }); exe = path.join(inst, 'Brain.app', 'Contents', 'MacOS', 'Brain'); }
  else { fs.mkdirSync(inst, { recursive: true }); exe = path.join(inst, 'Brain'); }
  fs.writeFileSync(exe, 'x');
  // .zip que no contiene la app: preparar() debe decirlo aunque no pueda borrar la carpeta temporal
  const z = new JSZip(); z.file('otra-cosa/leeme.txt', 'x'); const zip = path.join(tmp, zipName); fs.writeFileSync(zip, await z.generateAsync({ type: 'nodebuffer' }));
  const notas = []; bloquea = true;
  let r; try { r = await I.preparar({ plat, arch, zip, esperada: '1.0.25', exe, empaquetada: true, temp: tmp, log: (m) => notas.push(m) }); } catch (e) { r = { ok: false, msg: 'LANZÓ: ' + e.message }; }
  bloquea = false;
  t('con rmSync bloqueado no lanza', !/^LANZÓ/.test(r.msg));
  t('el mensaje es el motivo real, no EPERM', !r.ok && /no contiene la aplicación esperada/.test(r.msg) && !/EPERM/.test(r.msg));
  t('reintenta antes de rendirse', intentos >= 1);
  t('el registro dice que la carpeta se borrará al arrancar', notas.some(n => /se borrará al arrancar/.test(n)) && notas.some(n => /^extrayendo con /.test(n)));
  const restos = fs.readdirSync(tmp).filter(n => /^brain-upd-[0-9a-f]{10}$/.test(n));
  t('la carpeta queda para limpiaRestos', restos.length === 1);
  I.limpiaRestos(tmp, [], 0);
  t('limpiaRestos la borra al arrancar', fs.readdirSync(tmp).filter(n => /^brain-upd-/.test(n)).length === 0);
  t('quita() no lanza nunca', (() => { bloquea = true; try { const d = path.join(tmp, 'brain-upd-0000000000'); fs.mkdirSync(d); const v = I._quita(d); bloquea = false; rmReal.call(fs, d, { recursive: true, force: true }); return v === false; } catch { bloquea = false; return false; } })());
  // Si no se puede vaciar la carpeta entre dos métodos de extracción, el segundo va a una subcarpeta nueva
  const st = path.join(tmp, 'brain-upd-1111111111'), zb = new JSZip(); zb.file((plat === 'darwin' ? 'Brain-darwin-arm64/Brain.app/Contents/MacOS/Brain' : 'Brain-linux-x64/Brain'), 'x');
  const zip2 = path.join(tmp, 'b.zip'); fs.writeFileSync(zip2, await zb.generateAsync({ type: 'nodebuffer' }));
  fs.mkdirSync(st); fs.writeFileSync(path.join(st, 'resto-a-medias'), 'x');
  const extractor = plat === 'darwin' ? { cmd: '/usr/bin/ditto', args: ['-x', '-k', zip2] } : { cmd: 'unzip', args: ['-q', '-o', zip2, '-d'] };
  bloquea = true; const log2 = [];
  const e2 = await I._extraer(plat, zip2, st, [{ cmd: '/no/existe/tar', args: [] }, { cmd: extractor.cmd, args: [...extractor.args, path.join(st, 'intento-1')] }], (m) => log2.push(m));
  bloquea = false;
  t('segundo intento en subcarpeta limpia', e2.ok && e2.dir === path.join(st, 'intento-1') && log2.some(m => /intento 2 va a/.test(m)));
  t('y ahí se encuentra la app', !!I._localizaNueva(plat, e2.dir));
  rmReal.call(fs, tmp, { recursive: true, force: true });
  console.log('ok', ok, 'ko', ko);
})();
