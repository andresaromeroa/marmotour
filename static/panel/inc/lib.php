<?php
/**
 * Funciones comunes del panel privado (cotizador interno y bandeja de solicitudes).
 *
 * La configuración (base de datos, correo y token de alta de usuarios) vive FUERA
 * de public_html, en /home/<usuario-cpanel>/marmotour-config.php. Nunca se sube a GitHub.
 */
declare(strict_types=1);

date_default_timezone_set('America/Mexico_City');

const SESION_HORAS = 12;          // la sesión caduca tras 12 h sin actividad
const INTENTOS_MAX = 8;           // intentos fallidos de acceso permitidos…
const INTENTOS_VENTANA = 900;     // …en 15 minutos, por IP

function panel_headers(): void
{
    header('X-Robots-Tag: noindex, nofollow');
    header('X-Frame-Options: DENY');
    header('X-Content-Type-Options: nosniff');
    header('Referrer-Policy: same-origin');
    header('Cache-Control: no-store');
}

function config(): array
{
    static $cfg = null;
    if ($cfg !== null) return $cfg;
    // Producción: public_html/panel/inc · Vista previa: public_html/staging/panel/inc
    for ($n = 3; $n <= 5; $n++) {
        $file = dirname(__DIR__, $n) . '/marmotour-config.php';
        if (is_file($file)) { $GLOBALS['config_dir'] = dirname($file); return $cfg = require $file; }
    }
    http_response_code(500);
    exit('Falta el archivo de configuración.');
}

function entorno(): string
{
    return basename(dirname(__DIR__, 2)) === 'staging' ? 'staging' : 'produccion';
}

