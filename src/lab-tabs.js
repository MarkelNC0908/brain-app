// ---------- Laboratorio: las máquinas como pestañas (SSH y pantalla de VirtualBox) ----------
// Una pestaña por máquina, junto a «Laboratorio». Siguen abiertas aunque cambies de pantalla de la app (las sesiones SSH no se cortan).
//   · SSH: un `vagrant ssh <máquina>` propio (xterm.js) por pestaña, no el shell del panel de abajo.
//   · Pantalla: capturas de VirtualBox cada ~1 s y teclado enviado a la máquina. Sin ratón (VirtualBox no lo permite por línea de órdenes):
//     sirve para consolas de texto, instaladores con teclado y Linux sin SSH; el escritorio de Windows con ratón sigue en la ventana de VirtualBox.
// Depende de lab-ui.js (LAB, labBtn, labPinta), app.js (el, toast, doc, view) y xterm.js.

const LABT = { tabs: [], activa: null };
const labTabsActiva = () => (LABT.activa && LABT.tabs.includes(LABT.activa) ? LABT.activa : null);
const labTabsTema = () => (typeof tTheme === 'function' ? tTheme() : { background: '#17171a', foreground: '#ececee' });
const labTabsFoco = (t) => { try { (t.tipo === 'ssh' ? t.xt : t.pantalla).focus(); } catch {} };

function labTabsBarra() {
  if (!LABT.tabs.length) return;
  const act = labTabsActiva(), bar = el('div', 'lab-tabs');
  const base = el('button', 'lab-tab' + (act ? '' : ' on'), 'Laboratorio'); base.type = 'button'; base.onclick = () => { LABT.activa = null; labPinta(); };
  bar.append(base);
  for (const t of LABT.tabs) {
    const b = el('div', 'lab-tab' + (t === act ? ' on' : '') + (t.fin ? ' fin' : '')), n = el('button', 'lab-tab-n', (t.tipo === 'ssh' ? '⌨ ' : '🖥 ') + t.titulo + (t.fin ? ' (terminada)' : '')), x = el('button', 'lab-tab-x', '✕');
    n.type = x.type = 'button'; n.title = t.tipo === 'ssh' ? `Sesión SSH en ${t.maquina}` : `Pantalla de ${t.maquina}`; n.onclick = () => labTabsAbre(t);
    x.title = 'Cerrar la pestaña'; x.onclick = (e) => { e.stopPropagation(); labTabsCierra(t); };
    b.append(n, x); bar.append(b);
  }
  doc.prepend(bar);
}
function labTabsAbre(t) {
  LABT.activa = t;
  if (view !== 'laboratorio') { if (typeof showLaboratorio === 'function') showLaboratorio(); else return; }
  labPinta();
}
// Lo llama labPinta cuando hay una pestaña activa: dibuja la barra y el contenido de esa pestaña
function labTabsMuestra() {
  const t = labTabsActiva(); if (!t) return false;
  doc.replaceChildren(); labTabsBarra(); doc.append(t.cont);
  requestAnimationFrame(() => { if (t.alMostrar) t.alMostrar(); labTabsFoco(t); });
  return true;
}
function labTabsCierra(t) {
  const i = LABT.tabs.indexOf(t); if (i < 0) return;
  LABT.tabs.splice(i, 1); t.cerrada = true;
  if (t.tipo === 'ssh') { if (t.sid && !t.fin) window.brain.labConsolaCierra(t.sid); try { t.ro && t.ro.disconnect(); t.xt.dispose(); } catch {} }
  else { clearTimeout(t.timer); }
  if (LABT.activa === t) LABT.activa = null;
  if (view === 'laboratorio') labPinta();
}

// ---- SSH ----
async function labTabsSsh(l, m) {
  const ya = LABT.tabs.find(x => x.tipo === 'ssh' && x.labId === l.id && x.maquina === m.nombre && !x.fin);
  if (ya) return labTabsAbre(ya);
  if (typeof Terminal === 'undefined' || typeof FitAddon === 'undefined') return toast('La terminal no está disponible');
  const r = await window.brain.labConsolaSsh(l.id, m.nombre, 100, 30);
  if (!r || !r.ok) return toast((r && r.msg) || 'No se pudo abrir la consola');
  const cont = el('div', 'lab-pest lab-pest-ssh'), host = el('div', 'lab-xterm'); cont.append(host);
  const xt = new Terminal({ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 13, cursorBlink: true, scrollback: 5000, theme: labTabsTema(), allowProposedApi: false });
  const fit = new FitAddon.FitAddon(); xt.loadAddon(fit);
  const t = { tipo: 'ssh', labId: l.id, maquina: m.nombre, titulo: m.nombre, cont, xt, fit, sid: r.sid, fin: false, abierta: false };
  t.alMostrar = () => {
    if (!t.abierta) { xt.open(host); t.abierta = true; t.ro = new ResizeObserver(() => { if (labTabsActiva() === t) ajusta(); }); t.ro.observe(host); }
    ajusta();
  };
  const ajusta = () => { try { fit.fit(); if (t.sid && !t.fin) window.brain.labConsolaResize(t.sid, xt.cols, xt.rows); } catch {} };
  xt.onData(d => { if (t.sid && !t.fin) window.brain.labConsolaWrite(t.sid, d); });
  LABT.tabs.push(t); labTabsAbre(t);
}
if (window.brain && window.brain.onLabConsolaDato) {
  window.brain.onLabConsolaDato((sid, d) => { const t = LABT.tabs.find(x => x.sid === sid); if (t) t.xt.write(d); });
  window.brain.onLabConsolaFin((sid, code) => {
    const t = LABT.tabs.find(x => x.sid === sid); if (!t) return; t.fin = true;
    t.xt.write(`\r\n\x1b[90m[sesión terminada${code ? ' (código ' + code + ')' : ''} — cierra la pestaña y ábrela otra vez]\x1b[0m\r\n`);
    if (view === 'laboratorio') labTabsRepintaBarra();
  });
}
// Vuelve a dibujar solo la barra (sin tocar el contenido de la pestaña)
function labTabsRepintaBarra() { const v = doc.querySelector('.lab-tabs'); if (v) v.remove(); labTabsBarra(); }

