// Prueba manual (necesita Vagrant + VirtualBox y crea una VM de verdad): abre Electron, y dentro de la app abre la pestaña SSH (con usuario propio) y la de pantalla.
// Uso: node test/humo-lab.js     La VM se llama brain-humo-lab-prueba y se destruye al terminar.
const { spawn, execFileSync, spawnSync } = require('child_process'), fs = require('fs'), os = require('os'), path = require('path');
const LB = require('../src/laboratorio.js');
const MANTENER = process.argv.includes('--mantener'), REUSA = process.argv.includes('--reusa');
const fijo = path.join(os.homedir(), 'brain-humolab-datos'); if (!REUSA) fs.rmSync(fijo, { recursive: true, force: true });
const raiz = path.resolve(__dirname, '..'), datos = (MANTENER || REUSA) ? (fs.mkdirSync(fijo, { recursive: true }), fijo) : fs.mkdtempSync(path.join(os.tmpdir(), 'brain-humolab-')), ID = 'humo-lab', MAQ = 'prueba';
if (REUSA) for (const f of fs.readdirSync(datos)) if (!['laboratorios', 'k', 'k.pub'].includes(f)) fs.rmSync(path.join(datos, f), { recursive: true, force: true });   // perfiles y cachés de la app de la vez anterior
const base = path.join(datos, 'laboratorios'); fs.mkdirSync(base, { recursive: true });
const clave = path.join(datos, 'k'); if (!fs.existsSync(clave)) execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', clave]);
const def = { id: ID, sigla: 'general', titulo: 'Humo del laboratorio', descripcion: '', maquinas: [{ nombre: MAQ, box: 'ubuntu', ram: 1024, cpus: 1, script: '', puertos: [] }], ejercicios: [] };
fs.writeFileSync(path.join(base, 'propios.json'), JSON.stringify([def]));
const usu = { [ID]: { [MAQ]: { nombre: 'alumno', sudo: true, clave: fs.readFileSync(clave + '.pub', 'utf8').trim(), clavePriv: clave } } };
fs.writeFileSync(path.join(base, 'usuarios.json'), JSON.stringify(usu));
const [, lab] = LB.limpiaLab(def, 'propio'), [, u] = LB.limpiaUsuario(usu[ID][MAQ]);
const prep = LB.prepara(base, lab, { arch: LB.archDe(), proveedor: 'virtualbox', usuarios: { [MAQ]: u } });
const limpia = () => { if (MANTENER) { console.log('(VM conservada en ' + prep.dir + ')'); return; } try { spawnSync('vagrant', ['destroy', '-f'], { cwd: prep.dir, stdio: 'ignore' }); } catch {} fs.rmSync(datos, { recursive: true, force: true }); };
console.log('vagrant up…'); const up = REUSA ? { status: 0 } : spawnSync('vagrant', ['up', '--provider', 'virtualbox', '--no-color'], { cwd: prep.dir, encoding: 'utf8' });
if (up.status) { console.log(up.stdout.slice(-800), up.stderr.slice(-400)); limpia(); process.exit(1); }
let electron = require('electron'); const env = { ...process.env, BRAIN_HUMO_DATOS: datos, BRAIN_HUMO_BRAIN: path.join(__dirname, 'fixtures', 'brain-demo'), BRAIN_HUMO_LABTAB: `${ID}:${MAQ}`, BRAIN_HUMO_LABUSER: 'alumno' }; delete env.ELECTRON_RUN_AS_NODE;
const p = spawn(electron, [raiz, '--humo'], { env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
const t = setTimeout(() => p.kill('SIGKILL'), 170000);
p.on('exit', (code) => { clearTimeout(t); limpia(); console.log(out.split('\n').find(x => /^HUMO_(OK|FALLO)/.test(x)) || ('sin resultado: ' + out.slice(-600))); process.exit(code || 0); });
