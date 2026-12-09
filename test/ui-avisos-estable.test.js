const __V = process.env.BRAIN_DIR || require('path').resolve(__dirname, 'fixtures/brain-demo');
if (!require('fs').existsSync(__V + '/02-Asignaturas')) { console.log('ok 0 ko 0 (omitido: no hay Brain)'); process.exit(0); }
// Avisos (1.0.32): un cambio de ficheros del Brain que no cambia nada visible (p. ej. una ingesta con Claude escribiendo apuntes) ya no reconstruye la
// pantalla; si cambia, la lista de «Ingestar novedades» conserva su scroll. Antes Avisos «se recargaba todo el rato» y la lista volvía arriba.
const { arranca, sleep } = require('./harness.js');
(async () => {
  let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
  let lecturas = 0, cambio = false;
  const ficheros = Array.from({ length: 40 }, (_, i) => ({ id: 'f' + i, nombre: `Fichero ${i}.pdf`, sigla: 'brs', size: 1000, tipo: 'fichero', fecha: '2026-12-01' }));
  const { w, errores, dash } = await arranca({ brain: {
    dashData: async () => { lecturas++; return { ...dash, generado: new Date(Date.now() + lecturas).toISOString(), items: cambio ? [...dash.items, { sigla: 'BRS', titulo: 'Entrega nueva', fecha: '2026-11-20', col: 'todo', tipo: '' }] : dash.items }; },
    bbiScan: async () => ({ ok: true, ficheros, cambios: [], avisos: [] }),
  } });
  const $ = (s) => w.document.querySelector(s);
  w.showAvisos(); await sleep(200);
  const marca = $('#doc .av'); marca.dataset.marca = '1';
  w.__cb.onChanged && w.__cb.onChanged(); await sleep(300);   // «vault:changed» sin cambios visibles
  t('el cambio de ficheros relee el dashboard', lecturas >= 2);
  t('sin cambios visibles no se reconstruye la pantalla', $('#doc .av') === marca && $('#doc .av').dataset.marca === '1');
  // panel de ingesta con su lista desplazada
  [...w.document.querySelectorAll('button')].find(b => /Ingestar novedades/.test(b.textContent)).click(); await sleep(200);
  const ib = $('#ing .ibody'); t('panel de ingesta abierto', !!ib);
  Object.defineProperty(ib, 'scrollTop', { configurable: true, get() { return 240; }, set() {} });   // jsdom no desplaza: se simula la posición
  let puesto = 0; const proto = Object.getPrototypeOf(ib);
  const desc = Object.getOwnPropertyDescriptor(w.Element.prototype, 'scrollTop');
  Object.defineProperty(w.Element.prototype, 'scrollTop', { configurable: true, get() { return desc.get.call(this); }, set(v) { if (this.classList && this.classList.contains('ibody')) puesto = v; desc.set.call(this, v); } });
  cambio = true; w.__cb.onChanged && w.__cb.onChanged(); await sleep(300);
  t('con cambios sí se repinta', $('#doc').textContent.includes('Entrega nueva') || $('#doc .av') !== marca);
  t('la lista de la ingesta conserva su scroll', puesto === 240);
  t('sin errores', !errores.length); if (errores.length) console.log(errores.join('\n'));
  console.log(`ok ${ok} ko ${ko}`); process.exit(ko ? 1 : 0);
})().catch(e => { console.log('FALLA excepción', e.stack); console.log('ok 0 ko 1'); process.exit(1); });
