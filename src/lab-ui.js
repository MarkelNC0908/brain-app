// ---------- Pantalla «Laboratorio»: máquinas virtuales con Vagrant y laboratorios por asignatura ----------
// Lista de laboratorios (catálogo de la app, los tuyos y los que tengas en el Brain con «type: laboratorio»), detalle con sus máquinas,
// botones para levantarlas, pararlas o destruirlas, la salida de vagrant en directo y los ejercicios con «Probar» (vagrant ssh -c).
// Solo escritorio: en el móvil no hay Vagrant (window.brain.labEstado no existe y el acceso no se muestra).
// El progreso de los ejercicios se guarda en este equipo por perfil (localStorage brain-lab{-perfil}).

const LAB_K = 'brain-lab';
const LAB = { usu: {}, est: null, cat: null, filtro: 'todas', abierto: null, editor: null, estados: {}, salida: {}, ocupado: {}, cargando: false, err: '' };
const labDisponible = () => !!(window.brain && window.brain.labEstado);
const labK = () => LAB_K + (typeof sufPerfil === 'function' ? sufPerfil() : '');
function labLeeProg() { try { return JSON.parse(localStorage.getItem(labK()) || '{}') || {}; } catch { return {}; } }
function labGuardaProg(p) { try { localStorage.setItem(labK(), JSON.stringify(p)); } catch {} }
const labClaveEj = (e) => { let h = 5381; const s = e.titulo + '|' + (e.comando || ''); for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); };
const labNomArea = (s) => (typeof NOMBRES !== 'undefined' && NOMBRES[s]) || (LAB.cat && LAB.cat.areas && LAB.cat.areas[s]) || s.toUpperCase();
const labColor = (s) => (typeof COLOR !== 'undefined' && COLOR[s]) || (typeof COLOR_DEF !== 'undefined' && COLOR_DEF[s]) || 'var(--acc)';
const labRam = (mb) => (mb >= 1024 ? (Math.round(mb / 102.4) / 10).toString().replace('.', ',') + ' GB' : mb + ' MB');
const LAB_EST = { running: ['Encendida', 'ok'], poweroff: ['Apagada', ''], aborted: ['Apagada (interrumpida)', 'warn'], saved: ['Suspendida', 'warn'], suspended: ['Suspendida', 'warn'], paused: ['En pausa', 'warn'], stopped: ['Apagada', ''], shutoff: ['Apagada', ''], not_created: ['Sin crear', 'mut'], unknown: ['Desconocido', 'mut'] };
const LAB_ACC = { usuario: 'Creando el usuario', up: 'Levantando', halt: 'Parando', reload: 'Reiniciando', provision: 'Aprovisionando', destroy: 'Destruyendo', suspend: 'Suspendiendo', resume: 'Reanudando', comando: 'Ejecutando un comando', subir: 'Subiendo un fichero', crear: 'Descargando y creando la máquina', iniciar: 'Iniciando', snapshot: 'Guardando, restaurando o borrando un guardado', parar: 'Parando', apagar: 'Apagando', destruir: 'Destruyendo' };
const labBtn = (txt, fn, cls, title) => { const b = el('button', cls || null, txt); b.type = 'button'; if (title) b.title = title; b.onclick = fn; return b; };

function showLaboratorio(push = true) {
  view = 'laboratorio'; current = null; if (push && hist[hp] !== '@laboratorio') { hist = hist.slice(0, hp + 1); hist.push('@laboratorio'); hp = hist.length - 1; }
  $('#crumb').textContent = 'Laboratorio'; btns(); markOn(); labPinta(); labCarga(false);
}
async function labCarga(forzar) {
  if (!labDisponible() || LAB.cargando) return; LAB.cargando = true; LAB.err = '';
  try {
    const [e, c] = await Promise.all([window.brain.labEstado(!!forzar), window.brain.labCatalogo()]);
    LAB.est = e && e.ok ? e : LAB.est; if (c && c.ok) LAB.cat = c; else LAB.err = (c && c.msg) || 'No se pudo leer el catálogo de laboratorios';
    for (const l of (LAB.cat && LAB.cat.labs) || []) if (l.ocupado && !LAB.ocupado[l.id]) LAB.ocupado[l.id] = 'en marcha';
  } catch (err) { LAB.err = String(err && err.message || err); }
  LAB.cargando = false; if (view === 'laboratorio') labPinta();
  if (LAB.abierto && view === 'laboratorio') labRefrescaMaquinas(LAB.abierto);
}
const labDe = (id) => ((LAB.cat && LAB.cat.labs) || []).find(l => l.id === id);
function labPinta() {
  if (view !== 'laboratorio') return;
  if (!labDisponible()) { doc.replaceChildren(el('h1', null, 'Laboratorio'), el('p', 'lead', 'El laboratorio de máquinas virtuales solo está en la app de escritorio.')); return; }
  if (typeof labTabsMuestra === 'function' && labTabsMuestra()) return;   // hay una pestaña de consola activa
  if (LAB.editor) labEditor();
  else { const l = LAB.abierto && labDe(LAB.abierto); if (l) labDetalle(l); else { LAB.abierto = null; labLista(); } }
  if (typeof labTabsBarra === 'function') labTabsBarra();   // barra de pestañas encima, si hay consolas abiertas
}

// ---- Estado de Vagrant y del proveedor ----
function labCabecera() {
  const e = LAB.est, box = el('div', 'lab-estado');
  if (!e) { box.append(el('span', 'dsub', LAB.cargando ? 'Buscando Vagrant y los hipervisores de este equipo…' : 'Sin comprobar')); return box; }
  const arch = e.arch === 'arm64' ? (e.plataforma === 'darwin' ? 'Mac con chip M (ARM)' : 'ARM') : 'Intel/AMD (x86_64)';
  if (!e.vagrant.ok) {
    box.classList.add('lab-falta');
    const instr = e.plataforma === 'darwin' ? 'brew install --cask hashicorp/tap/hashicorp-vagrant' : e.plataforma === 'win32' ? 'winget install Hashicorp.Vagrant' : 'sudo apt install vagrant   (o el paquete de developer.hashicorp.com/vagrant/install)';
    box.append(el('b', null, 'No encuentro Vagrant en este equipo'), el('p', null, 'Vagrant crea y arranca las máquinas a partir de un Vagrantfile. Instálalo (gratis) y vuelve a comprobar:'));
    const pre = el('pre', 'lab-cmd', instr), c = labBtn('Copiar', async () => { try { await navigator.clipboard.writeText(instr); c.textContent = '✓ Copiado'; } catch { c.textContent = 'Selecciónalo y cópialo'; } });
    const acts = el('div', 'acts2'); acts.append(labBtn('Comprobar otra vez', () => labCarga(true), 'pri'), c, labBtn('Página de descarga', () => window.brain.external('https://developer.hashicorp.com/vagrant/install')));
    box.append(pre, acts);
  } else {
    const fila = el('div', 'lab-fila');
    fila.append(el('span', 'lab-ok', `✓ Vagrant ${e.vagrant.version}`), el('span', 'dsub', arch));
    const lab = el('label', 'lab-prov'); lab.append(el('span', null, 'Proveedor:'));
    const sel = el('select'); sel.setAttribute('aria-label', 'Proveedor de las máquinas virtuales');
    const opt = (v, t) => { const o = el('option', null, t); o.value = v; return o; };
    sel.append(opt('auto', `Automático (${(e.todos.find(p => p.id === e.proveedor) || {}).nombre || e.proveedor})`));
    for (const p of e.todos) { const d = e.proveedores.find(x => x.id === p.id); sel.append(opt(p.id, p.nombre + (d ? (d.faltaPlugin ? ' · falta el plugin' : ' · instalado') : ' · no instalado'))); }
    sel.value = e.preferido || 'auto';
    sel.onchange = async () => { const r = await window.brain.labAjustes({ proveedor: sel.value }); if (r && r.ok) labCarga(false); else toast((r && r.msg) || 'No se pudo guardar'); };
    lab.append(sel); fila.append(lab, labBtn('Carpeta de laboratorios', () => window.brain.labCarpeta(''), null, e.carpeta), labBtn('↻', () => labCarga(true), null, 'Volver a comprobar Vagrant y los proveedores'));
    box.append(fila);
    const elegido = e.proveedores.find(p => p.id === e.proveedor);
    if (!e.proveedores.length) box.append(el('p', 'lab-aviso', 'No encuentro ningún hipervisor. Instala VirtualBox (gratis, virtualbox.org)' + (e.plataforma === 'darwin' && e.arch === 'arm64' ? ' 7.1 o posterior, que ya funciona en los Mac con chip M,' : '') + ' o elige otro proveedor arriba.'));
    else if (!elegido) box.append(el('p', 'lab-aviso', `${(e.todos.find(p => p.id === e.proveedor) || {}).nombre || e.proveedor} no parece instalado en este equipo.`));
    else if (elegido.faltaPlugin) box.append(el('p', 'lab-aviso', `${elegido.nombre} necesita el plugin de Vagrant: vagrant plugin install ${elegido.plugin}`));
  }
  return box;
}

