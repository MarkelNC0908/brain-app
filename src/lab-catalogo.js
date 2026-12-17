// ---------- Catálogo de laboratorios de la pantalla «Laboratorio» ----------
// Cada laboratorio son una o varias máquinas virtuales que se levantan con Vagrant, más una lista de ejercicios para probar cosas.
// Las máquinas usan alias de caja (BOXES) para que el mismo laboratorio funcione con VirtualBox, Parallels, VMware, libvirt o Hyper-V
// y en equipos Intel/AMD (amd64) o ARM (Mac con chip M). Las IP van en la red privada 192.168.56.0/21, que VirtualBox permite
// sin configurar nada; cada laboratorio usa las suyas para poder tener varios encendidos a la vez.
// Las máquinas vulnerables (DVWA, Juice Shop, Metasploitable) solo se ven desde tu equipo: red privada y puertos en 127.0.0.1.
// Un ejercicio puede llevar `maquina` y `comando`: el botón «Probar» lo ejecuta dentro de esa máquina con `vagrant ssh -c`.

// Cajas: `defecto` sirve para VirtualBox, VMware y Parallels; libvirt e Hyper-V usan otra cuando la de defecto no existe para ellos.
// arch: arquitecturas con caja publicada; proveedores: con los que funciona la caja (si falta, todos).
const BOXES = {
  ubuntu: { defecto: 'bento/ubuntu-24.04', libvirt: 'generic/ubuntu2204', hyperv: 'generic/ubuntu2204', arch: ['amd64', 'arm64'], nombre: 'Ubuntu 24.04' },
  ubuntu22: { defecto: 'bento/ubuntu-22.04', libvirt: 'generic/ubuntu2204', hyperv: 'generic/ubuntu2204', arch: ['amd64', 'arm64'], nombre: 'Ubuntu 22.04' },
  debian: { defecto: 'bento/debian-12', libvirt: 'generic/debian12', hyperv: 'generic/debian12', arch: ['amd64', 'arm64'], nombre: 'Debian 12' },
  kali: { defecto: 'kalilinux/rolling', arch: ['amd64'], proveedores: ['virtualbox', 'vmware_desktop', 'hyperv', 'libvirt'], nombre: 'Kali Linux' },
  winserver: { defecto: 'gusztavvargadi/windows-server-2022-standard', arch: ['amd64'], proveedores: ['virtualbox', 'vmware_desktop', 'hyperv'], windows: true, nombre: 'Windows Server 2022' },
  metasploitable3: { defecto: 'rapid7/metasploitable3-ub1404', arch: ['amd64'], proveedores: ['virtualbox'], nombre: 'Metasploitable 3 (Ubuntu 14.04)' },
};

// Trozos de aprovisionamiento compartidos (bash, se ejecutan como root dentro de la máquina la primera vez que arranca)
const APT = 'export DEBIAN_FRONTEND=noninteractive\napt-get update -y\n';
// Instala de una vez y, si algún paquete no existe en esa versión del sistema, prueba uno a uno para no quedarse sin ninguno
const PAQ = (...p) => `apt-get install -y ${p.join(' ')} || for p in ${p.join(' ')}; do apt-get install -y $p || echo "aviso: no se pudo instalar $p"; done\n`;
// Usuario con contraseña débil a propósito, para practicar el bastionado o los ataques de fuerza bruta (solo en la red privada)
const USUARIO_DEBIL = (u, c) => `id -u ${u} >/dev/null 2>&1 || useradd -m -s /bin/bash ${u}\necho '${u}:${c}' | chpasswd\n`;
const SSH_CON_CLAVE = "sed -i 's/^#\\?PasswordAuthentication .*/PasswordAuthentication yes/' /etc/ssh/sshd_config\nrm -f /etc/ssh/sshd_config.d/*cloudimg*.conf\nsystemctl restart ssh || systemctl restart sshd\n";
const HOSTS = (pares) => pares.map(([ip, n]) => `grep -q ' ${n}$' /etc/hosts || echo '${ip} ${n}' >> /etc/hosts`).join('\n') + '\n';
const DOCKER = PAQ('docker.io') + 'usermod -aG docker vagrant\nsystemctl enable --now docker\n';

const DVWA = APT + PAQ('apache2', 'mariadb-server', 'php', 'php-mysqli', 'php-gd', 'libapache2-mod-php', 'git') + `
if [ ! -d /var/www/html/dvwa ]; then git clone --depth 1 https://github.com/digininja/DVWA.git /var/www/html/dvwa; fi
cp -n /var/www/html/dvwa/config/config.inc.php.dist /var/www/html/dvwa/config/config.inc.php
sed -i "s/'impossible'/'low'/" /var/www/html/dvwa/config/config.inc.php
mysql -e "CREATE DATABASE IF NOT EXISTS dvwa; CREATE USER IF NOT EXISTS 'dvwa'@'localhost' IDENTIFIED BY 'p@ssw0rd'; GRANT ALL ON dvwa.* TO 'dvwa'@'localhost'; FLUSH PRIVILEGES;"
sed -i 's/^allow_url_include = .*/allow_url_include = On/' /etc/php/*/apache2/php.ini
chown -R www-data:www-data /var/www/html/dvwa
systemctl restart apache2
echo 'DVWA: http://192.168.56.31/dvwa (admin / password). Pulsa «Create / Reset Database» la primera vez.'
`;

const ATACANTE = APT + PAQ('nmap', 'nikto', 'hydra', 'sqlmap', 'gobuster', 'whatweb', 'curl', 'netcat-openbsd', 'dnsutils') +
  'mkdir -p /usr/share/wordlists\n[ -f /usr/share/wordlists/top.txt ] || printf "admin\\npassword\\n123456\\nletmein\\nqwerty\\nalumno\\nvagrant\\nroot\\nsecret\\npassword1\\n" > /usr/share/wordlists/top.txt\n';

