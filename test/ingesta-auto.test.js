// Ingesta sin Claude (1.0.28): destino de los ficheros según el modo y la ingesta automática con un conector simulado
// - Brain: _entrada/ de la asignatura (como siempre). Carpeta de apuntes: la carpeta de la asignatura y, si el fichero venía de una
//   carpeta o tarea del curso, una subcarpeta con ese nombre; nunca fuera de la asignatura.
// - auto(): aplica lo que el panel marca por defecto (no las entregas vencidas, no los vídeos grandes), no repite y no se cruza con la manual.
//   La primera pasada de cada curso solo toma lo que hay como punto de partida (no baja nada; sigue en la revisión manual).
const fs = require('fs'), os = require('os'), path = require('path');
const M = require('../src/matcher.js'), campus = require('../src/campus.js'), L = require('../src/layout.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ingesta-auto-'));
const hoy = '2026-12-01';

// --- dirDestino
const brain = path.join(tmp, 'brain'); fs.mkdirSync(path.join(brain, '02-Asignaturas', 'pt', 'apuntes'), { recursive: true }); fs.writeFileSync(path.join(brain, '02-Asignaturas', 'pt', 'pt.md'), '---\ntitle: "Politica turistica"\n---\n');
const libre = path.join(tmp, 'Turismo'); fs.mkdirSync(path.join(libre, 'Politica turistica', 'entregas'), { recursive: true });
const sigla = L.asignaturasDirs(libre)[0].sigla, base = path.join(libre, 'Politica turistica');
t('Brain: _entrada', M.dirDestino(brain, 'pt', 'Bibliografía Tema 1') === path.join(brain, '02-Asignaturas', 'pt', '_entrada'));
t('carpeta: raíz de la asignatura si no hay ruta', M.dirDestino(libre, sigla, '') === base);
t('carpeta: subcarpeta con el nombre de la carpeta del curso', M.dirDestino(libre, sigla, 'Bibliografía Tema 1') === path.join(base, 'Bibliografía Tema 1'));
t('carpeta: «..» no sale de la asignatura', M.dirDestino(libre, sigla, '../../etc') .startsWith(base) && M.dirDestino(libre, sigla, '/abs/x').startsWith(base));
t('carpeta: caracteres prohibidos saneados y máx. 3 niveles', !/[:*?"<>|]/.test(path.relative(base, M.dirDestino(libre, sigla, 'a:b/c*d/e/f/g'))) && path.relative(base, M.dirDestino(libre, sigla, 'a/b/c/d/e')).split(path.sep).length === 3);
t('carpeta: no se mete en entregas/ ni _entrada/', M.dirDestino(libre, sigla, 'entregas') === base && M.dirDestino(libre, sigla, '_entrada') === base);

// --- auto() con un conector simulado (sin red)
const pdf = () => ({ ok: true, status: 200, url: 'https://m.test/x.pdf', headers: { get: (h) => (h === 'content-type' ? 'application/pdf' : h === 'content-length' ? '4' : '') }, body: (async function* () { yield Buffer.from('%PDF'); })() });
let descargas = 0, ronda = 0;   // ronda 0: lo que ya había en el curso; después aparecen ficheros nuevos
const ad = {
  id: 'simulado', etiqueta: 'Moodle', configurado: () => true,
  cursos: async () => [{ courseId: '1', nombre: 'POLITICA TURISTICA Grado en Turismo - Grupo A' }, { courseId: '2', nombre: 'ESTADISTICA APLICADA Grupo C' }],
  ficheros: async (_c, _a, cursos) => cursos.flatMap(c => [{ id: `${c.courseId}/viejo`, nombre: 'Guía docente.pdf', ruta: '', sigla: c.sigla, courseId: c.courseId }, ...(ronda ? [
    { id: `${c.courseId}/r1`, nombre: 'Tema 1.pdf', ruta: '', sigla: c.sigla, courseId: c.courseId },
    { id: `${c.courseId}/f9/Bib.pdf`, nombre: 'Bib.pdf', ruta: 'Bibliografía Tema 1', sigla: c.sigla, courseId: c.courseId },
    { id: `${c.courseId}/v`, nombre: 'Clase grabada.mp4', ruta: '', sigla: c.sigla, video: true, courseId: c.courseId },   // vídeo sin tamaño: no se baja solo
  ] : [])]),
  descargar: async (_c, _a, f) => { descargas++; return { resp: pdf(), nombre: f.nombre }; },
  notas: async () => [{ nombre: 'Entrega 1', fecha: '16/10/2026', estado: 'Enviado', nota: '' }, { nombre: 'Práctica vieja', fecha: '01/10/2026', estado: 'No enviado', nota: '' }, { nombre: 'Caso 1', fecha: '20/10/2026', estado: 'Calificado', nota: '8,75/10' }],
};
const { ingesta } = campus.crear(ad);
ingesta.init({ campus: 'https://m.test', ingestaFile: path.join(tmp, 'ingesta.json'), notasFile: path.join(tmp, 'notas.json') });

(async () => {
  const r0 = await ingesta.auto(libre, hoy);
  t('auto: la primera pasada no baja nada (punto de partida)', r0.ok && r0.descargados.length === 0 && descargas === 0 && r0.puntoDePartida === 1);
  t('auto: la primera pasada sí aplica entregas y notas', r0.cambios.length === 2 && !r0.cambios.some(c => /vieja/.test(c)));
  const rm = await ingesta.escanear(libre, hoy);
  t('lo del punto de partida sigue en la revisión manual', rm.ok && rm.ficheros.some(f => f.nombre === 'Guía docente.pdf'));
  ronda = 1;
  const r = await ingesta.auto(libre, hoy);
  t('auto: baja recurso y fichero de carpeta, no el vídeo', r.ok && r.descargados.length === 2 && descargas === 2);
  t('auto: el recurso va a la carpeta de la asignatura', fs.existsSync(path.join(base, 'Tema 1.pdf')));
  t('auto: el de una carpeta del curso, a su subcarpeta', fs.existsSync(path.join(base, 'Bibliografía Tema 1', 'Bib.pdf')));
  t('auto: nada en _entrada/', !fs.existsSync(path.join(base, '_entrada')));
  t('auto: el del punto de partida no se baja después', !fs.existsSync(path.join(base, 'Guía docente.pdf')));
  t('auto: avisa del curso sin carpeta', r.sinCasar === 1);
  const ents = fs.readdirSync(path.join(base, 'entregas'));
  t('auto: crea las notas de entrega', ents.length === 2);
  t('los ficheros descargados se ven como apuntes de la asignatura', L.archivos(libre, sigla).some(f => f.rel === 'Bibliografía Tema 1/Bib.pdf'));

  const r2 = await ingesta.auto(libre, hoy);
  t('auto: la segunda vez no repite nada', r2.ok && r2.descargados.length === 0 && r2.cambios.length === 0 && descargas === 2);

  // no se cruza con una ingesta manual: mientras escanear() está en marcha, auto() no hace nada
  const lento = { ...ad, cursos: async () => { await new Promise(res => setTimeout(res, 150)); return ad.cursos(); } };
  const i2 = campus.crear(lento).ingesta; ronda = 1; i2.init({ campus: 'https://m.test', ingestaFile: path.join(tmp, 'i2.json'), notasFile: path.join(tmp, 'n2.json') });
  const pManual = i2.escanear(libre, hoy), rAuto = await i2.auto(libre, hoy), rManual = await pManual;
  t('auto: si hay una ingesta manual en curso, espera a la próxima', rAuto.ocupado === true && rManual.ok);
  // y la manual sigue funcionando: la lista de la pantalla no la pisa la automática
  const rA = await i2.auto(libre, hoy), ap = await i2.aplicar(libre, hoy, [], [], []);
  t('la ingesta manual sigue usando su propia lista', rA.ok && ap.ok);

  // Brain: los ficheros siguen yendo a _entrada/
  const { ingesta: i3 } = campus.crear({ ...ad, cursos: async () => [{ courseId: '1', nombre: 'Politica turistica' }] });
  i3.init({ campus: 'https://m.test', ingestaFile: path.join(tmp, 'i3.json'), notasFile: path.join(tmp, 'n3.json') });
  ronda = 0; await i3.auto(brain, hoy); ronda = 1;
  const r3 = await i3.auto(brain, hoy);
  t('Brain: los ficheros a _entrada/ como siempre', r3.ok && fs.existsSync(path.join(brain, '02-Asignaturas', 'pt', '_entrada', 'Bib.pdf')));

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('ok', ok, 'ko', ko);
})().catch(e => { console.log('FALLA excepción', e); console.log('ok', ok, 'ko', ko + 1); });