// ---- Lista de laboratorios ----
function labLista() {
  doc.replaceChildren(el('h1', null, 'Laboratorio'), el('p', 'lead', 'Máquinas virtuales listas para practicar cada asignatura. Se crean con Vagrant en tu equipo, en una red privada que solo ves tú, y se guardan fuera del Brain.'), labCabecera());
  { const r = el('div', 'acts2'); r.append(labBtn('Comandos ejecutados', () => labComandos(''), null, 'Ventana con todas las órdenes que ejecuta Brain (vagrant, VBoxManage)')); doc.append(r); }
  if (LAB.err) doc.append(el('p', 'lab-aviso', LAB.err));
  const labs = (LAB.cat && LAB.cat.labs) || [];
  if (!labs.length) { doc.append(el('p', 'dsub', LAB.cargando ? 'Cargando laboratorios…' : 'No hay laboratorios.')); return; }
  const prog = labLeeProg(), areas = [...new Set(labs.map(l => l.sigla))];
  const orden = (s) => (s === 'general' ? 'zz' : s);
  const chips = el('div', 'chips'); chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Filtrar laboratorios');
  const filtros = [['todas', 'Todos'], ...areas.sort((a, b) => orden(a).localeCompare(orden(b))).map(s => [s, s === 'general' ? 'General' : (s.length <= 4 ? s.toUpperCase() : labNomArea(s))])];
  if (labs.some(l => l.origen === 'propio')) filtros.push(['propio', 'Mis laboratorios']);
  if (labs.some(l => l.origen === 'brain')) filtros.push(['brain', 'De mi Brain']);
  if (labs.some(l => l.creadas && l.creadas.length)) filtros.push(['creadas', 'Con máquinas creadas']);
  if (!filtros.some(([k]) => k === LAB.filtro)) LAB.filtro = 'todas';
  for (const [k, t] of filtros) { const c = el('button', 'chip' + (LAB.filtro === k ? ' on' : ''), t); c.type = 'button'; c.setAttribute('aria-pressed', String(LAB.filtro === k)); c.onclick = () => { LAB.filtro = k; labLista(); }; chips.append(c); }
  const nuevo = labBtn('＋ Nuevo laboratorio', () => { LAB.editor = labPlantilla(); labPinta(); }, 'chip', 'Crea un laboratorio con tus máquinas y tu script');
  const nuevoImg = labBtn('＋ Con mis ISO / OVA / ZIP', () => { LAB.editor = labPlantillaImg(); labPinta(); }, 'chip', 'Crea un laboratorio con máquinas a partir de imágenes de tu equipo (ISO, OVA, OVF o ZIP con una OVA)');
  chips.append(nuevo, nuevoImg); doc.append(chips);
  const pasa = (l) => LAB.filtro === 'todas' || l.sigla === LAB.filtro || l.origen === LAB.filtro || (LAB.filtro === 'creadas' && l.creadas && l.creadas.length);
  const por = {}; for (const l of labs.filter(pasa)) (por[l.sigla] ||= []).push(l);
  for (const s of Object.keys(por).sort((a, b) => orden(a).localeCompare(orden(b)))) {
    const sec = el('div', 'nt-sec lab-sec'); sec.style.setProperty('--c', labColor(s)); const h = el('div', 'nt-h'); h.append(el('i'), el('b', null, s === 'general' ? 'General' : labNomArea(s))); sec.append(h);
    for (const l of por[s]) {
      const fila = el('div', 'sim-b lab-b'), tx = el('div', 'sim-bt');
      const tit = el('b', null, l.titulo); if (l.origen === 'propio') tit.append(el('span', 'lab-tag', 'tuyo')); if (l.origen === 'brain') tit.append(el('span', 'lab-tag', 'Brain'));
      const hechos = (prog[l.id] || []).length, nEj = l.ejercicios.length;
      tx.append(tit, el('span', 'dsub', `${l.maquinas.length} máquina${l.maquinas.length > 1 ? 's' : ''}: ${l.maquinas.map(m => m.nombre).join(', ')}` + (l.ram ? ` · ${labRam(l.ram)} de RAM` : '') + (nEj ? ` · ${hechos} de ${nEj} ejercicios` : '')));
      if (l.descripcion) tx.append(el('span', 'lab-desc', l.descripcion));
      if (l.creadas && l.creadas.length) tx.append(el('span', 'lab-ok', `● ${l.creadas.length} máquina${l.creadas.length > 1 ? 's' : ''} creada${l.creadas.length > 1 ? 's' : ''}`));
      if (LAB.ocupado[l.id]) tx.append(el('span', 'lab-run', `⟳ ${LAB_ACC[LAB.ocupado[l.id]] || 'Operación en marcha'}…`));
      if (l.compat && !l.compat.ok) tx.append(el('span', 'lab-aviso-p', '⚠ ' + l.compat.motivos[0]));
      const ac = el('div', 'acts2'); ac.append(labBtn('Abrir', () => labAbre(l.id), 'pri')); fila.append(tx, ac); sec.append(fila);
    }
    doc.append(sec);
  }
  if (!Object.keys(por).length) doc.append(el('p', 'dsub', 'Ningún laboratorio con ese filtro.'));
  const pie = el('p', 'dsub lab-pie'); pie.textContent = 'También puedes guardar laboratorios en tu Brain: una nota con «type: laboratorio» en recursos/ o laboratorios/ de una asignatura, con su Vagrantfile en un bloque ```ruby y un apartado «## » por ejercicio (con su comando en un bloque ```bash y «máquina: nombre»).'; doc.append(pie);
}
async function labCargaUsuarios(id) { if (!window.brain.labUsuarioLee) return; const r = await window.brain.labUsuarioLee(id); if (r && r.ok) { LAB.usu[id] = r.usuarios || {}; if (view === 'laboratorio' && LAB.abierto === id && typeof labPintaMaquinas === 'function') { const l = labDe(id); if (l && !labTabsActiva()) labPintaMaquinas(l); } } }
function labAbre(id) { LAB.abierto = id; LAB.editor = null; labPinta(); labRefrescaMaquinas(id); labCargaUsuarios(id); if (!LAB.salida[id]) window.brain.labRegistro(id).then(r => { if (r && r.ok && r.texto && !LAB.salida[id]) { LAB.salida[id] = r.texto; labPintaSalida(id); } if (r && r.ocupado && !LAB.ocupado[id]) { LAB.ocupado[id] = 'en marcha'; labPinta(); } }); }

