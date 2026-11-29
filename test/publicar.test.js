// «Publicar apuntes» (1.0.23): además de apuntes/, sube entregas/ y la ficha <sigla>.md, que es lo que cambia la app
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
  git(['add', '-A', '--', ...P.PATHSPECS]); git(['commit', '-q', '-m', P.mensaje(lista), '--', ...P.PATHSPECS]); git(['push', '-q']);
  const subidos = git(['show', '--name-only', '--format=', 'HEAD']).trim().split('\n').sort();
  t('el commit lleva exactamente las 3 notas', subidos.join('|') === rutas.join('|'));
  t('en el remoto la defensa queda con 8/10', /grade: 8\/10/.test(git(['show', 'main:02-Asignaturas/brs/entregas/2026-11-29-defensa-practica-2.md'], remoto)));
  const resto = git(['status', '--porcelain', '-uall']);
  t('lo demás sigue sin guardar y sin subir', /_entrada\/enunciado\.md/.test(resto) && /99-Privado\/claves\.md/.test(resto) && /04-IA\/registro\.md/.test(resto));
  t('tras publicar no queda nada pendiente', estado().length === 0);

  // Borrar una entrega también se publica (git add -A con pathspec)
  fs.unlinkSync(path.join(vault, '02-Asignaturas/brs/entregas/2026-11-29-defensa-practica-2.md'));
  const b = estado();
  t('una entrega borrada sale como «borrado»', b.length === 1 && b[0].status === 'borrado');
} catch (e) { t('error inesperado: ' + e.message, false); }
finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} }
console.log(`ok ${ok} ko ${ko}`);
