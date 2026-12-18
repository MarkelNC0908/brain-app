// ---------- Laboratorio: máquinas virtuales con Vagrant (proceso principal) ----------
// La app no trae máquinas ni hipervisor: usa el Vagrant y el proveedor (VirtualBox, Parallels, VMware, libvirt o Hyper-V) que haya en el equipo.
// Cada laboratorio vive en su carpeta dentro de los datos de la app (userData/laboratorios/<id>), fuera del Brain, de iCloud y de Git:
// los discos de las máquinas ocupan gigas y no deben sincronizarse. Allí se escribe su Vagrantfile; si lo editas a mano, la app lo respeta.
// Este módulo no depende de Electron: las pruebas lo usan con un `spawn` simulado.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { BOXES, LABS, AREAS } = require('./lab-catalogo');

const PROVEEDORES = {
  virtualbox: { nombre: 'VirtualBox', bin: { darwin: ['VBoxManage'], linux: ['VBoxManage'], win32: ['VBoxManage.exe'] }, extra: { win32: ['C:\\Program Files\\Oracle\\VirtualBox\\VBoxManage.exe'], darwin: ['/Applications/VirtualBox.app/Contents/MacOS/VBoxManage'] } },
  parallels: { nombre: 'Parallels Desktop', bin: { darwin: ['prlctl'] }, plugin: 'vagrant-parallels' },
  vmware_desktop: { nombre: 'VMware Fusion / Workstation', bin: { darwin: ['vmrun'], linux: ['vmrun'], win32: ['vmrun.exe'] }, extra: { darwin: ['/Applications/VMware Fusion.app/Contents/Library/vmrun'], win32: ['C:\\Program Files (x86)\\VMware\\VMware Workstation\\vmrun.exe', 'C:\\Program Files\\VMware\\VMware Workstation\\vmrun.exe'] }, plugin: 'vagrant-vmware-desktop' },
  utm: { nombre: 'UTM', bin: { darwin: ['utmctl'] }, extra: { darwin: ['/Applications/UTM.app/Contents/MacOS/utmctl'] }, plugin: 'vagrant_utm' },
  libvirt: { nombre: 'libvirt / KVM', bin: { linux: ['virsh'] }, plugin: 'vagrant-libvirt' },
  hyperv: { nombre: 'Hyper-V', bin: { win32: ['vmms.exe'] }, extra: { win32: ['C:\\Windows\\System32\\vmms.exe'] } },
};
// Orden de preferencia cuando el proveedor está en «automático»: el gratuito y más probado primero
const PREFERENCIA = { darwin: ['virtualbox', 'parallels', 'vmware_desktop', 'utm'], win32: ['virtualbox', 'hyperv', 'vmware_desktop'], linux: ['virtualbox', 'libvirt', 'vmware_desktop'] };
const archDe = (a = process.arch) => (a === 'arm64' ? 'arm64' : 'amd64');