// ---- Detalle de un laboratorio ----
async function labRefrescaMaquinas(id) {
  const r = await window.brain.labMaquinas(id); if (!r) return;
  if (r.estados) LAB.estados[id] = r.estados; if (r.descargados) (LAB.descargados ||= {})[id] = r.descargados; LAB.estadosMsg = r.ok ? '' : (r.msg || '');
  if (view === 'laboratorio' && LAB.abierto === id && !LAB.editor) labPintaMaquinas(labDe(id));
}
async function labHaz(l, accion, maquina) {
  if (LAB.ocupado[l.id]) return toast('Espera a que termine la operación en marcha o cancélala');
  const r = await window.brain.labAccion(l.id, accion, maquina || '');
  if (!r || !r.ok) { if (!(r && r.cancelado)) toast((r && r.msg) || 'No se pudo lanzar vagrant'); return; }
  LAB.ocupado[l.id] = accion; if (r.editado) toast('Se usa tu Vagrantfile editado a mano');
  labPinta();
}
async function labProbar(l, ej) {
  if (LAB.ocupado[l.id]) return toast('Espera a que termine la operación en marcha o cancélala');
  const est = (LAB.estados[l.id] || {})[ej.maquina]; if (est && est !== 'running') toast(`La máquina «${ej.maquina}» no está encendida: levántala primero`);
  const r = await window.brain.labComando(l.id, ej.maquina, ej.comando);
  if (!r || !r.ok) { toast((r && r.msg) || 'No se pudo ejecutar'); return; }
  LAB.ocupado[l.id] = 'comando'; labPinta(); const s = $('#lab-salida'); if (s) s.scrollIntoView({ block: 'nearest' });
}
async function labTerminal(l, maquina) {
  const r = await window.brain.labTerminal(l.id, maquina || ''); if (!r || !r.ok) return toast((r && r.msg) || 'No se pudo preparar la terminal');
  if (typeof toggleTerm !== 'function') return toast(r.linea);
  await toggleTerm(true); if (typeof started !== 'undefined' && started) window.brain.termWrite(r.linea + '\r'); else toast('No se pudo abrir la terminal integrada');
}
function labDetalle(l) {
  doc.replaceChildren();
  const top = el('div', 'lab-top'); top.append(labBtn('‹ Laboratorios', () => { LAB.abierto = null; labPinta(); }), el('span', 'lab-area', l.sigla === 'general' ? 'General' : labNomArea(l.sigla))); top.querySelector('.lab-area').style.setProperty('--c', labColor(l.sigla));
  doc.append(top, el('h1', null, l.titulo));
  if (l.descripcion) doc.append(el('p', 'lead', l.descripcion));
  if (l.aviso) doc.append(el('p', 'lab-aviso', l.aviso));
  if (l.compat && !l.compat.ok) { const a = el('div', 'lab-aviso'); a.append(el('b', null, 'Puede que no funcione en este equipo:')); const ul = el('ul'); for (const m of l.compat.motivos) ul.append(el('li', null, m)); a.append(ul); doc.append(a); }
  if (l.compat && l.compat.notas && l.compat.notas.length) { const n = el('div', 'dsub lab-notas'); for (const t of l.compat.notas) n.append(el('div', null, 'ℹ ' + t)); doc.append(n); }
  if (LAB.est && !LAB.est.vagrant.ok && l.tipo !== 'imagenes') doc.append(labCabecera());
  if (l.origen === 'brain') { const p = el('p', 'dsub'); p.append('Laboratorio de tu Brain: ', Object.assign(el('a', null, l.ruta), { href: '#', onclick: (ev) => { ev.preventDefault(); if (typeof go === 'function') go(l.ruta); } })); doc.append(p); }
  else if (l.apunte && typeof resolve === 'function') { const n = resolve(l.apunte); if (n) { const p = el('p', 'dsub'); p.append('Apunte relacionado: ', Object.assign(el('a', null, n.title || n.base), { href: '#', onclick: (ev) => { ev.preventDefault(); go(n.path); } })); doc.append(p); } }
  // Acciones del laboratorio entero
  const oc = LAB.ocupado[l.id], acts = el('div', 'acts2 lab-acts'), img = l.tipo === 'imagenes';
  if (!img) acts.append(labBtn('▶ Levantar todo', () => labHaz(l, 'up'), 'pri', 'vagrant up: crea las máquinas la primera vez (descarga la caja y las aprovisiona) o las enciende'),
    labBtn('■ Parar todo', () => labHaz(l, 'halt'), null, 'vagrant halt: apaga las máquinas; se conservan sus discos'),
    labBtn('↻ Reaprovisionar', () => labHaz(l, 'provision'), null, 'Vuelve a ejecutar los scripts de instalación en las máquinas encendidas'),
    labBtn('Destruir…', () => labHaz(l, 'destroy'), 'lab-peligro', 'vagrant destroy: borra las máquinas y sus discos (pide confirmación)'));
  for (const b of acts.querySelectorAll('button')) b.disabled = !!oc;
  if (oc) acts.append(labBtn('Cancelar', async () => { await window.brain.labCancelar(l.id); toast('Cancelando… (pulsa otra vez para forzar)'); }, 'lab-peligro'));
  if (acts.children.length) doc.append(acts);
  if (oc) doc.append(el('p', 'lab-run', `⟳ ${LAB_ACC[oc] || 'Operación en marcha'}… ` + (img ? 'La descarga se reanuda si se corta.' : 'La primera vez Vagrant descarga la caja (cientos de MB) y aprovisiona: puede tardar varios minutos.')));
  // Máquinas
  const mq = el('div', 'lab-maqs'); mq.id = 'lab-maqs'; doc.append(el('h2', null, 'Máquinas'), mq); labPintaMaquinas(l);
  // Salida de vagrant
  const sh = el('div', 'lab-sh'); sh.append(el('h2', null, 'Salida'), labBtn('Comandos', () => labComandos(l.id), null, 'Ventana con las órdenes que ejecuta Brain (vagrant, VBoxManage) en este laboratorio'), labBtn('Limpiar', () => { LAB.salida[l.id] = ''; labPintaSalida(l.id); }), ...(img ? [] : [labBtn('Ver Vagrantfile', () => labVerVagrantfile(l))]), labBtn('Abrir carpeta', () => window.brain.labCarpeta(l.id)), ...(img ? [] : [labBtn('Terminal en la carpeta', () => labTerminal(l, ''), null, 'Abre la terminal integrada en la carpeta del laboratorio (vagrant status)')]));
  if (l.origen === 'propio') sh.append(labBtn('Editar', () => { LAB.editor = JSON.parse(JSON.stringify({ id: l.id, tipo: l.tipo, sigla: l.sigla, titulo: l.titulo, descripcion: l.descripcion, maquinas: l.maquinas, ejercicios: l.ejercicios })); labPinta(); }));
  if (l.origen !== 'brain' && !img) sh.append(labBtn('Duplicar y editar', () => { LAB.editor = JSON.parse(JSON.stringify({ sigla: l.sigla, titulo: l.titulo + ' (mío)', descripcion: l.descripcion, maquinas: l.maquinas.map(m => ({ ...m, ip: '' })), ejercicios: l.ejercicios })); labPinta(); }, null, 'Copia este laboratorio a «Mis laboratorios» para cambiar máquinas, scripts o ejercicios'));
  const pre = el('pre', 'lab-salida'); pre.id = 'lab-salida'; pre.setAttribute('aria-live', 'polite'); pre.tabIndex = 0;
  doc.append(sh, pre); labPintaSalida(l.id);
  // Ejercicios
  if (l.ejercicios.length) {
    const prog = labLeeProg(), hechos = new Set(prog[l.id] || []), n = l.ejercicios.filter(e => hechos.has(labClaveEj(e))).length;
    const h = el('h2', null, 'Ejercicios'); h.append(el('span', 'lab-prog', ` ${n} de ${l.ejercicios.length}`)); doc.append(h);
    const ol = el('ol', 'lab-ejs');
    for (const ej of l.ejercicios) {
      const li = el('li', 'lab-ej' + (hechos.has(labClaveEj(ej)) ? ' hecho' : '')), cab = el('label', 'lab-ejh'), ck = el('input'); ck.type = 'checkbox'; ck.checked = hechos.has(labClaveEj(ej));
      ck.onchange = () => { const p = labLeeProg(), s = new Set(p[l.id] || []), k = labClaveEj(ej); ck.checked ? s.add(k) : s.delete(k); p[l.id] = [...s]; labGuardaProg(p); li.classList.toggle('hecho', ck.checked); const pg = doc.querySelector('.lab-prog'); if (pg) pg.textContent = ` ${l.ejercicios.filter(e => s.has(labClaveEj(e))).length} de ${l.ejercicios.length}`; };
      cab.append(ck, el('b', null, ej.titulo)); li.append(cab);
      if (ej.texto) li.append(el('p', null, ej.texto));
      if (ej.comando) {
        const c = el('div', 'lab-cmdbox'), pr = el('pre', 'lab-cmd', ej.comando), ac = el('div', 'acts2');
        if (ej.maquina) { const b = labBtn(`▶ Probar en ${ej.maquina}`, () => labProbar(l, ej), 'pri', `vagrant ssh ${ej.maquina} -c "…": ejecuta el comando dentro de la máquina y enseña la salida arriba`); b.disabled = !!oc; ac.append(b); }
        const cp = labBtn('Copiar', async () => { try { await navigator.clipboard.writeText(ej.comando); cp.textContent = '✓ Copiado'; } catch { cp.textContent = 'Selecciónalo y cópialo'; } }); ac.append(cp);
        c.append(pr, ac); li.append(c);
      }
      ol.append(li);
    }
    doc.append(ol);
  }
}
const labWeb = (g, h) => `${g === 443 || g === 8443 ? 'https' : 'http'}://127.0.0.1:${h}`;
async function labImg(l, accion, maquina) {
  if (LAB.ocupado[l.id]) return toast('Espera a que termine la operación en marcha o cancélala');
  const r = await window.brain.labAccion(l.id, accion, maquina);
  if (!r || !r.ok) { if (!(r && r.cancelado)) toast((r && r.msg) || 'No se pudo lanzar la operación'); return; }
  LAB.ocupado[l.id] = accion; labPinta();
}
async function labSubir(l, maquina) {
  if (LAB.ocupado[l.id]) return toast('Espera a que termine la operación en marcha o cancélala');
  const r = await window.brain.labSubir(l.id, maquina);
  if (!r || !r.ok) { if (!(r && r.cancelado)) toast((r && r.msg) || 'No se pudo subir el fichero'); return; }
  LAB.ocupado[l.id] = 'subir'; toast('Subiendo a ' + r.destino, 6000); labPinta();
}
function labPintaMaquinas(l) {
  const box = document.getElementById('lab-maqs'); if (!box || !l) return; box.replaceChildren();
  const est = LAB.estados[l.id] || {}, oc = !!LAB.ocupado[l.id], img = l.tipo === 'imagenes', desc = (LAB.descargados && LAB.descargados[l.id]) || {};
  for (const m of l.maquinas) {
    const s = est[m.nombre], [txt, cls] = LAB_EST[s] || (s ? [s, 'mut'] : ['…', 'mut']);
    const f = el('div', 'lab-maq'), info = el('div', 'lab-mi');
    const t = el('b', null, m.nombre); t.append(el('span', 'lab-st ' + cls, txt)); info.append(t);
    const det = [m.caja, m.imagen && (m.imagen.local ? 'fichero local ' + m.imagen.fichero + (desc[m.nombre] ? '' : ' (¡no se encuentra!)') + (m.arch === 'arm64' ? ' · ARM' : '') : m.imagen.tam && labRam(Math.round(m.imagen.tam / 1048576)) + ' de descarga' + (desc[m.nombre] ? ' (ya descargada)' : '')), m.ip && ('IP ' + [m.ip, ...(m.ips || [])].join(', ')), m.ram ? labRam(m.ram) + (m.cpus ? ` · ${m.cpus} CPU` : '') : '', ...(m.puertos || []).map(([g, h]) => `puerto ${g} → 127.0.0.1:${h}`), (LAB.usu[l.id] || {})[m.nombre] ? `usuario ${LAB.usu[l.id][m.nombre].nombre}${LAB.usu[l.id][m.nombre].sudo ? ' (admin)' : ''}` : ''].filter(Boolean).join(' · ');
    info.append(el('span', 'dsub', det)); f.append(info);
    const ac = el('div', 'acts2'), enc = s === 'running';
    if (img) {
      if (!s || s === 'not_created') ac.append(labBtn(m.imagen && m.imagen.local ? 'Crear máquina' : 'Descargar y crear', () => labImg(l, 'crear', m.nombre), 'pri', m.imagen && m.imagen.local ? 'Crea la máquina en VirtualBox con tu fichero (sin copiarlo)' : 'Descarga la imagen, la prepara y crea la máquina en VirtualBox'));
      else if (enc) ac.append(labBtn('Parar', () => labImg(l, 'parar', m.nombre), null, 'Pulsa el botón de apagado (ACPI)'), labBtn('Apagar de golpe', () => labImg(l, 'apagar', m.nombre), 'lab-peligro', 'Corta la corriente de la máquina'));
      else ac.append(labBtn('Abrir en pestaña', () => labTabsPantalla(l, m, true), 'pri', 'Enciende la máquina sin ventana de VirtualBox y la muestra aquí, en una pestaña'), labBtn('Iniciar', () => labImg(l, 'iniciar', m.nombre), null, 'Abre la máquina en una ventana de VirtualBox'));
      if (enc) ac.append(labBtn('Pantalla', () => labTabsPantalla(l, m, false), null, 'Ver la máquina en una pestaña (capturas en vivo y teclado)'));
      if (s && s !== 'not_created') ac.append(labBtn('Guardados', () => labGuardados(l, m.nombre), null, 'Guarda el estado de la máquina y vuelve a él cuando quieras'), labBtn('Destruir…', () => labImg(l, 'destruir', m.nombre), 'lab-peligro'));
    } else {
      ac.append(enc ? labBtn('Parar', () => labHaz(l, 'halt', m.nombre)) : labBtn('Arrancar', () => labHaz(l, s === 'saved' || s === 'suspended' ? 'resume' : 'up', m.nombre), 'pri'));
      if (m.windows) ac.append(labBtn('Escritorio remoto', () => labTerminal(l, m.nombre), null, 'vagrant rdp en la terminal integrada'));
      else ac.append(labBtn('SSH', () => labTabsSsh(l, m), enc ? 'pri' : null, 'Abre la máquina en una pestaña con su propia sesión SSH (varias a la vez)'), labBtn('Terminal de abajo', () => labTerminal(l, m.nombre), null, 'Abre vagrant ssh en la terminal integrada del panel inferior'));
      if (enc) ac.append(labBtn('Pantalla', () => labTabsPantalla(l, m, false), null, 'Ver la pantalla de la máquina en una pestaña (capturas en vivo y teclado, sin ratón)'));
      if (!m.windows) ac.append(labBtn('Usuario…', () => labUsuario(l, m), null, 'Crea un usuario propio en esta máquina (con tu clave SSH) y entra con él en lugar de «vagrant»'));
      ac.append(labBtn('Subir fichero', () => labSubir(l, m.nombre), null, 'Copia un fichero de tu equipo a la máquina (vagrant upload): enunciados, APK, instaladores, scripts'));
      if (s && s !== 'not_created') ac.append(labBtn('Guardados', () => labGuardados(l, m.nombre), null, 'Guarda el estado de la máquina y vuelve a él cuando quieras (vagrant snapshot)'), labBtn('Destruir…', () => labHaz(l, 'destroy', m.nombre), 'lab-peligro'));
    }
    for (const b of ac.querySelectorAll('button')) b.disabled = oc;
    for (const [g, h] of (m.puertos || [])) { const u = labWeb(g, h); ac.append(labBtn('Abrir ' + h, () => window.brain.external(u), null, 'Abre ' + u + ' en tu navegador (solo se ve desde este equipo)')); }
    f.append(ac); box.append(f);
  }
  const pie = el('div', 'lab-mpie'); pie.append(labBtn('Actualizar estado', () => labRefrescaMaquinas(l.id)));
  if (LAB.estadosMsg) pie.append(el('span', 'dsub', LAB.estadosMsg));
  box.append(pie);
}
// Añade texto a la consola respetando los \r de las barras de progreso (reescriben la última línea)
function labAnade(prev, txt) {
  let out = prev || '';
  const quitaLinea = () => { out = out.slice(0, -1); out = out.slice(0, out.lastIndexOf('\n') + 1); };   // tras un \r, lo siguiente sustituye la línea
  for (const trozo of String(txt).split(/(\r\n|\n|\r)/)) {
    if (trozo === '\r') { if (!out.endsWith('\u0000')) out += '\u0000'; continue; }
    if (trozo === '\n' || trozo === '\r\n') { out = out.replace(/\u0000$/, '') + '\n'; continue; }
    if (trozo) { if (out.endsWith('\u0000')) quitaLinea(); out += trozo; }
  }
  return out.length > 200000 ? out.slice(-150000) : out;
}
const labLimpiaTexto = (s) => String(s || '').replace(/\u0000/g, '');
function labPintaSalida(id) {
  const pre = document.getElementById('lab-salida'); if (!pre || LAB.abierto !== id) return;
  const abajo = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
  pre.textContent = labLimpiaTexto(LAB.salida[id]) || 'Aquí verás lo que va haciendo Vagrant.';
  if (abajo) pre.scrollTop = pre.scrollHeight;
}
async function labVerVagrantfile(l, restaurar) {
  const r = await window.brain.labVagrantfile(l.id, !!restaurar); if (!r || !r.ok) return toast((r && r.msg) || 'No se pudo preparar el Vagrantfile');
  const ov = el('div', 'ov lab-ov'), box = el('div', 'box lab-vfbox'); ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Vagrantfile');
  box.append(el('h3', null, 'Vagrantfile · ' + l.titulo));
  if (r.editado) box.append(el('p', 'lab-aviso', 'Lo has editado a mano: Brain lo respeta y no lo regenera. «Restaurar» lo devuelve al original.'));
  box.append(el('p', 'dsub', r.dir), el('pre', 'lab-vf', r.vagrantfile));
  const row = el('div', 'row'); const cerrar = () => { ov.remove(); document.removeEventListener('keydown', esc, true); }; const esc = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); cerrar(); } };
  if (r.editado) row.append(labBtn('Restaurar', async () => { cerrar(); await labVerVagrantfile(l, true); toast('Vagrantfile restaurado'); }));
  row.append(labBtn('Abrir carpeta', () => window.brain.labCarpeta(l.id)), labBtn('Cerrar', cerrar, 'pri'));
  box.append(row); ov.append(box); ov.onclick = (ev) => { if (ev.target === ov) cerrar(); }; document.addEventListener('keydown', esc, true); document.body.append(ov); row.lastChild.focus();
}

