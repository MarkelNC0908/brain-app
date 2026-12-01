// Utilidades comunes de los conectores de campus virtual.
class NeedLogin extends Error {}
// Entidades HTML más comunes en los campus (Moodle escribe el rango de notas como «0&ndash;10»). &amp; va al final para no decodificar dos veces.
const NOMBRADAS = { nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', hellip: '…', laquo: '«', raquo: '»', ordm: 'º', ordf: 'ª', deg: '°', euro: '€', iexcl: '¡', iquest: '¿',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú', ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', ccedil: 'ç', Ccedil: 'Ç', agrave: 'à', egrave: 'è', ograve: 'ò' };
const entidades = (s) => String(s).replace(/&([A-Za-z]+);/g, (m, n) => (n === 'amp' ? m : NOMBRADAS[n] ?? m)).replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16))).replace(/&amp;/g, '&');
const quitaTags = (h) => entidades(String(h).replace(/<span class="accesshide[^>]*>[\s\S]*?<\/span>/gi, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const dmy = (d) => { const x = new Date(d); return isNaN(x) ? '' : `${x.getDate()}/${x.getMonth() + 1}/${x.getFullYear()}`; };
const iso = (d) => { const x = new Date(d); return isNaN(x) ? '' : `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
const coma = (n) => String(Math.round(n * 100) / 100).replace('.', ',');
module.exports = { NeedLogin, entidades, quitaTags, dmy, iso, coma };
