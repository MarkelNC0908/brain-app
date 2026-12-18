// Máquinas desde ISO/OVA/ZIP del propio equipo: validación, órdenes de VBoxManage (x86 y ARM), sha256 y compatibilidad.
const LB = require('../src/laboratorio.js'), LI = require('../src/lab-imagenes.js'), fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
(async () => {
  const mk = (o = {}) => LB.limpiaLab({ id: 'mi-lab', titulo: 'x', tipo: 'imagenes', maquinas: [{ nombre: 'kali', arch: 'arm64', ostype: 'Debian_arm64', disco: 20, ram: 2048, cpus: 2, imagen: { local: '/Users/a/kali arm64.iso' }, ...o }] }, 'propio');
  const [e, lab] = mk(); const m = lab && lab.maquinas[0];
  t('imagen local válida (con espacios en el nombre)', !e && m.imagen.local === path.normalize('/Users/a/kali arm64.iso') && m.imagen.fichero === 'kali_arm64.iso' && m.imagen.url === '' && m.arch === 'arm64' && m.disco === 20);
  t('ruta relativa rechazada', !!mk({ imagen: { local: 'kali.iso' } })[0]);
  t('extensión no permitida', !!mk({ imagen: { local: '/a/b.exe' } })[0]);
  t('ruta con salto de línea rechazada', !!mk({ imagen: { local: '/a/b\n.iso' } })[0]);
  t('sha256 inválido rechazado y válido aceptado', !!mk({ imagen: { local: '/a/b.iso', sha256: 'abc' } })[0] && !mk({ imagen: { local: '/a/b.iso', sha256: 'A'.repeat(64) } })[0]);
  t('disco solo en ISO', mk({ imagen: { local: '/a/b.ova' } })[1].maquinas[0].disco === 0);
  t('sin local ni url: error', !!mk({ imagen: {} })[0]);
  t('la descarga https sigue funcionando', !LB.limpiaLab({ id: 'x-lab', titulo: 'x', tipo: 'imagenes', maquinas: [{ nombre: 'a', imagen: { url: 'https://e.com/a.iso', fichero: 'a.iso' } }] })[0]);
  t('http sigue rechazado', !!LB.limpiaLab({ id: 'x-lab', titulo: 'x', tipo: 'imagenes', maquinas: [{ nombre: 'a', imagen: { url: 'http://e.com/a.iso', fichero: 'a.iso' } }] })[0]);
  // compatibilidad por arquitectura
  t('ARM en Mac ARM: compatible', LB.compatibilidad(lab, { arch: 'arm64', proveedor: 'virtualbox' }).ok);
  t('ARM en Intel: avisa', !LB.compatibilidad(lab, { arch: 'amd64', proveedor: 'virtualbox' }).ok);
  const [, l2] = mk({ arch: 'amd64', ostype: 'Ubuntu_64' });
  t('Intel en Mac ARM: avisa con el nombre', /kali/.test(LB.compatibilidad(l2, { arch: 'arm64', proveedor: 'virtualbox' }).motivos.join()));
  t('Intel en Intel: compatible', LB.compatibilidad(l2, { arch: 'amd64', proveedor: 'virtualbox' }).ok);
  // órdenes
  const o = LI.ordenesCrear({ nombre: 'brain-mi-lab-kali', maquina: m, ruta: m.imagen.local, formato: 'iso', discoRuta: '/d/k.vdi' });
  const j = (a) => a.join(' ');
  t('ARM: createvm con arquitectura arm', /createvm .*--platform-architecture arm .*--ostype Debian_arm64/.test(j(o[0])));
  t('ARM: EFI y vmsvga', /--firmware efi --graphicscontroller vmsvga/.test(j(o[1])));
  t('con disco: arranca de DVD y luego disco', /--boot1 dvd --boot2 disk/.test(j(o[1])));
  t('crea y conecta el disco y la ISO', o.some(a => a[0] === 'createmedium' && a.includes('20480')) && o.some(a => a[0] === 'storageattach' && a.includes('hdd')) && o.some(a => a[0] === 'storageattach' && a.includes('dvddrive') && a.includes(m.imagen.local)));
  const o2 = LI.ordenesCrear({ nombre: 'v', maquina: { ...m, arch: 'amd64', ostype: 'Linux_64', disco: 0 }, ruta: '/a.iso', formato: 'iso' });
  t('Intel sin disco: sin firmware EFI forzado ni disco', !/efi|platform-architecture/.test(j(o2[0]) + j(o2[1])) && !o2.some(a => a[0] === 'createmedium') && /--boot2 none/.test(j(o2[1])));
  t('OVA: import sin tocar el origen', LI.ordenesCrear({ nombre: 'v', maquina: m, ruta: '/a.ova', formato: 'ova' })[0][0] === 'import');
  // sha256 y flujo con VBoxManage simulado
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-imgp-')), f = path.join(d, 'x.iso'); fs.writeFileSync(f, 'contenido de prueba');
  const sha = crypto.createHash('sha256').update('contenido de prueba').digest('hex');
  t('sha256De', await LI.sha256De(f) === sha);
  const corre = async (sha256, existe = true) => {
    const [er, lb] = LB.limpiaLab({ id: 'mi-lab', titulo: 'x', tipo: 'imagenes', maquinas: [{ nombre: 'a', arch: 'amd64', disco: 0, imagen: { local: existe ? f : path.join(d, 'no.iso'), sha256 } }] }, 'propio'); if (er) throw new Error(er);
    let out = '', llam = []; const ctx = { anota: x => out += x, cancelado: () => false, ejecuta: async (b, a) => { llam.push(a[0]); return { code: 0 }; } };
    let ex = null, r; try { r = await LI.crearMaquina(ctx, { vbox: 'vb', dirLab: path.join(d, 'lab'), labId: lb.id, maquina: lb.maquinas[0], existentes: new Set() }); } catch (x) { ex = x.message; }
    return { r, out, llam, ex };
  };
  const a = await corre(sha); t('sha correcto: crea la máquina y no copia el fichero', a.r === true && a.llam.includes('createvm') && !fs.existsSync(path.join(d, 'lab', 'imagenes', 'x.iso')));
  const b = await corre('0'.repeat(64)); t('sha distinto: no crea nada', b.r === false && !b.llam.length && /no coincide/.test(b.out));
  const c = await corre('', false); t('fichero que no existe: error claro', /no encuentro el fichero/.test(c.ex || ''));
  fs.rmSync(d, { recursive: true, force: true });
  console.log(`ok ${ok} ko ${ko}`);
})().catch(e => { console.log('FALLA excepción', e.stack); console.log('ok 0 ko 1'); });