// ---- Guardados (instantáneas) de una máquina ----
const labDosc = (n) => String(n).padStart(2, '0');
function labNombreGuardado() { const d = new Date(); return `guardado-${d.getFullYear()}${labDosc(d.getMonth() + 1)}${labDosc(d.getDate())}-${labDosc(d.getHours())}${labDosc(d.getMinutes())}`; }
// Usuario propio de una máquina: nombre, rol y clave pública SSH. Sin contraseñas: la clave pública no es secreta y la privada no sale de tu equipo.
async function labUsuario(l, m) {
  const act = (LAB.usu[l.id] || {})[m.nombre] || null, d = { nombre: act ? act.nombre : '', sudo: act ? act.sudo : true, clave: act ? act.clave : '', clavePriv: act ? act.clavePriv : '' };
  const ov = el('div', 'ov lab-ov'), box = el('div', 'box lab-gbox'); ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Usuario de ' + m.nombre);
  const cerrar = () => { ov.remove(); document.removeEventListener('keydown', esc, true); }, esc = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); cerrar(); } };
  const nom = el('input'); nom.value = d.nombre; nom.maxLength = 31; nom.spellcheck = false; nom.placeholder = 'p. ej. alumno'; nom.setAttribute('aria-label', 'Nombre de usuario'); nom.autocapitalize = 'off';
  const rol = el('select'); rol.setAttribute('aria-label', 'Rol'); for (const [v, t] of [['admin', 'Administrador (sudo sin contraseña)'], ['normal', 'Usuario normal (sin sudo)']]) { const o = el('option', null, t); o.value = v; rol.append(o); } rol.value = d.sudo ? 'admin' : 'normal';
  const clave = el('textarea'); clave.value = d.clave; clave.rows = 3; clave.spellcheck = false; clave.placeholder = 'ssh-ed25519 AAAA… (el contenido de tu fichero .pub)'; clave.setAttribute('aria-label', 'Clave pública SSH');
  const priv = el('div', 'dsub', d.clavePriv ? 'Clave privada: ' + d.clavePriv : 'Sin clave privada indicada: la pestaña SSH usará las claves de tu agente SSH o de ~/.ssh.');
  const msg = el('p', 'lab-aviso'); msg.hidden = true;
  const err = (t) => { msg.textContent = t; msg.hidden = !t; };
  const usa = async (r) => { if (!r || !r.ok) { if (!(r && r.cancelado)) err((r && r.msg) || 'No se pudo leer la clave'); return; } err(''); clave.value = r.clave; d.clavePriv = r.clavePriv || ''; priv.textContent = d.clavePriv ? 'Clave privada: ' + d.clavePriv : 'No encuentro la clave privada junto a ese .pub: la pestaña SSH usará tu agente SSH o ~/.ssh.'; };
  const fila = (t, c) => { const f = el('label', 'lab-uf'); f.append(el('span', 'dsub', t), c); return f; };
  const bots = el('div', 'acts2'); bots.append(labBtn('Usar mi clave (~/.ssh)', async () => usa(await window.brain.labUsuarioMiClave()), null, 'Lee tu clave pública (id_ed25519.pub o similar) de ~/.ssh'), labBtn('Elegir fichero .pub…', async () => usa(await window.brain.labUsuarioElige())));
  box.append(el('h3', null, `Usuario · ${m.nombre}`),
    el('p', 'dsub', 'Crea un usuario propio en esta máquina, además de «vagrant». Se crea al arrancarla (y ahora, si ya está encendida) y la pestaña SSH entra con él. No se guarda ninguna contraseña: solo entra con tu clave SSH.'),
    fila('Nombre de usuario', nom), fila('Rol', rol), fila('Clave pública SSH', clave), bots, priv, msg);
  const row = el('div', 'row');
  const guarda = async () => {
    err(''); d.nombre = nom.value.trim(); d.sudo = rol.value === 'admin'; d.clave = clave.value.trim();
    const r = await window.brain.labUsuarioGuarda(l.id, m.nombre, { nombre: d.nombre, sudo: d.sudo, clave: d.clave, clavePriv: d.clavePriv });
    if (!r || !r.ok) return err((r && r.msg) || 'No se pudo guardar');
    cerrar(); await labCargaUsuarios(l.id); labPinta();
    if ((LAB.estados[l.id] || {})[m.nombre] === 'running') { toast(`Creando el usuario «${d.nombre}»…`, 4000); labHaz(l, 'usuario', m.nombre); } else toast(`Usuario «${d.nombre}» guardado: se creará al arrancar la máquina`, 5000);
  };
  const quita = async () => { const r = await window.brain.labUsuarioGuarda(l.id, m.nombre, null); if (!r || !r.ok) return err((r && r.msg) || 'No se pudo quitar'); cerrar(); await labCargaUsuarios(l.id); labPinta(); toast('Usuario quitado de la configuración (la máquina conserva el que ya creó; destrúyela y vuelve a crearla para borrarlo)', 7000); };
  row.append(labBtn('Guardar', guarda, 'pri')); if (act) row.append(labBtn('Quitar usuario', quita, 'lab-peligro')); row.append(labBtn('Cancelar', cerrar)); box.append(row);
  ov.append(box); ov.onclick = (ev) => { if (ev.target === ov) cerrar(); }; document.addEventListener('keydown', esc, true); document.body.append(ov); nom.focus();
}
async function labGuardados(l, maquina) {
  const ov = el('div', 'ov lab-ov'), box = el('div', 'box lab-gbox'); ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-label', 'Guardados de ' + maquina);
  const cerrar = () => { ov.remove(); document.removeEventListener('keydown', esc, true); }, esc = (ev) => { if (ev.key === 'Escape') { ev.stopPropagation(); cerrar(); } };
  box.append(el('h3', null, `Guardados · ${maquina}`), el('p', 'dsub', 'Un guardado conserva el estado de la máquina en este momento. Restaurarlo la devuelve a ese punto y descarta lo hecho después: úsalo antes de probar algo arriesgado (un ataque, un bastionado, un script del profesor).'));
  const nuevo = el('div', 'row lab-gnuevo'), inp = el('input'); inp.value = labNombreGuardado(); inp.maxLength = 40; inp.setAttribute('aria-label', 'Nombre del guardado'); inp.spellcheck = false;
  const lanza = async (op, nombre) => {
    const r = await window.brain.labSnapshot(l.id, op, maquina, nombre);
    if (!r || !r.ok) { if (!(r && r.cancelado)) toast((r && r.msg) || 'No se pudo completar la operación', 6000); return; }
    cerrar(); LAB.ocupado[l.id] = 'snapshot'; labPinta(); toast(op === 'save' ? `Guardando «${nombre}»…` : op === 'restore' ? `Restaurando «${nombre}»…` : `Borrando «${nombre}»…`, 4000);
  };
  nuevo.append(inp, labBtn('Guardar estado actual', () => lanza('save', inp.value.trim()), 'pri')); box.append(nuevo);
  const lista = el('div', 'lab-glista'); lista.append(el('p', 'dsub', 'Leyendo los guardados…')); box.append(lista);
  const row = el('div', 'row'); row.append(labBtn('Cerrar', cerrar, 'pri')); box.append(row);
  ov.append(box); ov.onclick = (ev) => { if (ev.target === ov) cerrar(); }; document.addEventListener('keydown', esc, true); document.body.append(ov); inp.focus(); inp.select();
  const r = await window.brain.labSnapshots(l.id, maquina); lista.replaceChildren();
  if (!r || !r.ok) return void lista.append(el('p', 'lab-aviso', (r && r.msg) || 'No se pudieron leer los guardados'));
  if (!r.lista.length) lista.append(el('p', 'dsub', r.sinCrear ? 'La máquina aún no está creada.' : 'Todavía no hay guardados de esta máquina.' + (r.msg ? ' (' + r.msg + ')' : '')));
  for (const n of r.lista) {
    const f = el('div', 'lab-g'), b = el('b', null, n), ac = el('div', 'acts2');
    ac.append(labBtn('Restaurar', () => lanza('restore', n)), labBtn('Borrar…', () => lanza('delete', n), 'lab-peligro')); f.append(b, ac); lista.append(f);
  }
}

