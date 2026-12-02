<?php
/**
 * Cálculo automático de rutas para el panel con Google Routes API:
 * kilómetros, tiempo con tráfico histórico para el día y hora de salida, y casetas (tarifa de auto).
 *
 * Llave en marmotour-config.php: 'google_maps_server_key' (restringida a Routes API).
 * Para pruebas locales se puede cambiar la URL con 'google_routes_url'.
 */
declare(strict_types=1);

const ZONA = '-06:00'; // Ciudad de México, sin horario de verano desde 2022

/** POST con varias peticiones en paralelo. $reqs: [clave => [url, cuerpo, headers]]. Devuelve [clave => [código, cuerpo]]. */
function http_multi(array $reqs, int $timeout = 20): array
{
    $mh = curl_multi_init();
    $hs = [];
    foreach ($reqs as $k => [$url, $body, $headers]) {
        $h = curl_init($url);
        curl_setopt_array($h, [
            CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 6,
            CURLOPT_ENCODING => '', // acepta y descomprime gzip/deflate
        ]);
        curl_multi_add_handle($mh, $h);
        $hs[$k] = $h;
    }
    do {
        $st = curl_multi_exec($mh, $running);
        if ($running) curl_multi_select($mh, 1.0);
    } while ($running && $st === CURLM_OK);
    $out = [];
    foreach ($hs as $k => $h) {
        $out[$k] = [(int)curl_getinfo($h, CURLINFO_HTTP_CODE), (string)curl_multi_getcontent($h)];
        if ($out[$k][0] === 0) error_log('ruteo: sin respuesta de ' . curl_getinfo($h, CURLINFO_EFFECTIVE_URL) . ': ' . curl_error($h));
        curl_multi_remove_handle($mh, $h);
        curl_close($h);
    }
    curl_multi_close($mh);
    return $out;
}

/** Punto para Google: coordenadas si las hay; si no, la dirección escrita. */
function waypoint(array $p): array
{
    if (isset($p['lat'], $p['lng']) && is_numeric($p['lat']) && is_numeric($p['lng'])) {
        return ['location' => ['latLng' => ['latitude' => (float)$p['lat'], 'longitude' => (float)$p['lng']]]];
    }
    return ['address' => (string)$p['texto']];
}

/** Petición computeRoutes con paradas intermedias y casetas. $salida: 'YYYY-MM-DDTHH:MM' o null (sin tráfico). */
function google_req(array $cfg, array $puntos, ?string $salida): array
{
    $body = [
        'origin' => waypoint($puntos[0]),
        'destination' => waypoint($puntos[count($puntos) - 1]),
        'travelMode' => 'DRIVE',
        'languageCode' => 'es-MX',
        'regionCode' => 'MX',
        'units' => 'METRIC',
        // Casetas con tarifa de auto a gasolina (el cliente confirmó que sus unidades pagan esa tarifa).
        'extraComputations' => ['TOLLS'],
        'routeModifiers' => ['vehicleInfo' => ['emissionType' => 'GASOLINE']],
    ];
    if (count($puntos) > 2) $body['intermediates'] = array_map('waypoint', array_slice($puntos, 1, -1));
    if ($salida !== null) {
        $body['routingPreference'] = 'TRAFFIC_AWARE_OPTIMAL';
        $body['departureTime'] = $salida . ':00' . ZONA;
    } else {
        $body['routingPreference'] = 'TRAFFIC_UNAWARE';
    }
    return [
        $cfg['google_routes_url'] ?? 'https://routes.googleapis.com/directions/v2:computeRoutes',
        json_encode($body, JSON_UNESCAPED_UNICODE),
        ['Content-Type: application/json', 'X-Goog-Api-Key: ' . ($cfg['google_maps_server_key'] ?? ''),
         'X-Goog-FieldMask: routes.distanceMeters,routes.duration,routes.travelAdvisory.tollInfo,routes.legs.distanceMeters,routes.legs.duration,routes.legs.staticDuration,routes.legs.travelAdvisory.tollInfo'],
    ];
}

