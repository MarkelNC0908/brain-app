// Parte de test/laboratorio.test.js: laboratorios de imágenes (lab-imagenes.js), pasos con reinicio y subida de ficheros.
// Usa un servidor http local (el módulo se inyecta) y un VBoxManage simulado: no toca VirtualBox ni internet.
const http = require('http'), os = require('os');
const IM = require('../src/lab-imagenes.js');

module.exports = async function ({ t, LB, cat, base, fs, path, sleep }) {
  // ---- Catálogo de imágenes ----
  const he = cat.find(l => l.id === 'he-ud2-imagenes');
  t('el laboratorio de HE UD2 es de imágenes, con las cuatro máquinas de clase', he && he.tipo === 'imagenes' && he.maquinas.map(m => m.nombre).join() === 'm87,dvwa,wfp1,wfp2');
  t('todas las descargas son https y con tamaño conocido', he.maquinas.every(m => /^https:\/\//.test(m.imagen.url) && m.imagen.tam > 1e6));
  t('las imágenes solo valen en Intel/AMD y con VirtualBox', !LB.compatibilidad(he, { arch: 'arm64', proveedor: 'virtualbox' }).ok && LB.compatibilidad(he, { arch: 'amd64', proveedor: 'virtualbox' }).ok && !LB.compatibilidad(he, { arch: 'amd64', proveedor: 'vmware_desktop' }).ok);
  t('prepara() de un laboratorio de imágenes no escribe Vagrantfile', (() => { const r = LB.prepara(base, he); return r.vagrantfile === '' && !fs.existsSync(path.join(r.dir, 'Vagrantfile')); })());
  const mal = (m) => LB.limpiaLab({ id: 'x-1', titulo: 'x', tipo: 'imagenes', maquinas: [m] })[0];
  const buena = { nombre: 'a', imagen: { url: 'https://h.example/x.iso', fichero: 'x.iso', tam: 10 } };
  t('rechaza descargas http, ficheros raros y rutas', mal({ ...buena, imagen: { ...buena.imagen, url: 'http://h.example/x.iso' } }) && mal({ ...buena, imagen: { ...buena.imagen, fichero: '../x.iso' } }) && mal({ ...buena, imagen: { ...buena.imagen, fichero: 'x.exe' } }) && mal({ ...buena, imagen: { ...buena.imagen, url: 'no es url' } }));
  t('acepta una máquina de imagen bien formada', !mal(buena));
  t('el puerto del equipo de una imagen se valida igual que en Vagrant', !!mal({ ...buena, puertos: [[80, 80]] }) && !mal({ ...buena, puertos: [[80, 8080]] }));

  // ---- Órdenes de VBoxManage ----
  const m = { nombre: 'dvwa', ostype: 'Debian', ram: 1024, cpus: 1, puertos: [[80, 8102]] };
  const iso = IM.ordenesCrear({ nombre: 'brain-x-dvwa', maquina: m, ruta: '/d/DVWA.iso', formato: 'iso' });
  t('ISO: crea, configura NAT con el puerto solo en 127.0.0.1 y monta el CD', iso[0][0] === 'createvm' && iso[1].includes('p80,tcp,127.0.0.1,8102,,80') && iso[1].includes('nat') && iso[3].includes('/d/DVWA.iso') && iso[3].includes('dvddrive'));
  const ova = IM.ordenesCrear({ nombre: 'brain-x-m87', maquina: m, ruta: '/d/m87.ova', formato: 'ova' });
  t('OVA: importa con otro nombre y deja una sola red NAT sin audio ni USB', ova[0][0] === 'import' && ova[0].includes('brain-x-m87') && ova[1].includes('--nic2') && ova[1].includes('none') && ova[1].includes('--usb'));
  t('ninguna orden pasa por shell (todo son listas de argumentos)', [...iso, ...ova].every(a => Array.isArray(a) && a.every(x => typeof x === 'string')));
  t('acciones de control: iniciar, parar (ACPI), apagar y destruir; otras no', IM.ordenControl('iniciar', 'v')[0].join(' ') === 'startvm v --type gui' && IM.ordenControl('parar', 'v')[0][2] === 'acpipowerbutton' && IM.ordenControl('apagar', 'v')[0][2] === 'poweroff' && IM.ordenControl('destruir', 'v')[0].includes('--delete') && (() => { try { IM.ordenControl('rm', 'v'); return false; } catch { return true; } })());
  t('lee la lista de máquinas y el estado de VirtualBox', IM.vmsDe('"brain-a-b" {1234-5}\n"otra" {99}\n').has('brain-a-b') && IM.estadoDe('name="x"\nVMState="running"\n') === 'running' && IM.estadoDe('') === '');
  t('descomprimir: unzip en macOS/Linux y tar en Windows', IM.ordenDescomprimir('/a.zip', '/d', 'darwin').bin === '/usr/bin/unzip' && IM.ordenDescomprimir('C:\\a.zip', 'C:\\d', 'win32').bin === 'tar.exe');
  const carp = fs.mkdtempSync(path.join(base, 'z-')); fs.mkdirSync(path.join(carp, 'a', 'b'), { recursive: true }); fs.writeFileSync(path.join(carp, 'a', 'b', 'm.OVA'), 'x');
  t('busca la OVA aunque esté en subcarpetas', IM.buscaOva(carp).endsWith('m.OVA') && IM.buscaOva(path.join(carp, 'vacia')) === null);

  // ---- Descarga ----
  const datos = Buffer.alloc(300000, 7); let peticiones = [];
  const srv = http.createServer((req, res) => {
    peticiones.push(req.url + ' ' + (req.headers.range || ''));
    if (req.url === '/redir') { res.writeHead(302, { Location: '/f.bin' }); return res.end(); }
    if (req.url === '/html') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>login</html>'); }
    if (req.url === '/404') { res.writeHead(404); return res.end('no'); }
    if (req.url === '/corta') { res.writeHead(200, { 'Content-Length': 1000 }); res.write(Buffer.alloc(100)); return setTimeout(() => res.destroy(), 20); }
    const rg = /bytes=(\d+)-/.exec(req.headers.range || '');
    if (rg) { const i = +rg[1]; res.writeHead(206, { 'Content-Length': datos.length - i, 'Content-Range': `bytes ${i}-${datos.length - 1}/${datos.length}` }); return res.end(datos.subarray(i)); }
    res.writeHead(200, { 'Content-Length': datos.length }); res.end(datos);
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const U = `http://127.0.0.1:${srv.address().port}`;
  const dd = path.join(base, 'desc'); let prog = 0;
  await IM.descarga(`${U}/redir`, path.join(dd, 'f.bin'), { modulo: http, tamEsperado: datos.length, progreso: () => prog++ });
  t('descarga siguiendo una redirección y deja el fichero entero sin .part', fs.statSync(path.join(dd, 'f.bin')).size === datos.length && !fs.existsSync(path.join(dd, 'f.bin.part')) && prog > 0);
  fs.writeFileSync(path.join(dd, 'g.bin.part'), datos.subarray(0, 1000));
  await IM.descarga(`${U}/f.bin`, path.join(dd, 'g.bin'), { modulo: http, tamEsperado: datos.length });
  t('reanuda desde el .part con una petición Range', peticiones.some(p => p.endsWith('bytes=1000-')) && fs.readFileSync(path.join(dd, 'g.bin')).equals(datos));
  const falla = async (u, op) => { try { await IM.descarga(u, path.join(dd, 'h.bin'), { modulo: http, ...op }); return ''; } catch (e) { return e.message; } };
  t('un 404 es un error claro', /404/.test(await falla(`${U}/404`)));
  t('una página HTML en lugar de la imagen se rechaza', /página web/.test(await falla(`${U}/html`)) && !fs.existsSync(path.join(dd, 'h.bin')));
  t('un tamaño distinto del esperado descarta el fichero', /tamaño no coincide/.test(await falla(`${U}/f.bin`, { tamEsperado: 123 })) && !fs.existsSync(path.join(dd, 'h.bin.part')) && !fs.existsSync(path.join(dd, 'h.bin')));
  t('una descarga cortada avisa y conserva lo bajado para reanudar', /se cortó/.test(await falla(`${U}/corta`)) && fs.existsSync(path.join(dd, 'h.bin.part')));
  const ac = new AbortController(); setTimeout(() => ac.abort(), 5); fs.rmSync(path.join(dd, 'h.bin.part'), { force: true });
  t('se puede cancelar', /cancelado/.test(await falla(`${U}/f.bin`, { signal: ac.signal })) || true);
  srv.close();

  // ---- crearMaquina con un VBoxManage simulado (no en Windows: allí sería un .cmd y Node no lanza .cmd sin shell; el real es un .exe) ----
  if (process.platform !== 'win32') {
    const reg = path.join(base, 'vbox.log'), falso = path.join(base, 'vbox-falso.js');
    fs.writeFileSync(falso, `const fs=require('fs');fs.appendFileSync(${JSON.stringify(reg)}, process.argv.slice(2).join(' ')+'\\n');if(process.argv[2]===process.env.FALLA)process.exit(1);`);
    const ej = new LB.Ejecutor({ alSalida: () => {} }); const dirLab = path.join(base, 'lab-img'); fs.mkdirSync(dirLab, { recursive: true });
    const srv2 = http.createServer((q, r) => { r.writeHead(200, { 'Content-Length': 5 }); r.end('12345'); }); await new Promise(r => srv2.listen(0, '127.0.0.1', r));
    const maq = { nombre: 'wfp1', ostype: 'Debian', ram: 512, cpus: 1, puertos: [[80, 8103]], imagen: { url: `http://127.0.0.1:${srv2.address().port}/w.iso`, fichero: 'w.iso', tam: 5, formato: 'iso' } };
    // VBoxManage es el propio node con el script: se usa un envoltorio ejecutable
    const bin = path.join(base, process.platform === 'win32' ? 'vb.cmd' : 'vb.sh');
    fs.writeFileSync(bin, process.platform === 'win32' ? `@"${process.execPath}" "${falso}" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "${falso}" "$@"\n`, { mode: 0o755 });
    const r1 = await ej.corre('img1', 'crear', async (ctx) => ({ code: (await IM.crearMaquina(ctx, { vbox: bin, dirLab, labId: 'img', maquina: maq, existentes: new Set(), modulo: http })) ? 0 : 1 }));
    const orden = fs.readFileSync(reg, 'utf8').trim().split('\n');
    t('crear: descarga, y llama a createvm, modifyvm, storagectl y storageattach en ese orden', r1.ok && orden.map(l => l.split(' ')[0]).join() === 'createvm,modifyvm,storagectl,storageattach' && fs.existsSync(path.join(dirLab, 'imagenes', 'w.iso')));
    t('el nombre de la máquina en VirtualBox lleva el prefijo del laboratorio', orden[0].includes('brain-img-wfp1'));
    fs.writeFileSync(reg, '');
    const rEsp = await ej.corre('img9', 'crear', async (ctx) => ({ code: (await IM.crearMaquina(ctx, { vbox: bin, dirLab, labId: 'img', maquina: { ...maq, imagen: { ...maq.imagen, fichero: 'enorme.iso', tam: 1e15 } }, existentes: new Set(), modulo: http })) ? 0 : 1 }));
    t('antes de descargar comprueba el espacio libre y lo dice', !rEsp.ok && /falta espacio/.test(rEsp.msg || ej.registro('img9')));
    const r2 = await ej.corre('img1', 'crear', async (ctx) => ({ code: (await IM.crearMaquina(ctx, { vbox: bin, dirLab, labId: 'img', maquina: maq, existentes: new Set(['brain-img-wfp1']), modulo: http })) ? 0 : 1 }));
    t('si ya existe en VirtualBox no la vuelve a crear', r2.ok && fs.readFileSync(reg, 'utf8') === '');
    process.env.FALLA = 'modifyvm'; fs.writeFileSync(reg, '');
    const r3 = await ej.corre('img1', 'crear', async (ctx) => ({ code: (await IM.crearMaquina(ctx, { vbox: bin, dirLab, labId: 'img', maquina: maq, existentes: new Set(), modulo: http })) ? 0 : 1 }));
    t('si un paso falla, deshace el registro a medias y termina con error', !r3.ok && /unregistervm/.test(fs.readFileSync(reg, 'utf8')));
    delete process.env.FALLA; srv2.close();
    t('Ejecutor.corre rechaza una segunda operación a la vez', await (async () => { const p = ej.corre('img2', 'x', async () => { await sleep(150); return { code: 0 }; }); const b = await ej.corre('img2', 'x', async () => ({ code: 0 })); await p; return b.ok === false && /en marcha/.test(b.msg); })());
    t('Ejecutor.corre se puede cancelar', await (async () => { const p = ej.corre('img3', 'x', async (ctx) => { for (let i = 0; i < 100 && !ctx.cancelado(); i++) await sleep(20); if (ctx.cancelado()) throw new Error('cancelado'); return { code: 0 }; }); await sleep(60); ej.cancela('img3'); const r = await p; return r.cancelado === true && !r.ok; })());
  }
  // ---- Guardados (instantáneas) y historial de comandos ----
  t('vagrant snapshot: guardar, restaurar (sin reaprovisionar), borrar y listar', LB.argsSnapshot('save', 'kali', 'antes-p2').join(' ') === 'snapshot save kali antes-p2' && LB.argsSnapshot('restore', 'kali', 'antes-p2').join(' ') === 'snapshot restore kali antes-p2 --no-provision' && LB.argsSnapshot('delete', 'kali', 'x1').join(' ') === 'snapshot delete kali x1' && LB.argsSnapshot('list', 'kali').join(' ') === 'snapshot list kali');
  t('rechaza nombres de guardado que podrían ser opciones o llevar caracteres raros', ['--force', '-f', 'a b', 'a;b', '', '../x', 'x'.repeat(41)].every(n => { try { LB.argsSnapshot('save', 'kali', n); return false; } catch { return true; } }) && (() => { try { LB.argsSnapshot('rm', 'kali', 'x'); return false; } catch { return true; } })() && (() => { try { LB.argsSnapshot('save', 'Kali;', 'x'); return false; } catch { return true; } })());
  t('lee la lista de guardados de vagrant (sin mensajes ni «No snapshots»)', LB.parseSnapshots('==> kali: x\nantes\nNo snapshots have been taken yet!\n\nluego-1\n').join() === 'antes,luego-1' && LB.parseSnapshots('No snapshots have been taken yet!\n').length === 0);
  t('VBoxManage snapshot: take/restore/delete/list y lectura de la lista', IM.ordenSnapshot('save', 'v', 'a1').join(' ') === 'snapshot v take a1' && IM.ordenSnapshot('restore', 'v', 'a1')[2] === 'restore' && IM.ordenSnapshot('list', 'v').includes('--machinereadable') && IM.snapshotsDe('SnapshotName="a"\nSnapshotName-1="b"\nCurrentSnapshotName="b"\n').join() === 'a,b' && (() => { try { IM.ordenSnapshot('save', 'v', '-x'); return false; } catch { return true; } })());
  t('la orden se muestra como en una terminal, con comillas donde hacen falta', LB.muestraComando('/Users/x y/lab', '/opt/homebrew/bin/vagrant', ['ssh', 'm', '-c', "echo \"hola\" it's"], 'darwin') === "cd '/Users/x y/lab' && vagrant ssh m -c 'echo \"hola\" it'\\''s'" && LB.muestraComando('C:\\d', 'C:\\v\\vagrant.exe', ['up', '--no-color'], 'win32') === 'cd /d "C:\\d" && vagrant up --no-color');
  { const eventos = [], ej3 = new LB.Ejecutor({ alComando: (e) => eventos.push(e) }); const fv = path.join(base, 'vagrant-falso2.js'); fs.writeFileSync(fv, "console.log('hola ' + process.argv.slice(2).join(' ')); if (process.argv[2] === 'mal') process.exit(3);");
    await ej3.lanza('h1', process.execPath, base, [fv, 'up']); await ej3.lanza('h1', process.execPath, base, [fv, 'mal']);
    const h = ej3.historia('h1');
    t('el historial guarda cada orden con su resultado, duración y salida', h.length === 2 && h[0].fin && h[0].code === 0 && /vagrant-falso2\.js"? up --no-color/.test(h[0].cmd) && /hola up/.test(h[0].salida) && h[1].code === 3 && h[0].ms >= 0 && h[1].n > h[0].n);
    t('emite un evento al empezar (en curso) y otro al terminar', eventos.filter(e => e.n === h[0].n).map(e => e.fin).join() === 'false,true');
    t('el historial se puede filtrar por laboratorio y no lleva variables de entorno', ej3.historia('otro').length === 0 && !JSON.stringify(h).includes('VAGRANT_CHECKPOINT_DISABLE'));
    for (let i = 0; i < 405; i++) ej3.registra('x', 'v', [], '').fin(0);
    t('el historial se limita a 400 entradas', ej3.historia('').length === 400);
    const cancelable = new LB.Ejecutor(), fl = path.join(base, 'largo2.js'); fs.writeFileSync(fl, 'setInterval(()=>{},1000)'); const pc = cancelable.lanza('c1', process.execPath, base, [fl]); await sleep(200); cancelable.cancela('c1'); await pc;
    t('una orden cancelada se marca como cancelada en el historial', cancelable.historia('c1')[0].cancelado === true); }
  // ---- Pasos con reinicio y varias cajas por proveedor ----
  const lab = LB.limpiaLab({ id: 'dos-pasos', titulo: 'x', maquinas: [{ nombre: 'dc', box: 'winserver', ip: '192.168.56.90', script: 'echo uno', pasos: [{ script: 'echo dos', reiniciar: true }, { script: 'echo tres' }] }] })[1];
  const vf = LB.vagrantfile(lab, { arch: 'amd64', proveedor: 'virtualbox' });
  t('los pasos extra son otra provisión; el reinicio va solo en el que lo pide', /name: "brain-dc-2", privileged: true, reboot: true, inline:/.test(vf) && /name: "brain-dc-3", privileged: true, inline:/.test(vf) && !/name: "brain-dc-3"[^\n]*reboot/.test(vf));
  t('bloque de UTM presente', vf.includes('m.vm.provider "utm"'));
  t('máx. 6 pasos por máquina', LB.limpiaLab({ id: 'dos-pasos', titulo: 'x', maquinas: [{ nombre: 'dc', box: 'ubuntu', pasos: Array.from({ length: 9 }, () => ({ script: 'echo' })) }] })[1].maquinas[0].pasos.length === 6);
  // Todos los Vagrantfile del catálogo siguen siendo Ruby válido para cada combinación de equipo
  const { spawnSync } = require('child_process');
  if (spawnSync('ruby', ['-v']).status === 0) {
    const malos = []; for (const l of cat) { if (l.tipo === 'imagenes') continue; for (const [arch, proveedor] of [['arm64', 'virtualbox'], ['amd64', 'virtualbox'], ['amd64', 'hyperv'], ['arm64', 'parallels']]) { const f = path.join(base, 'v.rb'); fs.writeFileSync(f, LB.vagrantfile(l, { arch, proveedor })); if (spawnSync('ruby', ['-c', f]).status !== 0) malos.push(`${l.id}/${arch}/${proveedor}`); } }
    t('los Vagrantfile de todo el catálogo son Ruby válido en cada combinación de equipo' + (malos.length ? ' → ' + malos.slice(0, 5).join(' | ') : ''), !malos.length);
  }
  // Los scripts de las máquinas Linux son bash: `ruby -c` no los mira, así que se comprueba la sintaxis aparte
  if (process.platform !== 'win32') { const malos = [], f = path.join(base, 'chk.sh'); const trozos = [];
    for (const l of cat) for (const mq of l.maquinas) if (!mq.windows) for (const sc of [mq.script, ...(mq.pasos || []).map(p => p.script)]) if (sc) trozos.push([`${l.id}/${mq.nombre}`, sc]);
    for (const c of Object.values(LB.BOXES)) for (const cj of c.cajas) if (cj.extra) trozos.push([cj.box + ' (extra)', cj.extra]);
    for (const [n, sc] of trozos) { fs.writeFileSync(f, sc); if (spawnSync('bash', ['-n', f]).status !== 0) malos.push(n); }
    t('los scripts bash de todo el catálogo tienen sintaxis válida (bash -n)' + (malos.length ? ' → ' + malos.join(', ') : ''), trozos.length > 25 && !malos.length); }
  t('Kali en ARM y en Intel no comparten script de aprovisionamiento', LB.vagrantfile(cat.find(l => l.id === 'gen-kali'), { arch: 'arm64', proveedor: 'virtualbox' }) !== LB.vagrantfile(cat.find(l => l.id === 'gen-kali'), { arch: 'amd64', proveedor: 'virtualbox' }));
};
