// macOS sin llavero desde la 1.0.30 (para que no pida permiso al abrir); Windows y Linux siguen usando el almacén del sistema
const fs = require('fs'), path = require('path'), { usaLlavero } = require('../src/llavero.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
t('macOS no usa el llavero', usaLlavero('darwin') === false);
t('Windows y Linux sí', usaLlavero('win32') === true && usaLlavero('linux') === true);
const main = fs.readFileSync(path.resolve(__dirname, '../src/main.js'), 'utf8');
const i = main.indexOf("appendSwitch('use-mock-keychain')"), j = main.indexOf('app.whenReady');
t('el interruptor se pone al cargar main.js, antes de que la app esté lista', i > 0 && (j < 0 || i < j) && /if \(!usaLlavero\(\)\) app\.commandLine\.appendSwitch\('use-mock-keychain'\)/.test(main));
t('el token de actualizaciones no usa safeStorage en macOS', (main.match(/usaLlavero\(\) && await safeStorage\.isAsyncEncryptionAvailable\(\)/g) || []).length === 2);
console.log('ok', ok, 'ko', ko); process.exit(ko ? 1 : 0);
