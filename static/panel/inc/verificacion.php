<?php
/**
 * Verificación de condiciones físico-mecánicas (NOM-068-SCT-2-2014).
 *
 * Calendario por dígito de la placa (circular de la SCT):
 *   5 o 6 → enero a abril        7 u 8 → marzo a junio      3 o 4 → mayo a agosto
 *   1 o 2 → julio a octubre      9 o 0 → septiembre a diciembre
 *
 * Dígito a considerar (pasaje y turismo federal):
 *   - Placas de serie federal "658-AB-2": el tercer carácter numérico de izquierda a derecha (8).
 *   - Otras conformaciones ("02-AA-01", "02-AA-1A"): el último carácter numérico (1).
 * Vehículos nuevos: exentos 2 años contados desde el año-modelo (año-modelo 2025 → exento 2025 y 2026).
 */
declare(strict_types=1);

const VERIF_MESES = ['5' => [1, 4], '6' => [1, 4], '7' => [3, 6], '8' => [3, 6], '3' => [5, 8], '4' => [5, 8],
                     '1' => [7, 10], '2' => [7, 10], '9' => [9, 12], '0' => [9, 12]];
const MESES_ES = [1 => 'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** Dígito que define el periodo, o null si la placa no tiene números. */
function verif_digito(string $placas, ?string $manual = null): ?string
{
    if ($manual !== null && preg_match('/^\d$/', $manual)) return $manual;
    $p = preg_replace('/[^A-Z0-9]/', '', strtoupper($placas));
    preg_match_all('/\d/', $p, $m);
    $nums = $m[0];
    if (!$nums) return null;
    if (preg_match('/^\d{3}[A-Z]{2}\d$/', $p)) return $nums[2]; // serie federal 658-AB-2
    return $nums[count($nums) - 1];
}

/**
 * Estado de la verificación de una unidad en la fecha $hoy (Y-m-d).
 * $u: placas, anio_modelo, verif_aplica, verif_digito; $verificadas: [año => fecha].
 */
function verif_estado(array $u, array $verificadas, string $hoy): array
{
    if (empty($u['verif_aplica'])) return ['estado' => 'no_aplica', 'texto' => 'No aplica'];
    $d = verif_digito((string)$u['placas'], $u['verif_digito'] ?? null);
    if ($d === null) return ['estado' => 'sin_placas', 'texto' => 'Captura las placas para calcular el periodo'];
    [$m1, $m2] = VERIF_MESES[$d];
    $anio = (int)substr($hoy, 0, 4);
    $periodo = fn(int $a) => ['inicio' => sprintf('%04d-%02d-01', $a, $m1), 'fin' => date('Y-m-t', strtotime(sprintf('%04d-%02d-01', $a, $m2)))];
    $base = ['digito' => $d, 'meses' => MESES_ES[$m1] . ' a ' . MESES_ES[$m2], 'anio' => $anio] + $periodo($anio);
    $modelo = (int)($u['anio_modelo'] ?? 0);
    if ($modelo && $anio <= $modelo + 1) {
        $primer = $modelo + 2;
        return $base + ['estado' => 'exenta', 'texto' => "Exenta por ser nueva (año-modelo $modelo). Primera verificación: " . MESES_ES[$m1] . ' a ' . MESES_ES[$m2] . " de $primer", 'proximo' => $periodo($primer)['inicio']];
    }
    if (!empty($verificadas[$anio])) {
        return $base + ['estado' => 'verificada', 'texto' => "Verificada el " . date('d/m/Y', strtotime($verificadas[$anio])) . ". Próxima: " . $base['meses'] . ' de ' . ($anio + 1), 'proximo' => $periodo($anio + 1)['inicio']];
    }
    if ($hoy < $base['inicio']) {
        return $base + ['estado' => 'proxima', 'texto' => "Periodo $anio: " . $base['meses'] . ' (empieza el ' . date('d/m/Y', strtotime($base['inicio'])) . ')', 'proximo' => $base['inicio']];
    }
    $dias = (int)round((strtotime($base['fin']) - strtotime($hoy)) / 86400);
    if ($hoy <= $base['fin']) {
        return $base + ['estado' => 'en_periodo', 'dias' => $dias, 'texto' => "Pendiente: el periodo termina el " . date('d/m/Y', strtotime($base['fin'])) . " ($dias días)"];
    }
    return $base + ['estado' => 'vencida', 'dias' => $dias, 'texto' => "Vencida: el periodo terminó el " . date('d/m/Y', strtotime($base['fin']))];
}

/** Verificaciones registradas: [unidad_id => [año => fecha]]. */
function verif_registradas(PDO $pdo): array
{
    $out = [];
    foreach ($pdo->query('SELECT unidad_id, anio, fecha FROM unidad_verificaciones')->fetchAll() as $r) $out[(int)$r['unidad_id']][(int)$r['anio']] = $r['fecha'];
    return $out;
}
