// Asignaturas del Brain del usuario y correspondencia curso del campus → carpeta de asignatura.
const L = require('./layout');
const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
// Códigos de curso habituales del campus (p. ej. «…_BARS_A») → carpeta; solo valen si esa carpeta existe en el Brain
const CODIGOS = { BARS: 'brs', NOCI: 'nc', PUPS: 'pps', INEC: 'inc', HAET: 'he', ANFI: 'afi' };

function titulo(txt) { const m = String(txt).replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---/); const t = m && m[1].match(/^title:[ \t]*(.*)$/m); if (!t) return ''; const v = t[1].trim(), q = v.match(/^(["'])(.*)\1(?:\s+#.*)?$/); return (q ? q[2] : v.replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '')).trim(); }   // sin BOM; «#» dentro de comillas no es comentario
// Asignaturas del usuario: las de un Brain (02-Asignaturas/<sigla>/) o las subcarpetas de una carpeta de apuntes cualquiera
function asignaturas(vault) { return L.asignaturasDirs(vault).map(a => ({ sigla: a.sigla, dir: a.dir, nombre: a.nombre })); }
const toks = (s) => new Set(norm(s).replace(/[^a-z0-9]+/g, ' ').split(' ').filter(t => t.length > 2));
function siglaDeCurso(nombreCurso, asig) {
  const m = String(nombreCurso).match(/_([A-Z]{4})_[A-Z]\)/);
  if (m && CODIGOS[m[1]] && asig.some(a => a.sigla === CODIGOS[m[1]])) return CODIGOS[m[1]];
  const limpio = String(nombreCurso).replace(/\([^)]*\)/g, ''), A = toks(limpio); let mejor = '', ms = 0;
  if (!A.size) return '';   // «», «(2026-27)», «de»: sin palabras con significado no se adivina la asignatura
  // Contención («Bastionado» dentro de «Bastionado de Redes y Sistemas») solo si la cadena más corta es concreta: ≥ 6 letras y ≥ 2 palabras.
  // Antes «Seguridad» o «de» encajaban en cualquier asignatura y un evento suelto del calendario acababa en una al azar.
  const contiene = (x, y) => { const corto = x.length <= y.length ? x : y, largo = corto === x ? y : x; return corto.length >= 6 && toks(corto).size >= 2 && largo.includes(corto); };
  for (const a of asig) {
    const B = toks(a.nombre); let n = 0; A.forEach(t => B.has(t) && n++);
    const sc = n / ((A.size + B.size - n) || 1), cont = contiene(norm(a.nombre).trim(), norm(limpio).trim()) ? 0.9 : 0;
    if (Math.max(sc, cont) > ms) { ms = Math.max(sc, cont); mejor = a.sigla; }
  }
  return ms >= 0.5 ? mejor : '';
}
// Nombre de carpeta para un curso del campus: sin grupo, turno, grado ni paréntesis («POLITICA TURISTICA Grado en Turismo - Grupo A» → «Politica turistica»),
// en minúsculas con mayúscula inicial si venía todo en mayúsculas y sin caracteres que no valen en un nombre de carpeta (Windows incluido)
function nombreCarpeta(nombreCurso) {
  let n = String(nombreCurso || '').replace(/\([^)]*\)?/g, ' ').split(/\s+-\s+|\s(?=(?:grupo|group|turno|grado en|grado|m[aá]ster en|doble grado)\b)/i)[0];
  n = n.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '');
  if (n && n === n.toUpperCase()) n = n.charAt(0) + n.slice(1).toLowerCase();
  return (n || 'Asignatura').slice(0, 80).trim();
}
module.exports = { asignaturas, siglaDeCurso, nombreCarpeta };
