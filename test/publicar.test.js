// «Publicar apuntes» (1.0.23 y 1.0.24): además de apuntes/, sube entregas/ y la ficha <sigla>.md, que es lo que cambia la app
// al mover una tarjeta del Dashboard. Con la 1.0.22 la lista salía vacía («No hay apuntes nuevos») y esos cambios no llegaban a GitHub.
// Se prueba con un repositorio git real (con su remoto) en una carpeta temporal y los mismos comandos que usa main.js.
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const P = require('../src/publicar.js'), D = require('../src/dashboard.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-pub-')), remoto = path.join(tmp, 'remoto.git'), vault = path.join(tmp, 'brain');
const git = (args, cwd = vault) => execFileSync('git', ['-c', 'core.quotePath=false', '-c', 'user.name=Prueba', '-c', 'user.email=prueba@example.invalid', ...args], { cwd, encoding: 'utf8' });
const escribe = (rel, txt) => { const f = path.join(vault, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, txt); };

try {
  git(['init', '-q', '--bare', remoto], tmp);
  fs.mkdirSync(vault); git(['init', '-q', '-b', 'main']);
  git(['remote', 'add', 'origin', remoto]);
  // Brain mínimo: índice, curso, una asignatura con ficha, apunte, entrega y material que NO debe publicarse
  escribe('00-Indice/MOC-brain.md', '# MOC\n');
  escribe('01-Curso/curso.md', '# Curso\n');
  escribe('02-Asignaturas/brs/brs.md', '---\ntype: asignatura\nsigla: "BRS"\n---\n## Entregas y exámenes\n- BRS, Defensa Práctica 2 el 2026-11-29 [verificado]\n\n## Registro de cambios\n- 2026-11-01 ficha creada\n');
  escribe('02-Asignaturas/brs/apuntes/01-tema.md', '# Tema 1\n');
  escribe('02-Asignaturas/brs/entregas/2026-11-29-defensa-practica-2.md', '---\ntype: entrega\nsigla: "BRS"\ntitle: "BRS · Entrega · Defensa Práctica 2"\nkind: defensa\ndue: 2026-11-29\nstatus: en-curso\ngrade:\nupdated: 2026-11-16\n---\nGuía\n');
  git(['add', '-A']); git(['commit', '-q', '-m', 'inicio']); git(['push', '-q', '-u', 'origin', 'main']);

  const estado = () => P.parseEstado(git(['status', '--porcelain', '-z', '-uall', '--', ...P.PATHSPECS]), (f) => /api[_-]?key\s*[:=]\s*\S{6,}/i.test(fs.readFileSync(path.join(vault, f), 'utf8')));
  t('sin cambios: lista vacía', estado().length === 0);

  // Mover la tarjeta como lo hace la app (Corregido con 8/10): cambia la entrega y la ficha
  const r = D.move(vault, { sigla: 'BRS', titulo: 'Defensa Práctica 2', fecha: '2026-11-29', fuente: 'brs/entregas/2026-11-29-defensa-practica-2.md' }, 'done', '8/10', '2026-11-29');
  t('mover la tarjeta funciona', r && r.ok !== false);
  // Material que la app no publica nunca
  escribe('02-Asignaturas/brs/_entrada/enunciado.md', 'sin procesar\n');
  escribe('02-Asignaturas/brs/recursos/ficha-pdf.md', 'recurso\n');
  escribe('99-Privado/claves.md', 'api_key = abcdefghijk\n');
  escribe('04-IA/registro.md', 'registro\n');
  escribe('02-Asignaturas/brs/apuntes/02-nuevo.md', 'api_key = abcdefghijk\n');   // apunte nuevo con algo que parece una clave

  const lista = estado(), rutas = lista.map(f => f.path).sort();
  t('entra la entrega movida', rutas.includes('02-Asignaturas/brs/entregas/2026-11-29-defensa-practica-2.md'));
  t('entra la ficha de la asignatura', rutas.includes('02-Asignaturas/brs/brs.md'));
  t('entra el apunte nuevo', rutas.includes('02-Asignaturas/brs/apuntes/02-nuevo.md'));
  t('no entran _entrada, recursos, 99-Privado ni 04-IA', rutas.length === 3 && !rutas.some(f => /_entrada|recursos|99-Privado|04-IA/.test(f)));
  t('estados: modificado y nuevo', lista.find(f => f.path.endsWith('brs.md')).status === 'modificado' && lista.find(f => f.path.endsWith('02-nuevo.md')).status === 'nuevo');
  t('aviso de posible clave solo en el apunte que la lleva', lista.filter(f => f.warn).map(f => f.path).join() === '02-Asignaturas/brs/apuntes/02-nuevo.md');
  t('mensaje «brain:» si hay entregas o fichas', /^brain: 3 nota\(s\)/.test(P.mensaje(lista)));
  t('mensaje «apuntes:» si solo hay apuntes', /^apuntes: 1 nota\(s\)/.test(P.mensaje([{ path: '02-Asignaturas/brs/apuntes/x.md' }])));

  // Commit y push con los mismos pathspecs que main.js
  git(['add', '--', ...rutas]); git(['commit', '-q', '-m', P.mensaje(lista), '--', ...rutas]); git(['push', '-q']);   // como main.js: la lista exacta (los pathspecs sin ficheros harían fallar a git add)
  const subidos = git(['show', '--name-only', '--format=', 'HEAD']).trim().split('\n').sort();
  t('el commit lleva exactamente las 3 notas', subidos.join('|') === rutas.join('|'));
  t('en el remoto la defensa queda con 8/10', /grade: 8\/10/.test(git(['show', 'main:02-Asignaturas/brs/entregas/2026-11-29-defensa-practica-2.md'], remoto)));
  const resto = git(['status', '--porcelain', '-uall']);
  t('lo demás sigue sin guardar y sin subir', /_entrada\/enunciado\.md/.test(resto) && /99-Privado\/claves\.md/.test(resto) && /04-IA\/registro\.md/.test(resto));
  t('tras publicar no queda nada pendiente', estado().length === 0);

  // ---- 1.0.24: el caso de Windows del 2026-11-29 (faltan notas y una guía se queda en plantilla) ----
  escribe('02-Asignaturas/brs/entregas/2026-10-11-practica-1.md', '---\ntype: entrega\nstatus: calificada\ngrade: 9/10\n---\n' + 'línea de la práctica\n'.repeat(30));
  escribe('02-Asignaturas/brs/entregas/2026-11-22-practica-2.md', '---\ntype: entrega\nstatus: entregada\n---\n' + 'enunciado\n'.repeat(40));
  git(['add', '-A']); git(['commit', '-q', '-m', 'más entregas']); git(['push', '-q']);
  fs.unlinkSync(path.join(vault, '02-Asignaturas/brs/entregas/2026-10-11-practica-1.md'));            // le faltan notas a esta copia
  fs.unlinkSync(path.join(vault, '02-Asignaturas/brs/entregas/2026-11-22-practica-2.md'));
  escribe('02-Asignaturas/brs/entregas/2026-11-22-practica-2.md'.replace('2026-11-22-practica-2', '2026-12-27-entrega-practica-3'), '---\nstatus: en-curso\n---\n');   // y un cambio legítimo
  const w = estado(), borr = w.filter(f => f.status === 'borrado').map(f => f.path).sort();
  t('las borradas salen como «borrado»', borr.join('|') === '02-Asignaturas/brs/entregas/2026-10-11-practica-1.md|02-Asignaturas/brs/entregas/2026-11-22-practica-2.md');
  const pl = P.plan(w, []);
  t('sin marcar, las borradas no se publican', pl.borrar.length === 0 && pl.omitidos.length === 2 && pl.subir.join() === '02-Asignaturas/brs/entregas/2026-12-27-entrega-practica-3.md');
  t('marcar una ruta que no está borrada no la borra', P.plan(w, ['02-Asignaturas/brs/brs.md', '../x']).borrar.length === 0);
  // Mismos comandos que publicar() en main.js
  const publica = (p) => { const rutas = [...p.subir, ...p.borrar]; if (p.subir.length) git(['add', '--', ...p.subir]); if (p.borrar.length) git(['rm', '--cached', '--quiet', '--ignore-unmatch', '--', ...p.borrar]); git(['commit', '-q', '-m', P.mensaje(rutas.map(x => ({ path: x }))), '--', ...rutas]); git(['push', '-q']); return rutas; };
  publica(pl);
  const enRemoto = (f) => { try { execFileSync('git', ['cat-file', '-e', 'main:' + f], { cwd: remoto, stdio: 'ignore' }); return true; } catch { return false; } };
  t('GitHub conserva las notas que faltaban en esta copia', enRemoto('02-Asignaturas/brs/entregas/2026-10-11-practica-1.md') && enRemoto('02-Asignaturas/brs/entregas/2026-11-22-practica-2.md'));
  t('y recibe el cambio legítimo', enRemoto('02-Asignaturas/brs/entregas/2026-12-27-entrega-practica-3.md'));
  t('las borradas siguen pendientes en local', estado().filter(f => f.status === 'borrado').length === 2);
  // Recuperar (git checkout HEAD -- rutas) las devuelve
  git(['checkout', 'HEAD', '--', '02-Asignaturas/brs/entregas/2026-10-11-practica-1.md']);
  t('recuperar devuelve la nota', /grade: 9\/10/.test(fs.readFileSync(path.join(vault, '02-Asignaturas/brs/entregas/2026-10-11-practica-1.md'), 'utf8')));
  // Borrado marcado a mano: sí llega a GitHub
  publica(P.plan(estado(), ['02-Asignaturas/brs/entregas/2026-11-22-practica-2.md']));
  t('una borrada marcada se borra en GitHub', !enRemoto('02-Asignaturas/brs/entregas/2026-11-22-practica-2.md') && enRemoto('02-Asignaturas/brs/entregas/2026-10-11-practica-1.md'));
  t('no queda nada pendiente', estado().length === 0);
  // Nota que se queda en plantilla: aviso «pierde N líneas»
  escribe('02-Asignaturas/brs/entregas/2026-10-11-practica-1.md', '---\ntype: entrega\nstatus: calificada\n---\n');
  const rec = P.recortes(git(['diff', '--numstat', '-z', 'HEAD', '--', ...P.PATHSPECS]));
  t('aviso de nota recortada', rec['02-Asignaturas/brs/entregas/2026-10-11-practica-1.md'] >= 30);
  // Horario (1.0.31): el calendario y las actividades también se publican; el resto de 01-Curso no
  git(['checkout', 'HEAD', '--', '02-Asignaturas/brs/entregas/2026-10-11-practica-1.md']);
  escribe('01-Curso/calendario-grupo-a.md', '| 1 | 2026-12-14 PPS |\n'); escribe('01-Curso/actividades.md', '- 2026-12-12 · Repasar [verificado]\n'); escribe('01-Curso/curso.md', '# Curso cambiado\n');
  const cal = estado().map(f => f.path).sort();
  t('entran el calendario y las actividades (no curso.md)', cal.join('|') === '01-Curso/actividades.md|01-Curso/calendario-grupo-a.md');
  t('un cambio pequeño no avisa', Object.keys(P.recortes('3\t2\tx.md\0' + '0\t19\ty.md\0' + '15\t25\tz.md\0')).length === 0);
} catch (e) { t('error inesperado: ' + e.message, false); }
finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
console.log(`ok ${ok} ko ${ko}`);
