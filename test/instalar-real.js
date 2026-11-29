// Se ejecuta en GitHub Actions (release.yml) con el .zip REAL recién compilado de cada sistema: node test/instalar-real.js <zip>
// Hace lo mismo que el botón «Instalar» hasta antes de cerrar la app: extraer, localizar la app y comprobar la versión.
// Hasta la 1.0.24 esto nunca se había probado con el zip de verdad de Windows (solo con uno pequeño de prueba).
const fs = require('fs'), path = require('path'), os = require('os');
const I = require('../src/instalar.js'), version = require('../package.json').version;
const zip = path.resolve(process.argv[2] || ''), plat = process.platform, arch = process.arch;
const base = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'brain-inst-real-'));
// App «instalada» de mentira donde iría la nueva
const inst = path.join(base, 'instalada'); let exe;
if (plat === 'darwin') { fs.mkdirSync(path.join(inst, 'Brain.app', 'Contents', 'MacOS'), { recursive: true }); exe = path.join(inst, 'Brain.app', 'Contents', 'MacOS', 'Brain'); }
else { fs.mkdirSync(inst, { recursive: true }); exe = path.join(inst, plat === 'win32' ? 'Brain.exe' : 'Brain'); }
fs.writeFileSync(exe, 'x');
(async () => {
  const t0 = Date.now();
  const r = await I.preparar({ plat, arch, zip, esperada: version, exe, empaquetada: true, temp: base, log: (m) => console.log('  ·', m) });
  console.log(JSON.stringify({ ok: r.ok, msg: r.msg, con: r.con, nueva: r.nueva, segundos: Math.round((Date.now() - t0) / 1000) }));
  let bien = r.ok && fs.existsSync(r.script) && fs.existsSync(path.join(r.nueva, plat === 'darwin' ? 'Contents/MacOS/Brain' : plat === 'win32' ? 'Brain.exe' : 'Brain'));
  if (r.ok && !I._quita(r.stage)) console.log('  · aviso: no se pudo borrar la carpeta temporal al acabar (en un equipo real la borra limpiaRestos al arrancar)');
  console.log(bien ? `INSTALAR_REAL_OK ${version} con ${r.con}` : 'INSTALAR_REAL_FALLA');
  process.exit(bien ? 0 : 1);
})();
