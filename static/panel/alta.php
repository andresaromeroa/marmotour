<?php
/**
 * Alta de usuarios del panel y cambio de contraseña.
 *
 * Solo funciona si marmotour-config.php tiene 'panel_alta_token' (20 caracteres o más).
 * Después de crear a los usuarios, borra esa línea del archivo para desactivar esta página.
 */
declare(strict_types=1);
require __DIR__ . '/inc/lib.php';
panel_headers();
iniciar_sesion();

$token = (string)(config()['panel_alta_token'] ?? '');
$activo = strlen($token) >= 20;
$msg = ''; $ok = false;

if ($activo && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $nombre = trim((string)($_POST['nombre'] ?? ''));
    $correo = mb_strtolower(trim((string)($_POST['correo'] ?? '')));
    $pass = (string)($_POST['pass'] ?? '');
    if (!hash_equals($_SESSION['csrf'], (string)($_POST['csrf'] ?? ''))) $msg = 'La página caducó. Vuelve a intentarlo.';
    elseif (bloqueado()) $msg = 'Demasiados intentos. Espera 15 minutos.';
    elseif (!hash_equals($token, (string)($_POST['token'] ?? ''))) {
        db()->prepare('INSERT INTO panel_intentos (ip_hash, momento) VALUES (?, ?)')->execute([ip_hash(), date('Y-m-d H:i:s')]);
        $msg = 'El código de alta no coincide.';
    }
    elseif (mb_strlen($nombre) < 2) $msg = 'Escribe el nombre.';
    elseif (!filter_var($correo, FILTER_VALIDATE_EMAIL)) $msg = 'Revisa el correo.';
    elseif (mb_strlen($pass) < 10) $msg = 'La contraseña debe tener al menos 10 caracteres.';
    elseif ($pass !== (string)($_POST['pass2'] ?? '')) $msg = 'Las contraseñas no coinciden.';
    else {
        $pdo = db();
        $hash = password_hash($pass, PASSWORD_DEFAULT);
        $st = $pdo->prepare('SELECT id FROM panel_usuarios WHERE correo = ?');
        $st->execute([$correo]);
        if ($id = $st->fetchColumn()) {
            $pdo->prepare('UPDATE panel_usuarios SET nombre = ?, hash = ? WHERE id = ?')->execute([$nombre, $hash, $id]);
            $msg = "Listo: se actualizó la contraseña de $correo.";
        } else {
            $pdo->prepare('INSERT INTO panel_usuarios (correo, nombre, hash, creado) VALUES (?, ?, ?, ?)')->execute([$correo, $nombre, $hash, date('Y-m-d H:i:s')]);
            $msg = "Listo: $correo ya puede entrar al panel.";
        }
        $ok = true;
    }
}
$usuarios = $activo ? db()->query('SELECT nombre, correo FROM panel_usuarios ORDER BY id')->fetchAll() : [];
$estilo = file_get_contents(__DIR__ . '/inc/acceso.css');
?><!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Alta de usuarios · Panel Marmotour</title>
<script>try { document.documentElement.dataset.tema = localStorage.getItem("mt_tema") || "claro"; } catch (e) {}</script>
<style><?= $estilo ?></style>
</head>
<body>
<main class="acceso">
  <h1>MARMOTOUR</h1>
  <p class="sub">Alta de usuarios del panel</p>
<?php if (!$activo): ?>
  <p class="hint">Esta página está desactivada. Para activarla, agrega <code>'panel_alta_token'</code> al archivo de configuración del servidor.</p>
<?php else: ?>
  <form method="post" autocomplete="off">
    <input type="hidden" name="csrf" value="<?= e($_SESSION['csrf']) ?>">
    <label for="token">Código de alta<input id="token" name="token" type="password" required></label>
    <label for="nombre">Nombre<input id="nombre" name="nombre" required></label>
    <label for="correo">Correo<input id="correo" name="correo" type="email" required></label>
    <label for="pass">Contraseña (10 caracteres o más)<input id="pass" name="pass" type="password" autocomplete="new-password" required minlength="10"></label>
    <label for="pass2">Repite la contraseña<input id="pass2" name="pass2" type="password" autocomplete="new-password" required minlength="10"></label>
    <?php if ($msg): ?><p class="<?= $ok ? 'ok' : 'err' ?>" role="alert"><?= e($msg) ?></p><?php endif; ?>
    <button type="submit">Crear usuario o cambiar contraseña</button>
  </form>
  <h2>Usuarios con acceso</h2>
  <?php if ($usuarios): ?><ul><?php foreach ($usuarios as $u): ?><li><?= e($u['nombre']) ?> · <?= e($u['correo']) ?></li><?php endforeach; ?></ul>
  <?php else: ?><p class="hint">Todavía no hay usuarios.</p><?php endif; ?>
  <p class="hint" style="margin-top:16px">Cuando termines, borra <code>panel_alta_token</code> del archivo de configuración para desactivar esta página. <a href="./" style="color:var(--gold)">Ir al panel</a></p>
<?php endif; ?>
</main>
</body>
</html>
