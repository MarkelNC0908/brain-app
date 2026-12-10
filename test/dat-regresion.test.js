// Regresión de build(): ningún título sospechoso (solo paréntesis o una etiqueta de estado como «(Atrasado)», ni frases
// informativas) y sin duplicados por sigla + fecha + título. Con el Brain de ejemplo y, si BRAIN_DIR está definido, con ese Brain (solo lectura).
const fs = require('fs'), path = require('path');
const D = require('../src/dashboard.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const RE_ESTADO = /^(?:atrasad[oa]|pendiente|entregad[oa]|calificad[oa]|corregid[oa]|completad[oa]|sin entregar|no enviado|sin abrir|vencid[oa]|en curso|por hacer)s?$/;
function revisa(nombre, vault) {
  const r = D.build(vault, '2026-12-09');
  t(`${nombre}: hay entregas`, r.items.length > 0);
  const raros = r.items.filter(i => { const n = norm(i.titulo), sin = n.replace(/\([^)]*\)|\[[^\]]*\]/g, '').replace(/[^a-z0-9]/g, ''); return sin.length < 2 || RE_ESTADO.test(n.replace(/[^a-z0-9 ]/g, '').trim()) || /^(?:el|la) (?:usuari|alumn)|^se (?:ingest|descarg)/.test(n); });
  t(`${nombre}: sin títulos sospechosos (${raros.map(i => i.titulo).join(' | ')})`, raros.length === 0);
  const vistos = new Map(), dup = [];
  for (const i of r.items) { const k = `${i.sigla}|${i.fecha}|${norm(i.titulo)}`; if (vistos.has(k)) dup.push(k); vistos.set(k, 1); }
  t(`${nombre}: sin duplicados (${dup.join(' ; ')})`, dup.length === 0);
  t(`${nombre}: fechas AAAA-MM-DD y hora aparte`, r.items.every(i => i.fecha == null || /^\d{4}-\d{2}-\d{2}$/.test(i.fecha)));
}
revisa('brain-demo', path.join(__dirname, 'fixtures', 'brain-demo'));
if (process.env.BRAIN_DIR && fs.existsSync(path.join(process.env.BRAIN_DIR, '02-Asignaturas'))) revisa('BRAIN_DIR', process.env.BRAIN_DIR);
else console.log('Brain real omitido (define BRAIN_DIR)');
console.log('ok', ok, 'ko', ko);
