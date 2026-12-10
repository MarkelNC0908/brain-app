// Qué sube «Publicar apuntes» y con qué mensaje. Va aparte de main.js para poder probarlo con un repositorio git real.
// Hasta la 1.0.22 solo entraban los apuntes, así que lo que cambiaba la app al mover una tarjeta del Dashboard
// (estado y nota en entregas/ y la línea de la ficha <sigla>.md) se quedaba en el equipo y nunca llegaba a GitHub.
// 99-Privado, _entrada/, recursos/ y el resto del Brain siguen fuera: la app solo publica lo que ella misma edita.
const PATHSPECS = [
  ':(glob)02-Asignaturas/*/apuntes/**/*.md',    // apuntes (editor, «Guardar como apunte»)
  ':(glob)02-Asignaturas/*/entregas/**/*.md',   // entregas (mover tarjetas, notas nuevas desde el Dashboard)
  ':(glob)02-Asignaturas/*/*.md',               // ficha de cada asignatura (registro de cambios al mover una tarjeta)
  ':(glob)01-Curso/calendario*.md',             // calendario (Horario › Importar Excel o Cambiar días)
  ':(glob)01-Curso/actividades.md',             // actividades propias (Horario › Actividad)
];

// Convierte la salida de `git status --porcelain -z -uall` en la lista que enseña la ventana de publicar.
// sospecha(f) dice si el fichero parece llevar una clave o contraseña (se avisa, no se bloquea).
function parseEstado(raw, sospecha = () => false) {
  const partes = String(raw || '').split('\0').filter(Boolean), files = [];
  for (let i = 0; i < partes.length; i++) {
    const xy = partes[i].slice(0, 2), st = xy.trim(), f = partes[i].slice(3);
    if (/^[RC]/.test(st)) i++;               // entrada extra con el nombre antiguo
    let warn = false; try { warn = !!sospecha(f); } catch {}
    // Cualquier D cuenta como borrado: « D», «D », «MD»/«AD»/«RD» (cambiado en el índice y borrado después) y «DU»/«UD»/«DD» (conflicto
    // con un lado borrado). Antes solo «D» y un «MD» se subía como modificado, con lo que `git add` publicaba el borrado sin preguntar.
    files.push({ path: f, status: st === '??' ? 'nuevo' : /D/.test(xy) ? 'borrado' : 'modificado', warn });
  }
  return files;
}

// Mensaje del commit por defecto: «apuntes:» si solo hay apuntes (como hasta ahora), «brain:» si entran entregas o fichas
function mensaje(files) {
  const n = files.length, soloApuntes = files.every(f => /^02-Asignaturas\/[^/]+\/apuntes\//.test(f.path));
  return soloApuntes ? `apuntes: ${n} nota(s) actualizada(s) desde Brain` : `brain: ${n} nota(s) actualizada(s) desde Brain (apuntes, entregas o fichas)`;
}

// 1.0.24: los borrados ya no se publican solos. El 2026-11-29 una copia de Windows a la que le faltaban notas de entregas/
// las borró en GitHub al publicar (git add -A sube también las eliminaciones). Ahora cada nota borrada hay que marcarla a mano;
// si no se marca, se queda fuera del commit y se puede recuperar desde GitHub.
// borrarOk: rutas que el usuario marcó para borrar. Solo cuentan las que de verdad figuran como borradas.
function plan(files, borrarOk = []) {
  const ok = new Set((Array.isArray(borrarOk) ? borrarOk : []).map(String));
  const subir = [], borrar = [], omitidos = [];
  for (const f of files) {
    if (f.status !== 'borrado') subir.push(f.path);
    else if (ok.has(f.path)) borrar.push(f.path);
    else omitidos.push(f.path);
  }
  return { subir, borrar, omitidos };
}

// Salida de `git diff --numstat HEAD -z`: líneas añadidas y quitadas por fichero. Sirve para avisar de una nota que se queda
// casi vacía (la guía de la defensa de la Práctica 2 pasó de ~90 líneas a una plantilla). Umbral elegido por mí: pierde 20 líneas
// o más y quita más del doble de las que añade.
function recortes(raw) {
  const out = {};
  for (const reg of String(raw || '').split('\0').filter(Boolean)) {
    const m = reg.match(/^(\d+)\t(\d+)\t(.+)$/);
    if (!m) continue;
    const add = +m[1], del = +m[2];
    if (del >= 20 && del > 2 * add) out[m[3]] = del - add;
  }
  return out;
}

module.exports = { PATHSPECS, parseEstado, mensaje, plan, recortes };
