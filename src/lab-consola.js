// ---------- Consola de las máquinas del laboratorio en pestañas (proceso principal) ----------
// Dos formas de ver una máquina sin salir de la app:
//   · SSH: una sesión `vagrant ssh <máquina>` por pestaña, cada una en su propio pty (varias a la vez).
//   · Pantalla: capturas de VirtualBox (`controlvm screenshotpng`) y teclado (`keyboardputstring` / `keyboardputscancode`).
//     VirtualBox no ofrece ratón por línea de órdenes: es una consola de texto, no un escritorio con ratón.
// Todo se ejecuta con argumentos separados (nunca por un shell) y solo para máquinas de un laboratorio de la app.
// Sin dependencias de Electron: las pruebas usan un `pty` simulado.
const path = require('path');

const NOMBRE_RE = /^[a-z][a-z0-9-]{0,29}$/, ID_RE = /^[a-z0-9][a-z0-9-]{1,59}$/;
const MAX_SESIONES = 8;

// Nombre de la máquina en VirtualBox: el mismo que escribe laboratorio.js en el Vagrantfile (p.name) y lab-imagenes.js
const nombreVM = (labId, maquina) => `brain-${labId}-${maquina}`.slice(0, 60);

// ---- SSH: programa y argumentos de la sesión (sin shell) ----
function ordenSsh(dir, vagrant, maquina) {
  if (!NOMBRE_RE.test(String(maquina || ''))) throw new Error('máquina no válida');
  if (!dir || typeof dir !== 'string') throw new Error('carpeta del laboratorio no válida');
  return { file: vagrant || 'vagrant', args: ['ssh', maquina], cwd: dir };
}

