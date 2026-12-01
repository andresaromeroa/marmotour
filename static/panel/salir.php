<?php
declare(strict_types=1);
require __DIR__ . '/inc/lib.php';
panel_headers();
iniciar_sesion();
if ($_SERVER['REQUEST_METHOD'] === 'POST' && hash_equals($_SESSION['csrf'], (string)($_POST['csrf'] ?? ''))) {
    $_SESSION = [];
    session_regenerate_id(true);
    session_destroy();
}
header('Location: login.php', true, 303);
