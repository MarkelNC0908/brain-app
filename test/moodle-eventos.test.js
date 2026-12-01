// Conector de Moodle con un servidor simulado:
// - el calendario se pide por páginas de 50 (Moodle rechaza limitnum > 50: «Limit must be between 1 and 50», visto en el Moodle de la UCM)
// - la sesión caducada (servicerequireslogin) se trata como «falta iniciar sesión», no como un error
const M = require('../src/moodle.js');
const { NeedLogin } = require('../src/lms-comun.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };

// API simulada: /my/ con sesskey y el servicio AJAX con N eventos o con un error de Moodle
function api({ total = 0, error = null }) {
  const llamadas = [];
  return { llamadas, fetch: async (u, o = {}) => {
    if (u === '/my/') return { url: 'https://m.test/moodle/my/', ok: true, text: async () => 'M.cfg = {"sesskey":"abc123"}' };
    if (!u.startsWith('/lib/ajax')) return { ok: true, url: 'https://m.test/moodle' + u, text: async () => '' };   // páginas de curso (foro de avisos): vacías
    const pet = JSON.parse(o.body)[0], args = pet.args;
    if (!error && pet.methodname !== 'core_calendar_get_action_events_by_timesort') return { ok: true, json: async () => [{ error: false, data: { courses: [] } }] };
    llamadas.push(args);
    if (error) return { ok: true, json: async () => [{ error: true, exception: { message: 'msg', errorcode: error } }] };
    if (args.limitnum > 50 || args.limitnum < 1) return { ok: true, json: async () => [{ error: true, exception: { message: 'Limit must be between 1 and 50 (inclusive)', errorcode: 'limitnum' } }] };
    const desde = args.aftereventid || 0, ev = [];
    for (let id = desde + 1; id <= total && ev.length < args.limitnum; id++) ev.push({ id, timesort: 1800000000 + id, name: 'Tarea ' + id, course: { fullname: 'Curso' } });
    return { ok: true, json: async () => [{ error: false, data: { events: ev } }] };
  } };
}

(async () => {
  let a = api({ total: 3 }), r = await M.novedades({}, a);
  t('pocos eventos: una sola petición', a.llamadas.length === 1 && r.length === 3);
  t('nunca pide más de 50', a.llamadas.every(x => x.limitnum <= 50));
  a = api({ total: 120 }); r = await M.novedades({}, a);
  t('120 eventos: tres páginas seguidas por aftereventid', a.llamadas.length === 3 && r.length === 120 && a.llamadas[1].aftereventid === 50 && a.llamadas[2].aftereventid === 100);
  a = api({ total: 1000 }); r = await M.novedades({}, a);
  t('como mucho 4 páginas (200 eventos)', a.llamadas.length === 4 && r.length === 200);
  for (const code of ['servicerequireslogin', 'requireloginerror']) {
    const ctx = {}; let e = null; try { await M.novedades(ctx, api({ error: code })); } catch (x) { e = x; }
    t(`${code} → NeedLogin`, e instanceof NeedLogin && !ctx._sk);
  }
  let e = null; try { await M.novedades({}, api({ error: 'otro' })); } catch (x) { e = x; }
  t('otros errores siguen siendo errores', e && !(e instanceof NeedLogin) && e.message === 'msg');
  console.log('ok', ok, 'ko', ko);
})();
