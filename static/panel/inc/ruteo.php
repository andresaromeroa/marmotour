<?php
/**
 * Cálculo automático de rutas para el panel:
 *  - Google Routes API: kilómetros y tiempo con tráfico histórico para el día y hora de salida.
 *  - API de Ruteo de INEGI: casetas según el tipo de vehículo.
 *
 * Llaves en marmotour-config.php: 'google_maps_server_key' e 'inegi_token'.
 * Para pruebas locales se pueden cambiar las URLs con 'google_routes_url' e 'inegi_url'.
 */
declare(strict_types=1);

const ZONA = '-06:00'; // Ciudad de México, sin horario de verano desde 2022

/** POST con varias peticiones en paralelo. $reqs: [clave => [url, cuerpo, headers]]. Devuelve [clave => [código, cuerpo]]. */
function http_multi(array $reqs, int $timeout = 15): array
{
    $mh = curl_multi_init();
    $hs = [];
    foreach ($reqs as $k => [$url, $body, $headers]) {
        $h = curl_init($url);
        curl_setopt_array($h, [
            CURLOPT_POST => true, CURLOPT_POSTFIELDS => $body, CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_CONNECTTIMEOUT => 6,
            CURLOPT_ENCODING => '', // acepta y descomprime gzip/deflate (INEGI responde comprimido)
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
        $body = (string)curl_multi_getcontent($h);
        // Por si el servidor manda gzip sin avisarlo en las cabeceras.
        if (strncmp($body, "\x1f\x8b", 2) === 0) { $plano = @gzdecode($body); if ($plano !== false) $body = $plano; }
        $out[$k] = [(int)curl_getinfo($h, CURLINFO_HTTP_CODE), $body];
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

/** Cuerpo de una petición computeRoutes con paradas intermedias. $salida: 'YYYY-MM-DDTHH:MM' o null (sin tráfico). */
function google_cuerpo(array $puntos, ?string $salida): string
{
    $body = [
        'origin' => waypoint($puntos[0]),
        'destination' => waypoint($puntos[count($puntos) - 1]),
        'travelMode' => 'DRIVE',
        'languageCode' => 'es-MX',
        'regionCode' => 'MX',
        'units' => 'METRIC',
    ];
    if (count($puntos) > 2) $body['intermediates'] = array_map('waypoint', array_slice($puntos, 1, -1));
    if ($salida !== null) {
        $body['routingPreference'] = 'TRAFFIC_AWARE_OPTIMAL';
        $body['departureTime'] = $salida . ':00' . ZONA;
    } else {
        $body['routingPreference'] = 'TRAFFIC_UNAWARE';
    }
    return json_encode($body, JSON_UNESCAPED_UNICODE);
}

function google_req(array $cfg, array $puntos, ?string $salida): array
{
    return [
        $cfg['google_routes_url'] ?? 'https://routes.googleapis.com/directions/v2:computeRoutes',
        google_cuerpo($puntos, $salida),
        ['Content-Type: application/json', 'X-Goog-Api-Key: ' . ($cfg['google_maps_server_key'] ?? ''),
         'X-Goog-FieldMask: routes.distanceMeters,routes.duration,routes.staticDuration,routes.legs.distanceMeters,routes.legs.duration,routes.legs.staticDuration,routes.legs.startLocation,routes.legs.endLocation'],
    ];
}

/** Respuesta de Google → lista de tramos [km, horas, horas_sin_trafico, ini{lat,lng}, fin{lat,lng}] o error. */
function google_leer(array $res): array
{
    [$code, $body] = $res;
    $j = json_decode($body, true);
    if ($code !== 200 || empty($j['routes'][0]['legs'])) {
        $msg = $j['error']['message'] ?? ($code ? "HTTP $code" : 'sin conexión');
        error_log('ruteo Google: ' . $body);
        // Motivo concreto que Google manda en error.details[].reason, traducido a qué revisar en Google Cloud.
        $razon = '';
        foreach ($j['error']['details'] ?? [] as $d) if (!empty($d['reason'])) { $razon = $d['reason']; $meta = $d['metadata'] ?? []; break; }
        $guia = [
            'API_KEY_IP_ADDRESS_BLOCKED' => 'La llave del servidor está restringida a otra IP. La IP desde la que sale el hosting es: ' . ($meta['clientIp'] ?? $meta['client_ip'] ?? '(Google no la indicó)') . '.',
            'API_KEY_SERVICE_BLOCKED' => 'La llave del servidor no tiene permitida la Routes API (revisa sus "Restricciones de API").',
            'SERVICE_DISABLED' => 'La Routes API no está habilitada en el proyecto de esta llave.',
            'BILLING_DISABLED' => 'El proyecto no tiene la facturación activa.',
            'API_KEY_INVALID' => 'La llave del servidor no es válida (revisa que esté copiada completa).',
            'API_KEY_HTTP_REFERRER_BLOCKED' => 'Se está usando una llave restringida a sitios web; el servidor necesita la llave restringida por IP o sin restricción de aplicación.',
        ];
        if ($razon !== '') $msg .= ' — ' . ($guia[$razon] ?? $razon);
        // Datos técnicos de Google (servicio, proyecto, dominio) para diagnosticar; no incluyen la llave.
        $extra = array_filter(['domain' => $j['error']['details'][0]['domain'] ?? null] + ($meta ?? []), fn($v) => is_scalar($v) && $v !== '');
        if ($extra) $msg .= ' [' . implode(', ', array_map(fn($k, $v) => "$k: $v", array_keys($extra), $extra)) . ']';
        return ['error' => $code === 200 ? 'Google no encontró una ruta en auto entre esos puntos.' : 'Google Maps no respondió (' . $msg . ').'];
    }
    $seg = fn($d) => (float)rtrim((string)$d, 's');
    $tramos = [];
    foreach ($j['routes'][0]['legs'] as $l) {
        $tramos[] = [
            'km' => round(($l['distanceMeters'] ?? 0) / 1000, 1),
            'horas' => round($seg($l['duration'] ?? '0s') / 3600, 2),
            'horas_sin_trafico' => round($seg($l['staticDuration'] ?? ($l['duration'] ?? '0s')) / 3600, 2),
            'ini' => ['lat' => $l['startLocation']['latLng']['latitude'] ?? null, 'lng' => $l['startLocation']['latLng']['longitude'] ?? null],
            'fin' => ['lat' => $l['endLocation']['latLng']['latitude'] ?? null, 'lng' => $l['endLocation']['latLng']['longitude'] ?? null],
        ];
    }
    return ['tramos' => $tramos];
}

function inegi_req(array $cfg, string $fn, array $params): array
{
    $url = rtrim($cfg['inegi_url'] ?? 'https://gaia.inegi.org.mx/sakbe_v3.1', '/') . '/' . $fn;
    $params += ['type' => 'json', 'proj' => 'GRS80', 'key' => $cfg['inegi_token'] ?? ''];
    return [$url, http_build_query($params), ['Content-Type: application/x-www-form-urlencoded']];
}

/** Último problema con INEGI, para mostrarlo en el panel. */
$GLOBALS['inegi_error'] = '';

function inegi_data(array $res, string $paso = '')
{
    [$code, $body] = $res;
    $j = json_decode($body, true);
    if ($code !== 200 || !is_array($j) || (isset($j['response']['success']) && !$j['response']['success'])) {
        $detalle = $code === 0 ? 'sin respuesta del servidor de INEGI (tiempo agotado o conexión bloqueada)'
            : ($j['response']['message'] ?? ("HTTP $code" . ($j === null ? ': ' . mb_substr(trim(strip_tags($body)), 0, 120) : '')));
        $GLOBALS['inegi_error'] = trim("$paso: $detalle", ': ');
        error_log('ruteo INEGI ' . $paso . ': ' . $detalle . ' | ' . substr($body, 0, 300));
        return null;
    }
    $data = $j['data'] ?? null;
    // Algunas funciones responden con una lista de un solo elemento.
    if ($paso === 'buscalinea' && is_array($data) && array_is_list($data)) $data = $data[0] ?? null;
    if ($paso === 'buscalinea' && (!is_array($data) || !isset($data['id_routing_net']))) {
        $GLOBALS['inegi_error'] = 'buscalinea: no encontró una carretera cerca del punto' . ($data ? ' (respuesta: ' . mb_substr(json_encode($data, JSON_UNESCAPED_UNICODE), 0, 120) . ')' : '');
        return null;
    }
    return $data;
}

/**
 * Casetas por tramo con INEGI (ruta preferentemente de cuota).
 * $pares: [[ini{lat,lng}, fin{lat,lng}], ...]. Devuelve por tramo ['total' => float, 'casetas' => [[nombre, costo]], 'error' => ?string].
 */
function inegi_casetas(array $cfg, array $pares, int $vehiculo): array
{
    // 1) Tramo de carretera más cercano a cada punto. La escala define qué tan lejos busca INEGI:
    //    si un punto (hotel, zona arqueológica) no está sobre una carretera de su red, se reintenta más lejos.
    $puntos = [];
    foreach ($pares as $i => [$a, $b]) { $puntos["{$i}a"] = $a; $puntos["{$i}b"] = $b; }
    $lineas = [];
    foreach ([10000, 50000, 250000, 1000000] as $escala) {
        $reqs = [];
        foreach ($puntos as $k => $p) {
            if (!empty($lineas[$k])) continue;
            $reqs[$k] = inegi_req($cfg, 'buscalinea', ['x' => $p['lng'], 'y' => $p['lat'], 'escala' => $escala]);
        }
        if (!$reqs) break;
        foreach (http_multi($reqs) as $k => $res) $lineas[$k] = inegi_data($res, 'buscalinea');
    }

    // 2) Ruta de cuota y detalle con nombres de casetas.
    $reqs = [];
    foreach ($pares as $i => $_) {
        $la = $lineas[$i . 'a'] ?? null; $lb = $lineas[$i . 'b'] ?? null;
        if (!$la || !$lb || !isset($la['id_routing_net'], $lb['id_routing_net'])) continue;
        $p = ['id_i' => $la['id_routing_net'], 'source_i' => $la['source'], 'target_i' => $la['target'],
              'id_f' => $lb['id_routing_net'], 'source_f' => $lb['source'], 'target_f' => $lb['target'], 'v' => $vehiculo, 'e' => 0];
        $reqs["r$i"] = inegi_req($cfg, 'cuota', $p);
        $reqs["d$i"] = inegi_req($cfg, 'detalle_c', $p);
    }
    $res = $reqs ? http_multi($reqs) : [];

    $out = [];
    foreach ($pares as $i => $_) {
        $ruta = isset($res["r$i"]) ? inegi_data($res["r$i"], 'cuota') : null;
        if (!$ruta) { $out[$i] = ['total' => null, 'casetas' => [], 'error' => 'INEGI no pudo calcular las casetas de este tramo (' . ($GLOBALS['inegi_error'] ?: 'sin detalle') . ').']; continue; }
        $casetas = [];
        $det = isset($res["d$i"]) ? inegi_data($res["d$i"], 'detalle_c') : null;
        foreach ((is_array($det) ? $det : []) as $s) {
            $c = (float)($s['costo_caseta'] ?? 0);
            if ($c > 0) $casetas[] = ['nombre' => mb_substr(trim((string)($s['direccion'] ?? 'Caseta')), 0, 70), 'costo' => round($c, 2)];
        }
        $total = round((float)($ruta['costo_caseta'] ?? 0), 2);
        // Si el detalle no trae nombres, se guarda el total como una sola línea.
        if (!$casetas && $total > 0) $casetas[] = ['nombre' => 'Casetas del tramo (INEGI)', 'costo' => $total];
        $out[$i] = ['total' => $total, 'casetas' => $casetas, 'error' => null, 'km_inegi' => round((float)($ruta['long_km'] ?? 0), 1)];
    }
    return $out;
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
 * $in: puntos [{texto, lat?, lng?}] (origen, paradas, destino), fecha, hora, redondo, fecha_regreso, hora_regreso, base (texto), vehiculo (tipo INEGI).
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

    // Google en paralelo: ida, regreso (si hay hora) y los trayectos en vacío desde y hacia la base.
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

    $vacio = null;
    if (isset($g['vacio'])) {
        $v = google_leer($g['vacio']);
        if (isset($v['error'])) $avisos[] = 'No se pudieron calcular los km en vacío desde la base.';
        else {
            $t = $v['tramos'];
            $vacio = ['km' => round($t[0]['km'] + $t[count($t) - 1]['km'], 1), 'pares' => [[$t[0]['ini'], $t[0]['fin']], [$t[count($t) - 1]['ini'], $t[count($t) - 1]['fin']]]];
        }
    }

    // Casetas con INEGI: tramos de ida (+ vacío). El regreso usa las mismas casetas en sentido inverso.
    $tramos = $ida['tramos'];
    $pares = array_map(fn($t) => [$t['ini'], $t['fin']], $tramos);
    if ($vacio) { $pares[] = $vacio['pares'][0]; $pares[] = $vacio['pares'][1]; }
    $cas = [];
    if (!empty($cfg['inegi_token'])) {
        $cas = inegi_casetas($cfg, $pares, (int)($in['vehiculo'] ?? 1));
    } else {
        $avisos[] = 'Falta el token de INEGI: las casetas no se calcularon.';
    }
    $n = count($tramos);
    foreach ($tramos as $i => &$t) {
        $c = $cas[$i] ?? null;
        $t['casetas'] = $c['casetas'] ?? [];
        $t['casetas_total'] = $c['total'] ?? null;
        if ($c && $c['error']) $avisos[] = 'Tramo ' . ($i + 1) . ': ' . $c['error'];
        unset($t['ini'], $t['fin']);
    }
    unset($t);
    if ($reg) {
        // Google devuelve el regreso en orden inverso: el tramo 1 del regreso es el último de la ida.
        $r = array_reverse($reg['tramos']);
        foreach ($tramos as $i => &$t) { $t['km_reg'] = $r[$i]['km'] ?? $t['km']; $t['horas_reg'] = $r[$i]['horas'] ?? $t['horas']; }
        unset($t);
    }
    if ($vacio) {
        $cv = array_filter([$cas[$n]['total'] ?? null, $cas[$n + 1]['total'] ?? null], 'is_numeric');
        $vacio['casetas'] = $cv ? round(array_sum($cv), 2) : null;
        unset($vacio['pares']);
    }
    return [
        'ok' => true,
        'trafico' => $salida !== null,
        'trafico_reg' => $reg !== null,
        'tramos' => $tramos,
        'total_km' => round(array_sum(array_column($tramos, 'km')), 1),
        'total_horas' => round(array_sum(array_column($tramos, 'horas')), 2),
        'vacio' => $vacio,
        'casetas_fuente' => !empty($cfg['inegi_token']) ? 'INEGI' : null,
        'avisos' => array_values(array_unique($avisos)),
    ];
}