const EVIDENCIA = APT + PAQ('sleuthkit', 'foremost', 'testdisk', 'binwalk', 'libimage-exiftool-perl', 'yara', 'dosfstools', 'mtools', 'xxd', 'pipx', 'python3-pip', 'tshark') + `
sudo -u vagrant pipx install volatility3 || true
mkdir -p /home/vagrant/evidencias && cd /home/vagrant/evidencias
if [ ! -f usb.img ]; then
  # Pendrive de 32 MB en FAT32 con documentos, una imagen con metadatos y un fichero borrado que hay que recuperar
  dd if=/dev/zero of=usb.img bs=1M count=32 status=none
  mkfs.vfat -F 32 -n EVIDENCIA usb.img >/dev/null
  printf 'Acta de la reunión del 2026-03-14\\nAsistentes: Dirección, Sistemas\\n' > acta.txt
  printf 'usuario: jgarcia\\nclave del servidor de copias: Verano2026!\\n' > claves.txt
  printf 'Plan de salida: copiar la base de clientes al pendrive el viernes\\n' > plan.txt
  mcopy -i usb.img acta.txt ::/acta.txt && mcopy -i usb.img claves.txt ::/claves.txt && mcopy -i usb.img plan.txt ::/plan.txt
  mdel -i usb.img ::/plan.txt
  rm -f acta.txt claves.txt plan.txt
  sha256sum usb.img > usb.img.sha256
fi
chown -R vagrant:vagrant /home/vagrant/evidencias
`;

const AUDITORIA = APT + PAQ('lynis', 'openscap-scanner', 'ssg-debderived', 'ssg-base', 'auditd') + USUARIO_DEBIL('alumno', 'alumno') + SSH_CON_CLAVE;

