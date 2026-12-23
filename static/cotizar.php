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

// Primera fecha cotizable (temporal: el operador empieza el 5 de enero de 2027). Igual que fecha_minima en data/site.yml.
const FECHA_MINIMA = '2027-01-05';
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
    // Columnas agregadas después de crear la tabla (fecha y hora de regreso, hora de salida, coordenadas de Google).
    foreach (['fecha_regreso DATE NULL', 'hora_salida VARCHAR(5) NULL', 'hora_regreso VARCHAR(5) NULL',
              'origen_geo VARCHAR(400) NULL', 'destino_geo VARCHAR(400) NULL'] as $col) {
        $name = strtok($col, ' ');
        try { $pdo->query("SELECT $name FROM solicitudes LIMIT 0"); }
        catch (Throwable $e) { $pdo->exec("ALTER TABLE solicitudes ADD COLUMN $col"); }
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
$hora = (string)($_POST['hora_salida'] ?? '');
$horaReg = $redondo ? (string)($_POST['hora_regreso'] ?? '') : '';
$horaOk = fn(string $h): bool => (bool)preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', $h);

/** Coordenadas elegidas en el autocompletar de Google: JSON {lat, lng, pid} o null. */
function geo(string $prefijo): ?string
{
    $lat = filter_var($_POST[$prefijo . '_lat'] ?? '', FILTER_VALIDATE_FLOAT);
    $lng = filter_var($_POST[$prefijo . '_lng'] ?? '', FILTER_VALIDATE_FLOAT);
    if ($lat === false || $lng === false || $lat < -90 || $lat > 90 || $lng < -180 || $lng > 180) return null;
    $pid = (string)($_POST[$prefijo . '_pid'] ?? '');
    if (!preg_match('/^[A-Za-z0-9_-]{10,300}$/', $pid)) $pid = '';
    return json_encode(['lat' => round($lat, 7), 'lng' => round($lng, 7), 'pid' => $pid]);
}
$origenGeo = geo('origen');
$destinoGeo = geo('destino');
$lang = (string)($_POST['lang'] ?? 'es');
$idioma = in_array($lang, ['es', 'en', 'fr', 'de', 'it'], true) ? $lang : 'es';
$pagina = line((string)($_POST['pagina'] ?? ''), 60);

$fechaOk = (bool)preg_match('/^\d{4}-\d{2}-\d{2}$/', $fecha) && strtotime($fecha) !== false && $fecha >= max(date('Y-m-d'), FECHA_MINIMA);
$digitos = preg_replace('/\D/', '', $telefono) ?? '';
if (!isset(TIPOS[$tipo]) || !$fechaOk || $pax === false || mb_strlen($origen) < 3 || mb_strlen($destino) < 3
    || ($redondo && (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $regreso) || $regreso < $fecha))
    || !$horaOk($hora) || ($horaReg !== '' && !$horaOk($horaReg))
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

    $st = $pdo->prepare('INSERT INTO solicitudes (creada, tipo, fecha_viaje, hora_salida, fecha_regreso, hora_regreso, pasajeros, origen, origen_geo, destino, destino_geo, redondo, nombre, telefono, correo, factura, idioma, pagina, entorno, ip_hash)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
    $st->execute([date('Y-m-d H:i:s'), $tipo, $fecha, $hora, $regreso ?: null, $horaReg ?: null, $pax, $origen, $origenGeo, $destino, $destinoGeo, $redondo, $nombre, $telefono, $correo, $factura, $idioma, $pagina, $entorno, $ipHash]);
    $id = (int)$pdo->lastInsertId();
} catch (Throwable $e) {
    error_log('cotizar.php: error de base de datos: ' . $e->getMessage());
    $id = 0; // Aun así se intenta avisar por correo para no perder la solicitud.
}

function mapa(?string $geo): string
{
    $g = $geo ? json_decode($geo, true) : null;
    if (!$g) return '';
    return "\n  Mapa: https://www.google.com/maps/search/?api=1&query={$g['lat']},{$g['lng']}" . ($g['pid'] ? '&query_place_id=' . $g['pid'] : '');
}

$folio = $id ? sprintf('MT-%s-%04d', date('Y'), $id) : 'SIN-FOLIO';

// --- Aviso por correo (siempre en español, para el equipo) ---
$fechaTxt = date('d/m/Y', strtotime($fecha));
$cuerpo = implode("\n", [
    "Nueva solicitud de cotización desde el sitio" . ($entorno === 'staging' ? ' (VISTA PREVIA, prueba)' : '') . '.',
    '',
    "Folio: $folio",
    'Tipo de viaje: ' . TIPOS[$tipo],
    "Fecha: $fechaTxt, salida a las $hora",
    'Pasajeros: ' . ($pax >= 12 ? '12 o más (confirmar cuántos)' : $pax),
    "Origen: $origen" . mapa($origenGeo),
    "Destino: $destino" . mapa($destinoGeo),
    'Viaje redondo: ' . ($redondo ? 'Sí, regreso el ' . date('d/m/Y', strtotime($regreso)) . ($horaReg ? " a las $horaReg" : ' (hora por confirmar)') : 'No'),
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
