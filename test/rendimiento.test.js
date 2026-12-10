// Rendimiento sin cambiar lo que hace la app:
// - main.js lee los apuntes con E/S asíncrona y caché por mtime/tamaño (en iCloud un readFileSync congelaba la app ~0,6 s por fichero)
// - si una lectura falla (ETIMEDOUT de iCloud), se usa la última copia leída en vez de quitar el apunte
// - la búsqueda del lateral espera 120 ms a que se deje de teclear; un cambio en la carpeta no lanza más de un «git status» cada 15 s
const fs = require('fs'), os = require('os'), path = require('path');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const m = fs.readFileSync(path.resolve(__dirname, '../src/main.js'), 'utf8');

// Se sacan leeApunte, enParalelo y la caché de main.js (no se puede cargar sin Electron) y se ejecutan con un diag falso
const trozo = (ini, fin) => { const a = m.indexOf(ini), b = m.indexOf(fin, a); if (a < 0 || b < 0) throw new Error('no encuentro ' + ini); return m.slice(a, b); };
const codigo = trozo('const cacheApuntes = new Map();', 'async function buildIndex()');
const avisos = [], diag = { aviso: (_c, msg) => avisos.push(msg) };
const fsFalso = { promises: Object.create(fs.promises) };
const { leeApunte, enParalelo, cacheApuntes } = new Function('fs', 'diag', codigo + '\nreturn { leeApunte, enParalelo, cacheApuntes };')(fsFalso, diag);

(async () => {
  t('main.js ya no usa readFileSync para los apuntes', !/raw = fs\.readFileSync\(f\.abs/.test(m) && /await leeApunte\(f\.abs, f\.rel\)/.test(m));
  t('vault:index sigue esperando al índice', /async function buildIndexAsync\(\) \{\s*const idx = await buildIndex\(\);/.test(m));
  t('al cambiar de carpeta se vacía la caché', /function setVault\(p\) \{ if \(p !== vault\) cacheApuntes\.clear\(\);/.test(m));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-rend-')), f = path.join(dir, 'a.md');
  fs.writeFileSync(f, 'uno');
  let lecturas = 0; fsFalso.promises.readFile = async (...a) => { lecturas++; return fs.promises.readFile(...a); };
  t('primera lectura', (await leeApunte(f, 'a.md')) === 'uno' && lecturas === 1);
  t('sin cambios no se vuelve a leer', (await leeApunte(f, 'a.md')) === 'uno' && lecturas === 1);
  fs.writeFileSync(f, 'dos y más'); t('si cambia se relee', (await leeApunte(f, 'a.md')) === 'dos y más' && lecturas === 2);

  // iCloud no sirve el fichero: vale la última copia buena y queda anotado
  fs.writeFileSync(f, 'tres!!!!!!!!'); fsFalso.promises.readFile = async () => { const e = new Error('timeout'); e.code = 'ETIMEDOUT'; throw e; };
  t('lectura fallida: última copia leída', (await leeApunte(f, 'a.md')) === 'dos y más' && /ETIMEDOUT \(se usa la última copia leída\)/.test(avisos.at(-1)));
  const g = path.join(dir, 'b.md'); fs.writeFileSync(g, 'x');
  t('lectura fallida sin copia: se salta (null), como antes', (await leeApunte(g, 'b.md')) === null);
  fsFalso.promises.readFile = (...a) => fs.promises.readFile(...a);

  fs.rmSync(f); t('fichero borrado: fuera y sin copia en caché', (await leeApunte(f, 'a.md')) === null && !cacheApuntes.has(f));
  const grande = path.join(dir, 'g.txt'); fs.writeFileSync(grande, 'x'.repeat(50));
  t('límite de tamaño (carpeta libre): cuerpo vacío', (await leeApunte(grande, 'g.txt', 10)) === '');

  let enVuelo = 0, max = 0;
  const r = await enParalelo([...Array(30).keys()], 8, async (x) => { enVuelo++; max = Math.max(max, enVuelo); await new Promise(o => setTimeout(o, 5 * (x % 3))); enVuelo--; return x * 2; });
  t('enParalelo conserva el orden y limita a 8', r.every((v, i) => v === i * 2) && max <= 8 && max > 1);
  t('enParalelo con lista vacía', (await enParalelo([], 8, async () => 1)).length === 0);
  fs.rmSync(dir, { recursive: true, force: true });

  // Interfaz: búsqueda con espera y git status limitado tras cambios de la carpeta
  const __V = process.env.BRAIN_DIR || path.resolve(__dirname, 'fixtures/brain-demo');
  if (fs.existsSync(__V + '/02-Asignaturas')) {
    const { arranca, sleep } = require('./harness.js');
    const { w, errores, notes } = await arranca();
    const $ = (s) => w.document.querySelector(s), q = $('#q');
    const palabra = notes[0].title.split(/\s+/).find(x => x.length > 3) || notes[0].title;
    const antes = $('#tree').innerHTML;
    q.value = palabra; q.dispatchEvent(new w.Event('input'));
    t('la búsqueda no repinta en la misma tecla', $('#tree').innerHTML === antes);
    await sleep(250);
    t('a los 120 ms salen los resultados', /resultado\(s\)/.test($('#tree').textContent) && $('#tree .it.res'));
    q.value = ''; q.dispatchEvent(new w.Event('input')); await sleep(50);
    t('borrar la búsqueda vuelve al árbol', !/resultado\(s\)/.test($('#tree').textContent));
    let st = 0; const base = w.brain.status; w.brain.status = async () => { st++; return base(); };
    for (let i = 0; i < 5; i++) { w.__cb.onChanged(); await sleep(20); }
    await sleep(300);
    t('cinco cambios seguidos: como mucho un git status', st <= 1);
    t('sin errores en la interfaz', errores.length === 0);
  }
  console.log(`ok ${ok} ko ${ko}`); process.exit(ko ? 1 : 0);
})().catch(e => { console.log('FALLA', e); process.exit(1); });
