// «Ingestar novedades» con Blackboard Ultra: ficheros metidos dentro de un documento (data-bbfile) y elementos de cursos copiados
// de años anteriores que el profesor publica ahora (creados hace años, modificados hoy). Caso real: HE, 2026-12-01.
// Blackboard va simulado (respuestas de la API con la misma forma que las reales); no toca ningún campus.
const Module = require('module'), fs = require('fs'), os = require('os'), path = require('path');
const electron = { session: {}, BrowserWindow: function () {}, app: {} };
const orig = Module._load; Module._load = function (r, ...a) { if (r === 'electron') return electron; return orig.call(this, r, ...a); };
const B = require('../src/bbingest.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };

const CAMPUS = 'https://campus.ejemplo.test';
const bbfile = (o) => JSON.stringify(o).replace(/"/g, '&quot;');
const cuerpo = (nombre, xid, extra = '') => `<p>Material de la unidad</p><p><a data-bbid="bbml-1" data-bbfile="${bbfile({ linkName: nombre, displayName: nombre, mimeType: 'application/pdf', render: 'inline', resourceUrl: `${CAMPUS}/bbcswebdav/pid-1-dt-content-rid-2_1/${xid}?sig=a&amp;exp=1` })}" href="${CAMPUS}/bbcswebdav/pid-1-dt-content-rid-2_1/${xid}?sig=a&amp;exp=1">${nombre}</a></p>${extra}`;

// ---- lector del cuerpo ----
const e1 = B._embebidos(cuerpo('2.3. Hacking web - Vulnerabilidades - XSS.pdf', 'xid-111_1'), CAMPUS);
t('lee el fichero embebido con su nombre, tipo y enlace', e1.length === 1 && e1[0].nombre === '2.3. Hacking web - Vulnerabilidades - XSS.pdf' && e1[0].mime === 'application/pdf' && e1[0].xid === 'xid-111_1');
t('el enlace se desescapa (&amp; → &)', e1[0] && e1[0].url === `${CAMPUS}/bbcswebdav/pid-1-dt-content-rid-2_1/xid-111_1?sig=a&exp=1`);
t('sin extensión en el nombre se añade la del tipo', B._embebidos(cuerpo('Tema 4', 'xid-5_1'), CAMPUS)[0].nombre === 'Tema 4.pdf');
t('el mismo fichero dos veces cuenta una', B._embebidos(cuerpo('A.pdf', 'xid-7_1') + cuerpo('A.pdf', 'xid-7_1'), CAMPUS).length === 1);
t('un enlace a otro sitio no se acepta (no se manda la sesión fuera)', B._embebidos(cuerpo('A.pdf', 'xid-7_1').replace(/https:\/\/campus\.ejemplo\.test/g, 'https://otro.test'), CAMPUS).length === 0);
t('un cuerpo sin ficheros no da nada', B._embebidos('<p>Hola <a href="https://x.test">x</a></p>', CAMPUS).length === 0 && B._embebidos(undefined, CAMPUS).length === 0);

// ---- fecha ----
t('la fecha es la más reciente entre creación y modificación', B._fechaElemento({ created: '2022-11-06T09:28:07.284Z', modified: '2026-12-01T10:44:21.570Z' }) === '2026-12-01T10:44:21.570Z');
t('sin modificación vale la de creación', B._fechaElemento({ created: '2026-11-20T00:00:00Z' }) === '2026-11-20T00:00:00Z');

// ---- recorrido del curso con la API simulada ----
const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-bbemb-'));
fs.cpSync(path.join(__dirname, 'fixtures', 'brain-demo'), vault, { recursive: true });
const C = '_16066_1', base = `/learn/api/public/v1/courses/${C}/contents`;
const api = {
  [base]: [{ id: 'f1', title: '2. Hacking de aplicaciones web', created: '2022-10-01T00:00:00Z', modified: '2026-12-01T10:44:00Z', hasChildren: true, contentHandler: { id: 'resource/x-bb-folder' } }],
  [`${base}/f1/children`]: [
    { id: 'f2', title: 'Vulnerabilidades Web (II) - XSS', created: '2022-11-06T09:28:07Z', modified: '2026-12-01T10:44:21Z', hasChildren: true, contentHandler: { id: 'resource/x-bb-folder' } },
    { id: 'viejo', title: 'ultraDocumentBody', created: '2022-11-01T00:00:00Z', modified: '2023-01-01T00:00:00Z', contentHandler: { id: 'resource/x-bb-document' }, body: cuerpo('Antiguo.pdf', 'xid-900_1') },
  ],
  [`${base}/f2/children`]: [{ id: 'd1', title: 'ultraDocumentBody', created: '2022-11-06T09:30:00Z', modified: '2026-12-01T10:44:21Z', contentHandler: { id: 'resource/x-bb-document' }, body: cuerpo('2.3. Hacking web - Vulnerabilidades - XSS.pdf', 'xid-111_1') }],
};
const pedidas = [];
electron.session.fromPartition = () => ({ fetch: async (u) => {
  pedidas.push(u); const p = u.replace(CAMPUS, '').replace(/\?.*$/, '');
  const json = (o, st = 200) => ({ ok: st < 300, status: st, headers: { get: (k) => k === 'content-type' ? 'application/json' : null }, json: async () => o });
  if (/\/attachments$/.test(p)) return json({ status: 400 }, 400);   // como el Blackboard real con un documento de Ultra
  if (api[p]) return json({ results: api[p] });
  return json({ results: [] });
} });
B._init({ campus: CAMPUS, partition: 'persist:prueba', ingestaFile: path.join(vault, 'no-existe.json'), vault });

(async () => {
  const desde = new Date(Date.parse('2026-12-01T18:00:00Z') - 45 * 864e5).toISOString();
  const fs_ = await B._ficheros(vault, [{ courseId: C, sigla: 'he', nombre: 'Hacking ético' }], desde);
  const xss = fs_.find(f => /XSS/.test(f.nombre));
  t('el PDF embebido del curso copiado aparece en la ingesta', !!xss);
  t('con la carpeta del curso como ruta', xss && xss.ruta === '2. Hacking de aplicaciones web/Vulnerabilidades Web (II) - XSS');
  t('con la fecha de publicación, no la de 2022', xss && xss.creado.startsWith('2026-12-01'));
  t('y se descargará por su enlace del campus', xss && xss.url.startsWith(`${CAMPUS}/bbcswebdav/`) && !xss.attId);
  t('lo antiguo sin cambios recientes sigue fuera de la ventana', !fs_.some(f => f.nombre === 'Antiguo.pdf'));
  t('la API se pide con el cuerpo y la fecha de modificación', pedidas.some(u => /fields=[^&]*modified[^&]*body|fields=[^&]*body[^&]*modified/.test(u)));
  fs.rmSync(vault, { recursive: true, force: true });
  console.log('ok', ok, 'ko', ko);
})().catch(e => { console.log('FALLA', e.stack); console.log('ok', ok, 'ko', ko + 1); process.exit(1); });
