<?php
/**
 * API JSON del panel. Todas las acciones requieren sesión; las que escriben, además, el token CSRF.
 */
declare(strict_types=1);
require __DIR__ . '/inc/lib.php';
panel_headers();
header('Content-Type: application/json; charset=utf-8');

function out(array $data, int $code = 200): void
{
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

$u = usuario();
if (!$u) out(['ok' => false, 'error' => 'sesion'], 401);

$accion = (string)($_GET['accion'] ?? '');
$post = $_SERVER['REQUEST_METHOD'] === 'POST';
$in = [];
if ($post) {
    if (!hash_equals($_SESSION['csrf'], (string)($_SERVER['HTTP_X_CSRF'] ?? ''))) out(['ok' => false, 'error' => 'csrf'], 403);
    $in = json_decode((string)file_get_contents('php://input'), true);
    if (!is_array($in)) out(['ok' => false, 'error' => 'datos'], 400);
}

const ESTATUS_COT = ['Enviada', 'Aceptada', 'Rechazada', 'Vencida'];
const ESTATUS_SOL = ['nueva', 'contactada', 'cotizada', 'ganada', 'perdida', 'descartada'];
$ahora = date('Y-m-d H:i:s');

function json_doc($v): string
{
    $s = json_encode($v, JSON_UNESCAPED_UNICODE);
    if ($s === false || strlen($s) > 2000000) out(['ok' => false, 'error' => 'datos'], 400);
    return $s;
}

function solicitud_fila(array $r): array
{
    $r['id'] = (int)$r['id'];
    $r['folio'] = sprintf('MT-%s-%04d', substr((string)$r['creada'], 0, 4), $r['id']);
    foreach (['pasajeros', 'redondo', 'factura'] as $k) $r[$k] = (int)$r[$k];
    foreach (['origen_geo', 'destino_geo'] as $k) $r[$k] = !empty($r[$k]) ? json_decode((string)$r[$k], true) : null;
    unset($r['ip_hash']);
    return $r;
}

try {
    $pdo = db();

    if (!$post && $accion === 'cargar') {
        $cfg = $pdo->query("SELECT doc FROM panel_config WHERE clave = 'parametros'")->fetchColumn();
        $rutas = array_map(fn($r) => ['_id' => $r['id']] + (json_decode($r['doc'], true) ?: []),
            $pdo->query('SELECT id, doc FROM rutas ORDER BY nombre')->fetchAll());
        $cots = array_map(fn($r) => json_decode($r['doc'], true) ?: [],
            $pdo->query('SELECT doc FROM cotizaciones ORDER BY creada DESC LIMIT 1000')->fetchAll());
        $sols = array_map('solicitud_fila', $pdo->query('SELECT * FROM solicitudes ORDER BY creada DESC LIMIT 500')->fetchAll());
        $num = fn(array $r, array $ks) => array_merge($r, array_combine($ks, array_map(fn($k) => $r[$k] === null ? null : (int)$r[$k], $ks)));
        $choferes = array_map(fn($r) => $num($r, ['id', 'activo']), $pdo->query('SELECT * FROM choferes ORDER BY activo DESC, nombre')->fetchAll());
        require_once __DIR__ . '/inc/verificacion.php';
        $hechas = verif_registradas($pdo);
        $unidades = array_map(function ($r) use ($num, $hechas) {
            $r = $num($r, ['id', 'capacidad', 'propia', 'activo', 'anio_modelo', 'verif_aplica']);
            $r['verificaciones'] = (object)($hechas[$r['id']] ?? []);
            $r['verif'] = verif_estado($r, $hechas[$r['id']] ?? [], date('Y-m-d'));
            return $r;
        }, $pdo->query('SELECT * FROM unidades ORDER BY activo DESC, propia DESC, modelo')->fetchAll());
        $asig = [];
        foreach ($pdo->query('SELECT * FROM servicio_asignaciones')->fetchAll() as $r) $asig[$r['folio']] = $num($r, ['chofer_id', 'unidad_id']);
        out(['ok' => true, 'choferes' => $choferes, 'unidades' => $unidades, 'asignaciones' => (object)$asig, 'usuario' => $u, 'csrf' => $_SESSION['csrf'], 'entorno' => entorno(),
            'config' => $cfg ? json_decode($cfg, true) : null, 'rutas' => $rutas, 'cotizaciones' => $cots, 'solicitudes' => $sols]);
    }

    if (!$post) out(['ok' => false, 'error' => 'accion'], 400);

    switch ($accion) {
        case 'cotizacion_guardar': {
            $doc = $in['doc'] ?? null;
            if (!is_array($doc) || trim((string)($doc['cliente'] ?? '')) === '') out(['ok' => false, 'error' => 'datos'], 400);
            $solId = isset($doc['q']['solicitudId']) && $doc['q']['solicitudId'] !== '' ? (int)$doc['q']['solicitudId'] : null;
            $folio = (string)($doc['folio'] ?? '');
            $existe = false;
            if ($folio !== '') {
                $st = $pdo->prepare('SELECT doc FROM cotizaciones WHERE folio = ?');
                $st->execute([$folio]);
                $prev = $st->fetchColumn();
                $existe = $prev !== false;
                if ($existe) {
                    $p = json_decode($prev, true) ?: [];
                    $doc['creada'] = $p['creada'] ?? $doc['creada'] ?? $ahora;
                    $doc['estatus'] = $p['estatus'] ?? 'Enviada';
                }
            }
            if (!$existe) {
                // Folio nuevo asignado por el servidor: COT-AAAA-001, 002…
                $anio = date('Y');
                for ($i = 0; $i < 5; $i++) {
                    $st = $pdo->prepare('SELECT folio FROM cotizaciones WHERE folio LIKE ?');
                    $st->execute(["COT-$anio-%"]);
                    $max = 0;
                    foreach ($st->fetchAll(PDO::FETCH_COLUMN) as $f) $max = max($max, (int)substr($f, 9));
                    $folio = sprintf('COT-%s-%03d', $anio, $max + 1);
                    $doc['folio'] = $folio; $doc['q']['folio'] = $folio;
                    $doc['creada'] = date('c'); $doc['estatus'] = 'Enviada'; $doc['actualizada'] = date('c');
                    $doc['vendedor'] = $u['nombre'];
                    try {
                        $pdo->prepare('INSERT INTO cotizaciones (folio, creada, actualizada, estatus, cliente, total, solicitud_id, usuario, doc) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
                            ->execute([$folio, $ahora, $ahora, 'Enviada', mb_substr((string)$doc['cliente'], 0, 160), (float)($doc['total'] ?? 0), $solId, $u['nombre'], json_doc($doc)]);
                        break;
                    } catch (PDOException $e) {
                        if ($i === 4) throw $e;
                    }
                }
            } else {
                $doc['actualizada'] = date('c');
                $pdo->prepare('UPDATE cotizaciones SET actualizada = ?, cliente = ?, total = ?, solicitud_id = ?, doc = ? WHERE folio = ?')
                    ->execute([$ahora, mb_substr((string)$doc['cliente'], 0, 160), (float)($doc['total'] ?? 0), $solId, json_doc($doc), $folio]);
            }
            if ($solId) {
                $pdo->prepare("UPDATE solicitudes SET cotizacion_folio = ?, estatus = CASE WHEN estatus IN ('nueva', 'contactada') THEN 'cotizada' ELSE estatus END WHERE id = ?")
                    ->execute([$folio, $solId]);
            }
            out(['ok' => true, 'folio' => $folio, 'doc' => $doc]);
        }

        case 'cotizacion_estatus': {
            $folio = (string)($in['folio'] ?? '');
            $est = (string)($in['estatus'] ?? '');
            if (!in_array($est, ESTATUS_COT, true)) out(['ok' => false, 'error' => 'datos'], 400);
            $st = $pdo->prepare('SELECT doc, solicitud_id FROM cotizaciones WHERE folio = ?');
            $st->execute([$folio]);
            $row = $st->fetch();
            if (!$row) out(['ok' => false, 'error' => 'no_existe'], 404);
            $doc = json_decode($row['doc'], true) ?: [];
            $doc['estatus'] = $est; $doc['actualizada'] = date('c');
            $pdo->prepare('UPDATE cotizaciones SET estatus = ?, actualizada = ?, doc = ? WHERE folio = ?')->execute([$est, $ahora, json_doc($doc), $folio]);
            // Aceptada/Rechazada se refleja en la solicitud de origen.
            $map = ['Aceptada' => 'ganada', 'Rechazada' => 'perdida'];
            if ($row['solicitud_id'] && isset($map[$est])) {
                $pdo->prepare('UPDATE solicitudes SET estatus = ? WHERE id = ?')->execute([$map[$est], (int)$row['solicitud_id']]);
            }
            out(['ok' => true]);
        }

        case 'ruta_guardar': {
            $id = preg_replace('/[^a-z0-9-]/', '', (string)($in['id'] ?? '')) ?: '';
            $doc = $in['doc'] ?? null;
            if ($id === '' || !is_array($doc)) out(['ok' => false, 'error' => 'datos'], 400);
            $nombre = mb_substr((string)($doc['nombre'] ?? $id), 0, 160);
            $pdo->prepare('DELETE FROM rutas WHERE id = ?')->execute([$id]);
            $pdo->prepare('INSERT INTO rutas (id, nombre, actualizada, doc) VALUES (?, ?, ?, ?)')->execute([$id, $nombre, $ahora, json_doc($doc)]);
            out(['ok' => true]);
        }

        case 'ruta_borrar': {
            $pdo->prepare('DELETE FROM rutas WHERE id = ?')->execute([(string)($in['id'] ?? '')]);
            out(['ok' => true]);
        }

        case 'config_guardar': {
            $doc = $in['doc'] ?? null;
            if (!is_array($doc)) out(['ok' => false, 'error' => 'datos'], 400);
            $pdo->prepare("DELETE FROM panel_config WHERE clave = 'parametros'")->execute();
            $pdo->prepare("INSERT INTO panel_config (clave, actualizada, usuario, doc) VALUES ('parametros', ?, ?, ?)")->execute([$ahora, $u['nombre'], json_doc($doc)]);
            $pdo->prepare('INSERT INTO panel_config_historial (fecha, usuario, doc) VALUES (?, ?, ?)')
                ->execute([$ahora, $u['nombre'], json_doc(['antes' => $in['antes'] ?? null, 'despues' => $doc['parametros'] ?? null])]);
            out(['ok' => true]);
        }

        case 'ruta_auto': {
            require_once __DIR__ . '/inc/ruteo.php';
            @set_time_limit(60);
            $res = calcular_ruta(config(), $in);
            out($res + ['ok' => false], 200);
        }

        case 'chofer_guardar': {
            $nombre = trim((string)($in['nombre'] ?? '')); $tel = trim((string)($in['telefono'] ?? ''));
            $vig = (string)($in['licencia_vigencia'] ?? '');
            if (mb_strlen($nombre) < 2 || strlen(preg_replace('/\D/', '', $tel)) < 10 || ($vig !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $vig))) out(['ok' => false, 'error' => 'datos'], 400);
            $vals = [mb_substr($nombre, 0, 100), mb_substr($tel, 0, 30), $vig ?: null, mb_substr((string)($in['notas'] ?? ''), 0, 2000), empty($in['activo']) ? 0 : 1];
            $id = (int)($in['id'] ?? 0);
            if ($id) $pdo->prepare('UPDATE choferes SET nombre = ?, telefono = ?, licencia_vigencia = ?, notas = ?, activo = ? WHERE id = ?')->execute([...$vals, $id]);
            else { $pdo->prepare('INSERT INTO choferes (nombre, telefono, licencia_vigencia, notas, activo, creado) VALUES (?, ?, ?, ?, ?, ?)')->execute([...$vals, $ahora]); $id = (int)$pdo->lastInsertId(); }
            out(['ok' => true, 'id' => $id]);
        }

        case 'unidad_guardar': {
            $modelo = trim((string)($in['modelo'] ?? ''));
            $cap = (int)($in['capacidad'] ?? 0);
            if (mb_strlen($modelo) < 2 || $cap < 1 || $cap > 99) out(['ok' => false, 'error' => 'datos'], 400);
            $anioModelo = (int)($in['anio_modelo'] ?? 0);
            if ($anioModelo && ($anioModelo < 1980 || $anioModelo > (int)date('Y') + 1)) out(['ok' => false, 'error' => 'datos'], 400);
            $dig = (string)($in['verif_digito'] ?? '');
            $vals = [mb_substr($modelo, 0, 100), mb_strtoupper(mb_substr(trim((string)($in['placas'] ?? '')), 0, 20)), mb_substr(trim((string)($in['color'] ?? '')), 0, 40),
                     $cap, empty($in['propia']) ? 0 : 1, mb_substr((string)($in['notas'] ?? ''), 0, 2000), empty($in['activo']) ? 0 : 1,
                     $anioModelo ?: null, empty($in['verif_aplica']) ? 0 : 1, preg_match('/^\d$/', $dig) ? $dig : null];
            $id = (int)($in['id'] ?? 0);
            if ($id) $pdo->prepare('UPDATE unidades SET modelo = ?, placas = ?, color = ?, capacidad = ?, propia = ?, notas = ?, activo = ?, anio_modelo = ?, verif_aplica = ?, verif_digito = ? WHERE id = ?')->execute([...$vals, $id]);
            else { $pdo->prepare('INSERT INTO unidades (modelo, placas, color, capacidad, propia, notas, activo, anio_modelo, verif_aplica, verif_digito, creado) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')->execute([...$vals, $ahora]); $id = (int)$pdo->lastInsertId(); }
            out(['ok' => true, 'id' => $id]);
        }

        case 'unidad_verificada': {
            $uid = (int)($in['unidad_id'] ?? 0); $anio = (int)($in['anio'] ?? 0); $fecha = (string)($in['fecha'] ?? '');
            if (!$uid || $anio < 2000) out(['ok' => false, 'error' => 'datos'], 400);
            $pdo->prepare('DELETE FROM unidad_verificaciones WHERE unidad_id = ? AND anio = ?')->execute([$uid, $anio]);
            if (empty($in['deshacer'])) {
                if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $fecha) || $fecha > date('Y-m-d')) out(['ok' => false, 'error' => 'datos'], 400);
                $pdo->prepare('INSERT INTO unidad_verificaciones (unidad_id, anio, fecha, usuario, registrada) VALUES (?, ?, ?, ?, ?)')->execute([$uid, $anio, $fecha, $u['nombre'], $ahora]);
            }
            out(['ok' => true]);
        }

        case 'asignacion_guardar': {
            $folio = (string)($in['folio'] ?? '');
            $st = $pdo->prepare('SELECT COUNT(*) FROM cotizaciones WHERE folio = ?'); $st->execute([$folio]);
            if (!$st->fetchColumn()) out(['ok' => false, 'error' => 'datos'], 400);
            $st = $pdo->prepare('SELECT * FROM servicio_asignaciones WHERE folio = ?'); $st->execute([$folio]);
            $a = $st->fetch() ?: ['chofer_id' => null, 'unidad_id' => null, 'aviso_cliente' => null, 'aviso_chofer' => null];
            foreach (['chofer_id', 'unidad_id'] as $k) {
                if (!array_key_exists($k, $in)) continue;
                $nuevo = $in[$k] === '' || $in[$k] === null ? null : (int)$in[$k];
                // Si cambia el chofer o la unidad, los avisos ya enviados dejan de valer.
                if ($nuevo !== ($a[$k] === null ? null : (int)$a[$k])) { $a['aviso_cliente'] = null; if ($k === 'chofer_id') $a['aviso_chofer'] = null; }
                $a[$k] = $nuevo;
            }
            foreach (['cliente', 'chofer'] as $t) if (!empty($in['aviso_' . $t])) $a['aviso_' . $t] = $ahora;
            $pdo->prepare('DELETE FROM servicio_asignaciones WHERE folio = ?')->execute([$folio]);
            $pdo->prepare('INSERT INTO servicio_asignaciones (folio, chofer_id, unidad_id, aviso_cliente, aviso_chofer, actualizada) VALUES (?, ?, ?, ?, ?, ?)')
                ->execute([$folio, $a['chofer_id'], $a['unidad_id'], $a['aviso_cliente'], $a['aviso_chofer'], $ahora]);
            out(['ok' => true, 'asignacion' => ['folio' => $folio, 'chofer_id' => $a['chofer_id'], 'unidad_id' => $a['unidad_id'], 'aviso_cliente' => $a['aviso_cliente'], 'aviso_chofer' => $a['aviso_chofer']]]);
        }

        case 'solicitud_actualizar': {
            $id = (int)($in['id'] ?? 0);
            $sets = []; $vals = [];
            if (array_key_exists('estatus', $in)) {
                if (!in_array($in['estatus'], ESTATUS_SOL, true)) out(['ok' => false, 'error' => 'datos'], 400);
                $sets[] = 'estatus = ?'; $vals[] = $in['estatus'];
            }
            if (array_key_exists('notas', $in)) { $sets[] = 'notas = ?'; $vals[] = mb_substr((string)$in['notas'], 0, 5000); }
            if (array_key_exists('proximo_contacto', $in)) {
                $f = (string)$in['proximo_contacto'];
                if ($f !== '' && !preg_match('/^\d{4}-\d{2}-\d{2}$/', $f)) out(['ok' => false, 'error' => 'datos'], 400);
                $sets[] = 'proximo_contacto = ?'; $vals[] = $f === '' ? null : $f;
            }
            if (!$id || !$sets) out(['ok' => false, 'error' => 'datos'], 400);
            $vals[] = $id;
            $pdo->prepare('UPDATE solicitudes SET ' . implode(', ', $sets) . ' WHERE id = ?')->execute($vals);
            out(['ok' => true]);
        }
    }
    out(['ok' => false, 'error' => 'accion'], 400);
} catch (Throwable $e) {
    error_log('panel/api.php: ' . $e->getMessage());
    out(['ok' => false, 'error' => 'servidor'], 500);
}
