// ---------- Catálogo de laboratorios de la pantalla «Laboratorio» ----------
// Cada laboratorio son una o varias máquinas virtuales que se levantan con Vagrant, más una lista de ejercicios para probar cosas.
// Las máquinas usan alias de caja (BOXES) para que el mismo laboratorio funcione con VirtualBox, Parallels, VMware, libvirt o Hyper-V
// y en equipos Intel/AMD (amd64) o ARM (Mac con chip M). Las IP van en la red privada 192.168.56.0/21, que VirtualBox permite
// sin configurar nada; cada laboratorio usa las suyas para poder tener varios encendidos a la vez.
// Las máquinas vulnerables (DVWA, Juice Shop, Metasploitable) solo se ven desde tu equipo: red privada y puertos en 127.0.0.1.
// Un ejercicio puede llevar `maquina` y `comando`: el botón «Probar» lo ejecuta dentro de esa máquina con `vagrant ssh -c`.

// Cajas por alias. Cada alias tiene una o varias cajas reales con los proveedores y arquitecturas que publican en Vagrant Cloud
// (comprobado en su API el 2026-12-17). Al generar el Vagrantfile se elige la primera que exista para el proveedor y la arquitectura
// del equipo; `extra` es un script que se añade al de la máquina cuando se usa esa caja (p. ej. Kali en un contenedor en ARM).
const A2 = ['amd64', 'arm64'], X64 = ['amd64'];
const BENTO = { virtualbox: A2, vmware_desktop: A2, parallels: A2, utm: A2 };
const KALI_WRAP = `cat > /usr/local/bin/kali <<'KALI'
#!/bin/sh
# kali <orden>: ejecuta la orden con las herramientas de Kali (en la caja oficial, directamente)
[ $# -eq 0 ] && exec bash -l
exec "$@"
KALI
chmod +x /usr/local/bin/kali
`;
// En ARM no hay caja oficial de Kali: Ubuntu con el contenedor oficial kalilinux/kali-rolling (multiarquitectura) y las herramientas habituales (se puede ampliar con apt dentro).
// «sudo kali nmap …» funciona igual en las dos variantes.
const KALI_DOCKER = `export DEBIAN_FRONTEND=noninteractive
apt-get update -y && apt-get install -y docker.io
systemctl enable --now docker
docker inspect kali >/dev/null 2>&1 || docker run -d --name kali --restart unless-stopped --network host --cap-add NET_ADMIN --cap-add NET_RAW -v /home/vagrant/kali:/root/trabajo kalilinux/kali-rolling sleep infinity
docker exec kali bash -c 'command -v nmap >/dev/null || (apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y nmap hydra sqlmap nikto gobuster whatweb john wordlists curl dnsutils iputils-ping netcat-traditional)'
cat > /usr/local/bin/kali <<'KALI'
#!/bin/sh
# kali: entra en Kali (contenedor); kali <orden>: la ejecuta dentro
if [ $# -eq 0 ]; then exec docker exec -it kali bash; else exec docker exec kali "$@"; fi
KALI
chmod +x /usr/local/bin/kali
`;
const BOXES = {
  ubuntu: { nombre: 'Ubuntu 24.04', cajas: [{ box: 'bento/ubuntu-24.04', soporte: BENTO }, { box: 'generic/ubuntu2204', soporte: { hyperv: X64, libvirt: X64, qemu: X64 } }] },
  ubuntu22: { nombre: 'Ubuntu 22.04', cajas: [{ box: 'bento/ubuntu-22.04', soporte: BENTO }, { box: 'generic/ubuntu2204', soporte: { hyperv: X64, libvirt: X64, qemu: X64 } }] },
  debian: { nombre: 'Debian 12', cajas: [{ box: 'bento/debian-12', soporte: { virtualbox: A2, vmware_desktop: A2, parallels: A2 } }, { box: 'generic/debian12', soporte: { hyperv: X64, libvirt: A2, qemu: A2 } }] },
  kali: { nombre: 'Kali Linux', cajas: [{ box: 'kalilinux/rolling', soporte: { virtualbox: X64, vmware_desktop: X64, hyperv: X64, libvirt: X64 }, extra: KALI_WRAP }, { box: 'bento/ubuntu-24.04', soporte: BENTO, extra: KALI_DOCKER, nota: 'Kali en un contenedor sobre Ubuntu (no hay caja oficial de Kali para ARM): entra con «sudo kali»' }] },
  winserver: { nombre: 'Windows Server 2022', windows: true, cajas: [{ box: 'gusztavvargadr/windows-server-2022-standard', soporte: { virtualbox: X64, vmware_desktop: X64, hyperv: X64, libvirt: X64 } }] },
  winserver2019: { nombre: 'Windows Server 2019', windows: true, cajas: [{ box: 'gusztavvargadr/windows-server-2019-standard', soporte: { virtualbox: X64, vmware_desktop: X64, hyperv: X64 } }] },
  winserver2025: { nombre: 'Windows Server 2025', windows: true, cajas: [{ box: 'gusztavvargadr/windows-server-2025-standard', soporte: { virtualbox: X64, vmware_desktop: X64, hyperv: X64, libvirt: X64 } }] },
  win11: { nombre: 'Windows 11', windows: true, cajas: [{ box: 'gusztavvargadr/windows-11', soporte: { virtualbox: A2, vmware_desktop: A2, hyperv: X64, libvirt: X64 } }, { box: 'stromweld/windows-11', soporte: { parallels: A2, utm: A2 } }] },
  metasploitable3: { nombre: 'Metasploitable 3 (Ubuntu 14.04)', cajas: [{ box: 'rapid7/metasploitable3-ub1404', soporte: { virtualbox: X64, vmware_desktop: X64 } }] },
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
  { id: 'gen-kali', sigla: 'general', titulo: 'Kali Linux', descripcion: 'Kali con sus herramientas, para auditar las otras máquinas del laboratorio. En Intel/AMD es la caja oficial; en un Mac con chip M, Ubuntu con el contenedor oficial de Kali (no hay caja de Kali para ARM). En los dos casos «sudo kali <orden>» ejecuta la orden con las herramientas de Kali.',
    maquinas: [{ nombre: 'kali', box: 'kali', ip: '192.168.56.12', ram: 2048, cpus: 2, script: '' }],
    ejercicios: [
      { titulo: 'Escanea la red del laboratorio', texto: 'Descubre qué otras máquinas tienes encendidas.', maquina: 'kali', comando: 'sudo kali nmap -sn 192.168.56.0/24' },
      { titulo: 'Entra en Kali', texto: 'Desde «SSH» ejecuta «sudo kali» para tener una shell con las herramientas.', maquina: 'kali', comando: 'sudo kali nmap --version | head -2' },
    ] },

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
  // ---------- Laboratorios de las asignaturas (según los enunciados y apuntes del Brain) ----------
  // Las máquinas Windows son limpias: los scripts que da el profesor (Deharden-…) los subes tú con «Subir fichero» y los ejecutas dentro.
  { id: 'brs-entorno', sigla: 'brs', titulo: 'UD2 · Entorno de laboratorio (Windows cliente y servidor, Linux y Kali)', apunte: '02-entorno-laboratorio',
    descripcion: 'Las cuatro máquinas que cita la UD2: Windows cliente, Windows Server, Linux Server y Kali, en una red privada. Para practicar los modos de red, las instantáneas y la comunicación entre máquinas.',
    aviso: 'Pesado: unos 11 GB de RAM con las cuatro encendidas. Enciende solo las que uses (botón «Arrancar» de cada una). Windows pide 4 GB y la primera descarga ocupa varios GB.',
    maquinas: [
      { nombre: 'linux', box: 'ubuntu', ip: '192.168.56.24', ram: 1024, cpus: 1, script: APT + PAQ('net-tools', 'curl') },
      { nombre: 'kali', box: 'kali', ip: '192.168.56.25', ram: 2048, cpus: 2, script: '' },
      { nombre: 'winsrv', box: 'winserver', ip: '192.168.56.26', ram: 4096, cpus: 2, gui: true, script: '' },
      { nombre: 'win11', box: 'win11', ip: '192.168.56.27', ram: 4096, cpus: 2, gui: true, script: '' },
    ],
    ejercicios: [
      { titulo: 'Direcciones de cada máquina', texto: 'Anota IP y puerta de enlace de cada una (ipconfig en Windows). Todas comparten la red privada 192.168.56.0/24 y además tienen una interfaz NAT para salir a internet.', maquina: 'linux', comando: 'ip -br a; ip route' },
      { titulo: 'Comunicación entre máquinas', texto: 'Desde Linux, comprueba la respuesta de las otras tres. Windows no contesta al ping por defecto: ¿qué regla del cortafuegos lo impide?', maquina: 'linux', comando: 'for ip in 192.168.56.25 192.168.56.26 192.168.56.27; do ping -c 2 -W 2 $ip >/dev/null && echo "$ip responde" || echo "$ip no responde"; done' },
      { titulo: 'Modos de red de VirtualBox', texto: 'Relaciona cada modo (NAT, red NAT, adaptador puente, red interna, solo anfitrión) con quién puede hablar con quién. Esta máquina usa NAT + solo anfitrión: ¿llegas desde tu equipo a las máquinas? ¿llegan ellas a internet?' },
      { titulo: 'Instantánea antes de tocar nada', texto: 'Guarda el estado limpio desde «Terminal en la carpeta»: vagrant snapshot save limpio. Para volver: vagrant snapshot restore limpio.' },
      { titulo: 'Recursos de cada máquina', texto: 'Comprueba memoria y CPU que ve cada una y compáralos con lo asignado (columna de máquinas).', maquina: 'linux', comando: 'free -m; nproc' },
    ] },
  { id: 'brs-ud5-ws2019', sigla: 'brs', titulo: 'Actividad UD5 · Windows Server 2019 (bastionado con SCC)', apunte: '05-bastionado-servidores',
    descripcion: 'Windows Server 2019 limpio para el Ejercicio 1 de la Actividad UD5 (7 pt): medir con el SCAP Compliance Checker del DoD, aplicar el script del profesor y resolver los hallazgos CAT I. Escritorio completo (se maneja en la ventana de VirtualBox).',
    aviso: 'Solo Intel/AMD (no existe Windows Server para Mac con chip M: usa un PC con Windows o Linux). 4 GB de RAM; la primera descarga ocupa varios GB. Descargar SCC y el script del profesor es cosa tuya: se suben con «Subir fichero».',
    maquinas: [{ nombre: 'ws2019', box: 'winserver2019', ip: '192.168.56.28', ram: 4096, cpus: 2, gui: true, script: '' }],
    ejercicios: [
      { titulo: '0 · Instantánea inicial', texto: 'El enunciado recomienda un snapshot antes de empezar: en «Terminal en la carpeta», vagrant snapshot save inicial.' },
      { titulo: '1 · Nombre del equipo', texto: 'Cambia el HOSTNAME al nombre del alumno (el nombre que figure en las capturas) y reinicia. Cámbialo con la orden de abajo sustituyendo el nombre; para copiarla usa el botón.', comando: 'Rename-Computer -NewName "TU-NOMBRE" -Force; Restart-Computer -Force' },
      { titulo: '2 · SCC inicial (1 pt)', texto: 'Descarga SCAP Compliance Checker (SCC) del DoD (public.cyber.mil), instálalo en la máquina (o súbelo con «Subir fichero») y ejecútalo con el benchmark de Windows Server 2019. Guarda el informe: es tu punto de partida.' },
      { titulo: '3 · Script del profesor (0,5 pt)', texto: 'Sube Deharden-WindowsServer2019.ps1 con «Subir fichero» y ejecútalo desde PowerShell como administrador, tal como indica el enunciado.' },
      { titulo: '4 · SCC otra vez (0,5 pt)', texto: 'Repite SCC para ver cuántos hallazgos aparecen tras el script.' },
      { titulo: '5 · Hallazgos CAT I (4 pt)', texto: 'Resuelve los hallazgos CAT I (máximo 5; si hay menos, todos). Para cada uno: identificador STIG, qué comprueba, cómo lo corriges y captura del cambio.' },
      { titulo: '6 · SCC final (1 pt)', texto: 'Ejecuta SCC de nuevo y comprueba que los CAT I resueltos desaparecen. Compara los tres informes.' },
      { titulo: 'Estado de la máquina', texto: 'Comprobación rápida del nombre y la versión.', maquina: 'ws2019', comando: 'hostname; (Get-CimInstance Win32_OperatingSystem).Caption' },
    ] },
  { id: 'brs-ud7-sql', sigla: 'brs', titulo: 'Actividad UD7 · SQL Server 2022 y TDE', apunte: '07-bastionado-bases-datos',
    descripcion: 'Windows Server 2022 limpio con 4 GB para instalar SQL Server 2022 Developer + SSMS, aplicar los controles del CIS SQL Server 2022 Benchmark y cifrar la base LogiMedPacientes con TDE.',
    aviso: 'Solo Intel/AMD. Descarga SQL Server 2022 Developer (no Express: no trae TDE) y SSMS desde el sitio de Microsoft dentro de la máquina o súbelos con «Subir fichero».',
    maquinas: [{ nombre: 'sql', box: 'winserver', ip: '192.168.56.29', ram: 4096, cpus: 2, gui: true, script: '' }],
    ejercicios: [
      { titulo: '1 · Nombre SQL-<PRIMER APELLIDO> y reinicio', texto: 'El enunciado exige renombrar el equipo ANTES de instalar SQL Server y reiniciar. Sustituye APELLIDO.', comando: 'Rename-Computer -NewName "SQL-APELLIDO" -Force; Restart-Computer -Force' },
      { titulo: '2 · Instalar SQL Server 2022 Developer y SSMS (0,5 pt)', texto: 'Solo «Servicios de Motor de base de datos» y SSMS. Anota la edición para el informe.' },
      { titulo: '3 · ¿Está en marcha la instancia?', texto: 'Servicio del motor y versión.', maquina: 'sql', comando: 'Get-Service MSSQLSERVER | Select-Object Name,Status,StartType; sqlcmd -S localhost -E -Q "SELECT @@SERVERNAME AS servidor, @@VERSION AS version" -W' },
      { titulo: '4 · Autenticación y cuentas (2,5 pt)', texto: 'CIS 3.1 (solo autenticación Windows), 2.13 y 2.14 (sa deshabilitada y renombrada), 2.16, 3.12, 3.13, 3.2 (guest) y 3.5-3.7 (cuentas de servicio). Para cada control: consulta de auditoría, valor encontrado, remediación y captura con el nombre del servidor visible.', maquina: 'sql', comando: 'sqlcmd -S localhost -E -Q "SELECT name, is_disabled FROM sys.server_principals WHERE sid = 0x01; SELECT SERVERPROPERTY(\'IsIntegratedSecurityOnly\') AS solo_windows" -W' },
      { titulo: '5 · Configuración de la instancia (1 pt)', texto: 'CIS 2.6 y 2.7 (remote access y remote admin connections a 0; el primero pide reiniciar el servicio), 2.10 (protocolos innecesarios) y 2.11 (puerto TCP estático distinto de 1433).', maquina: 'sql', comando: 'sqlcmd -S localhost -E -Q "SELECT name, value_in_use FROM sys.configurations WHERE name IN (\'remote access\',\'remote admin connections\')" -W' },
      { titulo: '6 · Auditoría y registro (1 pt)', texto: 'CIS 5.1 (12 ficheros de registro o más), 5.2 (default trace), 5.3 (auditoría de inicio de sesión) y 5.4 (SQL Server Audit con inicios de sesión correctos y erróneos).', maquina: 'sql', comando: 'sqlcmd -S localhost -E -Q "SELECT name, value_in_use FROM sys.configurations WHERE name = \'default trace enabled\'" -W' },
      { titulo: '7 · Base LogiMedPacientes (1,5 pt)', texto: 'Crea la base con 5 pacientes ficticios (nombre, apellidos, DNI, lugar y fecha de nacimiento), documenta todas las consultas y muestra la tabla final.' },
      { titulo: '8 · TDE (2,5 pt)', texto: 'Clave maestra y certificado en master, copia del certificado con su clave privada y DEK con AES_256 sobre la base. Muestra la salida de la consulta de comprobación:', maquina: 'sql', comando: 'sqlcmd -S localhost -E -Q "SELECT DB_NAME(database_id) AS base, encryption_state_desc, key_algorithm, key_length FROM sys.dm_database_encryption_keys" -W' },
      { titulo: '9 · Explica el cifrado (1 pt)', texto: 'Qué cifra la DEK, qué protegen el certificado y la clave maestra y qué pasaría si perdieras la copia del certificado.' },
    ] },
  { id: 'brs-p2', sigla: 'brs', titulo: 'Práctica 2 · Ubuntu 24.04 (srv-portal) y Windows 11 con Kali', apunte: '05-bastionado-servidores',
    descripcion: 'EJ2: servidor Ubuntu 24.04 para los controles de CIS Ubuntu 24.04 v2.0.0 con Lynis antes y después. EJ3: Windows 11 y Kali en una red virtual para el escenario de LogiMed (CIS Windows 11 Enterprise v5.1.0). Todo en una red privada aislada de tu equipo.',
    aviso: 'En Mac con chip M: Ubuntu, Windows 11 (VirtualBox o VMware) y Kali (en contenedor) funcionan. Windows 11 pide 4 GB. Comprueba la edición con winver: el enunciado habla de Pro/Enterprise. Los scripts del profesor (Deharden-Windows11.ps1) los subes tú con «Subir fichero».',
    maquinas: [
      { nombre: 'srvportal', box: 'ubuntu', ip: '192.168.56.64', ram: 1024, cpus: 1, script: APT + PAQ('lynis', 'ufw', 'auditd', 'aide', 'libpam-pwquality') },
      { nombre: 'kali', box: 'kali', ip: '192.168.56.65', ram: 2048, cpus: 2, script: '' },
      { nombre: 'win11', box: 'win11', ip: '192.168.56.66', ram: 4096, cpus: 2, gui: true, script: '' },
    ],
    ejercicios: [
      { titulo: 'EJ2 · Nombre del equipo', texto: 'El hostname p2-<primer apellido> debe verse en las capturas: sudo hostnamectl set-hostname p2-apellido.', maquina: 'srvportal', comando: 'hostnamectl --static' },
      { titulo: 'EJ2 · Lynis inicial', texto: 'Anota el hardening index antes de tocar nada.', maquina: 'srvportal', comando: 'sudo lynis audit system --quick --no-colors 2>/dev/null | grep -E "Hardening index"' },
      { titulo: 'EJ2 · 2.1 Servicios innecesarios', texto: 'Deshabilita al menos dos servicios que no hagan falta.', maquina: 'srvportal', comando: 'systemctl list-units --type=service --state=running --no-pager' },
      { titulo: 'EJ2 · 4.1.2 y 4.1.3 UFW', texto: 'ufw activo, denegar por defecto lo entrante y permitir solo SSH, HTTP y HTTPS (permite SSH antes de activarlo).', maquina: 'srvportal', comando: 'sudo ufw status verbose' },
      { titulo: 'EJ2 · 5.1.4, 5.1.16 y 5.1.20 SSH', texto: 'AllowGroups sshadmins (crea el grupo y añade a tu usuario antes de reiniciar ssh), MaxAuthTries y PermitRootLogin.', maquina: 'srvportal', comando: 'sudo sshd -T | grep -Ei "allowgroups|maxauthtries|permitrootlogin"' },
      { titulo: 'EJ2 · 5.2.3, 5.2.4 y 5.2.6 sudo', texto: 'Fichero de registro de sudo, contraseña obligatoria al escalar y timestamp_timeout.', maquina: 'srvportal', comando: 'sudo grep -rEi "logfile|timestamp_timeout|NOPASSWD" /etc/sudoers /etc/sudoers.d/ 2>/dev/null' },
      { titulo: 'EJ2 · 5.3.2.2 y 5.3.3.1.1 pam_faillock', texto: 'Módulo activo y bloqueo tras 5 intentos fallidos.', maquina: 'srvportal', comando: 'grep -Ev "^#|^$" /etc/security/faillock.conf; grep -r faillock /etc/pam.d/ | head' },
      { titulo: 'EJ2 · 6.2.1.2 y 6.2.3.1 auditd', texto: 'Servicio activo y una regla que registre cambios en /etc/sudoers.', maquina: 'srvportal', comando: 'systemctl is-active auditd; sudo auditctl -l' },
      { titulo: 'EJ2 · 6.3.1 y 6.3.2 AIDE', texto: 'AIDE instalado (ya viene) con base de datos inicial y comprobación periódica programada.', maquina: 'srvportal', comando: 'command -v aide; ls /var/lib/aide/ 2>/dev/null' },
      { titulo: 'EJ2 · Lynis final', texto: 'Compara con el inicial y explica con capturas la mejora de cada control.', maquina: 'srvportal', comando: 'sudo lynis audit system --quick --no-colors 2>/dev/null | grep -E "Hardening index"' },
      { titulo: 'EJ3 · Red del escenario', texto: 'Kali y Windows 11 comparten la red 192.168.56.0/24. Comprueba que se ven antes de empezar.', maquina: 'kali', comando: 'sudo kali nmap -sn 192.168.56.66' },
      { titulo: 'EJ3 · Fase 1: equipo sin proteger', texto: 'Sigue la fase 1 del enunciado (escaneo de puertos y servicios, prueba de contraseñas contra la usuaria que indica el enunciado y fichero de prueba EICAR). Crea tú esa usuaria y ejecuta el script del profesor cuando toque; documenta y guarda una instantánea.', maquina: 'kali', comando: 'sudo kali nmap -sV -Pn 192.168.56.66' },
      { titulo: 'EJ3 · Fase 2: bastionado CIS Windows 11 Enterprise v5.1.0', texto: '1.1.4 y 1.2.2 (14 caracteres y bloqueo a los 5 intentos); 9.1-9.3 (cortafuegos activo en dominio, privado y público con entrantes bloqueadas); 17.1.1, 17.3.2 y 17.5.1 (auditoría avanzada); Defender: tiempo real, protección contra alteraciones y al menos 3 reglas ASR.', maquina: 'win11', comando: 'net accounts; Get-NetFirewallProfile | Select-Object Name,Enabled,DefaultInboundAction; (Get-MpComputerStatus | Select-Object RealTimeProtectionEnabled,IsTamperProtected)' },
      { titulo: 'EJ3 · Fase 3 y comparativa', texto: 'Repite lo mismo en el equipo bastionado y tabula antes/después: qué ataque, qué control lo frena y qué evento lo registra (4625, 4740, 4688 o 1116 de Defender).', maquina: 'win11', comando: 'Get-WinEvent -FilterHashtable @{LogName="Security";Id=4625,4740,4688} -MaxEvents 10 -ErrorAction SilentlyContinue | Select-Object TimeCreated,Id | Format-Table -AutoSize' },
    ] },
  { id: 'brs-ws2022', sigla: 'brs', titulo: 'Windows Server 2022 limpio', apunte: '05-bastionado-servidores',
    descripcion: 'Windows Server 2022 para practicar directivas de grupo, la línea base de seguridad (CIS, STIG) y el bastionado de servidor (Lab 2 de la UD5, SRV-FICHEROS01). Escritorio completo.', aviso: 'Solo Intel/AMD. 4 GB de RAM; la primera descarga ocupa varios GB.',
    maquinas: [{ nombre: 'winsrv', box: 'winserver', ip: '192.168.56.23', ram: 4096, cpus: 2, gui: true, script: '' }],
    ejercicios: [
      { titulo: 'Estado de la seguridad', texto: 'Defender, cortafuegos y SMBv1.', maquina: 'winsrv', comando: 'Get-MpComputerStatus | Select-Object AMServiceEnabled,RealTimeProtectionEnabled; Get-NetFirewallProfile | Select-Object Name,Enabled; Get-SmbServerConfiguration | Select-Object EnableSMB1Protocol' },
      { titulo: 'Política de contraseñas y bloqueo', texto: 'Con secpol.msc o net accounts: longitud mínima 14, bloqueo tras 5 intentos.', maquina: 'winsrv', comando: 'net accounts' },
      { titulo: 'Desactiva SMBv1 y LLMNR', texto: 'Set-SmbServerConfiguration -EnableSMB1Protocol $false y la directiva «Desactivar resolución de nombres de multidifusión».', maquina: 'winsrv', comando: 'Get-SmbServerConfiguration | Select-Object EnableSMB1Protocol' },
      { titulo: 'Servicios en ejecución', texto: 'Revisa cuáles hacen falta (superficie de ataque).', maquina: 'winsrv', comando: 'Get-Service | Where-Object Status -eq Running | Select-Object -First 40 Name,DisplayName' },
    ] },
  { id: 'he-ud2-imagenes', sigla: 'he', tipo: 'imagenes', titulo: 'UD2 · Máquinas de clase (m87, DVWA y Web for Pentester)', apunte: '02-hacking-aplicaciones-web',
    descripcion: 'Las cuatro máquinas que enlaza la UD2 en Blackboard: la práctica (m87, la de las 14 flags), DVWA 1.0.7 y Web for Pentester I y II. No son cajas de Vagrant: la app descarga la imagen, la crea en VirtualBox con la red en NAT y reenvía su web a 127.0.0.1 (solo se ve desde tu equipo).',
    aviso: 'Solo VirtualBox en Intel/AMD (son imágenes de 32/64 bits x86). Descargas: m87 936 MB, DVWA 503 MB, Web for Pentester 180 MB y II 370 MB. Atácalas desde Kali o desde el navegador de tu equipo; son vulnerables a propósito y no deben quedar expuestas.',
    maquinas: [
      { nombre: 'm87', imagen: { url: 'https://download.vulnhub.com/m87/m87.zip', fichero: 'm87.zip', tam: 936801025 }, ram: 1024, cpus: 1, puertos: [[80, 8101]] },
      { nombre: 'dvwa', imagen: { url: 'https://download.vulnhub.com/dvwa/DVWA-1.0.7.iso', fichero: 'DVWA-1.0.7.iso', tam: 503031808 }, ostype: 'Debian', ram: 1024, cpus: 1, puertos: [[80, 8102]] },
      { nombre: 'wfp1', imagen: { url: 'https://isos.pentesterlab.com/web_for_pentester_i386.iso', fichero: 'web_for_pentester_i386.iso', tam: 180355072 }, ostype: 'Debian', ram: 512, cpus: 1, puertos: [[80, 8103]] },
      { nombre: 'wfp2', imagen: { url: 'https://download.vulnhub.com/pentesterlab/web_for_pentester_II.iso', fichero: 'web_for_pentester_II.iso', tam: 370147328 }, ostype: 'Debian', ram: 512, cpus: 1, puertos: [[80, 8104]] },
    ],
    ejercicios: [
      { titulo: 'Crea y arranca una máquina', texto: 'Pulsa «Descargar y crear» en la máquina que quieras (la descarga se reanuda si se corta) y después «Iniciar». Las ISO arrancan como un CD en vivo.' },
      { titulo: 'm87 · práctica de la UD2 (14 flags, 6 pt)', texto: 'Es la máquina de la Práctica de HE UD2. La web está en http://127.0.0.1:8101. Enumera, busca cada flag y documenta cómo la encontraste (herramienta, petición, evidencia).' },
      { titulo: 'DVWA 1.0.7', texto: 'http://127.0.0.1:8102 · usuario admin, contraseña password. Empieza en la pestaña DVWA Security y cambia el nivel (low, medium, high) para ver cómo se defiende cada fallo.' },
      { titulo: 'Web for Pentester I', texto: 'http://127.0.0.1:8103 · ejercicios de XSS, inyección SQL, directory traversal, inclusión de ficheros, inyección de comandos y subida de ficheros.' },
      { titulo: 'Web for Pentester II', texto: 'http://127.0.0.1:8104 · autenticación, captchas, inyección en MongoDB y más.' },
      { titulo: 'Atacar desde Kali', texto: 'Para usar herramientas de Kali contra ellas, las máquinas deben estar en la misma red: cambia el adaptador en VirtualBox (Configuración › Red) a «Red solo-anfitrión», o usa el navegador de tu equipo y Burp/ZAP apuntando a 127.0.0.1.' },
    ] },
  { id: 'pps-vulnweb', sigla: 'pps', titulo: 'UD1 · Lab Vulnweb (OWASP Top 10:2025 en Docker)', apunte: '03-1-lab-vulnweb',
    descripcion: 'Ubuntu Server con Docker para desplegar vulnweb.zip, la aplicación Flask deliberadamente insegura del Tema 3.1 (una lección por categoría del OWASP Top 10:2025). Se abre desde tu equipo en http://127.0.0.1:8888.',
    maquinas: [{ nombre: 'ubuntu', box: 'ubuntu', ip: '192.168.56.67', ram: 2048, cpus: 2, puertos: [[8888, 8888]], script: APT + DOCKER + PAQ('unzip', 'docker-compose-v2 || apt-get install -y docker-compose') }],
    ejercicios: [
      { titulo: '1 · Sube vulnweb.zip', texto: 'Descárgalo de Blackboard y súbelo con «Subir fichero» (queda en /home/vagrant, sin descomprimir).' },
      { titulo: '2 · Descomprime', texto: 'El directorio que se crea es vulnweb (la diapositiva 4 dice cd vulnweb.zip: errata).', maquina: 'ubuntu', comando: 'cd ~ && unzip -o vulnweb.zip && ls vulnweb' },
      { titulo: '3 · Despliega', texto: 'Dentro de vulnweb, con docker-compose.yml presente.', maquina: 'ubuntu', comando: 'cd ~/vulnweb && (sudo docker compose up -d --build || sudo docker-compose up -d --build)' },
      { titulo: '4 · Comprueba', texto: 'Debe responder en el 8888; también desde tu navegador en http://127.0.0.1:8888 (rutas /a01/ a /a10/).', maquina: 'ubuntu', comando: 'curl -s -o /dev/null -w "%{http_code}\\n" http://127.0.0.1:8888/' },
      { titulo: '5 · Una lección por categoría', texto: 'Recorre A01-A10, explota cada fallo con la ayuda de los scripts de scripts/exploits y propón el arreglo.' },
    ] },
  { id: 'pps-peps-web', sigla: 'pps', titulo: 'UD2 · peps-web: Ubuntu Server y Apache2 bastionados', apunte: 'ud2-02-hardening-ubuntu-apache',
    descripcion: 'El caso peps-web.local de los Temas 2 y 3: un Ubuntu Server limpio para cerrar el host (UFW, SSH, Fail2Ban), publicar el sitio con Apache2 y endurecerlo con las 8 medidas, y un cliente para probarlo desde fuera.',
    maquinas: [
      { nombre: 'pepsweb', box: 'ubuntu', ip: '192.168.56.68', ram: 1024, cpus: 1, puertos: [[80, 8089], [443, 8444]], script: APT + PAQ('apache2', 'ufw', 'fail2ban', 'lynis') + 'systemctl disable --now apache2 || true\n' },
      { nombre: 'cliente', box: 'ubuntu', ip: '192.168.56.69', ram: 512, cpus: 1, script: ATACANTE },
    ],
    ejercicios: [
      { titulo: 'Paso 0 · Instantánea', texto: 'Antes de tocar nada, desde «Terminal en la carpeta»: vagrant snapshot save base.' },
      { titulo: 'Fase 1 · Entender el servidor', texto: 'Qué corre, quién escucha y qué usuarios hay.', maquina: 'pepsweb', comando: 'lsb_release -d; ss -tulpn; getent passwd | cut -d: -f1 | head -30' },
      { titulo: 'Fase 2 · Cerrar el host: UFW', texto: 'Denegar entrante, permitir saliente y abrir solo lo necesario. Permite SSH ANTES de activarlo.', maquina: 'pepsweb', comando: 'sudo ufw status verbose' },
      { titulo: 'Fase 2 · SSH y Fail2Ban', texto: 'Configura sshd (PermitRootLogin, MaxAuthTries) y las jaulas de Fail2Ban; si te baneas a ti mismo, entra por la consola de la VM, no por SSH.', maquina: 'pepsweb', comando: 'sudo sshd -T | grep -Ei "permitrootlogin|maxauthtries|passwordauthentication"; sudo fail2ban-client status' },
      { titulo: 'Fase 3 · Publicar peps-web.local', texto: 'Crea el VirtualHost, a2ensite, apache2ctl configtest («Syntax OK») y reload. Por IP sigue saliendo la página por defecto: Apache elige el sitio por la cabecera Host.', maquina: 'cliente', comando: 'curl -sI http://192.168.56.68/ -H "Host: peps-web.local" | head -5' },
      { titulo: 'Fase 4 · Endurecer Apache (8 medidas)', texto: 'ServerTokens Prod y ServerSignature Off, sin listados, módulos de seguridad (headers, rewrite, ssl), mod_evasive, límites globales, TLS 1.2/1.3 y vigilancia de registros.', maquina: 'cliente', comando: 'curl -sI http://192.168.56.68/ | grep -i "^server"' },
      { titulo: 'Comprobar desde fuera', texto: 'Cabeceras y TLS del sitio ya bastionado (acepta el certificado autofirmado).', maquina: 'cliente', comando: 'curl -skI https://192.168.56.68/ -H "Host: peps-web.local" | head -12; echo | openssl s_client -connect 192.168.56.68:443 2>/dev/null | grep -E "Protocol|Cipher"' },
      { titulo: 'Lynis antes y después', texto: 'Compara el hardening index del servidor limpio con el final.', maquina: 'pepsweb', comando: 'sudo lynis audit system --quick --no-colors 2>/dev/null | grep "Hardening index"' },
    ] },
  { id: 'pps-movil', sigla: 'pps', titulo: 'UD1 · Misión móvil segura (MobSF y análisis del APK)', apunte: '04-seguridad-apps-moviles',
    descripcion: 'Ubuntu con Docker, MobSF (análisis estático del APK), JADX y las herramientas de línea de comandos de Android para la práctica «Misión móvil segura» y el EJ3 de la Práctica 1. MobSF se abre en http://127.0.0.1:8000.',
    aviso: 'Pide 6 GB de RAM y 4 CPU (MobSF es pesado). Sube el APK del profesor con «Subir fichero»; nunca analices el APK en tu móvil personal.',
    maquinas: [{ nombre: 'mobsf', box: 'ubuntu', ip: '192.168.56.74', ram: 6144, cpus: 4, puertos: [[8000, 8000]], script: APT + DOCKER + PAQ('openjdk-17-jdk-headless', 'unzip', 'aapt', 'adb', 'jadx || true') + "docker rm -f mobsf >/dev/null 2>&1; docker run -d --name mobsf --restart unless-stopped -p 8000:8000 opensecurity/mobile-security-framework-mobsf:latest\n" }],
    ejercicios: [
      { titulo: 'Misión 0 · Reglas', texto: 'Anota app, versión, emulador, host de API autorizado y usa solo datos ficticios.' },
      { titulo: 'MobSF en marcha', texto: 'La primera vez tarda en descargar la imagen. Entra en http://127.0.0.1:8000 (usuario y contraseña mobsf/mobsf).', maquina: 'mobsf', comando: 'docker ps --filter name=mobsf; curl -s -o /dev/null -w "%{http_code}\\n" http://127.0.0.1:8000' },
      { titulo: 'Misión 1 · Permisos (25 min)', texto: 'Sube el APK con «Subir fichero», revisa sus permisos y propón el mínimo. Evidencia: tabla permiso | función | decisión | prueba.', maquina: 'mobsf', comando: 'cd ~ && for f in *.apk; do aapt dump permissions "$f"; done' },
      { titulo: 'Misión 2 · Qué revela el paquete (30 min)', texto: 'Sube el APK a MobSF, busca la cadena señuelo DEMO_API_KEY y explica cómo confirmar un hallazgo sin reutilizar la credencial.' },
      { titulo: 'Misión 3 · La compra sospechosa (40 min)', texto: 'Con ZAP como proxy, captura la petición de compra. Si la ficha lo autoriza, repite una compra de sandbox cambiando solo el precio del cliente.' },
      { titulo: 'Misión 4 y 5 · MASVS e informe', texto: 'Clasifica hallazgos por MASVS (STORAGE, NETWORK, PLATFORM, CODE, RESILIENCE, PRIVACY), propón el arreglo y prepara el informe de 2 minutos. Censura tokens y claves en las capturas.' },
    ] },
  { id: 'pps-ansible', sigla: 'pps', titulo: 'UD2 · Tema 4: Vagrant y Ansible (varias máquinas)', apunte: 'ud2-03-cloud-init-multipass',
    descripcion: 'Un nodo de control con Ansible y dos servidores Ubuntu gestionados, para practicar el «día 2»: mantener la configuración bastionada en varias máquinas con un inventario y un playbook.',
    aviso: 'El Tema 4 aún no está publicado en el Brain: este laboratorio solo prepara las máquinas y unos primeros ejercicios genéricos.',
    maquinas: [
      { nombre: 'control', box: 'ubuntu', ip: '192.168.56.71', ram: 1024, cpus: 1, script: APT + PAQ('ansible', 'sshpass', 'openssh-client') + HOSTS([['192.168.56.72', 'web1'], ['192.168.56.73', 'web2']]) },
      { nombre: 'web1', box: 'ubuntu', ip: '192.168.56.72', ram: 512, cpus: 1, script: APT + PAQ('python3') + USUARIO_DEBIL('ansible', 'ansible') + SSH_CON_CLAVE },
      { nombre: 'web2', box: 'ubuntu', ip: '192.168.56.73', ram: 512, cpus: 1, script: APT + PAQ('python3') + USUARIO_DEBIL('ansible', 'ansible') + SSH_CON_CLAVE },
    ],
    ejercicios: [
      { titulo: 'Inventario', texto: 'Crea ~/inventario.ini con un grupo [web] (web1, web2) y ansible_user=ansible, ansible_password=ansible, ansible_become_pass=ansible.' },
      { titulo: 'Ping a todas las máquinas', texto: 'Comprueba la conexión con el módulo ping (acepta las claves de host la primera vez).', maquina: 'control', comando: 'cd ~ && printf "[web]\\nweb1\\nweb2\\n[web:vars]\\nansible_user=ansible\\nansible_password=ansible\\nansible_become_pass=ansible\\nansible_host_key_checking=False\\n" > inventario.ini && ANSIBLE_HOST_KEY_CHECKING=False ansible -i inventario.ini web -m ping' },
      { titulo: 'Playbook: bastionado repetible', texto: 'Escribe un playbook que instale ufw, abra solo SSH y HTTP, y aplique el mismo hardening de SSH que hiciste a mano. Ejecútalo dos veces: la segunda no debe cambiar nada (idempotencia).' },
    ] },
];

// Nombres de las áreas para equipos sin estas siglas en su carpeta de apuntes (otra universidad)
const AREAS = { general: 'General', brs: 'Bastionado de redes y sistemas', he: 'Hacking ético', afi: 'Análisis forense informático', inc: 'Incidentes de ciberseguridad', pps: 'Puesta en producción segura', nc: 'Normativas de ciberseguridad' };

module.exports = { BOXES, LABS, AREAS };
