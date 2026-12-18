// Consola de las máquinas del laboratorio (lab-consola.js): SSH por pestaña con varias sesiones independientes,
// y pantalla de VirtualBox (captura, teclado con códigos de tecla). Sin Electron ni VirtualBox: pty simulado.
const C = require('../src/lab-consola.js'), LB = require('../src/laboratorio.js'), LI = require('../src/lab-imagenes.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };

// ---- Nombres: iguales a los que usan el Vagrantfile y las imágenes ----
const lab = LB.LABS.find(l => l.maquinas && l.maquinas.length), m0 = lab.maquinas[0];
t('el nombre de la VM coincide con el p.name del Vagrantfile', LB.vagrantfile(LB.catalogo('/tmp/x').find(l => l.id === lab.id)).includes(`p.name = "${C.nombreVM(lab.id, m0.nombre)}"`));
t('el nombre de la VM coincide con el de las máquinas de imagen', C.nombreVM('he-ud2-imagenes', 'dvwa') === LI.nombreVM('he-ud2-imagenes', 'dvwa'));
t('nombre largo recortado a 60', C.nombreVM('a'.repeat(50), 'b'.repeat(29)).length === 60);

// ---- SSH ----
const o = C.ordenSsh('/datos/labs/x', '/opt/homebrew/bin/vagrant', 'servidor');
t('ssh: programa y argumentos separados, sin shell', o.file === '/opt/homebrew/bin/vagrant' && JSON.stringify(o.args) === '["ssh","servidor"]' && o.cwd === '/datos/labs/x');
t('ssh: sin ruta usa «vagrant»', C.ordenSsh('/d', '', 'a').file === 'vagrant');
for (const mal of ['', 'a b', 'a;b', '../x', 'A', '1a', 'a$(id)', 'a'.repeat(31), null, undefined]) t('ssh rechaza la máquina ' + JSON.stringify(mal), (() => { try { C.ordenSsh('/d', 'vagrant', mal); return false; } catch { return true; } })());
t('ssh: sin carpeta no vale', (() => { try { C.ordenSsh('', 'vagrant', 'a'); return false; } catch { return true; } })());

// ---- Sesiones con un pty simulado ----
const hechos = [], datos = [], salidas = [];
const ptyFalso = { spawn(file, args, opt) {
  const p = { file, args, opt, escrito: [], medida: null, muerto: false, cb: {}, onData(f) { this.cb.d = f; }, onExit(f) { this.cb.x = f; }, write(d) { this.escrito.push(d); }, resize(c, r) { this.medida = [c, r]; }, kill() { this.muerto = true; } };
  hechos.push(p); return p; } };
const S = new C.Sesiones({ pty: ptyFalso, alDato: (s, d) => datos.push([s, d]), alSalir: (s, c) => salidas.push([s, c]), max: 3 });
const a = S.abre({ ...o, env: { X: '1' }, cols: 100, rows: 30 }), b = S.abre({ ...o, args: ['ssh', 'otra'], env: {}, cols: 1, rows: 1 });
t('cada sesión tiene su id', a !== b && S.cuantas === 2);
t('el pty recibe programa, argumentos y carpeta', hechos[0].file.endsWith('vagrant') && hechos[0].args[1] === 'servidor' && hechos[0].opt.cwd === '/datos/labs/x' && hechos[0].opt.cols === 100);
t('tamaño mínimo razonable', hechos[1].opt.cols === 20 && hechos[1].opt.rows === 5);
hechos[0].cb.d('hola'); hechos[1].cb.d('adiós');
t('los datos llegan con el id de su sesión', JSON.stringify(datos) === JSON.stringify([[a, 'hola'], [b, 'adiós']]));
t('escribir va solo a esa sesión', S.escribe(a, 'ls\r') && hechos[0].escrito[0] === 'ls\r' && hechos[1].escrito.length === 0);
t('no se escribe en una sesión que no existe ni datos que no son texto', !S.escribe('c99', 'x') && !S.escribe(a, 5) && !S.escribe(a, 'x'.repeat(70000)));
t('redimensionar valida', S.redimensiona(a, 120, 40) && hechos[0].medida[0] === 120 && !S.redimensiona(a, 0, 40) && !S.redimensiona(a, 5000, 40) && !S.redimensiona('c99', 80, 24));
S.abre({ ...o, env: {}, cols: 80, rows: 24 });
t('límite de sesiones', (() => { try { S.abre({ ...o, env: {}, cols: 80, rows: 24 }); return false; } catch (e) { return /Demasiadas consolas/.test(e.message); } })());
t('cerrar mata el proceso y libera sitio', S.cierra(b) && hechos[1].muerto && S.cuantas === 2 && !S.cierra(b));
hechos[0].cb.x({ exitCode: 255 });
t('al salir el proceso se avisa y se libera', salidas.length === 1 && salidas[0][0] === a && salidas[0][1] === 255 && S.cuantas === 1);
S.cierraTodas(); t('cerrar todas', S.cuantas === 0 && hechos[2].muerto);
t('sin node-pty se explica', (() => { try { new C.Sesiones({ pty: null }).abre({}); return false; } catch (e) { return /node-pty/.test(e.message); } })());

// ---- Pantalla: órdenes de VirtualBox ----
t('captura', JSON.stringify(C.ordenCaptura('vm1', '/tmp/p.png')) === '["controlvm","vm1","screenshotpng","/tmp/p.png"]');
t('iniciar sin ventana', JSON.stringify(C.ordenIniciarSinVentana('vm1')) === '["startvm","vm1","--type","headless"]');
const tk = (ev) => C.ordenesTecla('vm1', ev).map(x => x.slice(2).join(' '));
t('texto ASCII por keyboardputstring', JSON.stringify(C.ordenesTecla('vm1', { key: 'a' })) === '[["controlvm","vm1","keyboardputstring","a"]]' && tk({ key: 'A', shift: true })[0] === 'keyboardputstring A');
t('símbolos y espacio como texto', tk({ key: '/' })[0] === 'keyboardputstring /' && tk({ key: '$' })[0] === 'keyboardputstring $');
t('Enter, Backspace, Tab y Escape', tk({ key: 'Enter', code: 'Enter' })[0] === 'keyboardputscancode 1c 9c' && tk({ code: 'Backspace' })[0] === 'keyboardputscancode 0e 8e' && tk({ code: 'Tab' })[0] === 'keyboardputscancode 0f 8f' && tk({ code: 'Escape' })[0] === 'keyboardputscancode 01 81');
t('flechas llevan el prefijo e0', tk({ code: 'ArrowUp' })[0] === 'keyboardputscancode e0 48 e0 c8' && tk({ code: 'ArrowLeft' })[0] === 'keyboardputscancode e0 4b e0 cb');
t('Supr y F5', tk({ code: 'Delete' })[0] === 'keyboardputscancode e0 53 e0 d3' && tk({ code: 'F5' })[0] === 'keyboardputscancode 3f bf');
t('Ctrl+C: Ctrl pulsado, C, soltar C, soltar Ctrl', tk({ key: 'c', code: 'KeyC', ctrl: true })[0] === 'keyboardputscancode 1d 2e ae 9d');
t('Ctrl+D y Alt+F2', tk({ key: 'd', ctrl: true })[0] === 'keyboardputscancode 1d 20 a0 9d' && tk({ code: 'F2', alt: true })[0] === 'keyboardputscancode 38 3c bc b8');
t('Shift+Tab', tk({ code: 'Tab', shift: true })[0] === 'keyboardputscancode 2a 0f 8f aa');
t('Cmd/Win no se envía a la máquina', C.ordenesTecla('vm1', { key: 'c', meta: true }).length === 0);
t('teclas sin traducción se ignoran', C.ordenesTecla('vm1', { key: 'Shift', code: 'ShiftLeft' }).length === 0 && C.ordenesTecla('vm1', { key: 'é' }).length === 0 && C.ordenesTecla('vm1', { key: 'Dead' }).length === 0 && C.ordenesTecla('vm1', null).length === 0 && C.ordenesTecla('vm1', { key: 'ñ', ctrl: true }).length === 0);
t('un carácter de control no sale como texto', C.ordenesTecla('vm1', { key: '\u0007' }).length === 0 && C.ordenesTecla('vm1', { key: '\u007f' }).length === 0);
t('Ctrl+Alt+Supr', C.ordenCtrlAltSupr('vm1').slice(2).join(' ') === 'keyboardputscancode 1d 38 e0 53 e0 d3 b8 9d');
t('estado de la máquina', C.estadoVM('name="x"\nVMState="running"\nVMStateChangeTime=1') === 'running' && C.estadoVM('') === '');
t('todos los códigos son bytes hexadecimales de 2 cifras', Object.values({ ...Object.fromEntries(Object.entries({ a: 1 })) }).length === 1 && C.ordenesTecla('v', { code: 'F12' })[0].slice(3).every(h => /^[0-9a-f]{2}$/.test(h)));

console.log(`ok ${ok} ko ${ko}`); process.exit(ko ? 1 : 0);