function db(): PDO
{
    static $pdo = null;
    if ($pdo) return $pdo;
    $c = config();
    $pdo = new PDO($c['db_dsn'], $c['db_user'] ?? null, $c['db_pass'] ?? null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    crear_tablas($pdo);
    return $pdo;
}

function es_sqlite(PDO $pdo): bool
{
    return $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
}

function crear_tablas(PDO $pdo): void
{
    $sqlite = es_sqlite($pdo);
    $id = $sqlite ? 'INTEGER PRIMARY KEY AUTOINCREMENT' : 'INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY';
    $big = $sqlite ? 'TEXT' : 'MEDIUMTEXT';
    $tail = $sqlite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
    $pdo->exec("CREATE TABLE IF NOT EXISTS panel_usuarios (
        id $id, correo VARCHAR(120) NOT NULL UNIQUE, nombre VARCHAR(80) NOT NULL,
        hash VARCHAR(255) NOT NULL, creado DATETIME NOT NULL, ultimo_acceso DATETIME NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS panel_intentos (
        id $id, ip_hash CHAR(64) NOT NULL, momento DATETIME NOT NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS cotizaciones (
        folio VARCHAR(20) NOT NULL PRIMARY KEY, creada DATETIME NOT NULL, actualizada DATETIME NOT NULL,
        estatus VARCHAR(20) NOT NULL DEFAULT 'Enviada', cliente VARCHAR(160) NOT NULL DEFAULT '',
        total DECIMAL(12,2) NOT NULL DEFAULT 0, solicitud_id INT NULL, usuario VARCHAR(80) NOT NULL DEFAULT '',
        doc $big NOT NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS rutas (
        id VARCHAR(90) NOT NULL PRIMARY KEY, nombre VARCHAR(160) NOT NULL, actualizada DATETIME NOT NULL,
        doc $big NOT NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS panel_config (
        clave VARCHAR(40) NOT NULL PRIMARY KEY, actualizada DATETIME NOT NULL, usuario VARCHAR(80) NOT NULL DEFAULT '',
        doc $big NOT NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS panel_config_historial (
        id $id, fecha DATETIME NOT NULL, usuario VARCHAR(80) NOT NULL DEFAULT '', doc $big NOT NULL)$tail");
    // Choferes y unidades, y qué chofer/unidad lleva cada servicio aceptado (con registro de avisos por WhatsApp).
    $pdo->exec("CREATE TABLE IF NOT EXISTS choferes (
        id $id, nombre VARCHAR(100) NOT NULL, telefono VARCHAR(30) NOT NULL, licencia_vigencia DATE NULL,
        notas TEXT NULL, activo TINYINT NOT NULL DEFAULT 1, creado DATETIME NOT NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS unidades (
        id $id, modelo VARCHAR(100) NOT NULL, placas VARCHAR(20) NOT NULL DEFAULT '', color VARCHAR(40) NOT NULL DEFAULT '',
        capacidad TINYINT NOT NULL DEFAULT 11, propia TINYINT NOT NULL DEFAULT 1, notas TEXT NULL, activo TINYINT NOT NULL DEFAULT 1, creado DATETIME NOT NULL)$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS servicio_asignaciones (
        folio VARCHAR(20) NOT NULL PRIMARY KEY, chofer_id INT NULL, unidad_id INT NULL,
        aviso_cliente DATETIME NULL, aviso_chofer DATETIME NULL, actualizada DATETIME NOT NULL)$tail");
    // Verificación físico-mecánica: datos por unidad, verificaciones hechas y avisos enviados por correo.
    foreach (['anio_modelo SMALLINT NULL', 'verif_aplica TINYINT NOT NULL DEFAULT 1', 'verif_digito CHAR(1) NULL'] as $col) {
        $name = strtok($col, ' ');
        try { $pdo->query("SELECT $name FROM unidades LIMIT 0"); }
        catch (Throwable $e) { $pdo->exec("ALTER TABLE unidades ADD COLUMN $col"); }
    }
    $pdo->exec("CREATE TABLE IF NOT EXISTS unidad_verificaciones (
        unidad_id INT NOT NULL, anio SMALLINT NOT NULL, fecha DATE NOT NULL, usuario VARCHAR(80) NOT NULL DEFAULT '', registrada DATETIME NOT NULL,
        PRIMARY KEY (unidad_id, anio))$tail");
    $pdo->exec("CREATE TABLE IF NOT EXISTS unidad_verif_avisos (
        unidad_id INT NOT NULL, anio SMALLINT NOT NULL, primer_aviso DATETIME NOT NULL, ultimo_aviso DATETIME NOT NULL, avisos INT NOT NULL DEFAULT 1,
        PRIMARY KEY (unidad_id, anio))$tail");
    // La tabla de solicitudes la crea cotizar.php; el panel solo le agrega el enlace a la cotización.
    $pdo->exec("CREATE TABLE IF NOT EXISTS solicitudes (
        id $id, creada DATETIME NOT NULL, estatus VARCHAR(20) NOT NULL DEFAULT 'nueva', tipo VARCHAR(20) NOT NULL,
        fecha_viaje DATE NOT NULL, pasajeros TINYINT NOT NULL, origen VARCHAR(160) NOT NULL, destino VARCHAR(160) NOT NULL,
        redondo TINYINT NOT NULL DEFAULT 0, nombre VARCHAR(100) NOT NULL, telefono VARCHAR(30) NOT NULL,
        correo VARCHAR(120) NOT NULL DEFAULT '', factura TINYINT NOT NULL DEFAULT 0, idioma VARCHAR(5) NOT NULL DEFAULT 'es',
        pagina VARCHAR(60) NOT NULL DEFAULT '', entorno VARCHAR(12) NOT NULL DEFAULT 'produccion', ip_hash CHAR(64) NOT NULL,
        fecha_regreso DATE NULL, notas TEXT NULL, proximo_contacto DATE NULL)$tail");
    foreach (['fecha_regreso DATE NULL', 'notas TEXT NULL', 'proximo_contacto DATE NULL', 'cotizacion_folio VARCHAR(20) NULL',
              'hora_salida VARCHAR(5) NULL', 'hora_regreso VARCHAR(5) NULL', 'origen_geo VARCHAR(400) NULL', 'destino_geo VARCHAR(400) NULL'] as $col) {
        $name = strtok($col, ' ');
        try { $pdo->query("SELECT $name FROM solicitudes LIMIT 0"); }
        catch (Throwable $e) { $pdo->exec("ALTER TABLE solicitudes ADD COLUMN $col"); }
    }
}

function ip_hash(): string
{
    return hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . (config()['salt'] ?? 'marmotour'));
}

// ---------- Sesión ----------
function iniciar_sesion(): void
{
    if (session_status() === PHP_SESSION_ACTIVE) return;
    $https = ($_SERVER['HTTPS'] ?? '') !== '' && ($_SERVER['HTTPS'] ?? '') !== 'off';
    session_name('mt_panel');
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => rtrim(dirname($_SERVER['SCRIPT_NAME']), '/') . '/',
        'secure' => $https,
        'httponly' => true,
        'samesite' => 'Strict',
    ]);
    session_start();
    if (!empty($_SESSION['uid']) && time() - (int)($_SESSION['visto'] ?? 0) > SESION_HORAS * 3600) {
        $_SESSION = [];
        session_regenerate_id(true);
    }
    if (!empty($_SESSION['uid'])) $_SESSION['visto'] = time();
    if (empty($_SESSION['csrf'])) $_SESSION['csrf'] = bin2hex(random_bytes(32));
}

function usuario(): ?array
{
    iniciar_sesion();
    if (empty($_SESSION['uid'])) return null;
    return ['id' => (int)$_SESSION['uid'], 'nombre' => (string)$_SESSION['nombre'], 'correo' => (string)$_SESSION['correo']];
}

function bloqueado(): bool
{
    $st = db()->prepare('SELECT COUNT(*) FROM panel_intentos WHERE ip_hash = ? AND momento > ?');
    $st->execute([ip_hash(), date('Y-m-d H:i:s', time() - INTENTOS_VENTANA)]);
    return (int)$st->fetchColumn() >= INTENTOS_MAX;
}

function entrar(string $correo, string $pass): bool
{
    $pdo = db();
    $st = $pdo->prepare('SELECT id, nombre, correo, hash FROM panel_usuarios WHERE correo = ?');
    $st->execute([mb_strtolower(trim($correo))]);
    $u = $st->fetch();
    if (!$u || !password_verify($pass, $u['hash'])) {
        $pdo->prepare('INSERT INTO panel_intentos (ip_hash, momento) VALUES (?, ?)')->execute([ip_hash(), date('Y-m-d H:i:s')]);
        $pdo->prepare('DELETE FROM panel_intentos WHERE momento < ?')->execute([date('Y-m-d H:i:s', time() - 86400)]);
        return false;
    }
    if (password_needs_rehash($u['hash'], PASSWORD_DEFAULT)) {
        $pdo->prepare('UPDATE panel_usuarios SET hash = ? WHERE id = ?')->execute([password_hash($pass, PASSWORD_DEFAULT), $u['id']]);
    }
    $pdo->prepare('UPDATE panel_usuarios SET ultimo_acceso = ? WHERE id = ?')->execute([date('Y-m-d H:i:s'), $u['id']]);
    session_regenerate_id(true);
    $_SESSION['uid'] = (int)$u['id'];
    $_SESSION['nombre'] = $u['nombre'];
    $_SESSION['correo'] = $u['correo'];
    $_SESSION['visto'] = time();
    $_SESSION['csrf'] = bin2hex(random_bytes(32));
    return true;
}

function e(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
}
