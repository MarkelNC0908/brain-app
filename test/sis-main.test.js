// Cabecera de los apuntes (layout.parseFrontmatter, la que usa main.js) y comprobaciones del código de main.js de la revisión del sistema.
const fs = require('fs'), path = require('path'), L = require('../src/layout.js');
let ok = 0, ko = 0; const t = (n, c) => { c ? ok++ : (ko++, console.log('FALLA', n)); };
const f = L.parseFrontmatter('﻿---\ntitle: "C# avanzado" # comentario\ntype: apunte # tipo\nsigla: \'brs\'\nnota: C#\n---\n# Cuerpo\n');
t('BOM: la cabecera se lee', f.meta.type === 'apunte' && f.body === '# Cuerpo\n');
t('comentario fuera de comillas fuera; «#» dentro se queda', f.meta.title === 'C# avanzado' && f.meta.sigla === 'brs' && f.meta.nota === 'C#');
t('sin cabecera: cuerpo entero sin BOM', L.parseFrontmatter('﻿hola').body === 'hola');
const m = fs.readFileSync(path.resolve(__dirname, '../src/main.js'), 'utf8');
t('instancia única con second-instance', /requestSingleInstanceLock\(\)/.test(m) && /'second-instance'/.test(m) && /if \(!UNICA\) return;/.test(m));
t('main.js usa el lector de layout.js', /const parseFrontmatter = L\.parseFrontmatter/.test(m));
t('git nunca con la carpeta global: siempre gitEn(dir…) o el git local del perfil', /const gitOpts = \(timeout, cwd\) => \(\{ cwd,/.test(m) && /enColaEn\(vault/.test(m));
t('fetch como mucho una vez por minuto', /ultFetch/.test(m) && /60000/.test(m));
t('JSON de avisos, enlaces, ajustes e ics con escritura atómica', !/writeFileSync\((avisosFile|enlacesFile|icsEnviadosF|profiles\.datos\(profile\)\.ajustes)/.test(m));
t('instalar solo la última descarga, con sha256 recalculado', /zipDescargado\(ruta\)/.test(m) && /sha256De\(zip\)/.test(m));
t('revisarNotas descarta si cambió el perfil', /async function revisarNotas[\s\S]{0,300}profile !== p0/.test(m));
t('notificaciones retenidas hasta cerrarse', /notifVivas/.test(m) && !/new Notification\(\{ title: `\$\{i\.sigla/.test(m));
console.log(`ok ${ok} ko ${ko}`); process.exit(ko ? 1 : 0);