// Rutas en las que se busca un ejecutable: el PATH más las carpetas de Homebrew (una app abierta desde el Finder no ve el PATH de la terminal)
function rutasBusqueda(plat = process.platform, env = process.env) {
  const sep = plat === 'win32' ? ';' : ':', p = String(env.PATH || env.Path || '').split(sep).filter(Boolean);
  if (plat === 'darwin') p.push('/opt/homebrew/bin', '/usr/local/bin', '/usr/bin');
  else if (plat === 'linux') p.push('/usr/local/bin', '/usr/bin', '/snap/bin');
  return [...new Set(p)];
}
const existeFich = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
function busca(nombres, plat, env, existe = existeFich, extra = []) {
  const j = plat === 'win32' ? path.win32.join : path.posix.join;
  for (const d of rutasBusqueda(plat, env)) for (const n of nombres) { const f = j(d, n); if (existe(f)) return f; }
  for (const f of extra) if (existe(f)) return f;
  return null;
}
// Ejecutable de Vagrant: PATH, Homebrew o la instalación habitual de Windows
function buscaVagrant({ plat = process.platform, env = process.env, existe = existeFich } = {}) {
  const pf = env.ProgramFiles || 'C:\\Program Files';
  return busca(plat === 'win32' ? ['vagrant.exe'] : ['vagrant'], plat, env, existe, plat === 'win32' ? [path.win32.join(pf, 'Vagrant', 'bin', 'vagrant.exe'), 'C:\\HashiCorp\\Vagrant\\bin\\vagrant.exe'] : ['/opt/vagrant/bin/vagrant']);
}
// Proveedores con su programa instalado. `plugins`: lista de `vagrant plugin list` (Parallels, VMware y libvirt los necesitan)
function detectaProveedores({ plat = process.platform, env = process.env, existe = existeFich, plugins = null } = {}) {
  const out = [];
  for (const [id, p] of Object.entries(PROVEEDORES)) {
    const bin = (p.bin[plat] || []); if (!bin.length) continue;
    const ruta = busca(bin, plat, env, existe, (p.extra && p.extra[plat]) || []); if (!ruta) continue;
    const faltaPlugin = !!(p.plugin && Array.isArray(plugins) && !plugins.includes(p.plugin));
    out.push({ id, nombre: p.nombre, ruta, plugin: p.plugin || '', faltaPlugin });
  }
  return out;
}
function eligeProveedor(pref, disponibles, plat = process.platform) {
  if (pref && pref !== 'auto' && PROVEEDORES[pref]) return pref;
  const ok = disponibles.filter(d => !d.faltaPlugin).map(d => d.id);
  for (const id of PREFERENCIA[plat] || []) if (ok.includes(id)) return id;
  return disponibles[0] ? disponibles[0].id : (plat === 'win32' ? 'hyperv' : 'virtualbox');
}
const pluginsDe = (txt) => String(txt || '').split(/\r?\n/).map(l => (l.match(/^([\w.-]+)\s*\(/) || [])[1]).filter(Boolean);

// ---- Definiciones y validación ----
// Todo lo que acaba dentro del Vagrantfile (código Ruby) se valida: nombres, cajas, IP y números. El script va en un heredoc sin interpolar.
const NOMBRE_RE = /^[a-z][a-z0-9-]{0,29}$/, ID_RE = /^[a-z0-9][a-z0-9-]{1,59}$/, BOX_RE = /^[\w.-]{1,60}\/[\w.-]{1,80}$/;
const ipOk = (ip) => /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(ip || '') && ip.split('.').every(n => +n <= 255) && !/\.(0|1|255)$/.test(ip);
const entero = (v, min, max, def) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
const MAX_SCRIPT = 64 * 1024;

function limpiaPuertos(lista, nombre) {
  const puertos = [];
  for (const p of Array.isArray(lista) ? lista : []) {
    const g = parseInt(Array.isArray(p) ? p[0] : p && p.guest, 10), h = parseInt(Array.isArray(p) ? p[1] : p && p.host, 10);
    if (!(g >= 1 && g <= 65535) || !(h >= 1024 && h <= 65535)) return [`${nombre}: puerto no válido (el del equipo debe ser 1024-65535)`];
    puertos.push([g, h]);
  }
  return [null, puertos];
}
// Comprueba una máquina y devuelve [error] o [null, máquina limpia]
function limpiaScript(s, nombre) {
  const script = typeof s === 'string' ? s.replace(/\r\n?/g, '\n') : '';
  return script.length > MAX_SCRIPT ? [`${nombre}: un script de aprovisionamiento pasa de 64 KB`] : [null, script];
}
function limpiaMaquina(m, i = 0) {
  if (!m || typeof m !== 'object') return [`máquina ${i + 1}: vacía`];
  const nombre = String(m.nombre || '').trim().toLowerCase();
  if (!NOMBRE_RE.test(nombre)) return [`máquina ${i + 1}: el nombre «${String(m.nombre || '').slice(0, 40)}» solo puede llevar minúsculas, números y guiones (empieza por letra, máx. 30)`];
  const box = String(m.box || '').trim();
  if (!BOXES[box] && !BOX_RE.test(box)) return [`${nombre}: la caja «${box.slice(0, 60)}» debe ser un alias (${Object.keys(BOXES).join(', ')}) o «usuario/caja» de Vagrant Cloud`];
  const ip = String(m.ip || '').trim(); if (ip && !ipOk(ip)) return [`${nombre}: IP «${ip.slice(0, 40)}» no válida`];
  const ips = (Array.isArray(m.ips) ? m.ips : []).map(x => String(x).trim()).filter(Boolean); const mala = ips.find(x => !ipOk(x)); if (mala) return [`${nombre}: IP «${mala.slice(0, 40)}» no válida`];
  const [ep, puertos] = limpiaPuertos(m.puertos, nombre); if (ep) return [ep];
  const [e1, script] = limpiaScript(m.script, nombre); if (e1) return [e1];
  // Pasos extra: scripts que van después del principal; `reiniciar` reinicia la máquina al acabar ese paso (p. ej. tras crear un dominio)
  const pasos = [];
  for (const p of (Array.isArray(m.pasos) ? m.pasos : []).slice(0, 6)) { const [e2, s2] = limpiaScript(p && p.script, nombre); if (e2) return [e2]; if (s2.trim()) pasos.push({ script: s2, reiniciar: !!(p && p.reiniciar) }); }
  const B = BOXES[box];
  return [null, { nombre, box, ip, ips, puertos, ram: entero(m.ram, 256, 32768, 1024), cpus: entero(m.cpus, 1, 16, 1), script, pasos, gui: !!m.gui, windows: !!(m.windows || (B && B.windows)) }];
}
// ---- Usuario propio en una máquina (además de «vagrant») ----
// Se guarda aparte (usuarios.json) por laboratorio y máquina, así vale también para los laboratorios del catálogo sin duplicarlos.
// Solo con clave pública SSH: nunca se escribe una contraseña en el Vagrantfile (queda en claro en tu equipo y en la máquina).
const USUARIO_RE = /^[a-z_][a-z0-9_-]{0,30}$/, CLAVE_RE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)|sk-ssh-ed25519@openssh\.com) [A-Za-z0-9+\/=]{20,1500}( [\w@.+-]{1,64})?$/;
const RESERVADOS = new Set(['root', 'daemon', 'bin', 'sys', 'nobody', 'sshd', 'www-data', 'mysql', 'postgres']);
function limpiaUsuario(u) {
  if (!u || typeof u !== 'object') return ['usuario vacío'];
  const nombre = String(u.nombre || '').trim();
  if (!USUARIO_RE.test(nombre)) return [`el usuario «${nombre.slice(0, 40)}» solo puede llevar minúsculas, números, guion y guion bajo (empieza por letra o «_», máx. 31)`];
  if (RESERVADOS.has(nombre)) return [`«${nombre}» es un usuario del sistema: elige otro nombre`];
  const clave = String(u.clave || '').trim().replace(/\s+/g, ' ');
  if (/PRIVATE KEY/.test(clave)) return ['Eso es una clave PRIVADA: pega la clave pública (el fichero .pub)'];
  if (!CLAVE_RE.test(clave)) return ['La clave pública SSH no es válida: debe empezar por ssh-ed25519, ssh-rsa o ecdsa-sha2-… (el contenido de tu fichero .pub)'];
  let clavePriv = String(u.clavePriv || '').trim();
  if (clavePriv && (clavePriv.length > 400 || /[\0\r\n]/.test(clavePriv) || clavePriv.endsWith('.pub'))) return ['La clave privada debe ser la ruta de un fichero (sin .pub)'];
  return [null, { nombre, sudo: u.sudo !== false, clave, clavePriv }];
}
// Script (bash) que crea o actualiza el usuario. Idempotente: se ejecuta en cada arranque (`run: "always"`). Valores entre comillas simples ya validados.
function scriptUsuario(u) {
  const q = (x) => "'" + String(x).replace(/'/g, "'\\''") + "'";
  const L = ['set -e', `U=${q(u.nombre)}`, `KEY=${q(u.clave)}`,
    'id "$U" >/dev/null 2>&1 || useradd -m -s /bin/bash "$U"',
    'usermod -s /bin/bash -p "*" "$U"   # sin contraseña: solo entra con la clave SSH'];
  if (u.sudo) L.push('G=sudo; getent group sudo >/dev/null || G=wheel', 'usermod -aG "$G" "$U"', 'echo "$U ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-brain-$U"', 'chmod 440 "/etc/sudoers.d/90-brain-$U"', 'visudo -cf "/etc/sudoers.d/90-brain-$U" >/dev/null || { rm -f "/etc/sudoers.d/90-brain-$U"; echo "sudoers no válido" >&2; exit 1; }');
  else L.push('gpasswd -d "$U" sudo >/dev/null 2>&1 || true', 'gpasswd -d "$U" wheel >/dev/null 2>&1 || true', 'rm -f "/etc/sudoers.d/90-brain-$U"');
  L.push('H="$(getent passwd "$U" | cut -d: -f6)"; GR="$(id -gn "$U")"', 'install -d -m 700 -o "$U" -g "$GR" "$H/.ssh"', 'printf "%s\\n" "$KEY" > "$H/.ssh/authorized_keys"', 'chown "$U:$GR" "$H/.ssh/authorized_keys"; chmod 600 "$H/.ssh/authorized_keys"', `echo "Usuario $U listo (${u.sudo ? 'administrador' : 'usuario normal'})"`);
  return L.join('\n');
}
// Máquina de un laboratorio de imágenes: una ISO, una OVA o un ZIP con la máquina, que se descarga y se crea directamente en VirtualBox
const FICH_RE = /^[\w][\w.-]{0,120}$/, OSTYPE_RE = /^[\w]{2,40}$/;
function limpiaImagen(m, i = 0) {
  if (!m || typeof m !== 'object') return [`máquina ${i + 1}: vacía`];
  const nombre = String(m.nombre || '').trim().toLowerCase(); if (!NOMBRE_RE.test(nombre)) return [`máquina ${i + 1}: nombre no válido`];
  const im = m.imagen || {}; let url = '', local = '', fichero = String(im.fichero || '');
  const loc = String(im.local || '').trim();
  if (loc) {
    // Fichero del propio equipo (ISO, OVA/OVF o ZIP): ruta absoluta, sin copiarlo ni subirlo a ningún sitio
    if (loc.length > 1000 || /[\0\r\n]/.test(loc) || !(path.isAbsolute(loc))) return [`${nombre}: la ruta del fichero debe ser absoluta`];
    local = path.normalize(loc);
    fichero = path.basename(local).replace(/[^\w.\-]+/g, '_').slice(0, 120);
  } else {
    try { url = new URL(String(im.url || '')); } catch { return [`${nombre}: falta la dirección de descarga o el fichero`]; }
    if (url.protocol !== 'https:') return [`${nombre}: la descarga debe ser https`];
    url = url.href;
  }
  if (!FICH_RE.test(fichero) || !/\.(iso|ova|ovf|zip)$/i.test(fichero)) return [`${nombre}: el fichero debe ser .iso, .ova, .ovf o .zip`];
  const sha = String(im.sha256 || '').trim().toLowerCase(); if (sha && !/^[0-9a-f]{64}$/.test(sha)) return [`${nombre}: el sha256 debe tener 64 caracteres hexadecimales`];
  const [ep, puertos] = limpiaPuertos(m.puertos, nombre); if (ep) return [ep];
  const arch = m.arch === 'arm64' ? 'arm64' : 'amd64';
  const formato = fichero.split('.').pop().toLowerCase();
  return [null, { nombre, box: 'imagen', imagen: { url, ...(local ? { local } : {}), fichero, ...(sha ? { sha256: sha } : {}), tam: entero(im.tam, 0, 64 * 1024 ** 3, 0), formato }, ostype: OSTYPE_RE.test(m.ostype || '') ? m.ostype : (arch === 'arm64' ? 'Other_arm64' : 'Linux'), arch, disco: formato === 'iso' ? entero(m.disco, 0, 512, 0) : 0, ram: entero(m.ram, 256, 16384, 1024), cpus: entero(m.cpus, 1, 8, 1), ip: '', ips: [], puertos, script: '', pasos: [], windows: false }];
}
function limpiaLab(def, origen = 'catalogo') {
  if (!def || typeof def !== 'object') return ['laboratorio vacío'];
  const id = String(def.id || '').trim().toLowerCase(); if (!ID_RE.test(id)) return [`identificador «${String(def.id || '').slice(0, 60)}» no válido`];
  const titulo = String(def.titulo || '').trim().slice(0, 120); if (!titulo) return ['falta el título'];
  const tipo = def.tipo === 'imagenes' ? 'imagenes' : 'vagrant';
  const ms = Array.isArray(def.maquinas) ? def.maquinas : []; if (!ms.length) return ['el laboratorio no tiene máquinas']; if (ms.length > 8) return ['como mucho 8 máquinas por laboratorio'];
  const maquinas = [];
  for (let i = 0; i < ms.length; i++) { const [err, m] = (tipo === 'imagenes' ? limpiaImagen : limpiaMaquina)(ms[i], i); if (err) return [err]; if (maquinas.some(x => x.nombre === m.nombre)) return [`hay dos máquinas llamadas «${m.nombre}»`]; maquinas.push(m); }
  const ejercicios = (Array.isArray(def.ejercicios) ? def.ejercicios : []).slice(0, 60).map(e => ({ titulo: String(e && e.titulo || '').slice(0, 160), texto: String(e && e.texto || '').slice(0, 2000), maquina: tipo === 'vagrant' && maquinas.some(m => m.nombre === (e && e.maquina)) ? e.maquina : '', comando: String(e && e.comando || '').slice(0, 4000) })).filter(e => e.titulo);
  return [null, { id, origen, tipo, sigla: String(def.sigla || 'general').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 20) || 'general', titulo, descripcion: String(def.descripcion || '').slice(0, 2000), aviso: String(def.aviso || '').slice(0, 600), apunte: String(def.apunte || '').slice(0, 120), maquinas, ejercicios, ruta: def.ruta || '', vagrantfile: def.vagrantfile || '' }];
}

