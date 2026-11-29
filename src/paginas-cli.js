// Proceso hijo de main.js (pdf:texto): node paginas-cli.js <fichero.pdf> → imprime {"paginas": ["texto pág. 1", …]} (vacío si no se puede). No usa red.
// Va aparte para que un PDF enorme o raro no congele la app: pdf.js corre sin worker y ocupaba el hilo del proceso principal.
const fs = require('fs');
const fin = (paginas) => { process.stdout.write(JSON.stringify({ paginas })); process.exit(0); };
try {
  const parse = require('pdf-parse/lib/pdf-parse.js'), paginas = [];
  parse(fs.readFileSync(process.argv[2] || ''), { max: 400, pagerender: (pg) => pg.getTextContent().then(tc => { paginas[pg.pageIndex] = tc.items.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim(); return ''; }) })
    .then(() => fin(Array.from({ length: paginas.length }, (_, i) => paginas[i] || ''))).catch(() => fin(null));
} catch { fin(null); }
