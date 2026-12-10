// Envío de mensajes de Blackboard (revisión 2026-12-09): «Mensaje enviado» solo con la respuesta 2xx de la petición que crea el mensaje.
// Antes bastaba con que la ventana saliera de /messages/create, lo que también pasa si Blackboard da un error. Ventana simulada, sin red.
const Module = require('module'), fs = require('fs'), os = require('os'), path = require('path');
const CAMPUS = 'https://bb.test'; let modo = 200, sale = false;
function Ventana() {
  let u = '', oyentes = [];
  const emite = (m, p) => oyentes.forEach(f => f({}, m, p));
  const dbg = { attach() {}, detach() {}, on(_e, f) { oyentes.push(f); }, sendCommand: async () => ({}) };
  const w = { loadURL: async (x) => { u = x; }, isDestroyed: () => false, destroy() {}, on() {}, webContents: { getURL: () => u, debugger: dbg, executeJavaScript: async (code) => {
    if (/__bbc\.listo/.test(code)) return true;
    if (/__bbc\.elegir/.test(code)) return { ok: true };
    if (/__bbc\.copia|__bbc\.foco/.test(code)) return true;
    if (/__bbc\.estado/.test(code)) return { chips: ['Ana Pérez'], texto: 'Hola', copia: false, enviarActivo: true };
    if (/__bbc\.enviar/.test(code)) {
      if (sale) u = CAMPUS + '/ultra/courses/_1_1/messages';   // la página cambia de URL aunque no haya confirmación
      if (modo) setTimeout(() => { emite('Network.requestWillBeSent', { requestId: 'r1', request: { method: 'POST', url: CAMPUS + '/learn/api/v1/courses/_1_1/conversations' } }); emite('Network.responseReceived', { requestId: 'r1', response: { url: CAMPUS + '/learn/api/v1/courses/_1_1/conversations', status: modo } }); }, 100);
      return { ok: true };
    }
    return 'instalado';
  } } };
  return w;
}
const electron = { BrowserWindow: function (...a) { return Ventana(...a); }, Notification: { isSupported: () => false }, session: { fromPartition: () => ({ setPermissionRequestHandler() {}, setPermissionCheckHandler() {} }) } };
const orig = Module._load; Module._load = function (r, ...a) { if (r === 'electron') return electron; return orig.call(this, r, ...a); };
const Ms = require('../src/mensajes.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cam-mensajes-'));
Ms.init({ activo: true, campus: CAMPUS, partition: 'p', stateFile: path.join(tmp, 'm.json'), esperaEnvioMs: 1500 });
const d = { courseId: '_1_1', destinatarios: [{ id: '_9_1', nombre: 'Ana Pérez' }], texto: 'Hola', copia: false };
(async () => {
  modo = 201; let r = await Ms.enviar(d); t('2xx de la creación: enviado', r.ok && r.enviado === true);
  modo = 500; r = await Ms.enviar(d); t('error del servidor: desconocido, no «enviado»', !r.ok && r.enviado === 'desconocido' && /500/.test(r.msg));
  modo = 0; sale = true; r = await Ms.enviar(d); t('solo cambia la URL: desconocido', !r.ok && r.enviado === 'desconocido' && /Compruébalo/.test(r.msg));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('ok', ok, 'ko', ko);
})().catch(e => { console.log('FALLA excepción', e); console.log('ok', ok, 'ko', ko + 1); });
