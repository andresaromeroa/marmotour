<?php
/**
 * Aviso por correo de la verificación físico-mecánica de las unidades.
 *
 * Se ejecuta una vez al día con un "Cron job" de cPanel (no desde el navegador):
 *   php /home/<usuario>/public_html/panel/inc/cron-verificacion.php
 *
 * Avisa el primer día del periodo de cada unidad (o el primer día que corra, si ya empezó)
 * y después cada 7 días, hasta que alguien la marque como verificada en el panel.
 * Si el periodo termina sin verificación, sigue avisando cada semana como "vencida".
 *
 * Prueba: agregar --prueba envía de inmediato un correo con el estado de todas las unidades, sin registrar avisos.
 */
declare(strict_types=1);

// Solo desde el Cron job (sin petición web). Algunos hostings corren "php" como CGI, por eso no se exige SAPI cli.
if (isset($_SERVER['REQUEST_METHOD'])) { http_response_code(404); exit; }

require __DIR__ . '/lib.php';

/** Bitácora junto al archivo de configuración (fuera de public_html): marmotour-cron.log */
function bitacora(string $msg): void
{
    config();
    $f = ($GLOBALS['config_dir'] ?? dirname(__DIR__, 3)) . '/marmotour-cron.log';
    @file_put_contents($f, '[' . date('Y-m-d H:i:s') . '] ' . $msg . "\n", FILE_APPEND);
    echo $msg . "\n";
}
set_error_handler(function ($no, $str, $file, $line) { bitacora("Aviso PHP: $str ($file:$line)"); return false; });
register_shutdown_function(function () {
    $e = error_get_last();
    if ($e && in_array($e['type'], [E_ERROR, E_PARSE, E_CORE_ERROR, E_COMPILE_ERROR], true)) bitacora("Error fatal: {$e['message']} ({$e['file']}:{$e['line']})");
});
bitacora('Inicio (PHP ' . PHP_VERSION . ', ' . PHP_SAPI . ')');
require __DIR__ . '/verificacion.php';
$raiz = dirname(__DIR__, 2);
require $raiz . '/lib/phpmailer/Exception.php';
require $raiz . '/lib/phpmailer/PHPMailer.php';
require $raiz . '/lib/phpmailer/SMTP.php';

use PHPMailer\PHPMailer\PHPMailer;

// Modo prueba: "prueba" al final del comando o la variable MARMOTOUR_PRUEBA=1 (la variable funciona aunque PHP corra como CGI).
$args = array_merge((array)($_SERVER['argv'] ?? []), (array)($argv ?? []), array_keys($_GET ?? []), [(string)($_SERVER['QUERY_STRING'] ?? '')]);
$prueba = (bool)getenv('MARMOTOUR_PRUEBA') || (bool)array_filter($args, fn($a) => in_array(ltrim((string)$a, '-'), ['prueba', 'prueba=1'], true));
if ($prueba) bitacora('Modo prueba.');
$pdo = db();
$cfg = config();
$hoy = date('Y-m-d');
$ahora = date('Y-m-d H:i:s');
$hechas = verif_registradas($pdo);
$panel = rtrim($cfg['panel_url'] ?? (entorno() === 'staging' ? 'https://nueva.marmotour.mx/staging/panel/' : 'https://www.marmotour.mx/panel/'), '/') . '/#choferes';

$avisar = []; // [unidad, estado, tipo]
foreach ($pdo->query('SELECT * FROM unidades WHERE activo = 1 AND verif_aplica = 1 ORDER BY modelo')->fetchAll() as $u) {
    $e = verif_estado($u, $hechas[(int)$u['id']] ?? [], $hoy);
    if ($prueba) { $avisar[] = [$u, $e, 'prueba']; continue; }
    if (!in_array($e['estado'], ['en_periodo', 'vencida'], true)) continue;
    $st = $pdo->prepare('SELECT * FROM unidad_verif_avisos WHERE unidad_id = ? AND anio = ?');
    $st->execute([$u['id'], $e['anio']]);
    $prev = $st->fetch();
    if (!$prev) $avisar[] = [$u, $e, 'inicio'];
    elseif (strtotime($ahora) - strtotime($prev['ultimo_aviso']) >= 7 * 86400 - 3600) $avisar[] = [$u, $e, 'semanal'];
}
if (!$avisar) { bitacora($prueba ? 'Prueba: no hay unidades activas con "Verifica SCT" marcado.' : "Sin avisos pendientes ($hoy)."); exit(0); }

$lineas = [];
foreach ($avisar as [$u, $e, $tipo]) {
    $nombre = trim($u['modelo'] . ' · ' . ($u['placas'] ?: 'sin placas'));
    $lineas[] = "• $nombre\n  Dígito de la placa: " . ($e['digito'] ?? '—') . (!empty($e['meses']) && $e['estado'] !== 'exenta' ? " · periodo: {$e['meses']} de {$e['anio']}" : '') . "\n  " . $e['texto'];
}
$n = count($avisar);
[$u0, $e0] = $avisar[0];
$vencida = array_filter($avisar, fn($a) => $a[1]['estado'] === 'vencida');
$asunto = $prueba ? "[PRUEBA] Verificación físico-mecánica: estado de $n unidad" . ($n === 1 ? '' : 'es')
    : (entorno() === 'staging' ? '[VISTA PREVIA] ' : '')
    . ($n === 1 ? 'Verificación físico-mecánica ' . ($vencida ? 'vencida' : 'pendiente') . ": {$u0['modelo']} {$u0['placas']}" . (isset($e0['fin']) ? ' (vence ' . date('d/m/Y', strtotime($e0['fin'])) . ')' : '')
                : "Verificación físico-mecánica: $n unidades" . ($vencida ? ' (hay vencidas)' : ' pendientes'));
$cuerpo = implode("\n", [
    $prueba ? 'Correo de prueba con el estado actual de todas las unidades.' : 'Estas unidades deben pasar la verificación de condiciones físico-mecánicas (NOM-068-SCT-2-2014):',
    '',
    implode("\n\n", $lineas),
    '',
    'Cuando la unidad se verifique, márcala en el panel para dejar de recibir este aviso:',
    $panel,
    '',
    'Este aviso se repite cada semana mientras la verificación siga pendiente.',
]);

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
    $m->setFrom($cfg['mail_from'], 'Panel Marmotour');
    $m->addAddress($cfg['verif_mail_to'] ?? $cfg['mail_to']);
    $m->Subject = $asunto;
    $m->Body = $cuerpo;
    $m->send();
} catch (Throwable $ex) {
    bitacora('No se pudo enviar el correo: ' . $ex->getMessage());
    exit(1);
}

if (!$prueba) {
    foreach ($avisar as [$u, $e, $tipo]) {
        if ($tipo === 'inicio') $pdo->prepare('INSERT INTO unidad_verif_avisos (unidad_id, anio, primer_aviso, ultimo_aviso, avisos) VALUES (?, ?, ?, ?, 1)')->execute([$u['id'], $e['anio'], $ahora, $ahora]);
        else $pdo->prepare('UPDATE unidad_verif_avisos SET ultimo_aviso = ?, avisos = avisos + 1 WHERE unidad_id = ? AND anio = ?')->execute([$ahora, $u['id'], $e['anio']]);
    }
}
bitacora("Correo enviado a " . ($cfg['verif_mail_to'] ?? $cfg['mail_to']) . ": $asunto");