// ---- SSH con un usuario propio ----
// `vagrant ssh` siempre entra como «vagrant» (user@host pesa más que -l), así que para otro usuario se lee `vagrant ssh-config` y se llama a `ssh` directamente.
function parseSshConfig(txt) {
  const o = {}; for (const l of String(txt || '').split(/\r?\n/)) { const m = l.match(/^\s*(HostName|Port|User)\s+(\S+)\s*$/i); if (m && !(m[1].toLowerCase() in o)) o[m[1].toLowerCase()] = m[2]; }
  const port = parseInt(o.port, 10);
  if (!o.hostname || !/^[\w.:-]{1,80}$/.test(o.hostname) || !(port > 0 && port < 65536)) return null;
  return { host: o.hostname, port };
}
function ordenSshUsuario({ host, port, usuario, clavePriv, ssh }) {
  if (!/^[\w.:-]{1,80}$/.test(host || '') || !(port > 0 && port < 65536)) throw new Error('dirección SSH no válida');
  if (!/^[a-z_][a-z0-9_-]{0,30}$/.test(usuario || '')) throw new Error('usuario no válido');
  const args = ['-p', String(port), '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'LogLevel=ERROR', '-o', 'PasswordAuthentication=no'];
  if (clavePriv) args.push('-i', clavePriv, '-o', 'IdentitiesOnly=yes');
  args.push(`${usuario}@${host}`);
  return { file: ssh || 'ssh', args };
}

// Varias sesiones, cada una con su identificador. `pty` es node-pty (o un simulacro en las pruebas).
class Sesiones {
  constructor({ pty, alDato, alSalir, max = MAX_SESIONES } = {}) { this.pty = pty; this.alDato = alDato || (() => {}); this.alSalir = alSalir || (() => {}); this.max = max; this.m = new Map(); this.n = 0; }
  get cuantas() { return this.m.size; }
  abre({ file, args, cwd, env, cols, rows }) {
    if (!this.pty) throw new Error('node-pty no está disponible en esta compilación');
    if (this.m.size >= this.max) throw new Error(`Demasiadas consolas abiertas (máximo ${this.max}): cierra alguna pestaña`);
    const sid = 'c' + (++this.n);
    const p = this.pty.spawn(file, args, { name: 'xterm-256color', cols: Math.max(20, cols | 0), rows: Math.max(5, rows | 0), cwd, env });
    this.m.set(sid, p);
    p.onData(d => this.alDato(sid, d));
    p.onExit(e => { if (this.m.get(sid) === p) { this.m.delete(sid); this.alSalir(sid, e && e.exitCode); } });
    return sid;
  }
  escribe(sid, d) { const p = this.m.get(sid); if (p && typeof d === 'string' && d.length <= 65536) { p.write(d); return true; } return false; }
  redimensiona(sid, c, r) { const p = this.m.get(sid); if (p && c > 0 && r > 0 && c < 1000 && r < 500) { try { p.resize(c | 0, r | 0); return true; } catch { return false; } } return false; }
  cierra(sid) { const p = this.m.get(sid); if (!p) return false; this.m.delete(sid); try { p.kill(); } catch {} return true; }
  cierraTodas() { for (const sid of [...this.m.keys()]) this.cierra(sid); }
}

// ---- Pantalla de VirtualBox ----
const ordenCaptura = (vm, fichero) => ['controlvm', vm, 'screenshotpng', fichero];
const ordenIniciarSinVentana = (vm) => ['startvm', vm, '--type', 'headless'];

// Códigos de teclado (set 1, PC/AT). Las teclas «extendidas» llevan prefijo e0; soltar = código | 0x80.
const LETRAS = { a: 0x1e, b: 0x30, c: 0x2e, d: 0x20, e: 0x12, f: 0x21, g: 0x22, h: 0x23, i: 0x17, j: 0x24, k: 0x25, l: 0x26, m: 0x32, n: 0x31, o: 0x18, p: 0x19, q: 0x10, r: 0x13, s: 0x1f, t: 0x14, u: 0x16, v: 0x2f, w: 0x11, x: 0x2d, y: 0x15, z: 0x2c };
const ESPECIALES = {   // por `KeyboardEvent.code`
  Enter: [0x1c], NumpadEnter: [0xe0, 0x1c], Backspace: [0x0e], Tab: [0x0f], Escape: [0x01], Space: [0x39],
  ArrowUp: [0xe0, 0x48], ArrowDown: [0xe0, 0x50], ArrowLeft: [0xe0, 0x4b], ArrowRight: [0xe0, 0x4d],
  Home: [0xe0, 0x47], End: [0xe0, 0x4f], PageUp: [0xe0, 0x49], PageDown: [0xe0, 0x51], Insert: [0xe0, 0x52], Delete: [0xe0, 0x53],
  F1: [0x3b], F2: [0x3c], F3: [0x3d], F4: [0x3e], F5: [0x3f], F6: [0x40], F7: [0x41], F8: [0x42], F9: [0x43], F10: [0x44], F11: [0x57], F12: [0x58],
};
const CTRL = 0x1d, ALT = 0x38, SHIFT = 0x2a;
const hex = (n) => n.toString(16).padStart(2, '0');
const suelta = (cod) => (cod.length === 2 ? [cod[0], cod[1] | 0x80] : [cod[0] | 0x80]);
const pulsa = (...codigos) => { const down = [], up = []; for (const c of codigos) down.push(...c); for (const c of [...codigos].reverse()) up.push(...suelta(c)); return [...down, ...up]; };

// Tecla de la interfaz → órdenes de VBoxManage. ev = { key, code, ctrl, alt, shift, meta }.
// Devuelve [] si la tecla no se puede enviar (ignorada) o una lista de listas de argumentos tras `VBoxManage`.
function ordenesTecla(vm, ev) {
  if (!ev || typeof ev !== 'object') return [];
  const key = String(ev.key || ''), code = String(ev.code || '');
  if (ev.meta) return [];                               // Cmd/Win es del sistema del anfitrión
  let codigos = null;
  if (ESPECIALES[code]) codigos = [ESPECIALES[code]];
  else if (ev.ctrl || ev.alt) { const l = LETRAS[key.toLowerCase()]; if (l && key.length === 1) codigos = [[l]]; else return []; }
  if (codigos) {
    const pre = []; if (ev.ctrl) pre.push([CTRL]); if (ev.alt) pre.push([ALT]); if (ev.shift) pre.push([SHIFT]);
    const bytes = pulsa(...pre, ...codigos);
    return [['controlvm', vm, 'keyboardputscancode', ...bytes.map(hex)]];
  }
  if (key.length === 1 && key.charCodeAt(0) >= 0x20 && key.charCodeAt(0) < 0x7f) return [['controlvm', vm, 'keyboardputstring', key]];   // texto ASCII (distribución de teclado US en la máquina)
  return [];
}
// Ctrl+Alt+Supr para entrar en Windows
const ordenCtrlAltSupr = (vm) => ['controlvm', vm, 'keyboardputscancode', ...pulsa([CTRL], [ALT], [0xe0, 0x53]).map(hex)];

// Estado de una máquina de VirtualBox según `showvminfo --machinereadable`
const estadoVM = (txt) => (String(txt || '').match(/^VMState="([^"]+)"/m) || [])[1] || '';

module.exports = { parseSshConfig, ordenSshUsuario, NOMBRE_RE, ID_RE, MAX_SESIONES, nombreVM, ordenSsh, Sesiones, ordenCaptura, ordenIniciarSinVentana, ordenesTecla, ordenCtrlAltSupr, estadoVM };
