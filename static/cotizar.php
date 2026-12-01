<?php
/**
 * Recibe las solicitudes del cotizador del sitio.
 * Guarda cada solicitud en la base de datos y avisa por correo a Marmotour.
 *
 * La configuración (base de datos y correo) vive FUERA de public_html, en
 * /home/<usuario-cpanel>/marmotour-config.php. Nunca se sube a GitHub.
 */
declare(strict_types=1);

use PHPMailer\PHPMailer\PHPMailer;

require __DIR__ . '/lib/phpmailer/Exception.php';
require __DIR__ . '/lib/phpmailer/PHPMailer.php';
require __DIR__ . '/lib/phpmailer/SMTP.php';

const TIPOS = ['aeropuerto' => 'Aeropuerto', 'empresa' => 'Empresa', 'tour' => 'Tour o paseo', 'evento' => 'Evento o grupo'];
const MAX_POR_HORA = 5;

$wantsJson = stripos($_SERVER['HTTP_ACCEPT'] ?? '', 'application/json') !== false;
// Producción: public_html/cotizar.php · Vista previa: public_html/staging/cotizar.php
$entorno = basename(__DIR__) === 'staging' ? 'staging' : 'produccion';
$home = $entorno === 'staging' ? '/staging/' : '/';
// Regreso a la página principal del idioma del visitante (envío sin JavaScript).
if (in_array($_POST['lang'] ?? 'es', ['en', 'fr', 'de', 'it'], true)) $home .= $_POST['lang'] . '/';

function respond(bool $ok, string $error = '', array $extra = []): void
{
    global $wantsJson, $home;
    if ($wantsJson) {
        header('Content-Type: application/json; charset=utf-8');
        if (!$ok) http_response_code($error === 'rate' ? 429 : 400);
        echo json_encode(['ok' => $ok, 'error' => $error] + $extra, JSON_UNESCAPED_UNICODE);
    } else {
        header('Location: ' . $home . ($ok ? '?cotizacion=enviada' : '?cotizacion=error') . '#cotizar', true, 303);
    }
    exit;
}

function load_config(): array
{
    foreach ([dirname(__DIR__), dirname(__DIR__, 2)] as $dir) {
        $file = $dir . '/marmotour-config.php';
        if (is_file($file)) return require $file;
    }
    error_log('cotizar.php: no se encontró marmotour-config.php');
    respond(false, 'config');
}

function line(string $v, int $max): string
{
    // Una sola línea, sin caracteres de control (evita inyección en encabezados de correo).
    $v = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $v) ?? '';
    return mb_substr(trim($v), 0, $max);
}

function db(array $cfg): PDO
{
    $pdo = new PDO($cfg['db_dsn'], $cfg['db_user'] ?? null, $cfg['db_pass'] ?? null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    $sqlite = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
    $id = $sqlite ? 'INTEGER PRIMARY KEY AUTOINCREMENT' : 'INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY';
    $tail = $sqlite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
    $pdo->exec("CREATE TABLE IF NOT EXISTS solicitudes (
        id $id,
        creada DATETIME NOT NULL,
        estatus VARCHAR(20) NOT NULL DEFAULT 'nueva',
        tipo VARCHAR(20) NOT NULL,
        fecha_viaje DATE NOT NULL,
        pasajeros TINYINT NOT NULL,
        origen VARCHAR(160) NOT NULL,
        destino VARCHAR(160) NOT NULL,
        redondo TINYINT NOT NULL DEFAULT 0,
        nombre VARCHAR(100) NOT NULL,
        telefono VARCHAR(30) NOT NULL,
        correo VARCHAR(120) NOT NULL DEFAULT '',
        factura TINYINT NOT NULL DEFAULT 0,
        idioma VARCHAR(5) NOT NULL DEFAULT 'es',
        pagina VARCHAR(60) NOT NULL DEFAULT '',
        entorno VARCHAR(12) NOT NULL DEFAULT 'produccion',
        ip_hash CHAR(64) NOT NULL,
        fecha_regreso DATE NULL,
        notas TEXT NULL,
        proximo_contacto DATE NULL
    )$tail");
    // Tablas creadas antes de que existiera la fecha de regreso.
    try {
        $pdo->query('SELECT fecha_regreso FROM solicitudes LIMIT 0');
    } catch (Throwable $e) {
        $pdo->exec('ALTER TABLE solicitudes ADD COLUMN fecha_regreso DATE NULL');
    }
    return $pdo;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Location: ' . $home, true, 303);
    exit;
}

$cfg = load_config();
date_default_timezone_set('America/Mexico_City');

// --- Filtros contra bots: responden "éxito" sin guardar nada ---
$elapsed = (int)($_POST['t'] ?? 0);
if (($_POST['mt_hp_nota'] ?? '') !== '' || $elapsed < 3) {
    error_log('cotizar.php: descartada por filtro anti-bots (t=' . $elapsed . ')');
    respond(true);
}

// --- Validación ---
$tipo = (string)($_POST['tipo'] ?? '');
$fecha = (string)($_POST['fecha'] ?? '');
$pax = filter_var($_POST['pasajeros'] ?? '', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 99]]);
$origen = line((string)($_POST['origen'] ?? ''), 160);
$destino = line((string)($_POST['destino'] ?? ''), 160);
$nombre = line((string)($_POST['nombre'] ?? ''), 100);
$telefono = line((string)($_POST['telefono'] ?? ''), 30);
$correo = line((string)($_POST['correo'] ?? ''), 120);
$redondo = !empty($_POST['redondo']) ? 1 : 0;
$regreso = $redondo ? (string)($_POST['fecha_regreso'] ?? '') : '';
$factura = !empty($_POST['factura']) ? 1 : 0;
$lang = (string)($_POST['lang'] ?? 'es');
$idioma = in_array($lang, ['es', 'en', 'fr', 'de', 'it'], true) ? $lang : 'es';
$pagina = line((string)($_POST['pagina'] ?? ''), 60);

