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
  libvirt: { nombre: 'libvirt / KVM', bin: { linux: ['virsh'] }, plugin: 'vagrant-libvirt' },
  hyperv: { nombre: 'Hyper-V', bin: { win32: ['vmms.exe'] }, extra: { win32: ['C:\\Windows\\System32\\vmms.exe'] } },
};
// Orden de preferencia cuando el proveedor está en «automático»: el gratuito y más probado primero
const PREFERENCIA = { darwin: ['virtualbox', 'parallels', 'vmware_desktop'], win32: ['virtualbox', 'hyperv', 'vmware_desktop'], linux: ['virtualbox', 'libvirt', 'vmware_desktop'] };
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

// Comprueba una máquina y devuelve [error] o [null, máquina limpia]
function limpiaMaquina(m, i = 0) {
  if (!m || typeof m !== 'object') return [`máquina ${i + 1}: vacía`];
  const nombre = String(m.nombre || '').trim().toLowerCase();
  if (!NOMBRE_RE.test(nombre)) return [`máquina ${i + 1}: el nombre «${String(m.nombre || '').slice(0, 40)}» solo puede llevar minúsculas, números y guiones (empieza por letra, máx. 30)`];
  const box = String(m.box || '').trim();
  if (!BOXES[box] && !BOX_RE.test(box)) return [`${nombre}: la caja «${box.slice(0, 60)}» debe ser un alias (${Object.keys(BOXES).join(', ')}) o «usuario/caja» de Vagrant Cloud`];
  const ip = String(m.ip || '').trim(); if (ip && !ipOk(ip)) return [`${nombre}: IP «${ip.slice(0, 40)}» no válida`];
  const ips = (Array.isArray(m.ips) ? m.ips : []).map(x => String(x).trim()).filter(Boolean); const mala = ips.find(x => !ipOk(x)); if (mala) return [`${nombre}: IP «${mala.slice(0, 40)}» no válida`];
  const puertos = [];
  for (const p of Array.isArray(m.puertos) ? m.puertos : []) {
    const g = parseInt(Array.isArray(p) ? p[0] : p && p.guest, 10), h = parseInt(Array.isArray(p) ? p[1] : p && p.host, 10);
    if (!(g >= 1 && g <= 65535) || !(h >= 1024 && h <= 65535)) return [`${nombre}: puerto no válido (el del equipo debe ser 1024-65535)`]; puertos.push([g, h]);
  }
  const script = typeof m.script === 'string' ? m.script.replace(/\r\n?/g, '\n') : '';
  if (script.length > MAX_SCRIPT) return [`${nombre}: el script de aprovisionamiento pasa de 64 KB`];
  const B = BOXES[box];
  return [null, { nombre, box, ip, ips, puertos, ram: entero(m.ram, 256, 32768, 1024), cpus: entero(m.cpus, 1, 16, 1), script, gui: !!m.gui, windows: !!(m.windows || (B && B.windows)) }];
}
function limpiaLab(def, origen = 'catalogo') {
  if (!def || typeof def !== 'object') return ['laboratorio vacío'];
  const id = String(def.id || '').trim().toLowerCase(); if (!ID_RE.test(id)) return [`identificador «${String(def.id || '').slice(0, 60)}» no válido`];
  const titulo = String(def.titulo || '').trim().slice(0, 120); if (!titulo) return ['falta el título'];
  const ms = Array.isArray(def.maquinas) ? def.maquinas : []; if (!ms.length) return ['el laboratorio no tiene máquinas']; if (ms.length > 8) return ['como mucho 8 máquinas por laboratorio'];
  const maquinas = [];
  for (let i = 0; i < ms.length; i++) { const [err, m] = limpiaMaquina(ms[i], i); if (err) return [err]; if (maquinas.some(x => x.nombre === m.nombre)) return [`hay dos máquinas llamadas «${m.nombre}»`]; maquinas.push(m); }
  const ejercicios = (Array.isArray(def.ejercicios) ? def.ejercicios : []).slice(0, 60).map(e => ({ titulo: String(e && e.titulo || '').slice(0, 160), texto: String(e && e.texto || '').slice(0, 2000), maquina: maquinas.some(m => m.nombre === (e && e.maquina)) ? e.maquina : '', comando: String(e && e.comando || '').slice(0, 4000) })).filter(e => e.titulo);
  return [null, { id, origen, sigla: String(def.sigla || 'general').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 20) || 'general', titulo, descripcion: String(def.descripcion || '').slice(0, 2000), aviso: String(def.aviso || '').slice(0, 600), apunte: String(def.apunte || '').slice(0, 120), maquinas, ejercicios, ruta: def.ruta || '', vagrantfile: def.vagrantfile || '' }];
}

