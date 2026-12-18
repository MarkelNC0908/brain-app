const __V = process.env.BRAIN_DIR || require('path').resolve(__dirname, 'fixtures/brain-demo');
if (!require('fs').existsSync(__V + '/02-Asignaturas')) { console.log('ok 0 ko 0 (omitido: no hay Brain)'); process.exit(0); }
// Pantalla Laboratorio (lab-ui.js): acceso en el lateral, aviso sin Vagrant, lista por asignatura con filtros, detalle con máquinas,
// acciones, salida en directo (con barras de progreso), «Probar» de un ejercicio, progreso guardado, SSH en la terminal y editor propio.
const { arranca, sleep } = require('./harness.js');
const LB = require('../src/laboratorio.js'), os = require('os'), fs = require('fs'), path = require('path');
(async () => {
  let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-labui-'));
  const labs = LB.catalogo(base).map(l => ({ ...l, ram: LB.ramTotal(l), compat: LB.compatibilidad(l, { arch: 'arm64', proveedor: 'virtualbox' }), creadas: l.id === 'he-web' ? ['victima'] : [], ocupado: false, maquinas: l.maquinas.map(m => ({ ...m, caja: (LB.BOXES[m.box] || {}).nombre || m.box })) }));
  const usuarios = {}; const llam = []; let vagrantOk = false, estados = { atacante: 'not_created', victima: 'running' };
  const brain = {
    labEstado: async () => ({ ok: true, vagrant: vagrantOk ? { ok: true, ruta: '/opt/homebrew/bin/vagrant', version: '2.4.3' } : { ok: false, ruta: '', version: '' }, proveedores: [{ id: 'virtualbox', nombre: 'VirtualBox', faltaPlugin: false }, { id: 'parallels', nombre: 'Parallels Desktop', faltaPlugin: true, plugin: 'vagrant-parallels' }], preferido: 'auto', proveedor: 'virtualbox', todos: Object.entries(LB.PROVEEDORES).map(([id, p]) => ({ id, nombre: p.nombre })), arch: 'arm64', plataforma: 'darwin', carpeta: '/datos/laboratorios' }),
    labCatalogo: async () => ({ ok: true, areas: LB.AREAS, labs }),
    labMaquinas: async (id) => (id === 'he-ud2-imagenes' ? { ok: true, estados: { m87: 'not_created', dvwa: 'poweroff', wfp1: 'running', wfp2: 'not_created' }, descargados: { m87: false, dvwa: true, wfp1: true, wfp2: false } } : { ok: true, estados: id === 'he-web' ? estados : {} }),
    labRegistro: async () => ({ ok: true, texto: '', ocupado: false }),
    labAccion: async (id, a, m) => { llam.push(['accion', id, a, m]); return { ok: true }; },
    labComando: async (id, m, c) => { llam.push(['comando', id, m, c]); return { ok: true }; },
    labCancelar: async (id) => { llam.push(['cancelar', id]); return { ok: true }; },
    labVagrantfile: async (id) => ({ ok: true, dir: '/datos/laboratorios/' + id, editado: false, vagrantfile: LB.vagrantfile(labs.find(l => l.id === id)) }),
    labTerminal: async (id, m) => { llam.push(['terminal', id, m]); return { ok: true, linea: `cd '/datos/laboratorios/${id}' && '/opt/homebrew/bin/vagrant' ssh ${m}` }; },
    labGuardarPropio: async (d) => { llam.push(['guardar', d]); const [e, l] = LB.limpiaLab({ ...d, id: 'mio-' + LB.slug(d.titulo) }, 'propio'); if (e) return { ok: false, msg: e }; labs.push({ ...l, ram: LB.ramTotal(l), compat: { ok: true, motivos: [] }, creadas: [], maquinas: l.maquinas.map(m => ({ ...m, caja: m.box })) }); return { ok: true, id: l.id }; },
    labAjustes: async (p) => { llam.push(['ajustes', p]); return { ok: true }; },
    labSubir: async (id, m) => { llam.push(['subir', id, m]); return { ok: true, destino: '/home/vagrant/x.zip' }; },
    labElegirImagen: async () => ({ ok: true, ruta: '/Users/x/kali-linux-2026.2-installer-arm64.iso', nombre: 'kali-linux-2026.2-installer-arm64.iso', tam: 3e9, arch: 'arm64', ostype: 'Debian_arm64' }),
    labUsuarioLee: async (id) => ({ ok: true, usuarios: usuarios[id] || {} }),
    labUsuarioGuarda: async (id, m, u) => { llam.push(['usuario', id, m, u]); if (u && !/^[a-z_][a-z0-9_-]*$/.test(u.nombre)) return { ok: false, msg: 'nombre no válido' }; usuarios[id] = usuarios[id] || {}; if (u) usuarios[id][m] = u; else delete usuarios[id][m]; return { ok: true }; },
    labUsuarioMiClave: async () => ({ ok: true, clave: 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl x@y', clavePriv: '/Users/x/.ssh/id_ed25519', fichero: 'id_ed25519.pub' }),
    labUsuarioElige: async () => ({ ok: false, cancelado: true }),
    labSnapshots: async (id, m) => { llam.push(['snaps', id, m]); return { ok: true, lista: ['limpio', 'antes-de-hydra'] }; },
    labSnapshot: async (id, op, m, n) => { llam.push(['snapshot', id, op, m, n]); return { ok: true }; },
    labHistorial: async () => ({ ok: true, lista: [{ n: 1, lab: 'he-web', t: '2026-12-17T18:30:00.000Z', cmd: "cd '/d/he-web' && vagrant up --provider virtualbox --no-color", consulta: false, fin: true, code: 0, cancelado: false, ms: 83000, salida: 'Bringing machine up\nlisto' }, { n: 2, lab: 'he-web', t: '2026-12-17T18:31:00.000Z', cmd: "cd '/d/he-web' && vagrant status --machine-readable", consulta: true, fin: true, code: 0, cancelado: false, ms: 900, salida: '' }, { n: 3, lab: 'afi-forense', t: '2026-12-17T18:32:00.000Z', cmd: "cd '/d/afi' && vagrant halt", consulta: false, fin: true, code: 1, cancelado: false, ms: 1500, salida: 'error x' }] }),
    labCarpeta: async (id) => { llam.push(['carpeta', id]); return { ok: true }; },
    termStart: async () => ({ ok: true, cwd: '/x' }), termWrite: (d) => llam.push(['term', d]),
  };
  const { w, errores } = await arranca({ brain });
  const $ = (s) => w.document.querySelector(s), $$ = (s) => [...w.document.querySelectorAll(s)], btn = (txt, root = '#doc') => $$(root + ' button').find(b => b.textContent.includes(txt)), tx = (s) => ($(s) || {}).textContent || '';
  w.toggleTerm = async () => {}; w.eval('started = true');   // jsdom no carga xterm: la terminal se simula
  w.navigator.clipboard = { writeText: async (x) => llam.push(['copia', x]) };

  t('acceso «Laboratorio» en el menú lateral', $$('#snav .snav-it').some(b => b.dataset.id === 'laboratorio'));
  w.showLaboratorio(); await sleep(250);
  t('sin Vagrant: aviso con la orden de instalación de macOS', /No encuentro Vagrant/.test(tx('#doc')) && /brew install --cask hashicorp\/tap\/hashicorp-vagrant/.test(tx('#doc')));
  vagrantOk = true; btn('Comprobar otra vez').click(); await sleep(250);
  t('con Vagrant: versión, equipo y proveedor', /Vagrant 2\.4\.3/.test(tx('.lab-estado')) && /chip M/.test(tx('.lab-estado')) && $('.lab-prov select').value === 'auto');
  t('el desplegable avisa del plugin que falta', [...$('.lab-prov select').options].some(o => /Parallels Desktop · falta el plugin/.test(o.textContent)));
  t('secciones por asignatura con su nombre', $$('.lab-sec').length >= 7 && $$('.lab-sec .nt-h b').some(b => /BRS|Bastionado/.test(b.textContent)));
  t('avisa de lo que no funciona en un Mac con chip M', $$('.lab-b').some(f => /Windows Server/.test(f.textContent) && /no tiene caja para VirtualBox en ARM/.test(f.textContent)));
  t('marca los laboratorios con máquinas creadas', $$('.lab-b').some(f => /Atacante \+ DVWA/.test(f.textContent) && /1 máquina creada/.test(f.textContent)));
  const chip = $$('.chips .chip').find(c => c.textContent === 'AFI'); chip.click(); await sleep(50);
  t('filtro por asignatura', $$('.lab-sec').length === 1 && /Estación forense/.test(tx('#doc')) && !/DVWA/.test(tx('.lab-sec')));
  $$('.chips .chip').find(c => c.textContent === 'Todos').click(); await sleep(50);
  w.document.querySelector('.lab-prov select').value = 'parallels'; w.document.querySelector('.lab-prov select').dispatchEvent(new w.Event('change')); await sleep(80);
  t('cambiar de proveedor lo guarda', llam.some(l => l[0] === 'ajustes' && l[1].proveedor === 'parallels'));

  // ---- Detalle ----
  const fila = $$('.lab-b').find(f => /Atacante \+ DVWA/.test(f.textContent)); [...fila.querySelectorAll('button')].find(b => b.textContent === 'Abrir').click(); await sleep(200);
  t('detalle: título, máquinas con su estado e IP', $('h1').textContent === 'Atacante + DVWA' && $$('.lab-maq').length === 2 && /Encendida/.test(tx('#lab-maqs')) && /Sin crear/.test(tx('#lab-maqs')) && /192\.168\.56\.31/.test(tx('#lab-maqs')));
  t('máquina encendida: Parar; sin crear: Arrancar', $$('.lab-maq').find(m => /victima/.test(m.textContent)).querySelector('button').textContent === 'Parar' && $$('.lab-maq').find(m => /atacante/.test(m.textContent)).querySelector('button').textContent === 'Arrancar');
  t('enlace al apunte relacionado si existe en el Brain o nada', !$('#doc .dsub a') || /hacking|web/i.test(tx('#doc .dsub a')));
  btn('Levantar todo').click(); await sleep(80);
  t('«Levantar todo» lanza vagrant up y bloquea los botones', llam.some(l => l[0] === 'accion' && l[1] === 'he-web' && l[2] === 'up' && !l[3]) && btn('Parar todo').disabled && /Levantando/.test(tx('#doc')) && !!btn('Cancelar'));
  w.__cb.onLabSalida('he-web', '$ vagrant up\nBringing machine up\nProgress: 10%');
  w.__cb.onLabSalida('he-web', '\rProgress: 55%\r'); w.__cb.onLabSalida('he-web', 'Progress: 100%\nlisto\n'); await sleep(30);
  t('salida en directo; la barra de progreso reescribe su línea', /Bringing machine up\nProgress: 100%\nlisto/.test($('#lab-salida').textContent) && !/10%|55%/.test($('#lab-salida').textContent));
  btn('Cancelar').click(); await sleep(30); t('cancelar', llam.some(l => l[0] === 'cancelar'));
  estados = { atacante: 'running', victima: 'running' };
  w.__cb.onLabFin('he-web', 'up', { ok: true, code: 0 }); await sleep(150);
  t('al terminar se desbloquea y refresca los estados', !btn('Parar todo').disabled && $$('.lab-maq').every(m => /Encendida/.test(m.textContent)));
  // Ejercicios
  const probar = btn('Probar en atacante'); probar.click(); await sleep(60);
  t('«Probar» ejecuta el comando del ejercicio en su máquina', llam.some(l => l[0] === 'comando' && l[2] === 'atacante' && /nmap/.test(l[3])));
  w.__cb.onLabFin('he-web', 'comando', { ok: true, code: 0 }); await sleep(120);
  const ck = $('.lab-ej input[type=checkbox]'); ck.click(); await sleep(20);
  t('marcar un ejercicio cuenta el progreso y lo guarda', /1 de 8/.test(tx('.lab-prog')) && /he-web/.test(w.localStorage.getItem('brain-lab') || [...Array(w.localStorage.length).keys()].map(i => w.localStorage.getItem(w.localStorage.key(i))).join()));
  $$('.lab-maq').find(m => /atacante/.test(m.textContent)).querySelector('button[title*="ssh"]').click(); await sleep(400);
  t('SSH abre la terminal integrada con vagrant ssh en la carpeta del laboratorio', llam.some(l => l[0] === 'terminal' && l[2] === 'atacante') && llam.some(l => l[0] === 'term' && /vagrant' ssh atacante\r$/.test(l[1])));
  btn('Ver Vagrantfile').click(); await sleep(60);
  t('ver el Vagrantfile en un cuadro', /config\.vm\.define "victima"/.test(tx('.lab-vf'))); btn('Cerrar', '.lab-ov').click(); await sleep(20); t('se cierra', !$('.lab-ov'));
  btn('Destruir…').click(); await sleep(40); t('Destruir pasa por vagrant destroy (la confirmación la pide el proceso principal)', llam.some(l => l[0] === 'accion' && l[2] === 'destroy'));
  w.__cb.onLabFin('he-web', 'destroy', { ok: false, code: 1, cancelado: true }); await sleep(120);

  // ---- Editor: duplicar y guardar un laboratorio propio ----
  btn('Duplicar y editar').click(); await sleep(60);
  t('el editor copia las máquinas con IP nueva libre', /Nuevo laboratorio/.test(tx('h1')) && $$('.lab-mform').length >= 2 && $$('.lab-mform input').some(i => /^192\.168\.56\.(7[5-9]|[89]\d)$/.test(i.value)));
  const tit = $('.lab-form input'); tit.value = 'Mi DVWA'; tit.dispatchEvent(new w.Event('input'));
  btn('Guardar').click(); await sleep(300);
  const g = llam.find(l => l[0] === 'guardar');
  t('guarda el laboratorio propio con sus scripts y abre su detalle', g && g[1].titulo === 'Mi DVWA' && /git clone/.test(g[1].maquinas[1].script) && $('h1').textContent === 'Mi DVWA');
  t('nuevo laboratorio con un nombre de máquina inválido: error del validador y no se sale del editor', await (async () => { btn('‹ Laboratorios').click(); await sleep(50); btn('Nuevo laboratorio').click(); await sleep(50); const i = $('.lab-form input'); i.value = 'X'; i.dispatchEvent(new w.Event('input')); const n = $$('.lab-mform input')[0]; n.value = 'mal nombre'; n.dispatchEvent(new w.Event('input')); btn('Guardar').click(); await sleep(100); return /solo puede llevar minúsculas/.test(tx('.lab-aviso')) && /Nuevo laboratorio/.test(tx('h1')); })());
  btn('‹ Cancelar').click(); await sleep(40);
  t('Atrás vuelve al laboratorio desde otra pantalla', await (async () => { w.home(); await sleep(50); $('#back').click(); await sleep(150); return w.view === undefined ? /Laboratorio/.test(tx('#crumb')) : /Laboratorio/.test(tx('#crumb')); })());
  // ---- Guardados y ventana de comandos ----
  btn('‹ Laboratorios') && btn('‹ Laboratorios').click(); await sleep(60); if (!$$('.lab-b').length) { w.showLaboratorio(); await sleep(100); }
  { const f0 = $$('.lab-b').find(f => /Atacante \+ DVWA/.test(f.textContent)); [...f0.querySelectorAll('button')].find(b => b.textContent === 'Abrir').click(); await sleep(250); }
  const gb = $$('.lab-maq').find(m => /victima/.test(m.textContent)).querySelectorAll('button'); [...gb].find(b => b.textContent === 'Guardados').click(); await sleep(120);
  t('«Guardados» lista los guardados de esa máquina con Restaurar y Borrar', llam.some(l => l[0] === 'snaps' && l[2] === 'victima') && $$('.lab-g').length === 2 && /antes-de-hydra/.test(tx('.lab-glista')) && $$('.lab-g button').some(b => b.textContent === 'Restaurar') && $$('.lab-g button').some(b => b.textContent.startsWith('Borrar')));
  t('propone un nombre de guardado con la fecha', /^guardado-\d{8}-\d{4}$/.test($('.lab-gnuevo input').value));
  $('.lab-gnuevo input').value = 'antes-de-probar'; $$('.lab-gbox button').find(b => b.textContent === 'Guardar estado actual').click(); await sleep(80);
  t('«Guardar estado actual» lanza snapshot save y cierra la ventana', llam.some(l => l[0] === 'snapshot' && l[2] === 'save' && l[3] === 'victima' && l[4] === 'antes-de-probar') && !$('.lab-gbox') && /guardado/i.test(tx('#doc')));
  w.__cb.onLabFin('he-web', 'snapshot', { ok: true, code: 0 }); await sleep(100);
  [...$$('.lab-maq').find(m => /victima/.test(m.textContent)).querySelectorAll('button')].find(b => b.textContent === 'Guardados').click(); await sleep(120);
  $$('.lab-g').find(g => /limpio/.test(g.textContent)).querySelector('button').click(); await sleep(60);
  t('«Restaurar» lanza snapshot restore con ese nombre', llam.some(l => l[0] === 'snapshot' && l[2] === 'restore' && l[4] === 'limpio'));
  w.__cb.onLabFin('he-web', 'snapshot', { ok: true, code: 0 }); await sleep(100);
  btn('Comandos').click(); await sleep(150);
  t('la ventana «Comandos» muestra las órdenes tal como se lanzan', !!$('#lab-cmdwin') && /vagrant up --provider virtualbox --no-color/.test(tx('#lab-cmdwin')) && /Comandos ejecutados \(1\)/.test(tx('.lab-cmdh')));
  t('por defecto solo este laboratorio y sin consultas de estado', !/halt/.test(tx('#lab-cmdwin')) && !/machine-readable/.test(tx('#lab-cmdwin')));
  [...$$('.lab-cmdh input')].find(i => i.parentNode.textContent.includes('consultas')).click(); await sleep(30);
  t('se pueden mostrar las consultas de estado', /machine-readable/.test(tx('#lab-cmdwin')));
  [...$$('.lab-cmdh input')].find(i => i.parentNode.textContent.includes('Todos los laboratorios')).click(); await sleep(30);
  t('y los de todos los laboratorios, con el fallo marcado', /vagrant halt/.test(tx('#lab-cmdwin')) && !!$('.lab-hc.mal'));
  $('.lab-hcl').click(); await sleep(30); t('al pulsar una orden se ve su salida', /Bringing machine up/.test(tx('#lab-cmdwin')) && /1\.5 s|1 min|83|1 min 23 s/.test(tx('#lab-cmdwin')));
  w.__cb.onLabCmd({ n: 4, lab: 'he-web', t: '2026-12-17T18:33:00.000Z', cmd: "cd '/d/he-web' && vagrant snapshot save victima antes-de-probar --no-color", consulta: false, fin: false, code: null, cancelado: false, ms: 0, salida: '' }); await sleep(300);
  t('una orden nueva aparece en directo como «en curso» y luego con su resultado', /snapshot save victima/.test(tx('#lab-cmdwin')) && !!$('.lab-hc.en'));
  w.__cb.onLabCmd({ n: 4, lab: 'he-web', t: '2026-12-17T18:33:00.000Z', cmd: "cd '/d/he-web' && vagrant snapshot save victima antes-de-probar --no-color", consulta: false, fin: true, code: 0, cancelado: false, ms: 4200, salida: 'ok' }); await sleep(300);
  t('al terminar cambia a hecho', !$('.lab-hc.en') && /4\.2 s/.test(tx('#lab-cmdwin')));
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await sleep(30); t('Esc cierra la ventana de comandos', !$('#lab-cmdwin'));
  // ---- Laboratorio de imágenes (ISO/OVA en VirtualBox) ----
  btn('‹ Laboratorios') && btn('‹ Laboratorios').click(); await sleep(60); if (!$$('.lab-b').length) { w.showLaboratorio(); await sleep(100); }
  const fi = $$('.lab-b').find(f => /Máquinas de clase/.test(f.textContent)); [...fi.querySelectorAll('button')].find(b => b.textContent === 'Abrir').click(); await sleep(250);
  const fm = (n) => $$('.lab-maq').find(m => m.querySelector('b').textContent.startsWith(n));
  t('imágenes: sin cabecera de Vagrant, sin «Levantar todo» ni Vagrantfile ni SSH', !btn('Levantar todo') && !btn('Ver Vagrantfile') && !btn('Terminal en la carpeta') && !$$('.lab-maq button').some(b => b.textContent === 'SSH'));
  t('imágenes: avisa de que no valen en un Mac con chip M', /no las arranca/.test(tx('#doc')) || /Intel\/AMD/.test(tx('#doc')));
  t('imágenes: cada máquina muestra su estado y su botón', fm('m87').querySelector('button').textContent === 'Descargar y crear' && [...fm('dvwa').querySelectorAll('button')].map(b => b.textContent).join('|').startsWith('Abrir en pestaña|Iniciar') && fm('wfp1').querySelector('button').textContent === 'Parar' && /Apagar de golpe/.test(fm('wfp1').textContent));
  t('imágenes: indica el tamaño y si ya está descargada', /ya descargada/.test(fm('dvwa').textContent) && !/ya descargada/.test(fm('m87').textContent) && /8101/.test(fm('m87').textContent));
  fm('m87').querySelector('button').click(); await sleep(60);
  t('«Descargar y crear» lanza la acción crear de esa máquina y bloquea los botones', llam.some(l => l[0] === 'accion' && l[1] === 'he-ud2-imagenes' && l[2] === 'crear' && l[3] === 'm87') && /Descargando y creando/.test(tx('#doc')) && fm('dvwa').querySelector('button').disabled);
  w.__cb.onLabFin('he-ud2-imagenes', 'crear', { ok: true, code: 0 }); await sleep(120);
  [...fm('dvwa').querySelectorAll('button')].find(b => b.textContent === 'Iniciar').click(); await sleep(60);
  t('«Iniciar» lanza iniciar', llam.some(l => l[0] === 'accion' && l[2] === 'iniciar' && l[3] === 'dvwa'));
  w.__cb.onLabFin('he-ud2-imagenes', 'iniciar', { ok: true, code: 0 }); await sleep(100);
  t('hay un botón para abrir la web reenviada (solo 127.0.0.1)', !!$$('.lab-maq button').find(b => /Abrir 8101/.test(b.textContent) && /127\.0\.0\.1:8101/.test(b.title)));
  // «Subir fichero» en un laboratorio de Vagrant
  btn('‹ Laboratorios').click(); await sleep(60); const fv = $$('.lab-b').find(f => /Vulnweb/.test(f.textContent)); [...fv.querySelectorAll('button')].find(b => b.textContent === 'Abrir').click(); await sleep(250);
  const sb = $$('.lab-maq button').find(b => b.textContent === 'Subir fichero'); sb.click(); await sleep(60);
  t('«Subir fichero» pide a la app subir a esa máquina', llam.some(l => l[0] === 'subir' && l[1] === 'pps-vulnweb' && l[2] === 'ubuntu'));
  t('Vulnweb muestra el puerto 8888 y su botón de abrir', /127\.0\.0\.1:8888/.test(tx('#lab-maqs')) && !!$$('.lab-maq button').find(b => /Abrir 8888/.test(b.textContent)));
  // ---- Usuario propio ----
  const maqU = () => $$('.lab-maq').find(m => /ubuntu/.test(m.querySelector('b') ? m.querySelector('b').textContent : m.textContent)) || $$('.lab-maq')[0];
  w.eval('LAB.ocupado = {}; labPinta(); labPintaMaquinas(labDe(LAB.abierto))'); await sleep(60);   // sin operaciones en marcha: los botones de máquina están activos
  [...maqU().querySelectorAll('button')].find(b => b.textContent === 'Usuario…').click(); await sleep(100);
  t('«Usuario…» abre el diálogo con nombre, rol y clave', !!$('.lab-gbox input') && !!$('.lab-gbox select') && !!$('.lab-gbox textarea'));
  $('.lab-gbox input').value = 'Mal Nombre'; [...$$('.lab-gbox button')].find(b => b.textContent === 'Guardar').click(); await sleep(80);
  t('un nombre inválido muestra el error y no cierra', /no válido/.test(tx('.lab-gbox')) && !!$('.lab-gbox'));
  [...$$('.lab-gbox button')].find(b => /Usar mi clave/.test(b.textContent)).click(); await sleep(60);
  t('«Usar mi clave» rellena la clave pública y recuerda la privada', /ssh-ed25519 AAAA/.test($('.lab-gbox textarea').value) && /id_ed25519/.test(tx('.lab-gbox')));
  $('.lab-gbox input').value = 'alumno'; [...$$('.lab-gbox button')].find(b => b.textContent === 'Guardar').click(); await sleep(120);
  const gu = llam.filter(l => l[0] === 'usuario').pop();
  t('«Guardar» envía usuario, rol admin, clave y ruta privada', gu && gu[3].nombre === 'alumno' && gu[3].sudo === true && /^ssh-ed25519/.test(gu[3].clave) && gu[3].clavePriv === '/Users/x/.ssh/id_ed25519' && !$('.lab-gbox'));
  t('la máquina muestra «usuario alumno (admin)»', /usuario alumno \(admin\)/.test(tx('#lab-maqs')));
  t('SSH como pestaña, no la terminal de abajo, y «Terminal de abajo» aparte', !![...maqU().querySelectorAll('button')].find(b => b.textContent === 'SSH') && !![...maqU().querySelectorAll('button')].find(b => b.textContent === 'Terminal de abajo'));
  // ---- Laboratorio con imágenes propias ----
  w.eval('LAB.abierto = null; LAB.editor = null; labPinta()'); await sleep(60);
  btn('Con mis ISO').click(); await sleep(80);
  t('«Con mis ISO / OVA / ZIP» abre el editor de imágenes', /con tus imágenes/.test(tx('#doc')) && !!btn('Elegir fichero…') && !!btn('Añadir máquina'));
  t('el editor de imágenes no pide script, caja ni IP', !$$('#doc .lab-script').length && !/Caja|IP privada/.test(tx('#doc')));
  btn('Elegir fichero…').click(); await sleep(120);
  t('elegir fichero rellena ruta, arquitectura ARM y nombre', /kali-linux-2026\.2-installer-arm64\.iso/.test(tx('#doc')) && $$('#doc select').some(x => x.value === 'arm64') && $$('#doc input').some(x => /^kali/.test(x.value)));
  t('al ser ISO ofrece disco nuevo', /Disco nuevo/.test(tx('#doc')));
  const ti = $$('#doc .lab-form input')[0]; ti.value = 'Mi Kali'; ti.dispatchEvent(new w.Event('input'));
  btn('Guardar').click(); await sleep(150);
  const gi = llam.filter(l => l[0] === 'guardar').pop();
  t('guarda un laboratorio de tipo imágenes con la ruta local y la arquitectura', gi && gi[1].tipo === 'imagenes' && gi[1].maquinas[0].imagen.local === '/Users/x/kali-linux-2026.2-installer-arm64.iso' && gi[1].maquinas[0].arch === 'arm64');
  t('sin errores de la ventana', !errores.length || (console.log(errores.join('\n')), false));
  fs.rmSync(base, { recursive: true, force: true });
  console.log('ok', ok, 'ko', ko); process.exit(0);
})().catch(e => { console.log('FALLA excepción', e && e.stack); console.log('ok 0 ko 1'); process.exit(1); });
