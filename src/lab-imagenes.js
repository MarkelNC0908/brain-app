// ---------- Laboratorios de imágenes (ISO, OVA o ZIP con una OVA) en VirtualBox ----------
// Algunas máquinas de clase no son cajas de Vagrant sino ficheros que da el profesor: DVWA en ISO, Web for Pentester, la máquina de la práctica (ZIP con una OVA).
// Aquí se descargan (https), se descomprimen si hace falta y se crean directamente en VirtualBox con VBoxManage.
// Red: NAT con los puertos reenviados solo a 127.0.0.1 (la máquina no se ve desde la red de tu casa ni ella ve el resto de tus equipos).
// Sin dependencias de Electron: las pruebas usan un `spawn` y un servidor https/http de prueba.
const fs = require('fs'), path = require('path');

const nombreVM = (labId, maq) => `brain-${labId}-${maq}`.slice(0, 60);
const dirImagenes = (dirLab) => path.join(dirLab, 'imagenes');

// ---- Descarga con progreso, reanudable en el mismo fichero .part, con límite de redirecciones ----
// opciones: modulo (https por defecto; las pruebas pasan http), signal (AbortSignal), progreso(bytes, total)
function descarga(url, destino, { modulo, signal, progreso, redirs = 5, tamEsperado = 0 } = {}) {
  const https = modulo || require('https');
  return new Promise((res, rej) => {
    if (signal && signal.aborted) return rej(new Error('cancelado'));
    fs.mkdirSync(path.dirname(destino), { recursive: true });
    const parcial = destino + '.part'; let ya = 0; try { ya = fs.statSync(parcial).size; } catch {}
    const cab = { 'User-Agent': 'Mozilla/5.0 (Brain laboratorio)', Accept: '*/*' }; if (ya > 0) cab.Range = `bytes=${ya}-`;
    const req = https.get(url, { headers: cab }, (r) => {
      if ([301, 302, 303, 307, 308].includes(r.statusCode) && r.headers.location) {
        r.resume(); if (redirs <= 0) return rej(new Error('demasiadas redirecciones'));
        let sig; try { sig = new URL(r.headers.location, url).href; } catch { return rej(new Error('redirección no válida')); }
        if (!/^https:/i.test(sig) && !modulo) return rej(new Error('la descarga redirige a una dirección que no es https'));
        return descarga(sig, destino, { modulo, signal, progreso, redirs: redirs - 1, tamEsperado }).then(res, rej);
      }
      if (r.statusCode === 416 && ya > 0) { r.resume(); try { fs.unlinkSync(parcial); } catch {} return descarga(url, destino, { modulo, signal, progreso, redirs, tamEsperado }).then(res, rej); }   // el .part no encaja: se empieza de nuevo
      if (r.statusCode !== 200 && r.statusCode !== 206) { r.resume(); return rej(new Error(`el servidor respondió ${r.statusCode}`)); }
      if (/text\/html/i.test(r.headers['content-type'] || '')) { r.resume(); try { fs.unlinkSync(parcial); } catch {} return rej(new Error('el servidor devolvió una página web y no la imagen (¿ha cambiado el enlace o pide iniciar sesión?)')); }
      const reanuda = r.statusCode === 206, total = (parseInt(r.headers['content-length'], 10) || 0) + (reanuda ? ya : 0);
      if (!reanuda) ya = 0;
      const limite = 64 * 1024 ** 3; if (total > limite) { r.resume(); return rej(new Error('el fichero es demasiado grande')); }
      const f = fs.createWriteStream(parcial, { flags: reanuda ? 'a' : 'w' }); let n = ya, ult = 0;
      r.on('data', (d) => { n += d.length; const t = Date.now(); if (progreso && t - ult > 500) { ult = t; progreso(n, total); } });
      r.on('error', (e) => { f.end(); rej(new Error(/aborted|reset|socket/i.test(e.message) ? 'la descarga se cortó; vuelve a pulsar para continuar donde se quedó' : e.message)); });   // lo bajado se conserva en el .part
      r.pipe(f);
      f.on('finish', () => {
        if (total && n < total) return rej(new Error('la descarga se cortó; vuelve a pulsar para continuar donde se quedó'));
        if (tamEsperado && n !== tamEsperado) { try { fs.unlinkSync(parcial); } catch {} return rej(new Error(`el tamaño no coincide (${n} frente a ${tamEsperado} bytes): se descarta, vuelve a intentarlo`)); }
        try { fs.renameSync(parcial, destino); } catch (e) { return rej(e); }
        progreso && progreso(n, total || n); res({ bytes: n });
      });
      f.on('error', rej);
    });
    req.on('error', rej); req.setTimeout(60000, () => req.destroy(new Error('sin respuesta del servidor (60 s)')));
    if (signal) signal.addEventListener('abort', () => req.destroy(new Error('cancelado')), { once: true });
  });
}
// sha256 de un fichero grande sin cargarlo en memoria
function sha256De(f, signal) {
  return new Promise((res, rej) => {
    const h = require('crypto').createHash('sha256'), r = fs.createReadStream(f);
    r.on('data', d => { if (signal && signal.aborted) r.destroy(new Error('cancelado')); h.update(d); }); r.on('error', rej); r.on('end', () => res(h.digest('hex')));
  });
}
const mb = (n) => (n / 1048576).toFixed(0) + ' MB';