// ---- Pantalla ----
const LABT_MODIF = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'AltGraph', 'Dead', 'Unidentified']);
async function labTabsPantalla(l, m, encender) {
  let t = LABT.tabs.find(x => x.tipo === 'pantalla' && x.labId === l.id && x.maquina === m.nombre);
  if (encender) { const r = await window.brain.labPantallaInicia(l.id, m.nombre); if (!r || !r.ok) return toast((r && r.msg) || 'No se pudo encender la máquina'); if (typeof labRefrescaMaquinas === 'function') labRefrescaMaquinas(l.id); }
  if (t) return labTabsAbre(t);
  const cont = el('div', 'lab-pest lab-pest-pan'), barra = el('div', 'lab-pan-barra'), est = el('span', 'lab-st mut', 'Conectando…');
  const pantalla = el('div', 'lab-pan-pantalla'), img = el('img', 'lab-pan-img'); pantalla.tabIndex = 0; pantalla.append(img);
  const ayuda = el('p', 'dsub', 'Haz clic en la pantalla y escribe: el teclado va a la máquina (Ctrl+C, flechas y F1–F12 incluidos). No hay ratón; Cmd/Win se queda en tu equipo. Para un escritorio con ratón usa la ventana de VirtualBox.');
  t = { tipo: 'pantalla', labId: l.id, maquina: m.nombre, titulo: m.nombre, cont, pantalla, img, est, capturando: false, cola: Promise.resolve(), timer: 0, cerrada: false };
  const captura = async () => {
    if (t.capturando || t.cerrada) return; t.capturando = true;
    try {
      const r = await window.brain.labPantalla(l.id, m.nombre);
      if (r && r.ok && r.png) { img.src = r.png; est.textContent = 'En vivo'; est.className = 'lab-st ok'; }
      else if (r && !r.ok) { est.textContent = r.msg || 'Sin imagen'; est.className = 'lab-st warn'; }
    } catch { est.textContent = 'Sin imagen'; est.className = 'lab-st warn'; }
    finally { t.capturando = false; }
  };
  const ciclo = () => {
    clearTimeout(t.timer); if (t.cerrada) return;
    const visible = view === 'laboratorio' && labTabsActiva() === t && !document.hidden;
    if (visible) captura().finally(() => { if (!t.cerrada) t.timer = setTimeout(ciclo, 900); }); else t.timer = setTimeout(ciclo, 1500);
  };
  const manda = (ev) => { t.cola = t.cola.then(() => window.brain.labPantallaTecla(l.id, m.nombre, ev)).catch(() => {}).then(() => { clearTimeout(t.rapida); t.rapida = setTimeout(captura, 150); }); };
  pantalla.addEventListener('keydown', (e) => {
    if (e.metaKey || LABT_MODIF.has(e.key) || e.isComposing) return;
    e.preventDefault(); e.stopPropagation();   // que Ctrl+K/J/R de la app no se coman la tecla
    manda({ key: e.key, code: e.code, ctrl: e.ctrlKey, alt: e.altKey, shift: e.shiftKey, meta: false });
  });
  pantalla.addEventListener('keyup', (e) => { if (!e.metaKey && !LABT_MODIF.has(e.key)) e.stopPropagation(); });
  img.addEventListener('click', () => pantalla.focus());
  barra.append(est,
    labBtn('Encender sin ventana', async () => { const r = await window.brain.labPantallaInicia(l.id, m.nombre); toast(r && r.ok ? (r.yaEncendida ? 'Ya está encendida' : 'Encendiendo…') : ((r && r.msg) || 'No se pudo encender')); }, null, 'Arranca la máquina sin abrir la ventana de VirtualBox'),
    labBtn('Ctrl+Alt+Supr', async () => { const r = await window.brain.labPantallaCad(l.id, m.nombre); if (!r || !r.ok) toast((r && r.msg) || 'No se pudo enviar'); }, null, 'Envía Ctrl+Alt+Supr a la máquina (inicio de sesión de Windows)'),
    labBtn('Capturar ahora', captura));
  cont.append(barra, pantalla, ayuda);
  t.alMostrar = () => { ciclo(); };
  LABT.tabs.push(t); labTabsAbre(t);
}
