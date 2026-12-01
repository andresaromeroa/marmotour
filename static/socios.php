<?php
/**
 * Recibe las solicitudes del programa de socios comerciales.
 * Las guarda en la tabla "socios" y avisa por correo. Usa la misma
 * configuración que cotizar.php (marmotour-config.php fuera de public_html).
 */
declare(strict_types=1);

use PHPMailer\PHPMailer\PHPMailer;

require __DIR__ . '/lib/phpmailer/Exception.php';
require __DIR__ . '/lib/phpmailer/PHPMailer.php';
require __DIR__ . '/lib/phpmailer/SMTP.php';

header('Content-Type: application/json; charset=utf-8');
$entorno = basename(__DIR__) === 'staging' ? 'staging' : 'produccion';

function out(bool $ok, string $error = ''): void
{
    if (!$ok) http_response_code($error === 'rate' ? 429 : 400);
    echo json_encode(['ok' => $ok, 'error' => $error]);
    exit;
}

function one_line(string $v, int $max): string
{
    $v = preg_replace('/[\x00-\x1F\x7F]+/u', ' ', $v) ?? '';
    return mb_substr(trim($v), 0, $max);
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') out(false, 'method');

$cfg = null;
foreach ([dirname(__DIR__), dirname(__DIR__, 2)] as $dir) {
    if (is_file($dir . '/marmotour-config.php')) { $cfg = require $dir . '/marmotour-config.php'; break; }
}
if (!$cfg) { error_log('socios.php: no se encontró marmotour-config.php'); out(false, 'config'); }
date_default_timezone_set('America/Mexico_City');

if (($_POST['mt_hp_nota'] ?? '') !== '' || (int)($_POST['t'] ?? 0) < 3) out(true);

$nombre = one_line((string)($_POST['nombre'] ?? ''), 100);
$negocio = one_line((string)($_POST['negocio'] ?? ''), 120);
$tipo = one_line((string)($_POST['tipo'] ?? ''), 60);
$telefono = one_line((string)($_POST['telefono'] ?? ''), 30);
$correo = one_line((string)($_POST['correo'] ?? ''), 120);
$mensaje = mb_substr(trim(str_replace("\0", '', (string)($_POST['mensaje'] ?? ''))), 0, 1000);

if (mb_strlen($nombre) < 2 || mb_strlen($negocio) < 2 || strlen(preg_replace('/\D/', '', $telefono) ?? '') < 10
    || ($correo !== '' && !filter_var($correo, FILTER_VALIDATE_EMAIL))) {
    out(false, 'invalid');
}

$ipHash = hash('sha256', ($_SERVER['REMOTE_ADDR'] ?? '') . ($cfg['salt'] ?? 'marmotour'));
try {
    $pdo = new PDO($cfg['db_dsn'], $cfg['db_user'] ?? null, $cfg['db_pass'] ?? null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
    $sqlite = $pdo->getAttribute(PDO::ATTR_DRIVER_NAME) === 'sqlite';
    $pdo->exec('CREATE TABLE IF NOT EXISTS socios (
        id ' . ($sqlite ? 'INTEGER PRIMARY KEY AUTOINCREMENT' : 'INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY') . ',
        creada DATETIME NOT NULL, estatus VARCHAR(20) NOT NULL DEFAULT \'nueva\',
        nombre VARCHAR(100) NOT NULL, negocio VARCHAR(120) NOT NULL, tipo VARCHAR(60) NOT NULL,
        telefono VARCHAR(30) NOT NULL, correo VARCHAR(120) NOT NULL DEFAULT \'\', mensaje TEXT NULL,
        entorno VARCHAR(12) NOT NULL, ip_hash CHAR(64) NOT NULL
    )' . ($sqlite ? '' : ' ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci'));
    $st = $pdo->prepare('SELECT COUNT(*) FROM socios WHERE ip_hash = ? AND creada > ?');
    $st->execute([$ipHash, date('Y-m-d H:i:s', time() - 3600)]);
    if ((int)$st->fetchColumn() >= 5) out(false, 'rate');
    $pdo->prepare('INSERT INTO socios (creada, nombre, negocio, tipo, telefono, correo, mensaje, entorno, ip_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([date('Y-m-d H:i:s'), $nombre, $negocio, $tipo, $telefono, $correo, $mensaje, $entorno, $ipHash]);
} catch (Throwable $e) {
    error_log('socios.php: error de base de datos: ' . $e->getMessage());
}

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
    $m->Subject = ($entorno === 'staging' ? '[PRUEBA] ' : '') . "Nuevo socio interesado · $negocio";
    $m->Body = implode("\n", [
        'Un negocio quiere unirse al programa de socios comerciales.', '',
        "Nombre: $nombre", "Negocio: $negocio", "Tipo: $tipo", "WhatsApp: $telefono",
        'Correo: ' . ($correo ?: '(no lo dio)'), '', 'Mensaje:', $mensaje ?: '(sin mensaje)',
    ]);
    $m->send();
} catch (Throwable $e) {
    error_log('socios.php: error al enviar correo: ' . $e->getMessage());
    out(false, 'mail');
}
out(true);