/** Precio de casetas de un tollInfo de Google en MXN; null si Google sabe que hay casetas pero no su precio. */
function casetas_mxn(?array $toll): ?float
{
    if ($toll === null) return 0.0;                 // sin tollInfo: el tramo no pasa por casetas
    if (empty($toll['estimatedPrice'])) return null; // hay casetas, pero Google no tiene el precio
    $total = 0.0;
    foreach ($toll['estimatedPrice'] as $m) {
        if (($m['currencyCode'] ?? 'MXN') !== 'MXN') continue;
        $total += (float)($m['units'] ?? 0) + (float)($m['nanos'] ?? 0) / 1e9;
    }
    return round($total, 2);
}

/** Respuesta de Google → tramos [km, horas, horas_sin_trafico, casetas] o error con el motivo concreto. */
function google_leer(array $res): array
{
    [$code, $body] = $res;
    $j = json_decode($body, true);
    if ($code !== 200 || empty($j['routes'][0]['legs'])) {
        $msg = $j['error']['message'] ?? ($code ? "HTTP $code" : 'sin conexión');
        error_log('ruteo Google: ' . $body);
        $razon = ''; $meta = [];
        foreach ($j['error']['details'] ?? [] as $d) if (!empty($d['reason'])) { $razon = $d['reason']; $meta = $d['metadata'] ?? []; break; }
        $guia = [
            'API_KEY_IP_ADDRESS_BLOCKED' => 'La llave del servidor está restringida a otra IP. La IP desde la que sale el hosting es: ' . ($meta['clientIp'] ?? $meta['client_ip'] ?? '(Google no la indicó)') . '.',
            'API_KEY_SERVICE_BLOCKED' => 'La llave del servidor no tiene permitida la Routes API (revisa sus "Restricciones de API").',
            'SERVICE_DISABLED' => 'La Routes API no está habilitada en el proyecto de esta llave.',
            'BILLING_DISABLED' => 'El proyecto no tiene la facturación activa.',
            'API_KEY_INVALID' => 'La llave del servidor no es válida (revisa que esté copiada completa).',
            'API_KEY_HTTP_REFERRER_BLOCKED' => 'Se está usando una llave restringida a sitios web; el servidor necesita una llave sin restricción de aplicación o restringida por IP.',
        ];
        if ($razon !== '') $msg .= ' — ' . ($guia[$razon] ?? $razon);
        return ['error' => $code === 200 ? 'Google no encontró una ruta en auto entre esos puntos.' : 'Google Maps no respondió (' . $msg . ').'];
    }
    $seg = fn($d) => (float)rtrim((string)$d, 's');
    $tramos = [];
    foreach ($j['routes'][0]['legs'] as $l) {
        $tramos[] = [
            'km' => round(($l['distanceMeters'] ?? 0) / 1000, 1),
            'horas' => round($seg($l['duration'] ?? '0s') / 3600, 2),
            'horas_sin_trafico' => round($seg($l['staticDuration'] ?? ($l['duration'] ?? '0s')) / 3600, 2),
            'casetas_total' => casetas_mxn($l['travelAdvisory']['tollInfo'] ?? null),
        ];
    }
    return ['tramos' => $tramos];
}

/** Fecha y hora válidas y en el futuro → 'YYYY-MM-DDTHH:MM'; si no, null (se calcula sin tráfico). */
function salida_valida(?string $fecha, ?string $hora): ?string
{
    if (!$fecha || !$hora || !preg_match('/^\d{4}-\d{2}-\d{2}$/', $fecha) || !preg_match('/^\d{2}:\d{2}$/', $hora)) return null;
    $t = strtotime("$fecha $hora");
    return $t && $t > time() + 300 ? "{$fecha}T{$hora}" : null;
}

/**
 * Cálculo completo de una cotización.
 * $in: puntos [{texto, lat?, lng?}] (origen, paradas, destino), fecha, hora, redondo, fecha_regreso, hora_regreso, base (texto).
 */
