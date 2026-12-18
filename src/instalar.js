// Instalación de la versión descargada: extrae el .zip, comprueba que es la versión esperada y lanza un script aparte que, cuando la app se cierra,
// aparta la versión anterior, copia la nueva y (si se pide) la vuelve a abrir. Si algo falla, restaura la anterior. macOS está probado; Windows y Linux, no.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const run = (cmd, args, opts) => new Promise((res) => execFile(cmd, args, { timeout: 180000, maxBuffer: 4 * 1024 * 1024, windowsHide: true, ...opts }, (err, out, errout) => res({ ok: !err, out: String(out || ''), err: String(errout || (err && err.message) || '') })));
const ZIP_RE = /^Brain-(macos-arm64|windows-x64|linux-x64)( \(\d+\))?\.zip$/;
const zipDeSistema = (plat, arch) => (plat === 'darwin' && arch === 'arm64' ? 'macos-arm64' : plat === 'win32' ? 'windows-x64' : plat === 'linux' ? 'linux-x64' : '');
// Carpeta de la aplicación instalada: el .app en macOS; la carpeta del ejecutable en Windows y Linux
function carpetaApp(plat, exe) {
  if (plat === 'darwin') { const i = String(exe).indexOf('.app/Contents/MacOS/'); return i > 0 ? String(exe).slice(0, i + 4) : ''; }
  return path.dirname(String(exe));
}
// Formas de extraer el .zip, por orden. En Windows: tar.exe (bsdtar, viene con Windows 10 1803+ y 11) y, si falla, PowerShell.
// OJO: con «powershell -Command» los argumentos de detrás NO llegan a $args (Expand-Archive recibía la ruta vacía y fallaba siempre, v1.0.14-1.0.17);
// por eso las rutas van en variables de entorno. Se usa ZipFile de .NET y no Expand-Archive, que falló en el Windows de GitHub Actions con un zip válido.
function comandosExtraer(plat, zip, stage, env = process.env) {
  if (plat === 'darwin') return [{ cmd: '/usr/bin/ditto', args: ['-x', '-k', zip, stage] }];
  if (plat === 'win32') {
    const W = path.win32, sys = W.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32');
    return [{ cmd: W.join(sys, 'tar.exe'), args: ['-xf', zip, '-C', stage] },
      { cmd: W.join(sys, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::ExtractToDirectory($env:BRAIN_ZIP, $env:BRAIN_DESTINO)"], env: { ...env, BRAIN_ZIP: zip, BRAIN_DESTINO: stage } }];
  }
  return [{ cmd: 'unzip', args: ['-q', '-o', zip, '-d', stage] }];
}
const limpiaErr = (t) => String(t || '').replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);
// Borra una carpeta sin lanzar nunca. En Windows el antivirus bloquea unos segundos el Brain.exe recién extraído y rmSync daba
// «EPERM, Permission denied» (1.0.24): ese error salía en lugar del motivo real del fallo. Reintenta y, si no puede, la deja
// para limpiaRestos, que la borra al arrancar. Devuelve true si la carpeta ya no existe.
function quita(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); } catch {}
  try { return !fs.existsSync(dir); } catch { return false; }
}
// Extrae con el primer método que funcione. Cada intento parte de una carpeta vacía: si no se puede vaciar la del intento anterior,
// usa una subcarpeta nueva (antes se reutilizaba la misma y un intento a medias podía romper el siguiente). Devuelve { ok, con, dir }.
async function extraer(plat, zip, stage, cmds, log = () => {}) {
  fs.mkdirSync(stage, { recursive: true }); const fallos = [];
  const lista = cmds || comandosExtraer(plat, zip, stage);
  let dir = stage;
  for (let i = 0; i < lista.length; i++) {
    let c = lista[i];
    if (i > 0) {
      if (!(quita(stage) && (fs.mkdirSync(stage, { recursive: true }), true))) {
        dir = path.join(stage, 'intento-' + i); fs.mkdirSync(dir, { recursive: true });
        log(`no se pudo vaciar la carpeta temporal; el intento ${i + 1} va a ${dir}`);
        if (!cmds) c = comandosExtraer(plat, zip, dir)[i];
      } else dir = stage;
    }
    const nombre = path.win32.basename(c.cmd);
    log(`extrayendo con ${nombre}`);
    const r = await run(c.cmd, c.args, c.env ? { env: c.env } : undefined);
    if (r.ok) return { ok: true, con: nombre, dir };
    fallos.push(`${nombre}: ${limpiaErr(r.err) || 'error'}`); log(`falló ${nombre}: ${limpiaErr(r.err) || 'error'}`);
  }
  return { ok: false, msg: 'No se pudo extraer el .zip' + (plat === 'linux' ? ' (¿está instalado «unzip»?)' : '') + ' · ' + fallos.join(' · ') };
}
function localizaNueva(plat, stage) {
  const exe = plat === 'darwin' ? 'Brain.app' : plat === 'win32' ? 'Brain.exe' : 'Brain';
  for (const d of [stage, ...fs.readdirSync(stage).map(n => path.join(stage, n))]) {
    try { if (plat === 'darwin') { if (fs.existsSync(path.join(d, 'Brain.app', 'Contents', 'MacOS'))) return path.join(d, 'Brain.app'); } else if (fs.existsSync(path.join(d, exe)) && fs.statSync(d).isDirectory()) return d; } catch {}
  }
  return '';
}
// Lee un fichero de un .asar sin dependencias. Formato (el de @electron/asar): 4 bytes = 4, 4 bytes = tamaño del «pickle» de la cabecera,
// y dentro del pickle: 4 bytes de tamaño, 4 bytes con la longitud del JSON y el JSON con el árbol { files: { nombre: { offset, size } } }.
// Los datos de los ficheros empiezan justo después del pickle (8 + tamaño). Devuelve el Buffer o null.
// OJO: dentro de Electron el «fs» normal trata cualquier .asar como una carpeta virtual y openSync falla; el .asar de la versión nueva hay que leerlo como
// fichero con «original-fs» (en Node puro no existe y se usa fs)
const fsRaw = (() => { try { return require('original-fs'); } catch { return fs; } })();
function leeDeAsar(asar, ruta) {
  const fs = fsRaw; let fd; try {
    fd = fs.openSync(asar, 'r'); const cab = Buffer.alloc(16); if (fs.readSync(fd, cab, 0, 16, 0) !== 16) return null;
    const tamPickle = cab.readUInt32LE(4), lenJson = cab.readUInt32LE(12); if (cab.readUInt32LE(0) !== 4 || lenJson > 64 * 1024 * 1024 || lenJson + 8 > tamPickle) return null;
    const js = Buffer.alloc(lenJson); fs.readSync(fd, js, 0, lenJson, 16);
    let nodo = JSON.parse(js.toString('utf8'));
    for (const parte of String(ruta).split('/')) { nodo = nodo && nodo.files && Object.prototype.hasOwnProperty.call(nodo.files, parte) ? nodo.files[parte] : null; if (!nodo) return null; }
    if (nodo.unpacked || nodo.files || typeof nodo.size !== 'number' || nodo.size > 4 * 1024 * 1024) return null;
    const out = Buffer.alloc(nodo.size); fs.readSync(fd, out, 0, nodo.size, 8 + tamPickle + Number(nodo.offset)); return out;
  } catch { return null; } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch {} }
}
// Versión de la app extraída: en macOS la de Info.plist; en Windows y Linux la de package.json dentro de resources/app.asar
// (antes solo se comprobaba en macOS y se podía «actualizar» a un zip viejo que hubiera en Descargas)
async function versionApp(plat, dir) {
  if (plat === 'darwin') { const r = await run('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', path.join(dir, 'Contents', 'Info.plist')]); return r.ok ? r.out.trim() : ''; }
  const asar = path.join(dir, 'resources', 'app.asar');
  let buf = leeDeAsar(asar, 'package.json');
  if (!buf) { try { buf = fs.readFileSync(path.join(dir, 'resources', 'app', 'package.json')); } catch {} }   // compilación sin asar
  try { return buf ? String(JSON.parse(buf.toString('utf8')).version || '') : ''; } catch { return ''; }
}
// Scripts que se ejecutan FUERA de la app (ella ya se habrá cerrado). Reciben los datos como argumentos, nunca incrustados en el texto.
const SCRIPT_MAC = `#!/bin/bash
# args: PID NUEVA DESTINO STAGE RELANZAR ABRIR REGISTRO
PID="$1"; NEW="$2"; DEST="$3"; STAGE="$4"; RELANZAR="$5"; ABRIR="\${6:-/usr/bin/open}"; LOG="$7"
log() { [ -n "$LOG" ] && echo "$(date '+%F %T') $*" >> "$LOG"; }
for i in $(seq 1 240); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
if kill -0 "$PID" 2>/dev/null; then log "la app no se cerró: no se instala"; exit 1; fi
BACKUP="\${DEST%.app}.anterior.app"
rm -rf "$BACKUP"
if ! mv "$DEST" "$BACKUP"; then log "no se pudo apartar la versión anterior"; [ "$RELANZAR" = "1" ] && "$ABRIR" "$DEST"; exit 1; fi
if ditto "$NEW" "$DEST" && [ -d "$DEST/Contents/MacOS" ]; then
  xattr -dr com.apple.quarantine "$DEST" 2>/dev/null
  rm -rf "$BACKUP" "$STAGE"; log "versión nueva instalada"
else
  rm -rf "$DEST"; mv "$BACKUP" "$DEST"; log "fallo al copiar: restaurada la versión anterior"
fi
[ "$RELANZAR" = "1" ] && "$ABRIR" "$DEST"
exit 0
`;
const SCRIPT_LINUX = `#!/bin/bash
# args: PID NUEVA DESTINO STAGE RELANZAR ABRIR REGISTRO
PID="$1"; NEW="$2"; DEST="$3"; STAGE="$4"; RELANZAR="$5"; LOG="$7"
log() { [ -n "$LOG" ] && echo "$(date '+%F %T') $*" >> "$LOG"; }
for i in $(seq 1 240); do kill -0 "$PID" 2>/dev/null || break; sleep 0.5; done
if kill -0 "$PID" 2>/dev/null; then log "la app no se cerró: no se instala"; exit 1; fi
BACKUP="\${DEST}.anterior"
rm -rf "$BACKUP"
if ! mv "$DEST" "$BACKUP"; then log "no se pudo apartar la versión anterior"; if [ "$RELANZAR" = "1" ]; then nohup "$DEST/Brain" >/dev/null 2>&1 & fi; exit 1; fi
if cp -a "$NEW" "$DEST" && [ -x "$DEST/Brain" ]; then
  rm -rf "$BACKUP" "$STAGE"; log "versión nueva instalada"
else
  rm -rf "$DEST"; mv "$BACKUP" "$DEST"; log "fallo al copiar: restaurada la versión anterior"
fi
if [ "$RELANZAR" = "1" ]; then nohup "$DEST/Brain" >/dev/null 2>&1 & fi
exit 0
`;
// Windows: los datos llegan en variables de entorno BRAIN_* y NO como argumentos. Con «cmd /c script arg…» y rutas con espacios
// (C:\Users\Juan Pérez\…) cmd quita la primera y la última comilla de la línea y la parte en trozos: la app se cerraba y no volvía.
// Sin EnableDelayedExpansion (borraba los «!» de las rutas) y sin bloques entre paréntesis (una ruta con «)» los cerraba):
// los bucles van con goto, así cada línea se vuelve a leer y %n% está al día. Textos sin tildes: cmd lee el .cmd con la página OEM.
// La espera es con ping: «timeout» sale enseguida cuando la entrada no es una consola (la app lanza el script sin ella).
const SCRIPT_WIN = `@echo off
rem datos: BRAIN_PID BRAIN_NEW BRAIN_DEST BRAIN_STAGE BRAIN_RELANZAR BRAIN_LOG (variables de entorno)
setlocal DisableDelayedExpansion
set "PID=%BRAIN_PID%"
set "NEW=%BRAIN_NEW%"
set "DEST=%BRAIN_DEST%"
set "STAGE=%BRAIN_STAGE%"
set "RELANZAR=%BRAIN_RELANZAR%"
set "LOG=%BRAIN_LOG%"
set /a n=0
:espera
tasklist /FI "PID eq %PID%" 2>nul | find "%PID%" >nul
if errorlevel 1 goto cerrada
set /a n+=1
if %n% GEQ 120 goto nocierra
ping -n 2 127.0.0.1 >nul
goto espera
:nocierra
if defined LOG echo la app no se cerro: no se instala>> "%LOG%"
exit /b 1
:cerrada
rem los procesos auxiliares (GPU, ventanas) tardan un poco mas en soltar la carpeta
ping -n 3 127.0.0.1 >nul
set "BACKUP=%DEST%.anterior"
if exist "%BACKUP%" rmdir /s /q "%BACKUP%"
set /a m=0
:aparta
move "%DEST%" "%BACKUP%" >nul 2>&1
if not errorlevel 1 goto copia
set /a m+=1
if %m% GEQ 10 goto noaparta
ping -n 2 127.0.0.1 >nul
goto aparta
:noaparta
if defined LOG echo no se pudo apartar la version anterior (carpeta en uso)>> "%LOG%"
goto relanza
:copia
robocopy "%NEW%" "%DEST%" /E /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 goto restaura
if not exist "%DEST%\\Brain.exe" goto restaura
rmdir /s /q "%BACKUP%"
rem la carpeta temporal (con este mismo script) no se borra aqui: cmd lee el .cmd linea a linea; la app la limpia al arrancar (limpiaRestos)
if defined LOG echo version nueva instalada>> "%LOG%"
goto relanza
:restaura
rmdir /s /q "%DEST%" 2>nul
move "%BACKUP%" "%DEST%" >nul
if defined LOG echo fallo al copiar: restaurada la version anterior>> "%LOG%"
:relanza
if "%RELANZAR%"=="1" start "" "%DEST%\\Brain.exe"
exit /b 0
`;
const scriptDe = (plat) => (plat === 'darwin' ? { nombre: 'instalar.sh', texto: SCRIPT_MAC } : plat === 'win32' ? { nombre: 'instalar.cmd', texto: SCRIPT_WIN } : { nombre: 'instalar.sh', texto: SCRIPT_LINUX });
// ¿Se puede escribir en la carpeta? Se crea y se borra un fichero de verdad: en Windows accessSync(W_OK) solo mira el atributo
// de solo lectura y daba «sí» en Program Files
function puedeEscribir(dir) {
  const f = path.join(dir, '.brain-permiso-' + crypto.randomBytes(4).toString('hex'));
  try { fs.writeFileSync(f, '', { flag: 'wx' }); } catch { return false; }
  try { fs.unlinkSync(f); } catch {}
  return true;
}
// Entradas del destino que no están en el nivel superior de la app nueva (en Windows sin distinguir mayúsculas)
function entradasAjenas(plat, dest, nueva) {
  const k = (n) => (plat === 'win32' ? n.toLowerCase() : n), propias = new Set(fs.readdirSync(nueva).map(k));
  return fs.readdirSync(dest).filter(n => !propias.has(k(n)));
}
// zip: ruta del .zip descargado; esperada: versión que debe traer ('1.0.15'); exe: process.execPath. Devuelve { ok, stage, nueva, dest, script } o { ok:false, msg }
async function preparar({ plat, arch, zip, esperada, exe, empaquetada, temp, log }) {
  const anota = typeof log === 'function' ? (m) => { try { log(m); } catch {} } : () => {};
  if (!empaquetada) return { ok: false, msg: 'Solo se puede instalar en la aplicación instalada (no en «npm start»).' };
  if (!zipDeSistema(plat, arch)) return { ok: false, msg: 'No hay versión descargable para este sistema.' };
  const nombre = path.basename(String(zip)), m = nombre.match(ZIP_RE); if (!m || m[1] !== zipDeSistema(plat, arch) || !fs.existsSync(zip)) return { ok: false, msg: 'El fichero descargado no es el de este sistema.' };
  const dest = carpetaApp(plat, exe); if (!dest || !fs.existsSync(dest)) return { ok: false, msg: 'No encuentro dónde está instalada la aplicación.' };
  if (!puedeEscribir(path.dirname(dest))) return { ok: false, msg: `No tengo permiso para escribir en ${path.dirname(dest)}. Instálala a mano o muévela a una carpeta tuya.` };
  const stage = path.join(temp || os.tmpdir(), 'brain-upd-' + crypto.randomBytes(5).toString('hex'));
  // Ningún paso puede lanzar: si algo falla se devuelve el motivo real y la limpieza de la carpeta temporal nunca lo tapa
  const fallo = (msg) => { if (!quita(stage)) anota(`no se pudo borrar ${stage}; se borrará al arrancar la app`); anota(msg); return { ok: false, msg }; };
  anota(`carpeta temporal ${stage}`);
  let ex; try { ex = await extraer(plat, zip, stage, undefined, anota); } catch (e) { return fallo('Al preparar la carpeta temporal: ' + limpiaErr(e && e.message || e)); }
  if (!ex.ok) return fallo(ex.msg);
  anota(`extraído con ${ex.con}`);
  let nueva = ''; try { nueva = localizaNueva(plat, ex.dir); } catch (e) { return fallo('Al buscar la aplicación en el .zip: ' + limpiaErr(e && e.message || e)); }
  if (!nueva) return fallo('El .zip no contiene la aplicación esperada.');
  // Windows y Linux: el destino es la carpeta del ejecutable y el script la aparta y la borra entera. Si tiene algo que no trae la app nueva
  // (p. ej. Brain.exe suelto en Descargas o en el Escritorio), no es una carpeta solo de la app: no se toca
  if (plat !== 'darwin') { let ajenas; try { ajenas = entradasAjenas(plat, dest, nueva); } catch (e) { return fallo('Al revisar la carpeta de la app: ' + limpiaErr(e && e.message || e)); } if (ajenas.length) return fallo(`La carpeta ${dest} tiene cosas que no son de la app (${ajenas.slice(0, 3).join(', ')}${ajenas.length > 3 ? '…' : ''}): no la sustituyo para no borrarlas. Instala la versión nueva a mano o pon la app en una carpeta solo para ella.`); }
  if (esperada) {
    let v = ''; try { v = await versionApp(plat, nueva); } catch (e) { return fallo('Al leer la versión del .zip: ' + limpiaErr(e && e.message || e)); }
    if (v !== String(esperada).replace(/^v/i, '')) return fallo(`La versión del .zip (${v || '?'}) no es la esperada (${esperada}).`);
    anota(`versión ${v} comprobada`);
  }
  const s = scriptDe(plat), script = path.join(stage, s.nombre);
  try { fs.writeFileSync(script, plat === 'win32' ? s.texto.replace(/\r?\n/g, '\r\n') : s.texto, { mode: 0o755 }); }   // .cmd con CRLF: con LF, cmd puede no encontrar las etiquetas de goto
  catch (e) { return fallo('No se pudo escribir el script de instalación: ' + limpiaErr(e && e.message || e)); }
  return { ok: true, stage, nueva, dest, script, con: ex.con };
}
// Lanza el script en segundo plano, independiente de la app (que debe cerrarse enseguida)
// Orden exacta con la que se lanza el script (aparte para poder probarla sin Windows)
function comandoLanzar({ plat, script, nueva, dest, stage, pid, relanzar, log, abrir }, env = process.env) {
  // cwd: la carpeta temporal. Si heredara el de la app (en Windows suele ser su propia carpeta), no se podría apartar la versión anterior
  const cwd = path.dirname(script);
  if (plat === 'win32') {
    if (/["%!^&|<>]/.test(String(script))) throw new Error('Ruta temporal no válida para el script de instalación');
    // «/s /c ""ruta""»: cmd quita SOLO las comillas exteriores y queda "ruta" entera, con espacios. windowsVerbatimArguments: Node no añade comillas propias
    return { cmd: 'cmd.exe', args: ['/d', '/s', '/c', '""' + script + '""'], opts: { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true, cwd,
      env: { ...env, BRAIN_PID: String(pid), BRAIN_NEW: String(nueva), BRAIN_DEST: String(dest), BRAIN_STAGE: String(stage), BRAIN_RELANZAR: relanzar ? '1' : '0', BRAIN_LOG: String(log || '') } } };
  }
  return { cmd: '/bin/bash', args: [script, String(pid), nueva, dest, stage, relanzar ? '1' : '0', abrir || '', log || ''], opts: { detached: true, stdio: 'ignore', cwd } };
}
// Lanza el script en segundo plano, independiente de la app (que debe cerrarse enseguida)
function lanzar(d) { const c = comandoLanzar(d), p = spawn(c.cmd, c.args, c.opts); p.unref(); return p.pid; }
// Borra las carpetas brain-upd-* que dejaron instalaciones anteriores (en Windows ~400 MB cada una). Al arrancar ya no hay ninguna en uso salvo,
// como mucho, la del script que acaba de reabrir la app: por eso se respetan las de los últimos 10 minutos y las de `excepto`.
function limpiaRestos(temp, excepto = [], margenMs = 10 * 60 * 1000) {
  const dir = temp || os.tmpdir(), fuera = new Set((excepto || []).map(x => path.resolve(x)));
  try { for (const n of fs.readdirSync(dir)) { if (!/^brain-upd-[0-9a-f]{10}$/.test(n)) continue; const f = path.join(dir, n); if (fuera.has(path.resolve(f))) continue; try { if (Date.now() - fs.statSync(f).mtimeMs > margenMs) quita(f); } catch {} } } catch {}
}
module.exports = { _quita: quita, _entradasAjenas: entradasAjenas, _puedeEscribir: puedeEscribir, comandoLanzar, _leeDeAsar: leeDeAsar, _comandosExtraer: comandosExtraer, _extraer: extraer, carpetaApp, zipDeSistema, preparar, lanzar, limpiaRestos, scriptDe, ZIP_RE, _versionApp: versionApp, _localizaNueva: localizaNueva };