// Caja real para un alias según el proveedor y la arquitectura del equipo: la primera que exista para los dos; si ninguna, la primera (y avisa)
function cajaPara(alias, { arch = archDe(), proveedor = 'virtualbox' } = {}) {
  const B = BOXES[alias]; if (!B) return { box: alias, ok: true, soporte: null };
  const c = B.cajas.find(x => (x.soporte[proveedor] || []).includes(arch));
  return c ? { ...c, ok: true } : { ...B.cajas[0], ok: false };
}
const nomArch = (a) => (a === 'arm64' ? 'ARM (Mac con chip M)' : 'Intel/AMD');
// ¿Funciona en este equipo? Avisa de arquitectura y proveedor, sin impedir que se intente
function compatibilidad(lab, { arch = archDe(), proveedor = 'virtualbox' } = {}) {
  const motivos = [], notas = [];
  if (lab.tipo === 'imagenes') {
    const malas = (lab.maquinas || []).filter(m => (m.arch || 'amd64') !== arch);
    if (malas.length) motivos.push(`${malas.map(m => m.nombre).join(', ')}: ${malas.length > 1 ? 'son imágenes' : 'es una imagen'} ${nomArch(malas[0].arch || 'amd64')} y VirtualBox solo arranca ${nomArch(arch)} en este equipo. Usa una imagen ${nomArch(arch)} o un equipo con ese procesador.`);
    if (proveedor !== 'virtualbox') motivos.push('Estas máquinas se crean directamente en VirtualBox (aunque elijas otro proveedor para Vagrant).');
    return { ok: !motivos.length, motivos, notas };
  }
  for (const m of lab.maquinas || []) {
    const B = BOXES[m.box]; if (!B) continue;
    const c = cajaPara(m.box, { arch, proveedor });
    if (!c.ok) {
      const conArch = B.cajas.filter(x => Object.values(x.soporte).some(a => a.includes(arch)));
      const provs = [...new Set(conArch.flatMap(x => Object.keys(x.soporte).filter(p => x.soporte[p].includes(arch))))].map(p => (PROVEEDORES[p] || {}).nombre || p);
      motivos.push(`${m.nombre}: ${B.nombre} no tiene caja para ${(PROVEEDORES[proveedor] || {}).nombre || proveedor} en ${nomArch(arch)}` + (provs.length ? ` (sí con ${provs.join(', ')})` : ''));
    } else if (c.nota) notas.push(`${m.nombre}: ${c.nota}`);
  }
  return { ok: !motivos.length, motivos, notas };
}
const ramTotal = (lab) => (lab.maquinas || []).reduce((s, m) => s + (m.ram || 0), 0);