function calcular_ruta(array $cfg, array $in): array
{
    if (empty($cfg['google_maps_server_key'])) return ['ok' => false, 'error' => 'Falta la llave de Google Maps del servidor en el archivo de configuración.'];
    $puntos = array_values(array_filter($in['puntos'] ?? [], fn($p) => trim((string)($p['texto'] ?? '')) !== '' || isset($p['lat'])));
    if (count($puntos) < 2) return ['ok' => false, 'error' => 'Faltan origen y destino.'];
    if (count($puntos) > 12) return ['ok' => false, 'error' => 'Demasiadas paradas para el cálculo automático (máximo 10).'];
    $redondo = !empty($in['redondo']);
    $base = trim((string)($in['base'] ?? ''));
    $salida = salida_valida($in['fecha'] ?? null, $in['hora'] ?? null);
    $salidaReg = $redondo ? salida_valida($in['fecha_regreso'] ?? ($in['fecha'] ?? null), $in['hora_regreso'] ?? null) : null;
    $avisos = [];
    if ($salida === null) $avisos[] = 'Sin fecha y hora de salida futuras: los tiempos se calcularon sin tráfico.';

    // En paralelo: ida, regreso (si hay hora) y los trayectos en vacío desde y hacia la base.
    $reqs = ['ida' => google_req($cfg, $puntos, $salida)];
    if ($redondo && $salidaReg !== null) $reqs['reg'] = google_req($cfg, array_reverse($puntos), $salidaReg);
    if ($base !== '') {
        // En vacío: base → origen y, al terminar, origen (viaje redondo) o destino → base. Son el primer y el último tramo.
        $pv = $redondo ? [['texto' => $base], $puntos[0], ['texto' => $base]] : [['texto' => $base], $puntos[0], $puntos[count($puntos) - 1], ['texto' => $base]];
        $reqs['vacio'] = google_req($cfg, $pv, null);
    }
    $g = http_multi($reqs);
    $ida = google_leer($g['ida']);
    if (isset($ida['error'])) return ['ok' => false, 'error' => $ida['error']];
    $reg = isset($g['reg']) ? google_leer($g['reg']) : null;
    if ($reg && isset($reg['error'])) { $avisos[] = 'No se pudo calcular el regreso con tráfico; se usó la ida.'; $reg = null; }
    if ($redondo && !$reg && $salidaReg === null) $avisos[] = 'Sin hora de regreso: el regreso se tomó igual a la ida.';

    $tramos = $ida['tramos'];
    foreach ($tramos as $i => &$t) {
        $t['casetas'] = $t['casetas_total'] ? [['nombre' => 'Casetas del tramo (Google Maps)', 'costo' => $t['casetas_total']]] : [];
        if ($t['casetas_total'] === null) $avisos[] = 'Tramo ' . ($i + 1) . ': pasa por casetas, pero Google no tiene su precio. Captúralas a mano.';
    }
    unset($t);
    if ($reg) {
        // Google devuelve el regreso en orden inverso: el tramo 1 del regreso es el último de la ida.
        $r = array_reverse($reg['tramos']);
        foreach ($tramos as $i => &$t) {
            $x = $r[$i] ?? null;
            $t['km_reg'] = $x['km'] ?? $t['km'];
            $t['horas_reg'] = $x['horas'] ?? $t['horas'];
            $cr = $x['casetas_total'] ?? $t['casetas_total'];
            $t['casetas_reg'] = $cr ? [['nombre' => 'Casetas del tramo (Google Maps)', 'costo' => $cr]] : [];
        }
        unset($t);
    }

    $vacio = null;
    if (isset($g['vacio'])) {
        $v = google_leer($g['vacio']);
        if (isset($v['error'])) $avisos[] = 'No se pudieron calcular los km en vacío desde la base.';
        else {
            $a = $v['tramos'][0]; $z = $v['tramos'][count($v['tramos']) - 1];
            $vacio = ['km' => round($a['km'] + $z['km'], 1), 'casetas' => round((float)$a['casetas_total'] + (float)$z['casetas_total'], 2)];
        }
    }
    return [
        'ok' => true,
        'trafico' => $salida !== null,
        'trafico_reg' => $reg !== null,
        'tramos' => $tramos,
        'total_km' => round(array_sum(array_column($tramos, 'km')), 1),
        'total_horas' => round(array_sum(array_column($tramos, 'horas')), 2),
        'vacio' => $vacio,
        'casetas_fuente' => 'Google',
        'avisos' => array_values(array_unique($avisos)),
    ];
}