$fechaOk = (bool)preg_match('/^\d{4}-\d{2}-\d{2}$/', $fecha) && strtotime($fecha) !== false && $fecha >= date('Y-m-d');
$digitos = preg_replace('/\D/', '', $telefono) ?? '';
if (!isset(TIPOS[$tipo]) || !$fechaOk || $pax === false || mb_strlen($origen) < 3 || mb_strlen($destino) < 3
    || ($redondo && (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $regreso) || $regreso < $fecha))
    || mb_strlen($nombre) < 2 || strlen($digitos) < 10 || ($correo !== '' && !filter_var($correo, FILTER_VALIDATE_EMAIL))) {
    respond(false, 'invalid');
}

// --- Guardar ---
try {
    $pdo = db($cfg);
    $ipHash = hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . ($cfg['salt'] ?? 'marmotour'));
    $desde = date('Y-m-d H:i:s', time() - 3600);
    $st = $pdo->prepare('SELECT COUNT(*) FROM solicitudes WHERE ip_hash = ? AND creada > ?');
    $st->execute([$ipHash, $desde]);
    if ((int)$st->fetchColumn() >= MAX_POR_HORA) respond(false, 'rate');

    $st = $pdo->prepare('INSERT INTO solicitudes (creada, tipo, fecha_viaje, fecha_regreso, pasajeros, origen, destino, redondo, nombre, telefono, correo, factura, idioma, pagina, entorno, ip_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $st->execute([date('Y-m-d H:i:s'), $tipo, $fecha, $regreso ?: null, $pax, $origen, $destino, $redondo, $nombre, $telefono, $correo, $factura, $idioma, $pagina, $entorno, $ipHash]);
    $id = (int)$pdo->lastInsertId();
} catch (Throwable $e) {
    error_log('cotizar.php: error de base de datos: ' . $e->getMessage());
    $id = 0; // Aun así se intenta avisar por correo para no perder la solicitud.
}

$folio = $id ? sprintf('MT-%s-%04d', date('Y'), $id) : 'SIN-FOLIO';

// --- Aviso por correo (siempre en español, para el equipo) ---
$fechaTxt = date('d/m/Y', strtotime($fecha));
$cuerpo = implode("\n", [
    "Nueva solicitud de cotización desde el sitio" . ($entorno === 'staging' ? ' (VISTA PREVIA, prueba)' : '') . '.',
    '',
    "Folio: $folio",
    'Tipo de viaje: ' . TIPOS[$tipo],
    "Fecha: $fechaTxt",
    "Pasajeros: $pax",
    "Origen: $origen",
    "Destino: $destino",
    'Viaje redondo: ' . ($redondo ? 'Sí, regreso el ' . date('d/m/Y', strtotime($regreso)) : 'No'),
    'Factura: ' . ($factura ? 'Sí' : 'No'),
    '',
    "Nombre: $nombre",
    "Teléfono / WhatsApp: $telefono",
    'Correo: ' . ($correo ?: '(no lo dio)'),
    'Idioma del sitio: ' . strtoupper($idioma),
    '',
    "Responder por WhatsApp: https://wa.me/" . (strlen($digitos) === 10 ? '52' . $digitos : $digitos),
]);

$enviado = false;
try {
    $m = new PHPMailer(true);
    $m->CharSet = 'UTF-8';
    $m->isSMTP();
    $m->Host = $cfg['smtp_host'] ?? 'localhost';
    $m->Port = (int)($cfg['smtp_port'] ?? 25);
    $m->SMTPAuth = (bool)($cfg['smtp_auth'] ?? false);
    $m->SMTPSecure = $cfg['smtp_secure'] ?? '';
    $m->SMTPAutoTLS = (bool)($cfg['smtp_auto_tls'] ?? false);
    if ($m->SMTPAuth) { $m->Username = $cfg['smtp_user']; $m->Password = $cfg['smtp_pass']; }
    $m->setFrom($cfg['mail_from'], 'Sitio Marmotour');
    $m->addAddress($cfg['mail_to']);
    if ($correo !== '') $m->addReplyTo($correo, $nombre);
    $m->Subject = ($entorno === 'staging' ? '[PRUEBA] ' : '') . "Cotización $folio · " . TIPOS[$tipo] . " · $fechaTxt · $nombre";
    $m->Body = $cuerpo;
    $m->send();
    $enviado = true;
} catch (Throwable $e) {
    error_log('cotizar.php: error al enviar correo: ' . $e->getMessage());
}

if ($id === 0 && !$enviado) respond(false, 'save');
respond(true, '', ['folio' => $folio]);