// ¿Funciona en este equipo? Avisa de arquitectura y proveedor, sin impedir que se intente
function compatibilidad(lab, { arch = archDe(), proveedor = 'virtualbox' } = {}) {
  const motivos = [];
  for (const m of lab.maquinas || []) {
    const B = BOXES[m.box]; if (!B) continue;
    const alt = (proveedor === 'libvirt' || proveedor === 'hyperv') && B[proveedor], box = alt || B.defecto;
    const archs = alt ? ['amd64'] : (B.arch || ['amd64', 'arm64']);   // las cajas generic/* de libvirt e Hyper-V solo existen para Intel/AMD
    if (!archs.includes(arch)) motivos.push(`${m.nombre}: la caja ${box} no existe para ${arch === 'arm64' ? 'ARM (Mac con chip M)' : 'Intel/AMD'}`);
    if (B.proveedores && !B.proveedores.includes(proveedor)) motivos.push(`${m.nombre}: la caja ${box} no funciona con ${(PROVEEDORES[proveedor] || {}).nombre || proveedor}`);
  }
  return { ok: !motivos.length, motivos };
}
const ramTotal = (lab) => (lab.maquinas || []).reduce((s, m) => s + (m.ram || 0), 0);

// ---- Vagrantfile ----
const rb = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/#/g, '\\#') + '"';   // cadena Ruby sin interpolación (#{…} escapado)
function heredoc(script) {
  let t = 'BRAIN_SCRIPT'; const h = crypto.createHash('sha1').update(script).digest('hex').slice(0, 8); t += '_' + h.toUpperCase();
  if (script.split('\n').some(l => l.trim() === t)) throw new Error('el script contiene la marca de fin del heredoc');
  return `<<-'${t}'\n${script.replace(/\s+$/, '')}\n${t}`;
}
function vagrantfile(lab) {
  const L = [`# Laboratorio «${String(lab.titulo).replace(/\n/g, ' ')}» (${lab.id}) · generado por la app Brain`,
    '# Si editas este fichero a mano, Brain lo respeta y deja de regenerarlo (botón «Restaurar» para volver al original).',
    '# Las máquinas solo están en la red privada de tu equipo; los puertos reenviados escuchan en 127.0.0.1.',
    'Vagrant.configure("2") do |config|', '  config.vm.box_check_update = false', '  config.vm.synced_folder ".", "/vagrant", disabled: true'];
  for (const m of lab.maquinas) {
    const B = BOXES[m.box], q = (s) => rb(s), vmName = `brain-${lab.id}-${m.nombre}`.slice(0, 60);
    L.push('', `  config.vm.define ${q(m.nombre)} do |m|`, `    m.vm.box = ${q(B ? B.defecto : m.box)}`, `    m.vm.hostname = ${q(m.nombre)}`);
    if (m.windows) L.push('    m.vm.guest = :windows', '    m.vm.communicator = "winrm"', '    m.vm.boot_timeout = 900');
    if (m.ip) L.push(`    m.vm.network "private_network", ip: ${q(m.ip)}`);
    for (const ip of m.ips || []) L.push(`    m.vm.network "private_network", ip: ${q(ip)}`);
    for (const [g, h] of m.puertos || []) L.push(`    m.vm.network "forwarded_port", guest: ${g | 0}, host: ${h | 0}, host_ip: "127.0.0.1", auto_correct: true`);
    L.push(`    m.vm.provider "virtualbox" do |p|`, `      p.name = ${q(vmName)}`, `      p.memory = ${m.ram | 0}`, `      p.cpus = ${m.cpus | 0}`, `      p.gui = ${m.gui ? 'true' : 'false'}`, '    end');
    L.push(`    m.vm.provider "parallels" do |p|`, `      p.name = ${q(vmName)}`, `      p.memory = ${m.ram | 0}`, `      p.cpus = ${m.cpus | 0}`, '    end');
    L.push(`    m.vm.provider "vmware_desktop" do |p|`, `      p.vmx["memsize"] = "${m.ram | 0}"`, `      p.vmx["numvcpus"] = "${m.cpus | 0}"`, `      p.gui = ${m.gui ? 'true' : 'false'}`, '    end');
    L.push(`    m.vm.provider "libvirt" do |p, o|`, `      p.memory = ${m.ram | 0}`, `      p.cpus = ${m.cpus | 0}`); if (B && B.libvirt) L.push(`      o.vm.box = ${q(B.libvirt)}`); L.push('    end');
    L.push(`    m.vm.provider "hyperv" do |p, o|`, `      p.vmname = ${q(vmName)}`, `      p.memory = ${m.ram | 0}`, `      p.cpus = ${m.cpus | 0}`); if (B && B.hyperv) L.push(`      o.vm.box = ${q(B.hyperv)}`); L.push('    end');
    if (m.script && m.script.trim()) L.push(`    m.vm.provision "shell", name: ${q('brain-' + m.nombre)}, privileged: true, inline: ${heredoc(m.script)}`);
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
function prepara(base, lab, { restaurar = false } = {}) {
  const dir = carpeta(base, lab.id); fs.mkdirSync(dir, { recursive: true });
  const vf = lab.vagrantfile || vagrantfile(lab), f = path.join(dir, 'Vagrantfile'), meta = path.join(dir, '.brain-lab.json');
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
const ACCIONES = { up: ['up'], halt: ['halt'], reload: ['reload'], provision: ['provision'], destroy: ['destroy', '-f'], suspend: ['suspend'], resume: ['resume'], status: ['status'] };
class Ejecutor {
  constructor({ spawn = require('child_process').spawn, plat = process.platform, env = process.env, alSalir = () => {}, alSalida = () => {} } = {}) {
    this.spawn = spawn; this.plat = plat; this.env = env; this.alSalir = alSalir; this.alSalida = alSalida; this.procesos = new Map(); this.registros = new Map();
  }
  entorno() {
    const home = this.env.HOME || this.env.USERPROFILE || '', extra = this.plat === 'darwin' ? ['/opt/homebrew/bin', '/usr/local/bin'] : this.plat === 'linux' ? ['/usr/local/bin'] : [];
    const sep = this.plat === 'win32' ? ';' : ':', PATH = [...extra, ...(String(this.env.PATH || this.env.Path || '').split(sep))].filter(Boolean).join(sep);
    return { ...this.env, PATH, HOME: home || this.env.HOME, VAGRANT_CHECKPOINT_DISABLE: '1', VAGRANT_NO_COLOR: '1' };
  }
  ocupado(id) { return this.procesos.has(id); }
  registro(id) { return this.registros.get(id) || ''; }
  anota(id, txt) { const r = (this.registro(id) + txt); this.registros.set(id, r.length > 200000 ? r.slice(-150000) : r); this.alSalida(id, txt); }
  // args ya validados por quien llama. Devuelve una promesa con { code, salida } y emite la salida a trozos.
  lanza(id, vagrant, dir, args, { etiqueta = args[0] } = {}) {
    if (this.procesos.has(id)) return Promise.resolve({ ok: false, msg: 'Ya hay una operación en marcha en este laboratorio' });
    return new Promise((res) => {
      let p, salida = '';
      try { p = this.spawn(vagrant, [...args, '--no-color'], { cwd: dir, env: this.entorno(), windowsHide: true }); }
      catch (err) { const msg = String(err.message || err); this.anota(id, `\n✗ No se pudo ejecutar vagrant: ${msg}\n`); return res({ ok: false, code: -1, msg }); }
      this.procesos.set(id, { p, etiqueta, cancelado: 0 });
      this.anota(id, `\n$ vagrant ${args.join(' ')}\n`);
      const lee = (d) => { const t = limpiaAnsi(d.toString()); salida += t; if (salida.length > 400000) salida = salida.slice(-300000); this.anota(id, t); };
      p.stdout && p.stdout.on('data', lee); p.stderr && p.stderr.on('data', lee);
      let fin = false; const acaba = (code, err) => {
        if (fin) return; fin = true; const info = this.procesos.get(id); this.procesos.delete(id);
        const cancelado = !!(info && info.cancelado);
        if (err) this.anota(id, `\n✗ ${err.code === 'ENOENT' ? 'No encuentro vagrant: instálalo o revisa la ruta' : String(err.message || err)}\n`);
        else this.anota(id, cancelado ? '\n■ Cancelado\n' : code === 0 ? '\n✓ Hecho\n' : `\n✗ vagrant terminó con código ${code}\n`);
        const r = { ok: !err && code === 0, code: err ? -1 : code, cancelado, salida, msg: err ? String(err.message || err) : '' }; this.alSalir(id, etiqueta, r); res(r);
      };
      p.on('error', (err) => acaba(-1, err)); p.on('close', (code) => acaba(code == null ? -1 : code));
    });
  }
  // Primera vez: interrumpe (vagrant deja las máquinas en un estado coherente); segunda: lo mata
  cancela(id) {
    const info = this.procesos.get(id); if (!info) return false; info.cancelado++;
    try { info.p.kill(info.cancelado > 1 || this.plat === 'win32' ? 'SIGKILL' : 'SIGINT'); } catch {}
    return true;
  }
  cancelaTodo() { for (const id of [...this.procesos.keys()]) { const info = this.procesos.get(id); try { info.p.kill('SIGINT'); } catch {} } }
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

module.exports = { PROVEEDORES, BOXES, LABS, AREAS, ESTADOS, ACCIONES, archDe, rutasBusqueda, buscaVagrant, detectaProveedores, eligeProveedor, pluginsDe, limpiaMaquina, limpiaLab, compatibilidad, ramTotal, vagrantfile, labDeNota, parseStatus, limpiaAnsi, comandoTerminal, carpeta, prepara, maquinasCreadas, Ejecutor, argsAccion, argsComando, leePropios, catalogo, slug, ipOk, NOMBRE_RE };