// ---- Vagrantfile ----
const rb = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/#/g, '\\#') + '"';   // cadena Ruby sin interpolación (#{…} escapado)
function heredoc(script) {
  let t = 'BRAIN_SCRIPT'; const h = crypto.createHash('sha1').update(script).digest('hex').slice(0, 8); t += '_' + h.toUpperCase();
  if (script.split('\n').some(l => l.trim() === t)) throw new Error('el script contiene la marca de fin del heredoc');
  return `<<-'${t}'\n${script.replace(/\s+$/, '')}\n${t}`;
}
// opts: { arch, proveedor } del equipo, para elegir la caja de cada máquina
function vagrantfile(lab, opts = {}) {
  const arch = opts.arch || archDe(), proveedor = opts.proveedor || 'virtualbox';
  const L = [`# Laboratorio «${String(lab.titulo).replace(/\n/g, ' ')}» (${lab.id}) · generado por la app Brain para ${(PROVEEDORES[proveedor] || {}).nombre || proveedor} en ${nomArch(arch)}`,
    '# Si editas este fichero a mano, Brain lo respeta y deja de regenerarlo (botón «Restaurar» para volver al original).',
    '# Las máquinas solo están en la red privada de tu equipo; los puertos reenviados escuchan en 127.0.0.1.',
    'Vagrant.configure("2") do |config|', '  config.vm.box_check_update = false', '  config.vm.synced_folder ".", "/vagrant", disabled: true'];
  for (const m of lab.maquinas) {
    const c = cajaPara(m.box, { arch, proveedor }), q = (s) => rb(s), vmName = `brain-${lab.id}-${m.nombre}`.slice(0, 60);
    L.push('', `  config.vm.define ${q(m.nombre)} do |m|`, `    m.vm.box = ${q(c.box)}`, `    m.vm.hostname = ${q(m.nombre)}`);
    if (m.windows) L.push('    m.vm.guest = :windows', '    m.vm.communicator = "winrm"', '    m.vm.boot_timeout = 1200');
    if (m.ip) L.push(`    m.vm.network "private_network", ip: ${q(m.ip)}`);
    for (const ip of m.ips || []) L.push(`    m.vm.network "private_network", ip: ${q(ip)}`);
    for (const [g, h] of m.puertos || []) L.push(`    m.vm.network "forwarded_port", guest: ${g | 0}, host: ${h | 0}, host_ip: "127.0.0.1", auto_correct: true`);
    L.push(`    m.vm.provider "virtualbox" do |p|`, `      p.name = ${q(vmName)}`, `      p.memory = ${m.ram | 0}`, `      p.cpus = ${m.cpus | 0}`, `      p.gui = ${m.gui ? 'true' : 'false'}`, '    end');
    L.push(`    m.vm.provider "parallels" do |p|`, `      p.name = ${q(vmName)}`, `      p.memory = ${m.ram | 0}`, `      p.cpus = ${m.cpus | 0}`, '    end');
    L.push(`    m.vm.provider "vmware_desktop" do |p|`, `      p.vmx["memsize"] = "${m.ram | 0}"`, `      p.vmx["numvcpus"] = "${m.cpus | 0}"`, `      p.gui = ${m.gui ? 'true' : 'false'}`, '    end');
    L.push(`    m.vm.provider "utm" do |p|`, `      p.memory = ${m.ram | 0}`, `      p.cpus = ${m.cpus | 0}`, '    end');
    L.push(`    m.vm.provider "libvirt" do |p|`, `      p.memory = ${m.ram | 0}`, `      p.cpus = ${m.cpus | 0}`, '    end');
    L.push(`    m.vm.provider "hyperv" do |p|`, `      p.vmname = ${q(vmName)}`, `      p.memory = ${m.ram | 0}`, `      p.cpus = ${m.cpus | 0}`, '    end');
    const principal = [c.extra || '', m.script || ''].filter(x => x.trim()).join('\n');
    if (principal.trim()) L.push(`    m.vm.provision "shell", name: ${q('brain-' + m.nombre)}, privileged: true, inline: ${heredoc(principal)}`);
    (m.pasos || []).forEach((p, i) => L.push(`    m.vm.provision "shell", name: ${q('brain-' + m.nombre + '-' + (i + 2))}, privileged: true${p.reiniciar ? ', reboot: true' : ''}, inline: ${heredoc(p.script)}`));
    const u = !m.windows && opts.usuarios && opts.usuarios[m.nombre];
    if (u) L.push(`    m.vm.provision "shell", name: "brain-usuario", privileged: true, run: "always", inline: ${heredoc(scriptUsuario(u))}`);
    L.push('  end');
  }
  L.push('end', '');
  return L.join('\n');
}