// ---- Ventana «Comandos»: todo lo que ejecuta Brain (vagrant, VBoxManage), con su resultado y su salida, en directo ----
async function labCopia(t, ok) { try { await navigator.clipboard.writeText(t); toast(ok); } catch { toast('No se pudo copiar'); } }
function labHoraCmd(iso) { const d = new Date(iso); return isNaN(d) ? '' : `${labDosc(d.getHours())}:${labDosc(d.getMinutes())}:${labDosc(d.getSeconds())}`; }
function labDurCmd(ms) { return ms < 1000 ? ms + ' ms' : ms < 60000 ? (ms / 1000).toFixed(1) + ' s' : Math.floor(ms / 60000) + ' min ' + labDosc(Math.round((ms % 60000) / 1000)) + ' s'; }
async function labComandos(labId) {
  const viejo = document.getElementById('lab-cmdwin'); if (viejo) viejo.remove();
  const C = LAB.cmd = { lab: labId || '', todos: !labId, consultas: false, abiertos: new Set(), lista: [] };
  const w = el('section', 'lab-cmdwin'); w.id = 'lab-cmdwin'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-label', 'Comandos ejecutados');
  const cab = el('div', 'lab-cmdh'), tit = el('b', null, 'Comandos ejecutados'), bar = el('div', 'acts2');
  const chk = el('label', 'lab-chk'), ck = el('input'); ck.type = 'checkbox'; ck.onchange = () => { C.consultas = ck.checked; pinta(); }; chk.append(ck, ' Mostrar consultas de estado');
  const sel = el('label', 'lab-chk'), ck2 = el('input'); ck2.type = 'checkbox'; ck2.checked = C.todos; ck2.onchange = () => { C.todos = ck2.checked; pinta(); }; sel.append(ck2, ' Todos los laboratorios');
  if (labId) bar.append(sel);
  const cuerpo = el('div', 'lab-cmdb'); cuerpo.setAttribute('aria-live', 'polite');
  const cerrar = () => { w.remove(); LAB.cmd = null; document.removeEventListener('keydown', esc, true); }, esc = (ev) => { if (ev.key === 'Escape' && document.getElementById('lab-cmdwin') === w && !document.querySelector('.lab-ov')) { ev.stopPropagation(); cerrar(); } };
  bar.append(chk, labBtn('Copiar todo', () => { const t = visibles().map(c => `# ${labHoraCmd(c.t)}${c.fin ? ' · ' + (c.code === 0 ? 'ok' : 'código ' + c.code) : ' · en curso'}\n${c.cmd}`).join('\n\n'); labCopia(t, 'Comandos copiados'); }),
    labBtn(w.classList.contains('grande') ? 'Reducir' : 'Ampliar', (e) => { w.classList.toggle('grande'); e.currentTarget.textContent = w.classList.contains('grande') ? 'Reducir' : 'Ampliar'; }), labBtn('Cerrar', cerrar, 'pri'));
  cab.append(tit, bar); w.append(cab, cuerpo); document.body.append(w); document.addEventListener('keydown', esc, true);
  const visibles = () => C.lista.filter(c => (C.consultas || !c.consulta) && (C.todos || !C.lab || c.lab === C.lab));
  function pinta() {
    if (LAB.cmd !== C) return; const pegado = cuerpo.scrollTop + cuerpo.clientHeight >= cuerpo.scrollHeight - 30; cuerpo.replaceChildren();
    const v = visibles(); tit.textContent = `Comandos ejecutados (${v.length})`;
    if (!v.length) cuerpo.append(el('p', 'dsub', 'Todavía no se ha ejecutado nada. Aquí verás cada orden tal como se lanza (por ejemplo «cd … && vagrant up --provider virtualbox») para poder repetirla a mano en una terminal.'));
    for (const c of v) {
      const f = el('div', 'lab-hc' + (c.fin ? (c.code === 0 ? '' : c.cancelado ? ' canc' : ' mal') : ' en')), l1 = el('div', 'lab-hcl');
      const est = !c.fin ? '⟳' : c.cancelado ? '■' : c.code === 0 ? '✓' : '✗', ind = el('span', 'lab-hce', est); ind.title = !c.fin ? 'En curso' : c.cancelado ? 'Cancelado' : c.code === 0 ? 'Terminó bien' : 'Terminó con código ' + c.code;
      const code = el('code', null, c.cmd); l1.append(el('span', 'lab-hct', labHoraCmd(c.t)), ind, code); l1.tabIndex = 0; l1.setAttribute('role', 'button'); l1.setAttribute('aria-expanded', C.abiertos.has(c.n) ? 'true' : 'false');
      const alterna = () => { C.abiertos.has(c.n) ? C.abiertos.delete(c.n) : C.abiertos.add(c.n); pinta(); }; l1.onclick = alterna; l1.onkeydown = (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); alterna(); } };
      const meta = el('div', 'lab-hcm', [c.fin ? labDurCmd(c.ms) : 'en curso', c.fin && c.code !== 0 && !c.cancelado ? 'código ' + c.code : '', c.consulta ? 'consulta' : '', C.todos && c.lab ? c.lab : ''].filter(Boolean).join(' · '));
      f.append(l1, meta);
      if (C.abiertos.has(c.n)) { const d = el('div', 'lab-hcd'); d.append(labBtn('Copiar orden', () => { labCopia(c.cmd, 'Orden copiada'); }), el('pre', null, c.salida ? c.salida.replace(/\s+$/, '') : '(sin salida)')); f.append(d); }
      cuerpo.append(f);
    }
    if (pegado) cuerpo.scrollTop = cuerpo.scrollHeight;
  }
  C.pinta = pinta; pinta();
  const r = await window.brain.labHistorial(''); if (LAB.cmd !== C) return; if (r && r.ok) { const nuevos = C.lista; C.lista = r.lista; for (const n of nuevos) labUpsertCmd(C.lista, n); } pinta(); cuerpo.scrollTop = cuerpo.scrollHeight;
}
function labUpsertCmd(lista, c) { const i = lista.findIndex(x => x.n === c.n); if (i >= 0) lista[i] = c; else lista.push(c); }

