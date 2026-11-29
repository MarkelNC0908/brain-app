// Revisión 1.0.22 (multiplataforma): lanzamiento del instalador en Windows con rutas con espacios, script sin «!» ni timeout,
// versión del zip en Windows/Linux (package.json dentro de app.asar), limpieza de restos, JSON atómico y rutas sin distinguir mayúsculas.
const fs = require('fs'), os = require('os'), path = require('path');
const I = require('../src/instalar.js'), J = require('../src/jsonseguro.js'), P = require('../src/profiles.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rev-'));

(async () => {
  // ---- Windows: cmd /d /s /c ""script"" con los datos en variables de entorno, nunca como argumentos ----
  { const script = 'C:\\Users\\Juan Perez\\AppData\\Local\\Temp\\brain-upd-0123456789\\instalar.cmd';
    const c = I.comandoLanzar({ plat: 'win32', script, nueva: 'C:\\T x\\Brain-win32-x64', dest: 'C:\\Apps\\Mi Brain', stage: 'C:\\T x', pid: 42, relanzar: true, log: 'C:\\L y\\brain-update.log' }, {});
    t('Windows: cmd.exe /d /s /c con la ruta entre dobles comillas', c.cmd === 'cmd.exe' && c.args.join('|') === '/d|/s|/c|""' + script + '""');
    t('Windows: argumentos literales (Node no añade comillas propias)', c.opts.windowsVerbatimArguments === true && c.opts.detached && c.opts.windowsHide);
    t('Windows: datos en variables BRAIN_*', c.opts.env.BRAIN_PID === '42' && c.opts.env.BRAIN_DEST === 'C:\\Apps\\Mi Brain' && c.opts.env.BRAIN_RELANZAR === '1' && c.opts.env.BRAIN_LOG.endsWith('brain-update.log'));
    t('Windows: cwd en la carpeta temporal', c.opts.cwd === path.dirname(script));
    let lanzo = false; try { I.comandoLanzar({ plat: 'win32', script: 'C:\\a"b\\instalar.cmd', nueva: '', dest: '', stage: '', pid: 1 }); } catch { lanzo = true; }
    t('Windows: rechaza una ruta de script con comillas', lanzo);
    const l = I.comandoLanzar({ plat: 'linux', script: '/tmp/a b/instalar.sh', nueva: '/n', dest: '/d', stage: '/s', pid: 7, relanzar: false, log: '/l' });
    t('Linux/macOS: bash con argumentos separados', l.cmd === '/bin/bash' && l.args[0] === '/tmp/a b/instalar.sh' && l.args[1] === '7' && l.args[5] === '0'); }

  // ---- texto del script de Windows ----
  { const w = I.scriptDe('win32').texto;
    t('script Windows: sin expansión retardada (borraba los «!» de las rutas)', !/EnableDelayedExpansion/i.test(w) && /DisableDelayedExpansion/.test(w) && !/!n!/.test(w));
    t('script Windows: sin «timeout» (no espera sin consola); espera con ping', !/timeout \/t/i.test(w) && /ping -n 2 127\.0\.0\.1/.test(w));
    t('script Windows: lee los datos de variables, no de %~1…', !/%~\d/.test(w) && /set "DEST=%BRAIN_DEST%"/.test(w));
    t('script Windows: reintenta apartar la versión anterior', /:aparta/.test(w) && /goto aparta/.test(w) && /GEQ 10 goto noaparta/.test(w));
    t('script Windows: sin bloques entre paréntesis (una ruta con «)» los rompía)', !/\($/m.test(w));
    t('script Windows: solo ASCII (cmd lee el .cmd con la página OEM)', /^[\x00-\x7f]*$/.test(w)); }

  // ---- versión del zip en Windows/Linux: package.json dentro de resources/app.asar ----
  let asarMod = null; try { asarMod = require('@electron/asar'); } catch { console.log('(sin @electron/asar: se omite la prueba del .asar)'); }
  if (asarMod) { const src = path.join(tmp, 'appsrc'), app = path.join(tmp, 'Brain-linux-x64');
    fs.mkdirSync(path.join(src, 'src'), { recursive: true }); fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'brain-app', version: '9.8.7' }));
    fs.writeFileSync(path.join(src, 'src', 'main.js'), '// x'.repeat(500)); fs.mkdirSync(path.join(app, 'resources'), { recursive: true });
    await asarMod.createPackage(src, path.join(app, 'resources', 'app.asar'));
    t('asar: lee package.json sin dependencias', JSON.parse(String(I._leeDeAsar(path.join(app, 'resources', 'app.asar'), 'package.json'))).version === '9.8.7');
    t('asar: fichero anidado', String(I._leeDeAsar(path.join(app, 'resources', 'app.asar'), 'src/main.js')).startsWith('// x'));
    t('asar: ruta que no existe o fichero que no es asar → null', I._leeDeAsar(path.join(app, 'resources', 'app.asar'), 'no/existe.json') === null && I._leeDeAsar(path.join(src, 'package.json'), 'package.json') === null);
    t('versión en Linux y Windows (antes solo macOS)', await I._versionApp('linux', app) === '9.8.7' && await I._versionApp('win32', app) === '9.8.7');
    // instalación completa en Linux con un zip de otra versión: debe rechazarse (antes se instalaba)
    if (process.platform !== 'win32') {
      const JSZip = require('jszip'), z = new JSZip(); z.file('Brain-linux-x64/Brain', '#!/bin/sh\n', { unixPermissions: 0o755 }); z.file('Brain-linux-x64/resources/app.asar', fs.readFileSync(path.join(app, 'resources', 'app.asar')));
      const desc = path.join(tmp, 'Descargas'); fs.mkdirSync(desc); const zip = path.join(desc, 'Brain-linux-x64.zip'); fs.writeFileSync(zip, await z.generateAsync({ type: 'nodebuffer', platform: 'UNIX' }));
      const inst = path.join(tmp, 'inst', 'Brain'); fs.mkdirSync(inst, { recursive: true }); fs.writeFileSync(path.join(inst, 'Brain'), 'x');
      const base = { plat: 'linux', arch: 'x64', zip, exe: path.join(inst, 'Brain'), empaquetada: true, temp: tmp };
      const mal = await I.preparar({ ...base, esperada: '1.0.21' }); t('Linux: rechaza un zip de otra versión', !mal.ok && /9\.8\.7.*no es la esperada \(1\.0\.21\)/.test(mal.msg));
      const bien = await I.preparar({ ...base, esperada: 'v9.8.7' }); t('Linux: acepta la versión esperada', bien.ok && fs.existsSync(bien.script)); if (bien.ok) fs.rmSync(bien.stage, { recursive: true, force: true });
    } }

  // ---- limpieza de restos de instalaciones: sin esperar 24 h, pero respetando las recientes y las que estén en uso ----
  { const d = path.join(tmp, 'temp'); fs.mkdirSync(d); const vieja = path.join(d, 'brain-upd-aaaaaaaaaa'), nueva = path.join(d, 'brain-upd-bbbbbbbbbb'), uso = path.join(d, 'brain-upd-cccccccccc'), otra = path.join(d, 'otra-cosa');
    for (const x of [vieja, nueva, uso, otra]) fs.mkdirSync(x); const hora = (Date.now() - 3600 * 1000) / 1000; for (const x of [vieja, uso, otra]) fs.utimesSync(x, hora, hora);
    I.limpiaRestos(d, [uso]);
    t('limpiaRestos: borra la de hace 1 h (antes esperaba 24 h)', !fs.existsSync(vieja));
    t('limpiaRestos: respeta la reciente, la que está en uso y lo que no es suyo', fs.existsSync(nueva) && fs.existsSync(uso) && fs.existsSync(otra)); }

  // ---- JSON atómico ----
  { const f = path.join(tmp, 'profiles.json');
    J.escribeJSON(f, { profiles: [{ id: 'a' }] }, { mode: 0o600 });
    t('escribeJSON: escribe y no deja temporales', J.leeJSON(f, null).profiles[0].id === 'a' && fs.readdirSync(tmp).every(n => !n.endsWith('.tmp')));
    if (process.platform !== 'win32') t('escribeJSON: permisos 600', (fs.statSync(f).mode & 0o777) === 0o600);
    fs.writeFileSync(f, '{"profiles":[{"id":"a"'); const r = J.leeJSONInfo(f, { profiles: [] });
    t('leeJSON: un JSON roto devuelve el valor por defecto y guarda una copia', r.corrupto && r.datos.profiles.length === 0 && r.copia && fs.readFileSync(r.copia, 'utf8') === '{"profiles":[{"id":"a"');
    t('leeJSON: sin fichero → por defecto, sin copia', J.leeJSONInfo(path.join(tmp, 'no.json'), 5).datos === 5);
    fs.writeFileSync(f, '\uFEFF{"x":1}'); t('leeJSON: admite BOM', J.leeJSON(f, null).x === 1); }

  // ---- rutas sin distinguir mayúsculas en Windows y macOS ----
  { t('misma carpeta en Windows/macOS aunque cambien las mayúsculas', P.mismaCarpeta('/Users/Ana/Brain', '/users/ana/brain/', 'darwin') && P.mismaCarpeta('C:\\Brain', 'c:\\brain', 'win32'));
    t('en Linux sí distingue mayúsculas', !P.mismaCarpeta('/home/ana/Brain', '/home/ana/brain', 'linux'));
    const real = path.join(tmp, 'real'), enlace = path.join(tmp, 'enlace'); fs.mkdirSync(real); try { fs.symlinkSync(real, enlace, 'dir'); t('sigue enlaces simbólicos', P.mismaCarpeta(real, enlace, 'linux')); } catch {} }

  // ---- Ollama colgado: la pregunta y las tareas se cortan solas (antes esperaban para siempre) ----
  { const A = require('../src/asistente.js'), colgado = (_u, o) => new Promise((_, rej) => { if (o && o.signal) o.signal.addEventListener('abort', () => rej(new Error('abortado'))); });
    A._fetch(colgado); A._espera(300);
    const notes = [{ path: '02-Asignaturas/he/apuntes/sqli.md', title: 'SQLi', sigla: 'HE', body: '# SQL Injection\n\nLa inyección SQL ciega deduce datos con preguntas de verdadero o falso a la base de datos.\n'.repeat(3) }];
    const t0 = Date.now(), r = await Promise.race([A.preguntar({ id: 'x', pregunta: '¿Qué es la inyección SQL ciega?', sigla: '', modelo: 'qwen2.5:7b', historial: [] }, notes, () => {}), new Promise(ok => setTimeout(() => ok('colgada'), 3000))]);
    t('Ollama colgado: la pregunta termina con un aviso', r !== 'colgada' && r.ok === false && /dejó de responder/.test(r.msg) && Date.now() - t0 < 3000);
    const r2 = await Promise.race([A.tarea({ tipo: 'resumen', texto: 'texto '.repeat(40), proveedor: 'ollama', modelo: 'qwen2.5:7b' }), new Promise(ok => setTimeout(() => ok('colgada'), 3000))]);
    t('Ollama colgado: la tarea termina con un aviso', r2 !== 'colgada' && r2.ok === false && /no respondió/.test(r2.msg));
    A._fetch(null); A._espera(0); }

  // ---- sesiones del campus: permisos denegados y ventanas emergentes de otras webs fuera de la app ----
  { const SC = require('../src/sesion-campus.js'); let req = null, chk = null;
    const falsa = { fromPartition: () => ({ setPermissionRequestHandler: (f) => { req = f; }, setPermissionCheckHandler: (f) => { chk = f; } }) };
    t('protegeSesion: instala los manejadores una sola vez', SC.protegeSesion('persist:bb-prueba', falsa) === true && SC.protegeSesion('persist:bb-prueba', falsa) === false);
    const pide = (p) => { let v; req(null, p, (x) => { v = x; }); return v; };
    t('permisos: cámara, micrófono, ubicación y notificaciones denegados', pide('media') === false && pide('geolocation') === false && pide('notifications') === false && chk(null, 'media') === false);
    t('permisos: pantalla completa permitida', pide('fullscreen') === true);
    t('popup del mismo campus o de su inicio de sesión: dentro', SC.popupPermitido('https://aula.uoc.edu/courses/1', 'https://aula.uoc.edu') && SC.popupPermitido('https://id-provider.uoc.edu/idp', 'https://aula.uoc.edu') && SC.popupPermitido('https://login.microsoftonline.com/x', 'https://campus.u-tad.com'));
    t('popup de otra web o sin https: fuera', !SC.popupPermitido('https://www.youtube.com/watch?v=1', 'https://aula.uoc.edu') && !SC.popupPermitido('http://aula.uoc.edu/', 'https://aula.uoc.edu') && !SC.popupPermitido('javascript:alert(1)', 'https://aula.uoc.edu'));
    t('dominio registrable con sufijos de dos niveles', SC._sitio('campus.uni.ac.uk') === 'uni.ac.uk' && SC._sitio('a.b.uoc.edu') === 'uoc.edu');
    let dentro = [], fuera = [], h = null; const win = { webContents: { setWindowOpenHandler: (f) => { h = f; } } };
    SC.manejaPopups(win, 'https://aula.uoc.edu', (u) => dentro.push(u), () => {}, (u) => fuera.push(u));
    const r1 = h({ url: 'https://aula.uoc.edu/x' }), r2 = h({ url: 'https://example.com/' });
    t('manejaPopups: deniega la ventana nueva y decide dónde abrir', r1.action === 'deny' && r2.action === 'deny' && dentro[0] === 'https://aula.uoc.edu/x' && fuera[0] === 'https://example.com/'); }

  fs.rmSync(tmp, { recursive: true, force: true }); console.log('ok', ok, 'ko', ko); process.exit(0);
})().catch(e => { console.log('FALLA excepción', e && e.stack); console.log('ok', ok, 'ko', ko + 1); process.exit(1); });