// ---- Laboratorios del Brain: una nota con «type: laboratorio» y un bloque ```ruby con el Vagrantfile ----
// Los apartados «## » son los ejercicios; dentro, el primer bloque ```bash es el comando y una línea «máquina: nombre» dice dónde se ejecuta.
function labDeNota(meta, body, rel) {
  body = String(body || '').replace(/\r\n?/g, '\n');
  const vf = (body.match(/```(?:ruby|vagrant|vagrantfile)\s*\n([\s\S]*?)```/i) || [])[1];
  if (!vf || !/Vagrant\.configure/.test(vf)) return null;
  const maquinas = [...vf.matchAll(/\.vm\.define\s+["':]([a-zA-Z][\w-]*)/g)].map(x => ({ nombre: x[1].toLowerCase(), box: 'externa', ip: ((vf.split(x[0])[1] || '').match(/ip:\s*["']([\d.]+)["']/) || [])[1] || '' }));
  if (!maquinas.length) maquinas.push({ nombre: 'default', box: 'externa', ip: (vf.match(/ip:\s*["']([\d.]+)["']/) || [])[1] || '' });
  const partes = ('\n' + body).split(/\n## /).slice(1), ejercicios = [];
  for (const p of partes) {
    const [cab, ...resto] = p.split('\n'), txt = resto.join('\n'); if (/vagrantfile/i.test(cab)) continue;
    const cmd = (txt.match(/```(?:bash|sh|shell|powershell)?\s*\n([\s\S]*?)```/) || [])[1] || '', maq = ((txt.match(/^m[aá]quina:\s*([\w-]+)/im) || [])[1] || '').toLowerCase();
    const texto = txt.replace(/```[\s\S]*?```/g, '').replace(/^m[aá]quina:.*$/im, '').trim();
    ejercicios.push({ titulo: cab.trim(), texto, maquina: maquinas.some(m => m.nombre === maq) ? maq : (maquinas.length === 1 && cmd ? maquinas[0].nombre : ''), comando: cmd.trim() });
  }
  const sigla = (String(rel).match(/^02-Asignaturas\/([^/]+)\//) || [])[1] || String(meta.sigla || 'general');
  const id = 'brain-' + crypto.createHash('sha1').update(rel).digest('hex').slice(0, 10);
  return { id, origen: 'brain', ruta: rel, sigla: sigla.toLowerCase(), titulo: String(meta.title || path.basename(rel, '.md')).slice(0, 120), descripcion: String(meta.descripcion || meta.description || '').slice(0, 2000) || (body.replace(/```[\s\S]*?```/g, '').split('\n## ')[0].replace(/^#.*$/m, '').trim().slice(0, 400)), aviso: '', apunte: '', maquinas: maquinas.map(m => ({ ...m, ram: 0, cpus: 0, script: '', puertos: [], ips: [] })), ejercicios: ejercicios.slice(0, 60), vagrantfile: vf.endsWith('\n') ? vf : vf + '\n' };
}

// ---- Estado de las máquinas: `vagrant status --machine-readable` → { nombre: estado } ----
function parseStatus(txt) {
  const out = {};
  for (const l of String(txt || '').split(/\r?\n/)) { const c = l.split(','); if (c.length >= 4 && c[2] === 'state' && c[1]) out[c[1]] = c[3].trim(); }
  return out;
}
const ESTADOS = { running: 'Encendida', poweroff: 'Apagada', aborted: 'Apagada (interrumpida)', saved: 'Suspendida', suspended: 'Suspendida', paused: 'En pausa', stopped: 'Apagada', shutoff: 'Apagada', not_created: 'Sin crear', off: 'Apagada', unknown: 'Desconocido' };
const limpiaAnsi = (s) => String(s).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\r(?!\n)/g, '\n');

// Comando para abrir una sesión SSH en la terminal integrada (cd a la carpeta del laboratorio + vagrant ssh)
const citaSh = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const citaPs = (s) => "'" + String(s).replace(/'/g, "''") + "'";
function comandoTerminal(dir, vagrant, maquina, plat = process.platform, windows = false) {
  if (maquina && !NOMBRE_RE.test(maquina)) throw new Error('máquina no válida');
  const sub = maquina ? (windows ? `rdp ${maquina}` : `ssh ${maquina}`) : 'status';
  if (plat === 'win32') return `Set-Location -LiteralPath ${citaPs(dir)}; & ${citaPs(vagrant || 'vagrant')} ${sub}`;
  return `cd ${citaSh(dir)} && ${citaSh(vagrant || 'vagrant')} ${sub}`;
}

// ---- Carpeta de cada laboratorio y su Vagrantfile ----
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function carpeta(base, id) { if (!ID_RE.test(id)) throw new Error('laboratorio no válido'); return path.join(base, id); }
// Escribe el Vagrantfile si no existe o si sigue siendo el que escribió la app; si lo has editado a mano, lo deja (editado: true)
function prepara(base, lab, { restaurar = false, arch, proveedor, usuarios } = {}) {
  const dir = carpeta(base, lab.id); fs.mkdirSync(dir, { recursive: true });
  if (lab.tipo === 'imagenes') return { dir, editado: false, vagrantfile: '' };   // las imágenes no usan Vagrantfile
  const vf = lab.vagrantfile || vagrantfile(lab, { arch, proveedor, usuarios }), f = path.join(dir, 'Vagrantfile'), meta = path.join(dir, '.brain-lab.json');
  let anterior = null; try { anterior = JSON.parse(fs.readFileSync(meta, 'utf8')); } catch {}
  let actual = null; try { actual = fs.readFileSync(f, 'utf8'); } catch {}
  const editado = actual != null && (!anterior || sha(actual) !== anterior.sha) && actual !== vf;
  if (editado && !restaurar) return { dir, editado: true, vagrantfile: actual };
  if (actual !== vf) fs.writeFileSync(f, vf);
  fs.writeFileSync(meta, JSON.stringify({ id: lab.id, titulo: lab.titulo, origen: lab.origen, sha: sha(vf), escrito: new Date().toISOString() }, null, 1));
  return { dir, editado: false, vagrantfile: vf };
}
// Máquinas creadas en la carpeta (existen .vagrant/machines/<nombre>/<proveedor>/id): para no borrar un laboratorio con discos vivos
function maquinasCreadas(dir) {
  const out = []; const base = path.join(dir, '.vagrant', 'machines');
  let ms = []; try { ms = fs.readdirSync(base); } catch { return out; }
  for (const m of ms) { let ps = []; try { ps = fs.readdirSync(path.join(base, m)); } catch {} if (ps.some(p => existeFich(path.join(base, m, p, 'id')))) out.push(m); }
  return out;
}

// ---- Ejecución de vagrant: una operación por laboratorio, salida en directo y cancelable ----
// acciones permitidas (nunca se pasa a vagrant un subcomando que venga tal cual de la interfaz)
const ACCIONES = { up: ['up'], halt: ['halt'], reload: ['reload'], provision: ['provision'], usuario: ['provision', '--provision-with', 'brain-usuario'], destroy: ['destroy', '-f'], suspend: ['suspend'], resume: ['resume'], status: ['status'] };
class Ejecutor {
  constructor({ spawn = require('child_process').spawn, plat = process.platform, env = process.env, alSalir = () => {}, alSalida = () => {}, alComando = () => {} } = {}) {
    this.spawn = spawn; this.plat = plat; this.env = env; this.alSalir = alSalir; this.alSalida = alSalida; this.alComando = alComando; this.procesos = new Map(); this.registros = new Map();
    this.historial = []; this.nHist = 0;
  }
  // Historial de todo lo que se ejecuta (vagrant, VBoxManage): orden tal como se lanza, resultado y las últimas líneas de salida.
  // `consulta` marca las lecturas de estado automáticas, para poder ocultarlas. Solo en memoria; nunca lleva el entorno ni claves.
  registra(lab, bin, args, dir, { consulta = false } = {}) {
    const e = { n: ++this.nHist, lab: lab || '', t: new Date().toISOString(), cmd: muestraComando(dir, bin, args, this.plat), consulta: !!consulta, fin: false, code: null, cancelado: false, ms: 0, salida: '' }, t0 = Date.now();
    this.historial.push(e); if (this.historial.length > 400) this.historial.splice(0, this.historial.length - 400);
    try { this.alComando({ ...e, salida: '' }); } catch {}
    return {
      add: (txt) => { e.salida = (e.salida + txt).slice(-8000); },
      fin: (code, cancelado) => { e.fin = true; e.code = code; e.cancelado = !!cancelado; e.ms = Date.now() - t0; try { this.alComando({ ...e }); } catch {} },
    };
  }
  historia(lab) { return this.historial.filter(e => !lab || e.lab === lab).map(e => ({ ...e })); }
  entorno() {
    const home = this.env.HOME || this.env.USERPROFILE || '', extra = this.plat === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : this.plat === 'linux' ? ['/usr/local/bin'] : [];
    const sep = this.plat === 'win32' ? ';' : ':', PATH = [...extra, ...(String(this.env.PATH || this.env.Path || '').split(sep))].filter(Boolean).join(sep);
    return { ...this.env, PATH, HOME: home || this.env.HOME, VAGRANT_CHECKPOINT_DISABLE: '1', VAGRANT_NO_COLOR: '1' };
  }
  ocupado(id) { return this.procesos.has(id); }
  registro(id) { return this.registros.get(id) || ''; }
  anota(id, txt) { const r = (this.registro(id) + txt); this.registros.set(id, r.length > 200000 ? r.slice(-150000) : r); this.alSalida(id, txt); }
  // Un programa hijo: promesa con { code, salida, err }. No toca el mapa de operaciones (lo hace quien lo llama).
  _hijo(id, bin, args, dir, info) {
    return new Promise((res) => {
      let p, salida = ''; const h = this.registra(id, bin, args, dir);
      try { p = this.spawn(bin, args, { cwd: dir, env: this.entorno(), windowsHide: true }); }
      catch (err) { h.add(String(err.message || err)); h.fin(-1); return res({ code: -1, salida, err }); }
      if (info) info.hijo = p;
      this.anota(id, `\n$ ${require('path').basename(String(bin)).replace(/\.exe$/i, '')} ${args.join(' ')}\n`);
      const lee = (d) => { const t = limpiaAnsi(d.toString()); h.add(t); salida += t; if (salida.length > 400000) salida = salida.slice(-300000); this.anota(id, t); };
      p.stdout && p.stdout.on('data', lee); p.stderr && p.stderr.on('data', lee);
      let fin = false; const acaba = (code, err) => { if (fin) return; fin = true; if (err) h.add(String(err.message || err)); h.fin(err ? -1 : code, info && info.cancelado > 0); if (info && info.hijo === p) info.hijo = null; res({ code, salida, err }); };
      p.on('error', (err) => acaba(-1, err)); p.on('close', (code) => acaba(code == null ? -1 : code));
    });
  }
  _cierra(id, etiqueta, info, r) {
    this.procesos.delete(id);
    const cancelado = !!info.cancelado;
    if (r.err) this.anota(id, `\n✗ ${r.err.code === 'ENOENT' ? 'No encuentro el programa (ENOENT): instálalo o revisa la ruta' : String(r.err.message || r.err)}\n`);
    else this.anota(id, cancelado ? '\n■ Cancelado\n' : r.code === 0 ? '\n✓ Hecho\n' : `\n✗ terminó con código ${r.code}\n`);
    const out = { ok: !r.err && r.code === 0, code: r.err ? -1 : r.code, cancelado, salida: r.salida || '', msg: r.err ? String(r.err.message || r.err) : '' };
    this.alSalir(id, etiqueta, out); return out;
  }
  // args ya validados por quien llama. Devuelve una promesa con { ok, code, salida } y emite la salida a trozos.
  async lanza(id, vagrant, dir, args, { etiqueta = args[0], sinColor = false } = {}) {
    if (this.procesos.has(id)) return { ok: false, msg: 'Ya hay una operación en marcha en este laboratorio' };
    const info = { etiqueta, cancelado: 0, hijo: null, abort: null, p: { kill: (sig) => { if (info.hijo) info.hijo.kill(sig); } } }; this.procesos.set(id, info);
    const r = await this._hijo(id, vagrant, sinColor ? args : [...args, '--no-color'], dir, info);
    return this._cierra(id, etiqueta, info, r);
  }
  // Operación hecha de varios pasos (descargar, descomprimir, crear la máquina…). `fn(ctx)` recibe
  // { anota, ejecuta(bin, args, dir) → {code, salida}, cancelado() } y devuelve { code } o lanza un error.
  async corre(id, etiqueta, fn) {
    if (this.procesos.has(id)) return { ok: false, msg: 'Ya hay una operación en marcha en este laboratorio' };
    const info = { etiqueta, cancelado: 0, hijo: null, abort: new AbortController(), p: null };
    info.p = { kill: (sig) => { info.abort.abort(); if (info.hijo) info.hijo.kill(sig); } }; this.procesos.set(id, info);
    const ctx = { anota: (t) => this.anota(id, t), signal: info.abort.signal, cancelado: () => info.cancelado > 0, ejecuta: (bin, args, dir) => this._hijo(id, bin, args, dir, info) };
    let r; try { const x = await fn(ctx); r = { code: x && x.code != null ? x.code : 0, salida: '' }; } catch (err) { r = { code: -1, salida: '', err: info.cancelado ? null : err }; if (info.cancelado) r.code = 1; }
    return this._cierra(id, etiqueta, info, r);
  }
  // Primera vez: interrumpe (vagrant deja las máquinas en un estado coherente); segunda: lo mata
  cancela(id) {
    const info = this.procesos.get(id); if (!info) return false; info.cancelado++;
    try { info.p.kill(info.cancelado > 1 || this.plat === 'win32' ? 'SIGKILL' : 'SIGINT'); } catch {}
    return true;
  }
  cancelaTodo() { for (const id of [...this.procesos.keys()]) { const info = this.procesos.get(id); try { info.p.kill('SIGINT'); } catch {} } }
}
// Orden como se escribiría en una terminal (para mostrarla y copiarla): cd a la carpeta del laboratorio y el programa con sus argumentos
function muestraComando(dir, bin, args, plat = process.platform) {
  const w = plat === 'win32', nombre = (w ? path.win32 : path).basename(String(bin || '')).replace(/\.(exe|cmd|bat)$/i, '');
  const q = (a) => { a = String(a); if (/^[\w@%+=:,./\\-]+$/.test(a)) return a; return w ? '"' + a.replace(/"/g, '\\"') + '"' : "'" + a.replace(/'/g, "'\\''") + "'"; };
  const c = [nombre, ...(args || []).map(q)].join(' '), cd = dir ? (w ? `cd /d "${dir}" && ` : `cd ${q(dir)} && `) : '';
  const t = cd + c; return t.length > 2500 ? t.slice(0, 2500) + ' …' : t;
}
// ---- Guardados (instantáneas) de una máquina: vagrant snapshot save|restore|delete|list ----
const SNAP_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
function argsSnapshot(op, maquina, nombre) {
  if (!NOMBRE_RE.test(maquina || '')) throw new Error('máquina no válida');
  if (op === 'list') return ['snapshot', 'list', maquina];
  if (!['save', 'restore', 'delete'].includes(op)) throw new Error('acción no permitida');
  if (!SNAP_RE.test(nombre || '')) throw new Error('el nombre del guardado solo puede llevar letras, números, punto, guion y guion bajo (máx. 40)');
  return op === 'restore' ? ['snapshot', 'restore', maquina, nombre, '--no-provision'] : ['snapshot', op, maquina, nombre];
}
// «vagrant snapshot list»: un nombre por línea; sin guardados dice «No snapshots have been taken yet!»
function parseSnapshots(txt) {
  return [...new Set(limpiaAnsi(String(txt || '')).split(/\r?\n/).map(l => l.trim()).filter(l => l && !l.startsWith('==>') && !/no snapshots|machine is not created|vagrant up/i.test(l) && SNAP_RE.test(l)))];
}
// Argumentos para una acción sobre el laboratorio entero o una máquina
function argsAccion(accion, maquina) {
  const a = ACCIONES[accion]; if (!a) throw new Error('acción no permitida');
  if (maquina != null && maquina !== '' && !NOMBRE_RE.test(maquina)) throw new Error('máquina no válida');
  return maquina ? [a[0], maquina, ...a.slice(1)] : a.slice();
}
// Comando dentro de una máquina: Linux con `vagrant ssh -c`, Windows con `vagrant winrm -c`. El comando va como un único argumento (sin shell del equipo).
function argsComando(maquina, comando, windows = false) {
  if (!NOMBRE_RE.test(maquina || '')) throw new Error('máquina no válida');
  const c = String(comando || '').trim(); if (!c) throw new Error('comando vacío'); if (c.length > 8000) throw new Error('comando demasiado largo');
  return windows ? ['winrm', maquina, '-c', c] : ['ssh', maquina, '-c', c];
}

// ---- Laboratorios propios (guardados en userData/laboratorios/propios.json) ----
function leePropios(base) { try { const o = JSON.parse(fs.readFileSync(path.join(base, 'propios.json'), 'utf8')); return Array.isArray(o) ? o : []; } catch { return []; } }
function catalogo(base) {
  const propios = leePropios(base).map(d => limpiaLab(d, 'propio')).filter(([e]) => !e).map(([, l]) => l);
  const fijos = LABS.map(d => limpiaLab(d, 'catalogo')).map(([e, l]) => { if (e) throw new Error(`catálogo: ${d.id}: ${e}`); return l; });
  return [...fijos, ...propios];
}
const slug = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

module.exports = { NOMBRE_RE, limpiaUsuario, scriptUsuario, USUARIO_RE, CLAVE_RE, muestraComando, argsSnapshot, parseSnapshots, SNAP_RE, PROVEEDORES, BOXES, LABS, AREAS, ESTADOS, ACCIONES, archDe, rutasBusqueda, buscaVagrant, detectaProveedores, eligeProveedor, pluginsDe, limpiaMaquina, limpiaLab, compatibilidad, ramTotal, vagrantfile, labDeNota, parseStatus, limpiaAnsi, comandoTerminal, carpeta, prepara, maquinasCreadas, Ejecutor, argsAccion, argsComando, leePropios, catalogo, slug, ipOk, NOMBRE_RE };