// ---- Editor de laboratorios propios ----
const LAB_OSTIPOS = [['Ubuntu_64', 'Ubuntu (Intel/AMD)'], ['Debian_64', 'Debian / Kali (Intel/AMD)'], ['Windows11_64', 'Windows 11 (Intel/AMD)'], ['Windows2022_64', 'Windows Server 2022 (Intel/AMD)'], ['Linux_64', 'Otro Linux (Intel/AMD)'], ['Ubuntu_arm64', 'Ubuntu (ARM, Mac con chip M)'], ['Debian_arm64', 'Debian / Kali (ARM)'], ['Windows11_arm64', 'Windows 11 (ARM)'], ['Other_arm64', 'Otro (ARM)']];
function labPlantillaImg() { return { tipo: 'imagenes', sigla: 'general', titulo: '', descripcion: '', maquinas: [labMaqImg(1)], ejercicios: [] }; }
const labMaqImg = (n) => ({ nombre: 'maquina' + n, imagen: { local: '' }, arch: 'amd64', ostype: 'Linux_64', disco: 20, ram: 2048, cpus: 2, puertos: [] });
function labPlantilla() {
  return { sigla: 'general', titulo: '', descripcion: '', maquinas: [{ nombre: 'maquina1', box: 'ubuntu', ip: '', ram: 1024, cpus: 1, script: 'export DEBIAN_FRONTEND=noninteractive\napt-get update -y\napt-get install -y curl\n', puertos: [] }], ejercicios: [] };
}
function labIpLibre(def) {
  const usadas = new Set(); for (const l of (LAB.cat && LAB.cat.labs) || []) for (const m of l.maquinas) { if (m.ip) usadas.add(m.ip); for (const x of m.ips || []) usadas.add(x); }
  for (const m of def.maquinas) if (m.ip) usadas.add(m.ip);
  // 75-99: por debajo del DHCP que VirtualBox activa por defecto en su red solo-anfitrión (192.168.56.101-254) y por encima de las del catálogo (hasta la .74)
  for (let i = 75; i < 100; i++) { const ip = '192.168.56.' + i; if (!usadas.has(ip)) return ip; } return '';
}
// Una máquina a partir de una imagen del equipo: fichero (ISO/OVA/OVF/ZIP), arquitectura, sistema, recursos y disco (solo ISO)
function labFormImg(d, m, i, c, fila, campo, inp) {
  m.imagen = m.imagen || { local: '' };
  const nom = (p) => (p || '').split(/[\\/]/).pop();
  const ruta = el('span', 'dsub', m.imagen.local ? nom(m.imagen.local) + '  —  ' + m.imagen.local : (m.imagen.url ? 'Descarga: ' + m.imagen.url : 'Ningún fichero elegido'));
  const elige = labBtn('Elegir fichero…', async () => {
    const r = await window.brain.labElegirImagen(); if (!r || !r.ok) { if (!(r && r.cancelado)) toast((r && r.msg) || 'No se pudo leer el fichero'); return; }
    m.imagen = { local: r.ruta, sha256: m.imagen.sha256 || '' }; m.arch = r.arch; m.ostype = r.ostype; if (!m.nombre || /^maquina\d+$/.test(m.nombre)) m.nombre = r.nombre.toLowerCase().replace(/\.[^.]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^[^a-z]+/, '').slice(0, 24) || m.nombre;
    if (!/\.iso$/i.test(r.nombre)) m.disco = 0; labEditor();
  }, 'pri');
  const fl = el('div', 'lab-uf'); fl.append(el('span', 'dsub', 'Imagen'), ruta); const bb = el('div', 'acts2'); bb.append(elige); fl.append(bb);
  fila.append(campo('Nombre', inp(m.nombre, v => m.nombre = v.toLowerCase(), 'kali')));
  const sa = el('select'); for (const [v, t] of [['amd64', 'Intel/AMD (64 bits)'], ['arm64', 'ARM (Mac con chip M)']]) { const o = el('option', null, t); o.value = v; sa.append(o); } sa.value = m.arch === 'arm64' ? 'arm64' : 'amd64'; sa.onchange = () => { m.arch = sa.value; if (!(m.ostype || '').endsWith(m.arch === 'arm64' ? '_arm64' : '_64')) { m.ostype = m.arch === 'arm64' ? 'Other_arm64' : 'Linux_64'; labEditor(); } };
  const so = el('select'); for (const [v, t] of LAB_OSTIPOS) { const o = el('option', null, t); o.value = v; so.append(o); } so.value = m.ostype || 'Linux_64'; so.onchange = () => m.ostype = so.value;
  fila.append(campo('Procesador de la imagen', sa), campo('Sistema', so));
  const f2 = el('div', 'lab-frow'); f2.append(campo('RAM (MB)', inp(m.ram, v => m.ram = +v, '2048', 'number')), campo('CPU', inp(m.cpus, v => m.cpus = +v, '2', 'number')));
  if (/\.iso$/i.test((m.imagen.local || m.imagen.fichero || ''))) f2.append(campo('Disco nuevo (GB, 0 = sin disco, modo live)', inp(m.disco, v => m.disco = +v, '20', 'number')));
  c.append(fila, fl, f2);
  c.append(campo('Puertos reenviados a 127.0.0.1', inp((m.puertos || []).map(([g, h]) => `${g}:${h}`).join(', '), v => { m.puertos = v.split(/[,\s]+/).filter(Boolean).map(x => x.split(':').map(Number)).filter(x => x.length === 2); }, 'máquina:equipo, p. ej. 80:8080')));
  c.append(campo('sha256 del fichero (opcional: si no coincide no se crea la máquina)', inp(m.imagen.sha256 || '', v => m.imagen.sha256 = v.trim().toLowerCase(), '64 caracteres hexadecimales')));
  if (d.maquinas.length > 1) c.append(labBtn('Quitar esta máquina', () => { d.maquinas.splice(i, 1); labEditor(); }, 'lab-peligro'));
}
function labEditor() {
  const d = LAB.editor, img = d.tipo === 'imagenes'; doc.replaceChildren();
  const top = el('div', 'lab-top'); top.append(labBtn('‹ Cancelar', () => { LAB.editor = null; labPinta(); })); doc.append(top, el('h1', null, d.id ? 'Editar laboratorio' : img ? 'Nuevo laboratorio con tus imágenes' : 'Nuevo laboratorio'));
  doc.append(el('p', 'lead', img ? 'Elige para cada máquina un fichero de tu equipo: una ISO (instalador o live), una OVA/OVF o un ZIP con una OVA. Brain la crea en VirtualBox sin copiar el fichero ni subirlo a ningún sitio. Solo vale una imagen de la misma arquitectura que tu equipo.' : 'Elige las máquinas (caja, IP en la red privada, memoria) y el script de instalación de cada una. Se guarda solo en este equipo y genera su Vagrantfile.'));
  if (!img) for (const m of d.maquinas) if (!m.ip) m.ip = labIpLibre(d);
  const campo = (etq, inp) => { const l = el('label', 'lab-campo'); l.append(el('span', null, etq), inp); return l; };
  const inp = (v, on, ph, tipo) => { const i = el('input'); i.type = tipo || 'text'; i.value = v == null ? '' : v; if (ph) i.placeholder = ph; i.oninput = () => on(i.value); return i; };
  const f = el('div', 'lab-form');
  f.append(campo('Título', inp(d.titulo, v => d.titulo = v, 'p. ej. Práctica 3 de BRS')));
  const sel = el('select'); const areas = [...new Set(['general', ...((LAB.cat && LAB.cat.labs) || []).map(l => l.sigla), ...(typeof NOMBRES !== 'undefined' ? Object.keys(NOMBRES) : [])])];
  for (const s of areas) { const o = el('option', null, s === 'general' ? 'General' : labNomArea(s)); o.value = s; sel.append(o); } sel.value = d.sigla || 'general'; sel.onchange = () => d.sigla = sel.value;
  f.append(campo('Asignatura', sel));
  const ta = el('textarea'); ta.rows = 2; ta.value = d.descripcion || ''; ta.oninput = () => d.descripcion = ta.value; f.append(campo('Descripción', ta));
  doc.append(f);
  doc.append(el('h2', null, 'Máquinas'));
  const cajas = { ubuntu: 'Ubuntu 24.04', ubuntu22: 'Ubuntu 22.04', debian: 'Debian 12', kali: 'Kali Linux (solo Intel/AMD)', winserver: 'Windows Server 2022 (solo Intel/AMD)', metasploitable3: 'Metasploitable 3 (VirtualBox, Intel/AMD)' };
  d.maquinas.forEach((m, i) => {
    const c = el('div', 'lab-mform');
    const fila = el('div', 'lab-frow');
    if (img) { labFormImg(d, m, i, c, fila, campo, inp); doc.append(c); return; }
    fila.append(campo('Nombre', inp(m.nombre, v => m.nombre = v.toLowerCase(), 'atacante')));
    const sb = el('select'); for (const [k, t] of Object.entries(cajas)) { const o = el('option', null, t); o.value = k; sb.append(o); } const ot = el('option', null, 'Otra caja de Vagrant Cloud…'); ot.value = '__otra'; sb.append(ot);
    const libre = inp(cajas[m.box] ? '' : m.box, v => m.box = v.trim(), 'usuario/caja, p. ej. generic/alpine319'); libre.hidden = !!cajas[m.box];
    sb.value = cajas[m.box] ? m.box : '__otra'; sb.onchange = () => { if (sb.value === '__otra') { libre.hidden = false; m.box = libre.value.trim(); libre.focus(); } else { libre.hidden = true; m.box = sb.value; } };
    const cb = campo('Caja', sb); cb.append(libre); fila.append(cb);
    fila.append(campo('IP privada', inp(m.ip, v => m.ip = v.trim(), '192.168.56.100')), campo('RAM (MB)', inp(m.ram, v => m.ram = +v, '1024', 'number')), campo('CPU', inp(m.cpus, v => m.cpus = +v, '1', 'number')));
    c.append(fila);
    const pt = inp((m.puertos || []).map(([g, h]) => `${g}:${h}`).join(', '), v => { m.puertos = v.split(/[,\s]+/).filter(Boolean).map(x => x.split(':').map(Number)).filter(x => x.length === 2); }, 'máquina:equipo, p. ej. 80:8080');
    c.append(campo('Puertos reenviados a 127.0.0.1', pt));
    const sc = el('textarea', 'lab-script'); sc.rows = 6; sc.spellcheck = false; sc.value = m.script || ''; sc.oninput = () => m.script = sc.value;
    c.append(campo('Script de instalación (bash, como root, la primera vez que arranca)', sc));
    if (d.maquinas.length > 1) c.append(labBtn('Quitar esta máquina', () => { d.maquinas.splice(i, 1); labEditor(); }, 'lab-peligro'));
    doc.append(c);
  });
  if (d.maquinas.length < 8 && img) doc.append(labBtn('＋ Añadir máquina', () => { d.maquinas.push(labMaqImg(d.maquinas.length + 1)); labEditor(); }, 'chip'));
  else if (d.maquinas.length < 8) doc.append(labBtn('＋ Añadir máquina', () => { d.maquinas.push({ nombre: 'maquina' + (d.maquinas.length + 1), box: 'ubuntu', ip: labIpLibre(d), ram: 1024, cpus: 1, script: '', puertos: [] }); labEditor(); }, 'chip'));
  doc.append(el('h2', null, 'Ejercicios'));
  d.ejercicios.forEach((ej, i) => {
    const c = el('div', 'lab-mform'), fila = el('div', 'lab-frow');
    fila.append(campo('Título', inp(ej.titulo, v => ej.titulo = v)));
    const sm = el('select'); const o0 = el('option', null, '(solo texto)'); o0.value = ''; sm.append(o0); for (const m of d.maquinas) { const o = el('option', null, m.nombre); o.value = m.nombre; sm.append(o); } sm.value = ej.maquina || ''; sm.onchange = () => ej.maquina = sm.value;
    fila.append(campo('Máquina', sm)); c.append(fila);
    const tx = el('textarea'); tx.rows = 2; tx.value = ej.texto || ''; tx.oninput = () => ej.texto = tx.value; c.append(campo('Explicación', tx));
    const cm = el('textarea', 'lab-script'); cm.rows = 2; cm.spellcheck = false; cm.value = ej.comando || ''; cm.oninput = () => ej.comando = cm.value; c.append(campo('Comando para «Probar» (opcional)', cm));
    c.append(labBtn('Quitar ejercicio', () => { d.ejercicios.splice(i, 1); labEditor(); }, 'lab-peligro'));
    doc.append(c);
  });
  doc.append(labBtn('＋ Añadir ejercicio', () => { d.ejercicios.push({ titulo: '', texto: '', maquina: d.maquinas[0] ? d.maquinas[0].nombre : '', comando: '' }); labEditor(); }, 'chip'));
  const msg = el('p', 'lab-aviso'); msg.hidden = true;
  const acts = el('div', 'acts2 lab-acts');
  acts.append(labBtn('Guardar', async () => {
    const r = await window.brain.labGuardarPropio({ ...d, ejercicios: d.ejercicios.filter(e => (e.titulo || '').trim()) });
    if (!r || !r.ok) { msg.hidden = false; msg.textContent = (r && r.msg) || 'No se pudo guardar'; msg.scrollIntoView({ block: 'nearest' }); return; }
    LAB.editor = null; LAB.abierto = r.id; toast('Laboratorio guardado'); await labCarga(false);
  }, 'pri'), labBtn('Cancelar', () => { LAB.editor = null; labPinta(); }));
  if (d.id) acts.append(labBtn('Borrar laboratorio…', async () => { const r = await window.brain.labBorrarPropio(d.id); if (r && r.ok) { LAB.editor = null; LAB.abierto = null; toast('Laboratorio borrado'); labCarga(false); } else if (!(r && r.cancelado)) { msg.hidden = false; msg.textContent = (r && r.msg) || 'No se pudo borrar'; } }, 'lab-peligro'));
  doc.append(msg, acts);
}

