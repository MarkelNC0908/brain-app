// Qué sube «Publicar apuntes» y con qué mensaje. Va aparte de main.js para poder probarlo con un repositorio git real.
// Hasta la 1.0.22 solo entraban los apuntes, así que lo que cambiaba la app al mover una tarjeta del Dashboard
// (estado y nota en entregas/ y la línea de la ficha <sigla>.md) se quedaba en el equipo y nunca llegaba a GitHub.
// 99-Privado, _entrada/, recursos/ y el resto del Brain siguen fuera: la app solo publica lo que ella misma edita.
const PATHSPECS = [
  ':(glob)02-Asignaturas/*/apuntes/**/*.md',    // apuntes (editor, «Guardar como apunte»)
  ':(glob)02-Asignaturas/*/entregas/**/*.md',   // entregas (mover tarjetas, notas nuevas desde el Dashboard)
  ':(glob)02-Asignaturas/*/*.md',               // ficha de cada asignatura (registro de cambios al mover una tarjeta)
];

// Convierte la salida de `git status --porcelain -z -uall` en la lista que enseña la ventana de publicar.
// sospecha(f) dice si el fichero parece llevar una clave o contraseña (se avisa, no se bloquea).
function parseEstado(raw, sospecha = () => false) {
  const partes = String(raw || '').split('\0').filter(Boolean), files = [];
  for (let i = 0; i < partes.length; i++) {
    const st = partes[i].slice(0, 2).trim(), f = partes[i].slice(3);
    if (/^[RC]/.test(st)) i++;               // entrada extra con el nombre antiguo
    let warn = false; try { warn = !!sospecha(f); } catch {}
    files.push({ path: f, status: st === '??' ? 'nuevo' : st === 'D' ? 'borrado' : 'modificado', warn });
  }
  return files;
}

// Mensaje del commit por defecto: «apuntes:» si solo hay apuntes (como hasta ahora), «brain:» si entran entregas o fichas
function mensaje(files) {
  const n = files.length, soloApuntes = files.every(f => /^02-Asignaturas\/[^/]+\/apuntes\//.test(f.path));
  return soloApuntes ? `apuntes: ${n} nota(s) actualizada(s) desde Brain` : `brain: ${n} nota(s) actualizada(s) desde Brain (apuntes, entregas o fichas)`;
}

module.exports = { PATHSPECS, parseEstado, mensaje };
