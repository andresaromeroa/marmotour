<?php
declare(strict_types=1);
require __DIR__ . '/inc/lib.php';
panel_headers();
iniciar_sesion();
if (usuario()) { header('Location: ./', true, 303); exit; }

$error = '';
if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!hash_equals($_SESSION['csrf'], (string)($_POST['csrf'] ?? ''))) {
        $error = 'La página caducó. Vuelve a intentarlo.';
    } elseif (bloqueado()) {
        $error = 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.';
    } elseif (entrar((string)($_POST['correo'] ?? ''), (string)($_POST['pass'] ?? ''))) {
        header('Location: ./', true, 303);
        exit;
    } else {
        usleep(400000);
        $error = 'Correo o contraseña incorrectos.';
    }
}
$estilo = file_get_contents(__DIR__ . '/inc/acceso.css');
?><!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Entrar · Panel Marmotour</title>
<link rel="icon" type="image/png" href="../favicon-32.png">
<script>try { document.documentElement.dataset.tema = localStorage.getItem("mt_tema") || "claro"; } catch (e) {}</script>
<style><?= $estilo ?></style>
</head>
<body>
<main class="acceso">
  <h1>MARMOTOUR</h1>
  <p class="sub">Panel interno<?= entorno() === 'staging' ? ' · vista previa' : '' ?></p>
  <form method="post" autocomplete="on">
    <input type="hidden" name="csrf" value="<?= e($_SESSION['csrf']) ?>">
    <label for="correo">Correo<input id="correo" name="correo" type="email" autocomplete="username" required autofocus value="<?= e((string)($_POST['correo'] ?? '')) ?>"></label>
    <label for="pass">Contraseña<input id="pass" name="pass" type="password" autocomplete="current-password" required></label>
    <?php if ($error): ?><p class="err" role="alert"><?= e($error) ?></p><?php endif; ?>
    <button type="submit">Entrar</button>
  </form>
</main>
</body>
</html>