// ---- Eventos del proceso principal ----
if (labDisponible()) {
  window.brain.onLabCmd && window.brain.onLabCmd((c) => { const C = LAB.cmd; if (!C) return; labUpsertCmd(C.lista, c); if (!C.tmr) C.tmr = setTimeout(() => { C.tmr = 0; if (LAB.cmd === C) C.pinta(); }, 150); });
  window.brain.onLabSalida && window.brain.onLabSalida((id, txt) => { LAB.salida[id] = labAnade(LAB.salida[id], txt); if (view === 'laboratorio') labPintaSalida(id); });
  window.brain.onLabFin && window.brain.onLabFin((id, accion, r) => {
    delete LAB.ocupado[id];
    if (r && !r.ok && !r.cancelado && view !== 'laboratorio') toast(`Laboratorio: «${accion}» falló (código ${r.code}). Mira la salida en Laboratorio.`, 7000);
    if (view === 'laboratorio') { if (LAB.abierto === id && !LAB.editor) { labPinta(); labRefrescaMaquinas(id); } else if (!LAB.abierto && !LAB.editor) labCarga(false); }
    if (accion !== 'comando' && accion !== 'status' && LAB.cat) window.brain.labCatalogo().then(c => { if (c && c.ok) { LAB.cat = c; if (view === 'laboratorio' && !LAB.abierto && !LAB.editor) labLista(); } });
  });
}