// ---- Catálogo ----
// sigla: carpeta de la asignatura en el Brain (afi, brs, he, inc, nc, pps) o 'general'. apunte: nombre del apunte relacionado, si lo hay.
const LABS = [
  // ---------- General ----------
  { id: 'gen-ubuntu', sigla: 'general', titulo: 'Ubuntu 24.04 limpia', descripcion: 'Una máquina Ubuntu Server vacía para probar lo que quieras sin tocar tu equipo.',
    maquinas: [{ nombre: 'ubuntu', box: 'ubuntu', ip: '192.168.56.10', ram: 1024, cpus: 1, script: APT + PAQ('curl', 'git', 'vim', 'net-tools') }],
    ejercicios: [
      { titulo: 'Comprueba la máquina', texto: 'Versión del sistema, IP de la red privada y espacio en disco.', maquina: 'ubuntu', comando: 'lsb_release -d; ip -br a; df -h /' },
      { titulo: 'Crea una instantánea', texto: 'Antes de romper algo, guarda el estado desde tu equipo con «vagrant snapshot save limpio» (botón «Terminal en la carpeta»).' },
    ] },
  { id: 'gen-debian', sigla: 'general', titulo: 'Debian 12 limpia', descripcion: 'Una máquina Debian vacía, más ligera que Ubuntu.',
    maquinas: [{ nombre: 'debian', box: 'debian', ip: '192.168.56.11', ram: 768, cpus: 1, script: APT + PAQ('curl', 'git', 'vim') }],
    ejercicios: [{ titulo: 'Comprueba la máquina', texto: 'Versión, IP y servicios en marcha.', maquina: 'debian', comando: 'cat /etc/debian_version; ip -br a; systemctl list-units --type=service --state=running --no-pager | head -20' }] },
  { id: 'gen-kali', sigla: 'general', titulo: 'Kali Linux', descripcion: 'Kali con sus herramientas, para auditar las otras máquinas del laboratorio.', aviso: 'La caja oficial kalilinux/rolling solo se publica para equipos Intel/AMD: en un Mac con chip M usa la máquina «atacante» de Hacking Ético, que trae las herramientas principales.',
    maquinas: [{ nombre: 'kali', box: 'kali', ip: '192.168.56.12', ram: 2048, cpus: 2, script: '' }],
    ejercicios: [{ titulo: 'Escanea la red del laboratorio', texto: 'Descubre qué otras máquinas tienes encendidas.', maquina: 'kali', comando: 'sudo nmap -sn 192.168.56.0/24' }] },

  // ---------- BRS · Bastionado de redes y sistemas ----------
  { id: 'brs-servidor', sigla: 'brs', titulo: 'Bastionado de un servidor Linux', apunte: '05-bastionado-servidores',
    descripcion: 'Ubuntu Server recién instalado y sin bastionar: SSH con contraseña, sin cortafuegos y un usuario con contraseña débil. Mide su índice con Lynis, bastiónalo y vuelve a medir.',
    maquinas: [{ nombre: 'servidor', box: 'ubuntu', ip: '192.168.56.20', ram: 1024, cpus: 1, script: APT + PAQ('lynis', 'ufw', 'fail2ban', 'auditd', 'libpam-pwquality', 'unattended-upgrades') + 'ufw disable\nsystemctl disable --now fail2ban\n' + USUARIO_DEBIL('alumno', 'alumno') + SSH_CON_CLAVE }],
    ejercicios: [
      { titulo: 'Índice de bastionado inicial', texto: 'Anota el «Hardening index» antes de tocar nada.', maquina: 'servidor', comando: 'sudo lynis audit system --quick --no-colors 2>/dev/null | grep -E "Hardening index|Tests performed"' },
      { titulo: 'SSH: sin root y sin contraseñas', texto: 'En /etc/ssh/sshd_config.d/50-bastionado.conf pon PermitRootLogin no, PasswordAuthentication no y MaxAuthTries 3, y reinicia ssh. Comprueba la configuración efectiva:', maquina: 'servidor', comando: 'sudo sshd -T | grep -Ei "permitrootlogin|passwordauthentication|maxauthtries"' },
      { titulo: 'Cortafuegos UFW', texto: 'Denegar todo lo entrante salvo SSH: ufw default deny incoming, ufw allow OpenSSH, ufw enable.', maquina: 'servidor', comando: 'sudo ufw status verbose' },
      { titulo: 'Fail2Ban para SSH', texto: 'Activa la jaula sshd en /etc/fail2ban/jail.local (maxretry 3, bantime 10m) y arranca el servicio.', maquina: 'servidor', comando: 'sudo systemctl enable --now fail2ban; sudo fail2ban-client status sshd' },
      { titulo: 'Política de contraseñas', texto: 'Con pam_pwquality exige 12 caracteres y 3 tipos (minlen y minclass en /etc/security/pwquality.conf) y cambia la contraseña de «alumno».', maquina: 'servidor', comando: 'grep -Ev "^#|^$" /etc/security/pwquality.conf' },
      { titulo: 'Auditoría de ficheros críticos', texto: 'Regla de auditd que vigile /etc/passwd y /etc/shadow (-w … -p wa -k identidad) y búscala tras crear un usuario.', maquina: 'servidor', comando: 'sudo auditctl -l; sudo ausearch -k identidad --start today 2>/dev/null | tail -5' },
      { titulo: 'Índice de bastionado final', texto: 'Compara con el inicial y revisa las sugerencias que quedan.', maquina: 'servidor', comando: 'sudo lynis audit system --quick --no-colors 2>/dev/null | grep -E "Hardening index"; sudo grep -c suggestion /var/log/lynis-report.dat' },
    ] },
  { id: 'brs-red', sigla: 'brs', titulo: 'Red segmentada con cortafuegos', apunte: '11-bastionado-redes',
    descripcion: 'Tres máquinas: un cortafuegos con dos redes (LAN 192.168.57.0/24 y DMZ 192.168.58.0/24), un puesto en la LAN y un servidor web en la DMZ. Escribe las reglas de nftables para que la LAN solo llegue al web.',
    maquinas: [
      { nombre: 'fw', box: 'debian', ip: '192.168.57.10', ips: ['192.168.58.10'], ram: 512, cpus: 1, script: APT + PAQ('nftables', 'tcpdump', 'conntrack') + "sysctl -w net.ipv4.ip_forward=1\necho 'net.ipv4.ip_forward=1' > /etc/sysctl.d/90-router.conf\nsystemctl enable nftables\n" },
      { nombre: 'lan', box: 'debian', ip: '192.168.57.20', ram: 512, cpus: 1, script: APT + PAQ('curl', 'nmap', 'netcat-openbsd') + 'ip route replace 192.168.58.0/24 via 192.168.57.10\n' },
      { nombre: 'dmz', box: 'debian', ip: '192.168.58.20', ram: 512, cpus: 1, script: APT + PAQ('nginx', 'openssh-server') + 'ip route replace 192.168.57.0/24 via 192.168.58.10\necho "<h1>Servidor de la DMZ</h1>" > /var/www/html/index.html\n' },
    ],
    ejercicios: [
      { titulo: 'Sin reglas: todo pasa', texto: 'Desde la LAN llegas a la DMZ por cualquier puerto.', maquina: 'lan', comando: 'curl -s -m 5 http://192.168.58.20; nc -zv -w 3 192.168.58.20 22' },
      { titulo: 'Política por defecto DROP en forward', texto: 'En el cortafuegos crea /etc/nftables.conf con una tabla inet filter, cadena forward con policy drop, «ct state established,related accept» y «iifname eth1 ip daddr 192.168.58.20 tcp dport 80 accept». Carga con nft -f.', maquina: 'fw', comando: 'sudo nft list ruleset' },
      { titulo: 'Comprueba la segmentación', texto: 'El web debe responder y el SSH de la DMZ ya no.', maquina: 'lan', comando: 'curl -s -m 5 http://192.168.58.20; nc -zv -w 3 192.168.58.20 22 || echo "SSH bloqueado: bien"' },
      { titulo: 'Registro de lo bloqueado', texto: 'Añade una regla «log prefix \\"FW-DROP \\"» antes del drop y mira el registro tras repetir la prueba.', maquina: 'fw', comando: 'sudo journalctl -k --since "-10 min" | grep FW-DROP | tail' },
      { titulo: 'Escaneo desde la LAN', texto: 'Qué ve un atacante en la LAN después de tus reglas.', maquina: 'lan', comando: 'sudo nmap -Pn -p 1-1000 192.168.58.20' },
    ] },
  { id: 'brs-bd', sigla: 'brs', titulo: 'Bastionado de base de datos', apunte: '07-bastionado-bases-datos',
    descripcion: 'MariaDB instalada por defecto, escuchando en todas las interfaces y con una base «pacientes». Bastiónala: usuarios mínimos, red, TLS y cifrado en reposo (el equivalente al TDE de SQL Server).',
    maquinas: [{ nombre: 'bd', box: 'ubuntu', ip: '192.168.56.22', ram: 1024, cpus: 1, script: APT + PAQ('mariadb-server', 'mariadb-client') + `sed -i 's/^bind-address.*/bind-address = 0.0.0.0/' /etc/mysql/mariadb.conf.d/50-server.cnf
systemctl restart mariadb
mysql -e "CREATE DATABASE IF NOT EXISTS pacientes; CREATE TABLE IF NOT EXISTS pacientes.historial (id INT PRIMARY KEY AUTO_INCREMENT, nombre VARCHAR(80), diagnostico VARCHAR(200)); INSERT INTO pacientes.historial (nombre, diagnostico) VALUES ('Ana Ruiz','Hipertensión'),('Luis Gil','Diabetes tipo 2'); CREATE USER IF NOT EXISTS 'app'@'%' IDENTIFIED BY 'app'; GRANT ALL PRIVILEGES ON *.* TO 'app'@'%'; FLUSH PRIVILEGES;"
` }],
    ejercicios: [
      { titulo: 'Situación de partida', texto: 'Usuarios, desde dónde se conectan y en qué interfaz escucha.', maquina: 'bd', comando: 'sudo mysql -e "SELECT user,host FROM mysql.user;"; sudo ss -ltnp | grep 3306' },
      { titulo: 'mysql_secure_installation', texto: 'Quita usuarios anónimos, la base test y el acceso remoto de root.', maquina: 'bd', comando: 'sudo mysql -e "SELECT user,host FROM mysql.user; SHOW DATABASES;"' },
      { titulo: 'Mínimo privilegio', texto: 'Cambia «app»: solo SELECT, INSERT y UPDATE sobre pacientes.*, desde 192.168.56.%, con contraseña fuerte.', maquina: 'bd', comando: 'sudo mysql -e "SHOW GRANTS FOR \'app\'@\'%\';" 2>&1; sudo mysql -e "SELECT user,host FROM mysql.user WHERE user=\'app\';"' },
      { titulo: 'Solo en localhost o la red interna', texto: 'bind-address = 127.0.0.1 (o la IP privada) en 50-server.cnf y reinicia MariaDB.', maquina: 'bd', comando: 'sudo ss -ltnp | grep 3306' },
      { titulo: 'Cifrado en reposo', texto: 'Activa el plugin file_key_management con una clave en /etc/mysql/encryption/keyfile y «innodb_encrypt_tables = ON». Después comprueba qué tablas están cifradas.', maquina: 'bd', comando: 'sudo mysql -e "SELECT NAME, ENCRYPTION_SCHEME FROM information_schema.INNODB_TABLESPACES_ENCRYPTION;"' },
      { titulo: 'Registro de auditoría', texto: 'Activa server_audit (plugin incluido en MariaDB) para registrar conexiones y consultas.', maquina: 'bd', comando: 'sudo mysql -e "SHOW GLOBAL VARIABLES LIKE \'server_audit%\';"' },
    ] },
  { id: 'brs-windows', sigla: 'brs', titulo: 'Windows Server 2022', apunte: '05-bastionado-servidores',
    descripcion: 'Windows Server 2022 de evaluación para practicar directivas, la línea base de seguridad y SCC. Se maneja con «vagrant rdp» o desde la ventana del proveedor.', aviso: 'Solo en equipos Intel/AMD. Necesita 4 GB de RAM libres y la primera descarga ocupa unos 7 GB.',
    maquinas: [{ nombre: 'winsrv', box: 'winserver', ip: '192.168.56.23', ram: 4096, cpus: 2, gui: true, script: '' }],
    ejercicios: [
      { titulo: 'Estado de la seguridad', texto: 'Defender, cortafuegos y SMBv1.', maquina: 'winsrv', comando: 'powershell -Command "Get-MpComputerStatus | Select AMServiceEnabled,RealTimeProtectionEnabled; Get-NetFirewallProfile | Select Name,Enabled; Get-SmbServerConfiguration | Select EnableSMB1Protocol"' },
      { titulo: 'Política de contraseñas y bloqueo', texto: 'Con secpol.msc o net accounts: longitud mínima 14, bloqueo tras 5 intentos.', maquina: 'winsrv', comando: 'net accounts' },
      { titulo: 'Desactiva SMBv1 y LLMNR', texto: 'Set-SmbServerConfiguration -EnableSMB1Protocol $false y la directiva «Desactivar resolución de nombres de multidifusión».', maquina: 'winsrv', comando: 'powershell -Command "Get-SmbServerConfiguration | Select EnableSMB1Protocol"' },
    ] },

  // ---------- HE · Hacking ético ----------
  { id: 'he-web', sigla: 'he', titulo: 'Atacante + DVWA', apunte: '02-hacking-aplicaciones-web',
    descripcion: 'Una máquina atacante (nmap, nikto, sqlmap, hydra, gobuster, whatweb) y una víctima con DVWA en nivel «low». Practica la enumeración web, la inyección SQL y el XSS. DVWA también se abre desde tu navegador en http://192.168.56.31/dvwa.',
    maquinas: [
      { nombre: 'atacante', box: 'ubuntu', ip: '192.168.56.30', ram: 1024, cpus: 1, script: ATACANTE + HOSTS([['192.168.56.31', 'victima']]) },
      { nombre: 'victima', box: 'ubuntu', ip: '192.168.56.31', ram: 1024, cpus: 1, script: DVWA },
    ],
    ejercicios: [
      { titulo: 'Prepara DVWA', texto: 'Abre http://192.168.56.31/dvwa/setup.php en tu navegador y pulsa «Create / Reset Database». Usuario admin, contraseña password.' },
      { titulo: 'Descubrimiento de puertos y servicios', texto: '¿Qué servicios y versiones expone la víctima?', maquina: 'atacante', comando: 'sudo nmap -sV -sC -p- --min-rate 2000 victima' },
      { titulo: 'Huella del servidor web', texto: 'Tecnologías, cabeceras y problemas conocidos.', maquina: 'atacante', comando: 'whatweb http://victima/dvwa/; nikto -h http://victima/dvwa/ -maxtime 120' },
      { titulo: 'Enumeración de directorios', texto: 'Busca rutas ocultas con un diccionario.', maquina: 'atacante', comando: 'printf "config\\ndocs\\nexternal\\nhackable\\nvulnerabilities\\nbackup\\nadmin\\n.git\\n" > /tmp/d.txt; gobuster dir -u http://victima/dvwa/ -w /tmp/d.txt -q' },
      { titulo: 'Inyección SQL a mano', texto: "En «SQL Injection» prueba 1' OR '1'='1 y después una UNION SELECT para sacar user() y database(). Anota la consulta que hay detrás." },
      { titulo: 'sqlmap con la sesión de DVWA', texto: 'Copia la cookie PHPSESSID de tu navegador y sustitúyela en el comando (en una terminal de la máquina atacante: botón SSH).', comando: 'sqlmap -u "http://victima/dvwa/vulnerabilities/sqli/?id=1&Submit=Submit" --cookie="security=low; PHPSESSID=PON_AQUI_TU_COOKIE" --batch --dbs' },
      { titulo: 'XSS reflejado y almacenado', texto: 'En «XSS (Reflected)» y «XSS (Stored)» haz saltar un alert con document.cookie y explica por qué el nivel «medium» lo filtra.' },
      { titulo: 'Fuerza bruta del formulario', texto: 'Con hydra contra el login de DVWA (http-post-form) y el diccionario /usr/share/wordlists/top.txt.', maquina: 'atacante', comando: 'hydra -l admin -P /usr/share/wordlists/top.txt victima http-post-form "/dvwa/login.php:username=^USER^&password=^PASS^&Login=Login:Login failed" -t 4 -f' },
    ] },
  { id: 'he-juice', sigla: 'he', titulo: 'OWASP Juice Shop', apunte: '02-hacking-aplicaciones-web',
    descripcion: 'La tienda vulnerable de OWASP en Docker, con más de cien retos (OWASP Top 10, API, autenticación). Se abre en tu navegador en http://127.0.0.1:3000 y su marcador de retos en /#/score-board.',
    maquinas: [{ nombre: 'juice', box: 'ubuntu', ip: '192.168.56.32', ram: 2048, cpus: 2, puertos: [[3000, 3000]], script: APT + DOCKER + 'docker rm -f juice >/dev/null 2>&1; docker run -d --name juice --restart unless-stopped -p 3000:3000 bkimminich/juice-shop\n' }],
    ejercicios: [
      { titulo: '¿Está en marcha?', texto: 'La primera vez tarda un par de minutos en descargar la imagen.', maquina: 'juice', comando: 'docker ps --filter name=juice; curl -s -o /dev/null -w "%{http_code}\\n" http://127.0.0.1:3000' },
      { titulo: 'Encuentra el marcador', texto: 'El primer reto es encontrar la página del marcador sin que nadie te dé la ruta (pista: el JavaScript del front).' },
      { titulo: 'Inicio de sesión como admin', texto: 'Inyección SQL en el login para entrar como el primer usuario de la tabla.' },
      { titulo: 'API sin autorización', texto: 'Con las herramientas de desarrollo del navegador busca llamadas a /api y /rest que devuelvan datos de otros usuarios.' },
      { titulo: 'Reinicia la tienda', texto: 'Borra el progreso y empieza de cero.', maquina: 'juice', comando: 'docker restart juice' },
    ] },
  { id: 'he-metasploitable', sigla: 'he', titulo: 'Metasploitable 3', apunte: '04-hacking-de-sistemas',
    descripcion: 'Ubuntu 14.04 con decenas de servicios vulnerables a propósito (FTP, Samba, Drupal, ProFTPD, IRC…) para practicar la explotación de sistemas desde Kali o la máquina atacante.', aviso: 'Solo con VirtualBox y en equipos Intel/AMD. Necesita 2 GB de RAM.',
    maquinas: [{ nombre: 'meta3', box: 'metasploitable3', ip: '192.168.56.33', ram: 2048, cpus: 2, script: '' }],
    ejercicios: [
      { titulo: 'Servicios expuestos', texto: 'Desde Kali o la máquina atacante: sudo nmap -sV -p- 192.168.56.33. Elige tres servicios y busca sus vulnerabilidades con searchsploit.' },
      { titulo: 'Explotación con Metasploit', texto: 'Por ejemplo exploit/unix/ftp/proftpd_modcopy_exec o exploit/multi/http/drupal_drupageddon. Documenta cada paso: es el formato de un informe de pentesting.' },
    ] },

  // ---------- AFI · Análisis forense informático ----------
  { id: 'afi-forense', sigla: 'afi', titulo: 'Estación forense', apunte: '03-manual-adquisicion-evidencias',
    descripcion: 'Ubuntu con The Sleuth Kit, foremost, PhotoRec, binwalk, exiftool, YARA, tshark y Volatility 3, más una imagen de un pendrive (evidencias/usb.img) con un fichero borrado que tienes que recuperar sin alterar la evidencia.',
    maquinas: [{ nombre: 'forense', box: 'ubuntu', ip: '192.168.56.40', ram: 2048, cpus: 2, script: EVIDENCIA }],
    ejercicios: [
      { titulo: 'Integridad de la evidencia', texto: 'Antes de analizar, comprueba el hash con el que se adquirió (cadena de custodia).', maquina: 'forense', comando: 'cd ~/evidencias && sha256sum -c usb.img.sha256' },
      { titulo: 'Trabaja sobre una copia', texto: 'Haz una copia de trabajo con dd y verifica que su hash coincide; nunca se analiza el original.', maquina: 'forense', comando: 'cd ~/evidencias && dd if=usb.img of=trabajo.img bs=1M status=none && sha256sum usb.img trabajo.img' },
      { titulo: 'Sistema de ficheros', texto: 'Tipo de sistema de ficheros, etiqueta del volumen y tamaño del clúster.', maquina: 'forense', comando: 'cd ~/evidencias && fsstat trabajo.img | head -25' },
      { titulo: 'Ficheros, también los borrados', texto: 'fls marca con * los borrados. ¿Cuál es y cuál es su número de inodo?', maquina: 'forense', comando: 'cd ~/evidencias && fls -r trabajo.img' },
      { titulo: 'Recupera el fichero borrado', texto: 'Con icat y el inodo del paso anterior (cámbialo en el comando si no es ese).', maquina: 'forense', comando: 'cd ~/evidencias && INODO=$(fls -r -d trabajo.img | head -1 | sed -E "s/.*\\* ([0-9]+).*/\\1/"); echo "inodo $INODO"; icat trabajo.img $INODO' },
      { titulo: 'Carving con foremost', texto: 'Recupera ficheros por su firma, sin usar el sistema de ficheros.', maquina: 'forense', comando: 'cd ~/evidencias && rm -rf carving && foremost -q -t all -i trabajo.img -o carving && cat carving/audit.txt | tail -15' },
      { titulo: 'Línea temporal', texto: 'Crea un body file y conviértelo en una línea temporal MAC.', maquina: 'forense', comando: 'cd ~/evidencias && fls -r -m / trabajo.img > body.txt && mactime -b body.txt -d | head -20' },
      { titulo: 'Volatility 3', texto: 'Comprueba que está instalado. Para analizar memoria necesitas un volcado (.raw o .vmem) de una práctica: cópialo en la carpeta del laboratorio o con «vagrant upload».', maquina: 'forense', comando: '~/.local/bin/vol -h | head -5' },
    ] },
  { id: 'afi-red', sigla: 'afi', titulo: 'Forense de red', apunte: '05-forense-de-red',
    descripcion: 'Un cliente y un servidor que generan tráfico (HTTP, FTP sin cifrar y DNS). Captura con tcpdump, analiza con tshark y extrae credenciales y ficheros de la captura.',
    maquinas: [
      { nombre: 'sensor', box: 'ubuntu', ip: '192.168.56.41', ram: 1024, cpus: 1, script: APT + PAQ('tcpdump', 'tshark', 'nginx', 'vsftpd', 'ngrep') + USUARIO_DEBIL('ftpuser', 'Secreto123') + "sed -i 's/^#\\?write_enable=.*/write_enable=YES/' /etc/vsftpd.conf\nsystemctl restart vsftpd\necho 'documento confidencial' > /var/www/html/informe.txt\n" },
      { nombre: 'cliente', box: 'ubuntu', ip: '192.168.56.42', ram: 512, cpus: 1, script: APT + PAQ('curl', 'ftp', 'lftp') },
    ],
    ejercicios: [
      { titulo: 'Empieza a capturar', texto: 'Captura en segundo plano en el sensor (60 s).', maquina: 'sensor', comando: 'sudo timeout 60 tcpdump -i any -w /tmp/caso.pcap "host 192.168.56.42" >/dev/null 2>&1 & echo capturando' },
      { titulo: 'Genera tráfico desde el cliente', texto: 'Una descarga HTTP y un inicio de sesión FTP en claro.', maquina: 'cliente', comando: 'curl -s http://192.168.56.41/informe.txt; lftp -u ftpuser,Secreto123 -e "ls; bye" 192.168.56.41' },
      { titulo: 'Conversaciones de la captura', texto: 'Espera a que acabe la captura y resume quién habló con quién.', maquina: 'sensor', comando: 'sudo tshark -r /tmp/caso.pcap -q -z conv,tcp' },
      { titulo: 'Credenciales en claro', texto: 'FTP manda usuario y contraseña sin cifrar.', maquina: 'sensor', comando: 'sudo tshark -r /tmp/caso.pcap -Y "ftp.request.command in {\\"USER\\" \\"PASS\\"}" -T fields -e ftp.request.command -e ftp.request.arg' },
      { titulo: 'Extrae los objetos HTTP', texto: 'Recupera los ficheros descargados y calcula su hash.', maquina: 'sensor', comando: 'sudo rm -rf /tmp/objs; sudo tshark -r /tmp/caso.pcap --export-objects http,/tmp/objs -q; sudo sha256sum /tmp/objs/*' },
    ] },

  // ---------- INC · Incidentes de ciberseguridad ----------
  { id: 'inc-soc', sigla: 'inc', titulo: 'SOC ligero: detección y respuesta', apunte: 'clase2-taxonomia-monitorizacion',
    descripcion: 'Un servidor de registros centralizado (rsyslog), una víctima con Suricata que le envía sus logs y un atacante. Lanza un ataque, detéctalo en el SIEM casero, clasifícalo y responde.',
    maquinas: [
      { nombre: 'siem', box: 'ubuntu', ip: '192.168.56.50', ram: 1024, cpus: 1, script: APT + PAQ('rsyslog', 'jq') + `cat > /etc/rsyslog.d/10-remoto.conf <<'EOF'
module(load="imudp")
input(type="imudp" port="514")
module(load="imtcp")
input(type="imtcp" port="514")
template(name="PorHost" type="string" string="/var/log/remoto/%HOSTNAME%/%PROGRAMNAME%.log")
if $fromhost-ip != '127.0.0.1' then { action(type="omfile" dynaFile="PorHost") stop }
EOF
mkdir -p /var/log/remoto && chown syslog:adm /var/log/remoto
systemctl restart rsyslog
` },
      { nombre: 'victima', box: 'ubuntu', ip: '192.168.56.51', ram: 1536, cpus: 1, script: APT + PAQ('suricata', 'fail2ban', 'rsyslog') + USUARIO_DEBIL('soporte', 'soporte123') + SSH_CON_CLAVE + `echo '*.* @@192.168.56.50:514' > /etc/rsyslog.d/90-siem.conf
systemctl restart rsyslog
IF=$(ip -o -4 addr show | awk '/192.168.56.51/ {print $2}')
sed -i "s/interface: eth0/interface: $IF/" /etc/suricata/suricata.yaml
suricata-update >/dev/null 2>&1 || true
systemctl enable suricata && systemctl restart suricata
systemctl disable --now fail2ban
` },
      { nombre: 'atacante', box: 'ubuntu', ip: '192.168.56.52', ram: 768, cpus: 1, script: ATACANTE },
    ],
    ejercicios: [
      { titulo: 'Los logs llegan al SIEM', texto: 'Comprueba que la víctima ya envía sus registros.', maquina: 'siem', comando: 'sudo ls -R /var/log/remoto | head -30' },
      { titulo: 'Reconocimiento', texto: 'El atacante escanea a la víctima; Suricata debería alertar.', maquina: 'atacante', comando: 'sudo nmap -sS -sV -T4 192.168.56.51' },
      { titulo: 'Alertas de Suricata', texto: 'Revisa eve.json en la víctima: firma, origen y severidad.', maquina: 'victima', comando: 'sudo jq -r "select(.event_type==\\"alert\\") | [.timestamp, .src_ip, .alert.severity, .alert.signature] | @tsv" /var/log/suricata/eve.json 2>/dev/null | tail -15 || sudo tail -5 /var/log/suricata/fast.log' },
      { titulo: 'Fuerza bruta por SSH', texto: 'El usuario «soporte» tiene una contraseña débil.', maquina: 'atacante', comando: 'hydra -l soporte -P /usr/share/wordlists/top.txt -t 4 ssh://192.168.56.51 2>&1 | tail -5; printf "soporte123\\n" > /tmp/p.txt; hydra -l soporte -P /tmp/p.txt ssh://192.168.56.51 2>&1 | grep -i "login:"' },
      { titulo: 'Detecta el incidente en el SIEM', texto: 'Cuenta los fallos por IP de origen y localiza el acceso con éxito. Clasifícalo según la taxonomía (intento de intrusión → compromiso de cuenta).', maquina: 'siem', comando: 'sudo grep -h "Failed password" /var/log/remoto/*/sshd.log | grep -oE "from [0-9.]+" | sort | uniq -c; sudo grep -h "Accepted password" /var/log/remoto/*/sshd.log' },
      { titulo: 'Contención', texto: 'Activa fail2ban en la víctima, bloquea la IP del atacante y cambia la contraseña comprometida.', maquina: 'victima', comando: 'sudo systemctl enable --now fail2ban && sudo fail2ban-client set sshd banip 192.168.56.52; sudo fail2ban-client status sshd' },
      { titulo: 'Evidencias para el informe', texto: 'Guarda con hash los registros relevantes antes de cerrar el incidente.', maquina: 'siem', comando: 'sudo tar czf /tmp/evidencias-incidente.tgz /var/log/remoto && sha256sum /tmp/evidencias-incidente.tgz' },
    ] },
  { id: 'inc-wazuh', sigla: 'inc', titulo: 'Wazuh (SIEM y XDR)', apunte: 'clase2-taxonomia-monitorizacion',
    descripcion: 'Wazuh todo en uno (indexador, servidor y panel) y un agente Ubuntu. El panel se abre en https://127.0.0.1:8443 (usuario admin; la contraseña sale al final del aprovisionamiento y en ~/wazuh-install-files.tar).', aviso: 'Pesado: necesita unos 6 GB de RAM libres y la instalación tarda 15-20 minutos.',
    maquinas: [
      { nombre: 'wazuh', box: 'ubuntu22', ip: '192.168.56.55', ram: 5120, cpus: 2, puertos: [[443, 8443]], script: APT + PAQ('curl') + 'cd /root && [ -f wazuh-install-files.tar ] || (curl -sO https://packages.wazuh.com/4.x/wazuh-install.sh && bash wazuh-install.sh -a -i)\ntar -O -xf /root/wazuh-install-files.tar wazuh-install-files/wazuh-passwords.txt | grep -A1 "\'admin\'" || true\n' },
      { nombre: 'agente', box: 'ubuntu22', ip: '192.168.56.56', ram: 768, cpus: 1, script: APT + PAQ('curl', 'gnupg', 'sshpass') + `curl -s https://packages.wazuh.com/key/GPG-KEY-WAZUH | gpg --dearmor -o /usr/share/keyrings/wazuh.gpg
echo "deb [signed-by=/usr/share/keyrings/wazuh.gpg] https://packages.wazuh.com/4.x/apt/ stable main" > /etc/apt/sources.list.d/wazuh.list
apt-get update -y && WAZUH_MANAGER=192.168.56.55 apt-get install -y wazuh-agent
systemctl daemon-reload && systemctl enable --now wazuh-agent
` + USUARIO_DEBIL('soporte', 'soporte123') + SSH_CON_CLAVE },
    ],
    ejercicios: [
      { titulo: 'Agente conectado', texto: 'El agente debe salir como «Active».', maquina: 'wazuh', comando: 'sudo /var/ossec/bin/agent_control -l' },
      { titulo: 'Genera eventos', texto: 'Fallos de inicio de sesión en el agente para que salten reglas de autenticación.', maquina: 'agente', comando: 'for i in 1 2 3 4 5 6; do sshpass -p malo ssh -o StrictHostKeyChecking=no soporte@127.0.0.1 true 2>/dev/null || true; done; echo hecho' },
      { titulo: 'Revisa las alertas', texto: 'En el panel: Threat Hunting → filtra por rule.groups:authentication_failed. Asocia la táctica de MITRE ATT&CK que marca Wazuh.', maquina: 'wazuh', comando: 'sudo tail -n 5 /var/ossec/logs/alerts/alerts.log' },
    ] },

  // ---------- PPS · Puesta en producción segura ----------
  { id: 'pps-hardening', sigla: 'pps', titulo: 'Hardening con Fail2Ban, MySQL y Apache', apunte: 'ud2-01-hardening-fail2ban-mysql',
    descripcion: 'Servidor web Apache con PHP y MySQL (MariaDB) recién instalados y una máquina cliente para atacarlo. Bastiona la pila: cabeceras, TLS, Fail2Ban y la base de datos.',
    maquinas: [
      { nombre: 'web', box: 'ubuntu', ip: '192.168.56.60', ram: 1024, cpus: 1, script: APT + PAQ('apache2', 'php', 'libapache2-mod-php', 'mariadb-server', 'fail2ban', 'openssl') + USUARIO_DEBIL('deploy', 'deploy') + SSH_CON_CLAVE + 'echo "<?php phpinfo();" > /var/www/html/info.php\nsystemctl disable --now fail2ban\n' },
      { nombre: 'cliente', box: 'ubuntu', ip: '192.168.56.61', ram: 512, cpus: 1, script: ATACANTE },
    ],
    ejercicios: [
      { titulo: 'Qué cuenta el servidor de sí mismo', texto: 'Cabeceras, versión de Apache y phpinfo expuesto.', maquina: 'cliente', comando: 'curl -sI http://192.168.56.60/; curl -s http://192.168.56.60/info.php | grep -o "PHP Version [0-9.]*" | head -1' },
      { titulo: 'Oculta versiones y cabeceras de seguridad', texto: 'ServerTokens Prod, ServerSignature Off, expose_php = Off, borra info.php y añade X-Content-Type-Options, X-Frame-Options y Content-Security-Policy con mod_headers.', maquina: 'cliente', comando: 'curl -sI http://192.168.56.60/' },
      { titulo: 'HTTPS', texto: 'Certificado autofirmado con openssl, a2enmod ssl, sitio default-ssl y redirección de 80 a 443.', maquina: 'cliente', comando: 'curl -skI https://192.168.56.60/ | head -5; echo | openssl s_client -connect 192.168.56.60:443 2>/dev/null | grep -E "Protocol|Cipher"' },
      { titulo: 'Fail2Ban contra la fuerza bruta', texto: 'Jaulas sshd y apache-auth. Lanza el ataque desde el cliente y comprueba que lo banea.', maquina: 'cliente', comando: 'hydra -l deploy -P /usr/share/wordlists/top.txt -t 4 ssh://192.168.56.60 2>&1 | tail -3' },
      { titulo: 'Comprueba el baneo', texto: 'La IP del cliente (192.168.56.61) debe estar en la lista.', maquina: 'web', comando: 'sudo fail2ban-client status sshd' },
      { titulo: 'MySQL seguro', texto: 'mysql_secure_installation, usuario de la aplicación sin privilegios globales y bind-address a 127.0.0.1.', maquina: 'web', comando: 'sudo mysql -e "SELECT user,host FROM mysql.user;"; sudo ss -ltnp | grep 3306' },
    ] },
  { id: 'pps-devsecops', sigla: 'pps', titulo: 'DevSecOps: análisis del código y los contenedores', apunte: '04-cicd-devsecops-pipelines',
    descripcion: 'Ubuntu con Docker, Semgrep, Trivy y Gitleaks y una aplicación Node vulnerable de ejemplo. Lanza el SAST, el análisis de dependencias e imágenes y la búsqueda de secretos, como harías en una pipeline.',
    maquinas: [{ nombre: 'devsecops', box: 'ubuntu', ip: '192.168.56.62', ram: 2048, cpus: 2, script: APT + DOCKER + PAQ('git', 'pipx', 'wget', 'gitleaks') + `sudo -u vagrant pipx install semgrep || true
ARCH=$(dpkg --print-architecture); V=0.58.2
[ -x /usr/local/bin/trivy ] || (cd /tmp && T=$([ "$ARCH" = arm64 ] && echo ARM64 || echo 64bit) && wget -q https://github.com/aquasecurity/trivy/releases/download/v$V/trivy_\${V}_Linux-$T.tar.gz -O trivy.tgz && tar xzf trivy.tgz trivy && mv trivy /usr/local/bin/)
mkdir -p /home/vagrant/app && cd /home/vagrant/app
if [ ! -f server.js ]; then
cat > server.js <<'EOF'
// Aplicación de ejemplo con fallos a propósito para el SAST
const express = require('express'); const { exec } = require('child_process'); const app = express();
const AWS_SECRET = "AKIAIOSFODNN7EXAMPLE";
app.get('/ping', (req, res) => exec('ping -c 1 ' + req.query.host, (e, out) => res.send(out)));   // inyección de comandos
app.get('/hola', (req, res) => res.send('<h1>Hola ' + req.query.nombre + '</h1>'));             // XSS
app.listen(8080);
EOF
printf '{"name":"app","version":"1.0.0","dependencies":{"express":"4.16.0","lodash":"4.17.4"}}\\n' > package.json
printf 'FROM node:14\\nWORKDIR /app\\nCOPY . .\\nRUN npm install\\nUSER root\\nCMD ["node","server.js"]\\n' > Dockerfile
git init -q && git add . && git -c user.email=lab@brain -c user.name=lab commit -qm inicial
fi
chown -R vagrant:vagrant /home/vagrant/app
` }],
    ejercicios: [
      { titulo: 'SAST con Semgrep', texto: 'Debe encontrar la inyección de comandos y el XSS.', maquina: 'devsecops', comando: 'cd ~/app && ~/.local/bin/semgrep --config p/javascript --quiet . 2>/dev/null | head -60' },
      { titulo: 'Secretos en el repositorio', texto: 'Hay una clave de AWS (de ejemplo) en el código.', maquina: 'devsecops', comando: 'cd ~/app && (gitleaks detect -v --no-banner 2>&1 || true) | head -30' },
      { titulo: 'Dependencias vulnerables (SCA)', texto: 'express 4.16.0 y lodash 4.17.4 tienen CVE conocidos.', maquina: 'devsecops', comando: 'cd ~/app && trivy fs --scanners vuln --severity HIGH,CRITICAL --quiet .' },
      { titulo: 'Malas prácticas del Dockerfile', texto: 'Imagen base sin soporte y USER root.', maquina: 'devsecops', comando: 'cd ~/app && trivy config --quiet .' },
      { titulo: 'Corrige y vuelve a pasar', texto: 'Usa execFile con lista de argumentos, escapa la salida, actualiza dependencias, node:22-slim y USER node. Repite los análisis hasta dejarlos limpios.' },
    ] },
  { id: 'pps-cloudinit', sigla: 'pps', titulo: 'Despliegue automatizado y contenedores', apunte: '03-contenedores-clusters-despliegue',
    descripcion: 'Ubuntu con Docker y Docker Compose para desplegar una aplicación con proxy inverso Nginx y practicar el despliegue repetible (lo mismo que hace cloud-init o Multipass, pero con Vagrant).',
    maquinas: [{ nombre: 'deploy', box: 'ubuntu', ip: '192.168.56.63', ram: 1536, cpus: 2, puertos: [[8080, 8088]], script: APT + DOCKER + 'apt-get install -y docker-compose-v2 || apt-get install -y docker-compose\n' + `mkdir -p /home/vagrant/stack && cd /home/vagrant/stack
[ -f compose.yaml ] || cat > compose.yaml <<'EOF'
services:
  web:
    image: nginxdemos/hello
    read_only: true
    tmpfs: [/var/cache/nginx, /var/run, /tmp]
  proxy:
    image: nginx:alpine
    ports: ["8080:80"]
    volumes: ["./nginx.conf:/etc/nginx/conf.d/default.conf:ro"]
    depends_on: [web]
EOF
[ -f nginx.conf ] || printf 'server {\\n  listen 80;\\n  server_tokens off;\\n  add_header X-Frame-Options DENY;\\n  location / { proxy_pass http://web:80; }\\n}\\n' > nginx.conf
chown -R vagrant:vagrant /home/vagrant/stack
` }],
    ejercicios: [
      { titulo: 'Despliega la pila', texto: 'Proxy inverso delante de la aplicación. Ábrela en tu navegador en http://127.0.0.1:8088.', maquina: 'deploy', comando: 'cd ~/stack && docker compose up -d && docker compose ps' },
      { titulo: 'Revisa el aislamiento', texto: 'La aplicación no publica puertos y su sistema de ficheros es de solo lectura.', maquina: 'deploy', comando: 'cd ~/stack && docker compose exec web sh -c "touch /prueba" 2>&1; docker port stack-web-1 2>&1' },
      { titulo: 'Cabeceras del proxy', texto: 'Sin versión de Nginx y con X-Frame-Options.', maquina: 'deploy', comando: 'curl -sI http://127.0.0.1:8080/' },
      { titulo: 'Escanea las imágenes', texto: 'Instala Trivy (o usa el laboratorio DevSecOps) y revisa las vulnerabilidades de nginx:alpine.' },
    ] },

  // ---------- NC · Normativas de ciberseguridad ----------
  { id: 'nc-auditoria', sigla: 'nc', titulo: 'Auditoría de cumplimiento (ENS / CIS)', apunte: '02-normativa-nacional-europea-nis2-ens',
    descripcion: 'Ubuntu 22.04 sin bastionar con Lynis y OpenSCAP. Pasa una auditoría técnica, relaciona los hallazgos con las medidas del ENS (Anexo II) y redacta las evidencias como en una auditoría real.',
    maquinas: [{ nombre: 'auditado', box: 'ubuntu22', ip: '192.168.56.70', ram: 1024, cpus: 1, script: AUDITORIA }],
    ejercicios: [
      { titulo: 'Auditoría con Lynis', texto: 'Índice de bastionado y número de avisos y sugerencias.', maquina: 'auditado', comando: 'sudo lynis audit system --no-colors --quiet >/dev/null 2>&1; sudo grep -E "^hardening_index|^warning\\[\\]" /var/log/lynis-report.dat | head; echo "sugerencias: $(sudo grep -c "^suggestion" /var/log/lynis-report.dat)"' },
      { titulo: 'Contenidos SCAP disponibles', texto: 'Perfiles de la guía de seguridad (CIS, STIG…) que trae OpenSCAP.', maquina: 'auditado', comando: 'ls /usr/share/xml/scap/ssg/content/ 2>/dev/null; F=$(ls /usr/share/xml/scap/ssg/content/ssg-ubuntu2204-ds.xml 2>/dev/null) && oscap info --profiles $F' },
      { titulo: 'Evaluación CIS con informe HTML', texto: 'Genera el informe y ábrelo después desde la carpeta del laboratorio (se copia a /vagrant si la carpeta compartida está activada).', maquina: 'auditado', comando: 'F=/usr/share/xml/scap/ssg/content/ssg-ubuntu2204-ds.xml; P=$(oscap info --profiles $F 2>/dev/null | grep -m1 -i cis_level1_server | cut -d: -f1); sudo oscap xccdf eval --profile ${P:-xccdf_org.ssgproject.content_profile_cis_level1_server} --report /tmp/informe-cis.html $F >/dev/null 2>&1; grep -o "[0-9.]*%" /tmp/informe-cis.html | head -1; ls -l /tmp/informe-cis.html' },
      { titulo: 'Relaciona hallazgos con el ENS', texto: 'Elige cinco hallazgos y asígnales la medida del ENS que incumplen (por ejemplo op.acc.5 mecanismos de autenticación, op.exp.2 configuración de seguridad, op.exp.8 registro de la actividad, mp.com.2 protección de la confidencialidad). Anota evidencia, riesgo y acción correctora.' },
      { titulo: 'Corrige y mide la mejora', texto: 'Aplica tres correcciones (por ejemplo SSH, auditd y contraseñas) y vuelve a pasar Lynis para documentar la mejora.', maquina: 'auditado', comando: 'sudo lynis audit system --no-colors --quiet >/dev/null 2>&1; sudo grep "^hardening_index" /var/log/lynis-report.dat' },
    ] },
];

// Nombres de las áreas para equipos sin estas siglas en su carpeta de apuntes (otra universidad)
const AREAS = { general: 'General', brs: 'Bastionado de redes y sistemas', he: 'Hacking ético', afi: 'Análisis forense informático', inc: 'Incidentes de ciberseguridad', pps: 'Puesta en producción segura', nc: 'Normativas de ciberseguridad' };

module.exports = { BOXES, LABS, AREAS };
