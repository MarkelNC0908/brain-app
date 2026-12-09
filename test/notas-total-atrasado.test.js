// Notas de Blackboard (1.0.32): desde diciembre de 2026 el libro de calificaciones pone bajo cada elemento «Calificación final: X puntos de Y
// puntos posibles» (también el total del curso) y marca las entregas tardías con «(Atrasado)» entre el nombre y la fecha. La app los tomaba por
// elementos: unas 25 filas de más y el parcial de INC partido en «Prueba Parcial I» (vacío) y «(Atrasado)» con el 6,6/10, que además avisó como nota nueva.
const Module = require('module'), fs = require('fs'), os = require('os'), path = require('path');
const orig = Module._load; Module._load = function (r, ...a) { if (r === 'electron') return { session: {}, BrowserWindow: function () {}, app: {} }; return orig.call(this, r, ...a); };
const B = require('../src/bbingest.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };

const txt = 'Libro\nNombre del elemento\nResultados\nCalificación final: 92,8571 puntos de 100 puntos posibles\nPrueba Parcial I\n(Atrasado)\n23/11/26\nCalificado\n6,6/10\nCalificación final: 6,6 puntos de 10 puntos posibles\nTest UD-8\n03/12/26\nCalificado\n10/10\nCalificación final: 10 puntos de 10 puntos posibles\nPráctica 3\nSin abrir\n27/12/26\nSin calificar\nPágina 1 de 1';
const filas = B._parseNotas(txt).map(B._filaNota);
t('sin filas «Calificación final»', !filas.some(f => /Calificaci/.test(f.nombre)));
t('tres elementos', filas.length === 3 && filas.map(f => f.nombre).join('|') === 'Prueba Parcial I|Test UD-8|Práctica 3');
t('el parcial atrasado conserva su nota', filas[0].nota === 6.6 && filas[0].max === 10 && filas[0].estado === 'Calificado' && filas[0].fecha === '2026-11-23');
t('la fila siguiente no se mueve', filas[1].nota === 10 && filas[2].sinCalificar === true && filas[2].estado === 'Sin abrir');

// lo guardado por la 1.0.31 se limpia al mostrarlo, sin volver a leer Blackboard
const guardado = [
  { nombre: 'Calificación final: 100 puntos de 100 puntos posibles', estado: '', fecha: '', nota: null, max: null, notaTexto: '', sinCalificar: false },
  { nombre: 'Juego 1', estado: 'Calificado', fecha: '2026-12-04', nota: 10, max: 10, notaTexto: '10/10', sinCalificar: false },
  { nombre: 'Calificación final: 10 puntos de 10 puntos posibles', estado: '', fecha: '', nota: null, max: null, notaTexto: '', sinCalificar: false },
  { nombre: 'Prueba Parcial I', estado: '', fecha: '', nota: null, max: null, notaTexto: '', sinCalificar: false },
  { nombre: '(Atrasado)', estado: 'Calificado', fecha: '2026-11-23', nota: 6.6, max: 10, notaTexto: '6,6/10', sinCalificar: false },
  { nombre: 'Calificación final: 6,6 puntos de 10 puntos posibles', estado: '', fecha: '', nota: null, max: null, notaTexto: '', sinCalificar: false },
];
const L = B._limpiaFilas(guardado);
t('limpia lo guardado', L.length === 2 && L[0].nombre === 'Juego 1' && L[1].nombre === 'Prueba Parcial I');
t('«(Atrasado)» pasa su nota al parcial', L[1].nota === 6.6 && L[1].estado === 'Calificado' && L[1].fecha === '2026-11-23');

// el aviso «nota nueva» guardado con «(Atrasado)» no se enseña
const f = path.join(os.tmpdir(), 'notas-atrasado-' + process.pid + '.json');
fs.writeFileSync(f, JSON.stringify({ leido: '2026-12-09T17:00:37Z', ultimosCambios: { fecha: '2026-12-09T17:00:21Z', lista: [{ sigla: 'inc', nombre: 'Juego 1', nota: 10, max: 10, notaTexto: '10/10', tipo: 'nueva' }, { sigla: 'inc', nombre: '(Atrasado)', nota: 6.6, max: 10, notaTexto: '6,6/10', tipo: 'nueva' }] }, cursos: [{ sigla: 'inc', nombre: 'INC', filas: guardado }] }));
B.init({ campus: 'https://x.example', partition: 'p', ingestaFile: path.join(os.tmpdir(), 'i-' + process.pid + '.json'), notasFile: f });
const e = B.notasEstado();
t('aviso sin «(Atrasado)»', e.ultimosCambios && e.ultimosCambios.lista.length === 1 && e.ultimosCambios.lista[0].nombre === 'Juego 1');
t('estado con las filas limpias', e.cursos[0].filas.length === 2);
try { fs.unlinkSync(f); } catch {}
console.log(`ok ${ok} ko ${ko}`); process.exit(ko ? 1 : 0);
