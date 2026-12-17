// Laboratorio (laboratorio.js): catálogo válido, Vagrantfile correcto y sin inyección, detección de Vagrant y proveedores,
// estados, laboratorios del Brain, carpeta respetando ediciones a mano y ejecución con un «vagrant» simulado (salida, error y cancelar).
const fs = require('fs'), os = require('os'), path = require('path'), { spawnSync } = require('child_process');
const LB = require('../src/laboratorio.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-lab-'));
  // ---- Catálogo ----
  const cat = LB.catalogo(base);
  t('el catálogo carga entero y validado', cat.length === LB.LABS.length && cat.length >= 15);
  t('hay laboratorios de cada asignatura', ['afi', 'brs', 'he', 'inc', 'nc', 'pps', 'general'].every(s => cat.some(l => l.sigla === s)));
  t('ids únicos', new Set(cat.map(l => l.id)).size === cat.length);
  const ips = cat.flatMap(l => l.maquinas.flatMap(m => [m.ip, ...m.ips]).filter(Boolean)); t('IP sin repetir entre laboratorios (se pueden tener varios encendidos)', new Set(ips).size === ips.length);
  t('todas las IP en redes privadas permitidas por VirtualBox (192.168.56.0/21)', ips.every(ip => /^192\.168\.(5[6-9]|6[0-3])\./.test(ip)));
  t('cada ejercicio con «Probar» apunta a una máquina de su laboratorio', cat.every(l => l.ejercicios.every(e => !e.maquina || l.maquinas.some(m => m.nombre === e.maquina))));
  t('ningún apt-get con «|| true» dentro de la lista de paquetes', cat.every(l => l.maquinas.every(m => !/install -y [^\n|]*\|\| true/.test(m.script.split('|| for p in')[0]))));

  // ---- Vagrantfile ----
  const he = cat.find(l => l.id === 'he-web'), vf = LB.vagrantfile(he);
  t('define cada máquina con su caja, nombre e IP', /config\.vm\.define "atacante"/.test(vf) && /config\.vm\.define "victima"/.test(vf) && /m\.vm\.box = "bento\/ubuntu-24\.04"/.test(vf) && /ip: "192\.168\.56\.31"/.test(vf));
  t('bloques para todos los proveedores', ['virtualbox', 'parallels', 'vmware_desktop', 'libvirt', 'hyperv'].every(p => vf.includes(`m.vm.provider "${p}"`)));
  t('en Intel/AMD con VirtualBox usa bento; con Hyper-V cambia a la caja generic', /m\.vm\.box = "bento\/ubuntu-24\.04"/.test(LB.vagrantfile(he, { arch: 'amd64', proveedor: 'virtualbox' })) && /m\.vm\.box = "generic\/ubuntu2204"/.test(LB.vagrantfile(he, { arch: 'amd64', proveedor: 'hyperv' })));
  t('sin carpeta compartida por defecto (evita SMB y Guest Additions)', /synced_folder "\.", "\/vagrant", disabled: true/.test(vf));
  t('el script va en un heredoc literal sin interpolar', /inline: <<-'BRAIN_SCRIPT_[0-9A-F]{8}'\n/.test(vf));
  const juice = LB.vagrantfile(cat.find(l => l.id === 'he-juice')); t('puertos reenviados solo a 127.0.0.1', /forwarded_port", guest: 3000, host: 3000, host_ip: "127\.0\.0\.1"/.test(juice));
  const win = LB.vagrantfile(cat.find(l => l.id === 'brs-ws2022'), { arch: 'amd64', proveedor: 'virtualbox' }); t('Windows usa winrm y la caja gusztavvargadr (con «r»)', /communicator = "winrm"/.test(win) && /guest = :windows/.test(win) && /"gusztavvargadr\/windows-server-2022-standard"/.test(win) && !/gusztavvargadi/.test(JSON.stringify(cat)));
  if (spawnSync('ruby', ['-v']).status === 0) {
    let malos = [];
    for (const l of cat) { const f = path.join(base, l.id + '.rb'); fs.writeFileSync(f, LB.vagrantfile(l)); const r = spawnSync('ruby', ['-c', f], { encoding: 'utf8' }); if (r.status !== 0) malos.push(l.id + ': ' + (r.stderr || '').slice(0, 200)); }
    t('los Vagrantfile de todo el catálogo son Ruby válido (ruby -c)' + (malos.length ? ' → ' + malos.join(' | ') : ''), !malos.length);
    // El heredoc literal no interpreta #{…}: el script llega a la máquina tal cual
    const raro = { id: 'x-raro', titulo: 'Raro "#{`id`}"', maquinas: [{ nombre: 'm', box: 'ubuntu', script: 'echo "#{`id`}" $HOME \'x\'\nEND\n' }] };
    const [e1, l1] = LB.limpiaLab(raro); const f = path.join(base, 'raro.rb'); fs.writeFileSync(f, LB.vagrantfile(l1) + '\n');
    const prueba = path.join(base, 'prueba.rb'); fs.writeFileSync(prueba, '$s = []\nclass Falso\n  def method_missing(n, *a, &b)\n    $s << a[1][:inline] if n == :provision\n    b.call(self, self) if b\n    self\n  end\n  def respond_to_missing?(*); true; end\nend\nmodule Vagrant; def self.configure(v); yield Falso.new; end; end\nload ARGV[0]\nprint $s.join\n');
    const r = spawnSync('ruby', [prueba, f], { encoding: 'utf8' });
    t('título y script con comillas, #{…} y acentos graves no se ejecutan ni se rompen', !e1 && r.status === 0 && r.stdout.replace(/\r\n/g, '\n') === 'echo "#{`id`}" $HOME \'x\'\nEND\n');
  }
  // ---- Validación (lo que entra en el Vagrantfile) ----
  const malo = (m) => LB.limpiaLab({ id: 'x-1', titulo: 'x', maquinas: [m] })[0];
  t('rechaza nombres con comillas o mayúsculas raras', !!malo({ nombre: 'a"; system("x")', box: 'ubuntu' }) && !!malo({ nombre: '1abc', box: 'ubuntu' }));
  t('rechaza cajas que no son alias ni usuario/caja', !!malo({ nombre: 'a', box: 'x" do system("rm")' }) && !malo({ nombre: 'a', box: 'generic/alpine319' }));
  t('rechaza IP inválidas', !!malo({ nombre: 'a', box: 'ubuntu', ip: '192.168.56.300' }) && !!malo({ nombre: 'a', box: 'ubuntu', ip: '1.2.3.4"; x' }) && !malo({ nombre: 'a', box: 'ubuntu', ip: '192.168.56.100' }));
  t('rechaza puertos del equipo privilegiados', !!malo({ nombre: 'a', box: 'ubuntu', puertos: [[80, 80]] }) && !malo({ nombre: 'a', box: 'ubuntu', puertos: [[80, 8080]] }));
  t('RAM y CPU acotadas', LB.limpiaLab({ id: 'x-1', titulo: 'x', maquinas: [{ nombre: 'a', box: 'ubuntu', ram: 999999, cpus: -3 }] })[1].maquinas[0].ram === 32768);
  t('máquinas con el mismo nombre, rechazado', !!LB.limpiaLab({ id: 'x-1', titulo: 'x', maquinas: [{ nombre: 'a', box: 'ubuntu' }, { nombre: 'a', box: 'debian' }] })[0]);
  t('argsAccion solo admite acciones conocidas y máquinas válidas', (() => { try { LB.argsAccion('ssh-config'); return false; } catch {} try { LB.argsAccion('up', '--provision-with'); return false; } catch {} return JSON.stringify(LB.argsAccion('destroy', 'victima')) === '["destroy","victima","-f"]'; })());
  t('argsComando: el comando va como un solo argumento; Windows por winrm', JSON.stringify(LB.argsComando('a', 'ls; id')) === '["ssh","a","-c","ls; id"]' && LB.argsComando('w', 'net accounts', true)[0] === 'winrm');

  // ---- Compatibilidad ----
  t('Windows Server no vale en un Mac con chip M y el aviso nombra los proveedores que sí lo tendrían', (() => { const c = LB.compatibilidad(cat.find(l => l.id === 'brs-ws2022'), { arch: 'arm64', proveedor: 'virtualbox' }); return !c.ok && /Windows Server 2022 no tiene caja para VirtualBox en ARM/.test(c.motivos[0]); })());
  t('Windows 11 sí vale en ARM con VirtualBox, VMware y Parallels', ['virtualbox', 'vmware_desktop', 'parallels'].every(p => LB.compatibilidad(cat.find(l => l.id === 'brs-p2'), { arch: 'arm64', proveedor: p }).ok));
  t('Windows 11 en Parallels usa la caja stromweld', /"stromweld\/windows-11"/.test(LB.vagrantfile(cat.find(l => l.id === 'brs-p2'), { arch: 'arm64', proveedor: 'parallels' })));
  t('Kali: caja oficial en Intel/AMD y contenedor sobre Ubuntu en ARM (con su nota)', /"kalilinux\/rolling"/.test(LB.vagrantfile(cat.find(l => l.id === 'gen-kali'), { arch: 'amd64', proveedor: 'virtualbox' })) && (() => { const k = cat.find(l => l.id === 'gen-kali'), vf2 = LB.vagrantfile(k, { arch: 'arm64', proveedor: 'virtualbox' }); return /bento\/ubuntu-24\.04/.test(vf2) && /kalilinux\/kali-rolling/.test(vf2) && LB.compatibilidad(k, { arch: 'arm64', proveedor: 'virtualbox' }).ok && LB.compatibilidad(k, { arch: 'arm64', proveedor: 'virtualbox' }).notas.length === 1; })());
  t('las cajas de Windows Server se eligen por proveedor (VirtualBox/VMware/Hyper-V sí; Parallels no)', LB.compatibilidad(cat.find(l => l.id === 'brs-ws2022'), { arch: 'amd64', proveedor: 'hyperv' }).ok && !LB.compatibilidad(cat.find(l => l.id === 'brs-ws2022'), { arch: 'amd64', proveedor: 'parallels' }).ok);
  t('Ubuntu vale en ARM con VirtualBox y Parallels', LB.compatibilidad(cat.find(l => l.id === 'brs-servidor'), { arch: 'arm64', proveedor: 'virtualbox' }).ok && LB.compatibilidad(cat.find(l => l.id === 'brs-servidor'), { arch: 'arm64', proveedor: 'parallels' }).ok);
  t('Metasploitable 3 solo con VirtualBox y VMware', !LB.compatibilidad(cat.find(l => l.id === 'he-metasploitable'), { arch: 'amd64', proveedor: 'parallels' }).ok && LB.compatibilidad(cat.find(l => l.id === 'he-metasploitable'), { arch: 'amd64', proveedor: 'virtualbox' }).ok);
  t('libvirt en ARM avisa (las cajas generic/* son solo Intel/AMD)', !LB.compatibilidad(cat.find(l => l.id === 'gen-ubuntu'), { arch: 'arm64', proveedor: 'libvirt' }).ok);
  t('en Mac con chip M quedan marcados solo los laboratorios que llevan Windows Server, Metasploitable o imágenes x86', cat.filter(l => !LB.compatibilidad(l, { arch: 'arm64', proveedor: 'virtualbox' }).ok).map(l => l.id).sort().join() === 'brs-entorno,brs-ud5-ws2019,brs-ud7-sql,brs-ws2022,he-metasploitable,he-ud2-imagenes');

  // ---- Detección ----
  const existe = (lista) => (f) => lista.includes(f);
  t('encuentra vagrant en Homebrew aunque el PATH de una app del Finder no lo tenga', LB.buscaVagrant({ plat: 'darwin', env: { PATH: '/usr/bin:/bin' }, existe: existe(['/opt/homebrew/bin/vagrant']) }) === '/opt/homebrew/bin/vagrant');
  t('encuentra vagrant.exe en Program Files', LB.buscaVagrant({ plat: 'win32', env: { PATH: 'C:\\Windows', ProgramFiles: 'C:\\Program Files' }, existe: existe(['C:\\Program Files\\Vagrant\\bin\\vagrant.exe']) }) === 'C:\\Program Files\\Vagrant\\bin\\vagrant.exe');
  t('sin vagrant devuelve null', LB.buscaVagrant({ plat: 'linux', env: { PATH: '/usr/bin' }, existe: () => false }) === null);
  const pv = LB.detectaProveedores({ plat: 'darwin', env: { PATH: '/usr/bin' }, existe: existe(['/usr/local/bin/VBoxManage', '/usr/local/bin/prlctl']), plugins: [] });
  t('detecta VirtualBox y Parallels en macOS; Parallels sin su plugin', pv.length === 2 && pv.find(p => p.id === 'parallels').faltaPlugin && !pv.find(p => p.id === 'virtualbox').faltaPlugin);
  t('automático elige VirtualBox; respeta la elección manual', LB.eligeProveedor('auto', pv, 'darwin') === 'virtualbox' && LB.eligeProveedor('parallels', pv, 'darwin') === 'parallels' && LB.eligeProveedor('nada-raro', pv, 'darwin') === 'virtualbox');
  t('lee la lista de plugins', JSON.stringify(LB.pluginsDe('vagrant-parallels (2.4.3, global)\n  - Version Constraint: > 0\nvagrant-vmware-desktop (3.0.4, global)\n')) === '["vagrant-parallels","vagrant-vmware-desktop"]');

  // ---- Estado ----
  const st = LB.parseStatus('1700000000,,ui,info,Current machine states:\n1700000000,atacante,metadata,provider,virtualbox\n1700000000,atacante,provider-name,virtualbox\n1700000000,atacante,state,running\n1700000000,victima,state,poweroff\n1700000000,victima,state-human-short,poweroff\n');
  t('vagrant status --machine-readable', st.atacante === 'running' && st.victima === 'poweroff' && Object.keys(st).length === 2);
  t('limpia los colores ANSI', LB.limpiaAnsi('\x1b[0;32mok\x1b[0m') === 'ok');

  // ---- Terminal ----
  t('línea de terminal para zsh/bash con comillas', LB.comandoTerminal("/U/a b'c/lab", '/opt/homebrew/bin/vagrant', 'victima', 'darwin') === "cd '/U/a b'\\''c/lab' && '/opt/homebrew/bin/vagrant' ssh victima");
  t('línea de terminal para PowerShell; Windows invitado con rdp', LB.comandoTerminal("C:\\x y\\lab", 'C:\\V\\vagrant.exe', 'winsrv', 'win32', true) === "Set-Location -LiteralPath 'C:\\x y\\lab'; & 'C:\\V\\vagrant.exe' rdp winsrv");
  t('no acepta una máquina con caracteres de shell', (() => { try { LB.comandoTerminal('/x', 'vagrant', 'a;rm', 'darwin'); return false; } catch { return true; } })());

  // ---- Laboratorios del Brain ----
  const nota = 'Intro del laboratorio.\n\n## Vagrantfile\n```ruby\nVagrant.configure("2") do |config|\n  config.vm.define "web" do |w|\n    w.vm.box = "bento/ubuntu-24.04"\n    w.vm.network "private_network", ip: "192.168.56.200"\n  end\n  config.vm.define "db" do |d|\n    d.vm.box = "bento/debian-12"\n  end\nend\n```\n\n## Comprobar nginx\nMira si responde.\nmáquina: web\n```bash\ncurl -sI localhost\n```\n\n## Solo leer\nTexto sin comando.\n';
  const lb = LB.labDeNota({ title: 'BRS · Lab · Web y BD', type: 'laboratorio' }, nota, '02-Asignaturas/brs/recursos/lab-web.md');
  t('lee el Vagrantfile, las máquinas y su IP', lb && lb.vagrantfile.startsWith('Vagrant.configure') && lb.maquinas.map(m => m.nombre).join() === 'web,db' && lb.maquinas[0].ip === '192.168.56.200');
  t('ejercicios con comando y máquina; el apartado del Vagrantfile no cuenta', lb.ejercicios.length === 2 && lb.ejercicios[0].maquina === 'web' && lb.ejercicios[0].comando === 'curl -sI localhost' && !lb.ejercicios[1].comando);
  t('sigla de la carpeta y id estable', lb.sigla === 'brs' && /^brain-[0-9a-f]{10}$/.test(lb.id) && LB.labDeNota({}, nota, '02-Asignaturas/brs/recursos/lab-web.md').id === lb.id);
  t('sin bloque ruby con Vagrant.configure no es laboratorio', LB.labDeNota({}, '## a\n```ruby\nputs 1\n```', 'x.md') === null);

  // ---- Carpeta y Vagrantfile editado a mano ----
  const p1 = LB.prepara(base, he); const vfF = path.join(p1.dir, 'Vagrantfile');
  t('crea la carpeta y el Vagrantfile', fs.readFileSync(vfF, 'utf8') === vf && !p1.editado);
  fs.writeFileSync(vfF, vf + '\n# mi cambio\n');
  const p2 = LB.prepara(base, he); t('si lo editas a mano no lo pisa', p2.editado && fs.readFileSync(vfF, 'utf8').includes('# mi cambio'));
  const p3 = LB.prepara(base, he, { restaurar: true }); t('«Restaurar» vuelve al generado', !p3.editado && fs.readFileSync(vfF, 'utf8') === vf);
  t('rechaza ids con ../', (() => { try { LB.carpeta(base, '../fuera'); return false; } catch { return true; } })());
  t('sin máquinas creadas', LB.maquinasCreadas(p1.dir).length === 0);
  fs.mkdirSync(path.join(p1.dir, '.vagrant', 'machines', 'victima', 'virtualbox'), { recursive: true }); fs.writeFileSync(path.join(p1.dir, '.vagrant', 'machines', 'victima', 'virtualbox', 'id'), 'uuid');
  fs.mkdirSync(path.join(p1.dir, '.vagrant', 'machines', 'atacante', 'virtualbox'), { recursive: true });
  t('detecta las máquinas creadas por su fichero id', JSON.stringify(LB.maquinasCreadas(p1.dir)) === '["victima"]');

  // ---- Ejecución con un vagrant simulado ----
  const falso = path.join(base, 'vagrant-falso.js');
  fs.writeFileSync(falso, `const a = process.argv.slice(2); if (a[0] === 'up') { process.stdout.write('\\x1b[0;32mBringing machine up\\x1b[0m\\nProgress: 10%\\rProgress: 90%\\r'); setTimeout(() => { console.log('\\nlisto en ' + process.cwd()); process.exit(0); }, 150); }
else if (a[0] === 'falla') { console.error('Error: box not found'); process.exit(3); }
else if (a[0] === 'largo') { process.on('SIGINT', () => { console.log('interrumpido'); process.exit(1); }); setInterval(() => process.stdout.write('.'), 50); }
else { console.log(JSON.stringify(a)); }`);
  const trozos = [], fines = [];
  const ej = new LB.Ejecutor({ alSalida: (id, t) => trozos.push([id, t]), alSalir: (id, e, r) => fines.push([id, e, r]) });
  const r1 = await ej.lanza('he-web', process.execPath, p1.dir, [falso, 'up'], { etiqueta: 'up' });
  t('lanza vagrant en la carpeta del laboratorio y termina bien', r1.ok && r1.code === 0 && r1.salida.includes('listo en') && fs.realpathSync(r1.salida.match(/listo en (.+)/)[1].trim()) === fs.realpathSync(p1.dir));
  t('salida sin colores, a trozos y con el final', !trozos.some(([, x]) => /\x1b/.test(x)) && trozos.map(([, x]) => x).join('').includes('✓ Hecho') && fines[0][1] === 'up');
  t('añade --no-color y anota la orden', ej.registro('he-web').includes('vagrant-falso.js up --no-color') && trozos.length > 0);
  const r2 = await ej.lanza('he-web', process.execPath, p1.dir, [falso, 'falla']);
  t('código de error de vagrant', !r2.ok && r2.code === 3 && ej.registro('he-web').includes('código 3') && ej.registro('he-web').includes('box not found'));
  const pr = ej.lanza('lab2', process.execPath, p1.dir, [falso, 'largo']); await sleep(250);
  t('ocupado mientras corre; una segunda operación se rechaza', ej.ocupado('lab2') && (await ej.lanza('lab2', process.execPath, p1.dir, [falso, 'up'])).ok === false);
  ej.cancela('lab2'); const r3 = await Promise.race([pr, sleep(4000).then(() => null)]); if (!r3) { ej.cancela('lab2'); await pr; }
  t('cancelar para la operación y lo marca', r3 && r3.cancelado && !ej.ocupado('lab2'));
  const r4 = await ej.lanza('lab3', path.join(base, 'no-existe-vagrant'), p1.dir, ['up']);
  t('sin vagrant: error claro y sin quedarse ocupado', !r4.ok && !ej.ocupado('lab3') && /No encuentro vagrant|ENOENT/.test(ej.registro('lab3')));
  const env = new LB.Ejecutor({ plat: 'darwin', env: { PATH: '/usr/bin', HOME: '/Users/x' } }).entorno();
  t('el entorno añade Homebrew al PATH (VBoxManage en /usr/local/bin) y desactiva la comprobación de versión', env.PATH.startsWith('/opt/homebrew/bin:/usr/local/bin:') && env.VAGRANT_CHECKPOINT_DISABLE === '1');

  // ---- Laboratorios propios ----
  fs.writeFileSync(path.join(base, 'propios.json'), JSON.stringify([{ id: 'mio-prueba', titulo: 'Mío', maquinas: [{ nombre: 'a', box: 'debian', ip: '192.168.56.150' }] }, { id: 'mio-malo', titulo: 'Malo', maquinas: [{ nombre: 'A B', box: 'x' }] }]));
  const c2 = LB.catalogo(base); t('propios válidos al final del catálogo; los inválidos se ignoran', c2.length === cat.length + 1 && c2[c2.length - 1].origen === 'propio');
  t('slug para el id', LB.slug('Práctica 3 · BRS ¡ya!') === 'practica-3-brs-ya');

  await require('./laboratorio-imagenes.part.js')({ t, LB, cat, base, fs, path, sleep });
  fs.rmSync(base, { recursive: true, force: true });
  console.log('ok', ok, 'ko', ko);
})().catch(e => { console.log('FALLA excepción', e && e.stack); console.log('ok', ok, 'ko', ko + 1); process.exit(1); });