// ---- Descompresión de un ZIP con el programa del sistema (los ZIP de máquinas pesan casi un giga: no se carga en memoria) ----
function ordenDescomprimir(zip, destino, plat = process.platform) {
  if (plat === 'win32') return { bin: 'tar.exe', args: ['-xf', zip, '-C', destino] };   // tar de Windows (bsdtar) lee .zip
  return { bin: plat === 'darwin' ? '/usr/bin/unzip' : 'unzip', args: ['-o', '-q', zip, '-d', destino] };
}
// Primer .ova / .ovf dentro de una carpeta (no entra en subcarpetas de más de 3 niveles ni sigue enlaces)
function buscaOva(dir, nivel = 0) {
  let ents; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of ents) if (e.isFile() && /\.(ova|ovf)$/i.test(e.name)) return path.join(dir, e.name);
  if (nivel < 3) for (const e of ents) if (e.isDirectory() && !e.isSymbolicLink()) { const r = buscaOva(path.join(dir, e.name), nivel + 1); if (r) return r; }
  return null;
}

// ---- Órdenes de VBoxManage (todo como lista de argumentos, sin shell) ----
const natpf = (puertos) => (puertos || []).flatMap(([g, h]) => ['--natpf1', `p${g},tcp,127.0.0.1,${h},,${g}`]);
function ordenesCrear({ nombre, maquina, ruta, formato, discoRuta }) {
  const vm = nombre, arm = maquina.arch === 'arm64';
  if (formato === 'iso') {
    const o = [
      ['createvm', '--name', vm, ...(arm ? ['--platform-architecture', 'arm'] : []), '--ostype', maquina.ostype || (arm ? 'Other_arm64' : 'Linux'), '--register'],
      ['modifyvm', vm, '--memory', String(maquina.ram), '--cpus', String(maquina.cpus), '--nic1', 'nat', ...natpf(maquina.puertos), ...(arm ? ['--firmware', 'efi', '--graphicscontroller', 'vmsvga'] : []), '--boot1', 'dvd', '--boot2', maquina.disco ? 'disk' : 'none', '--boot3', 'none', '--boot4', 'none', '--audio-driver', 'none', '--usb', 'off'],
      ['storagectl', vm, '--name', 'SATA', '--add', 'sata', '--controller', 'IntelAhci'],
    ];
    if (maquina.disco && discoRuta) o.push(['createmedium', 'disk', '--filename', discoRuta, '--size', String(maquina.disco * 1024), '--format', 'VDI'], ['storageattach', vm, '--storagectl', 'SATA', '--port', '0', '--device', '0', '--type', 'hdd', '--medium', discoRuta]);
    o.push(['storageattach', vm, '--storagectl', 'SATA', '--port', '1', '--device', '0', '--type', 'dvddrive', '--medium', ruta]);
    return o;
  }
  // OVA/OVF: se importa y se deja con una sola red NAT, sin audio ni USB
  return [
    ['import', ruta, '--vsys', '0', '--vmname', vm, '--memory', String(maquina.ram), '--cpus', String(maquina.cpus)],
    ['modifyvm', vm, '--nic1', 'nat', ...natpf(maquina.puertos), '--nic2', 'none', '--nic3', 'none', '--nic4', 'none', '--audio-driver', 'none', '--usb', 'off'],
  ];
}
const ACCIONES_IMG = { iniciar: 'iniciar', parar: 'parar', apagar: 'apagar', destruir: 'destruir', crear: 'crear' };
function ordenControl(accion, vm) {
  switch (accion) {
    case 'iniciar': return [['startvm', vm, '--type', 'gui']];
    case 'parar': return [['controlvm', vm, 'acpipowerbutton']];
    case 'apagar': return [['controlvm', vm, 'poweroff']];
    case 'destruir': return [['unregistervm', vm, '--delete']];
    default: throw new Error('acción no permitida');
  }
}
// Guardados (instantáneas) de VirtualBox: la máquina debe estar apagada para restaurar
const SNAP_IMG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
function ordenSnapshot(op, vm, nombre) {
  if (op === 'list') return ['snapshot', vm, 'list', '--machinereadable'];
  if (!['save', 'restore', 'delete'].includes(op)) throw new Error('acción no permitida');
  if (!SNAP_IMG_RE.test(nombre || '')) throw new Error('nombre de guardado no válido');
  return ['snapshot', vm, op === 'save' ? 'take' : op, nombre];
}
const snapshotsDe = (txt) => [...new Set([...String(txt || '').matchAll(/^SnapshotName(?:-[\d-]+)?="([^"]*)"/gm)].map(m => m[1]))];
// `VBoxManage list vms` → nombres registrados; `showvminfo --machinereadable` → VMState
const vmsDe = (txt) => new Set([...String(txt || '').matchAll(/^"([^"]+)"\s+\{/gm)].map(m => m[1]));
const estadoDe = (txt) => (String(txt || '').match(/^VMState="([^"]+)"/m) || [])[1] || '';
const ESTADO_IMG = { running: 'running', poweroff: 'poweroff', aborted: 'aborted', saved: 'saved', paused: 'paused', starting: 'running', stopping: 'running' };

// ---- Operación completa «crear» de una máquina: descargar → (descomprimir) → crear en VirtualBox ----
// ctx: de Ejecutor.corre; vbox: ruta de VBoxManage; dirLab: carpeta del laboratorio; opts.modulo/plat: para pruebas
async function crearMaquina(ctx, { vbox, dirLab, labId, maquina, existentes, plat, modulo }) {
  const im = maquina.imagen, nombre = nombreVM(labId, maquina.nombre), dir = dirImagenes(dirLab);
  if (existentes && existentes.has(nombre)) { ctx.anota(`\n${maquina.nombre}: ya está creada en VirtualBox (${nombre}).\n`); return true; }
  fs.mkdirSync(dir, { recursive: true });   // carpeta de trabajo (discos de las máquinas, descomprimidos)
  const fichero = im.local || path.join(dir, im.fichero);
  // Espacio libre: la descarga, el ZIP descomprimido (otra vez su tamaño) y el disco de la máquina
  if (im.local && !fs.existsSync(fichero)) throw new Error(`no encuentro el fichero ${fichero} (¿se movió o está en un disco desconectado?)`);
  if (!im.local && !fs.existsSync(fichero) && im.tam) {
    const necesario = im.tam * (im.formato === 'zip' ? 3.2 : 1.5); let libre = Infinity;
    try { fs.mkdirSync(dir, { recursive: true }); const st = fs.statfsSync(dir); libre = st.bavail * st.bsize; } catch {}
    if (libre < necesario) throw new Error(`falta espacio en el disco: hacen falta unos ${mb(necesario)} libres y hay ${mb(libre)}`);
  }
  if (im.local) {
    ctx.anota(`\n${maquina.nombre}: usando el fichero local ${fichero}\n`);
    if (im.sha256) {
      ctx.anota('Comprobando el sha256…\n'); const h = await sha256De(fichero, ctx.signal);
      if (h !== im.sha256) { ctx.anota(`\n✗ El sha256 no coincide (esperado ${im.sha256.slice(0, 12)}…, calculado ${h.slice(0, 12)}…): no se crea la máquina.\n`); return false; }
      ctx.anota('sha256 correcto.\n');
    }
  } else if (fs.existsSync(fichero)) ctx.anota(`\n${maquina.nombre}: ${im.fichero} ya estaba descargado.\n`);
  else {
    ctx.anota(`\n${maquina.nombre}: descargando ${im.fichero}${im.tam ? ' (' + mb(im.tam) + ')' : ''}…\n`);
    let ult = -1;
    await descarga(im.url, fichero, { modulo, signal: ctx.signal, tamEsperado: im.tam, progreso: (n, t) => { const p = t ? Math.floor(n * 100 / t) : -1; if (p !== ult) { ult = p; ctx.anota(`\rdescargado ${mb(n)}${t ? ' de ' + mb(t) + ' (' + p + ' %)' : ''}`); } } });
    ctx.anota('\n');
  }
  let ruta = fichero, formato = im.formato;
  if (formato === 'zip') {
    const carp = path.join(dir, im.fichero.replace(/\.zip$/i, '') + '-contenido');
    let ova = buscaOva(carp);
    if (!ova) {
      ctx.anota(`${maquina.nombre}: descomprimiendo…\n`); fs.mkdirSync(carp, { recursive: true });
      const o = ordenDescomprimir(fichero, carp, plat); const r = await ctx.ejecuta(o.bin, o.args, dir);
      if (r.err || r.code !== 0) { ctx.anota(`\n✗ No se pudo descomprimir${r.err && r.err.code === 'ENOENT' ? ': falta el programa «' + o.bin + '»' : ''}.\n`); return false; }
      ova = buscaOva(carp);
    }
    if (!ova) { ctx.anota('\n✗ El ZIP no contiene ninguna máquina (.ova o .ovf).\n'); return false; }
    ruta = ova; formato = 'ova';
  }
  const discoRuta = maquina.disco && formato === 'iso' ? path.join(dir, nombre + '.vdi') : '';
  for (const args of ordenesCrear({ nombre, maquina, ruta, formato, discoRuta })) {
    if (ctx.cancelado()) throw new Error('cancelado');
    const r = await ctx.ejecuta(vbox, args, dir); if (r.err || r.code !== 0) { ctx.anota(`\n✗ VBoxManage ${args[0]} falló.\n`); if (args[0] !== 'import' && args[0] !== 'createvm') await ctx.ejecuta(vbox, ['unregistervm', nombre, '--delete'], dir); return false; }
  }
  ctx.anota(`\n✓ ${maquina.nombre} creada en VirtualBox como ${nombre}.\n`); return true;
}

module.exports = { sha256De, ordenSnapshot, snapshotsDe, nombreVM, dirImagenes, descarga, ordenDescomprimir, buscaOva, natpf, ordenesCrear, ordenControl, vmsDe, estadoDe, ESTADO_IMG, crearMaquina, ACCIONES_IMG };
