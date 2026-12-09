<?php
declare(strict_types=1);
require __DIR__ . '/inc/lib.php';
panel_headers();
$u = usuario();
if (!$u) { header('Location: login.php', true, 303); exit; }
$v = (string)@filemtime(__DIR__ . '/app.js');
?><!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Panel · Marmotour</title>
<link rel="icon" type="image/png" href="../favicon-32.png">
<script>try { document.documentElement.dataset.tema = localStorage.getItem("mt_tema") || "claro"; } catch (e) { document.documentElement.dataset.tema = "claro"; }</script>
<link rel="stylesheet" href="app.css?v=<?= e($v) ?>">
<script src="vendor/jspdf.umd.min.js" defer></script>
<script src="app.js?v=<?= e($v) ?>" defer></script>
</head>
<body>
<header class="top">
  <div class="brand"><h1>MARMOTOUR</h1><span>Panel interno</span><?php if (entorno() === 'staging'): ?><span class="env">Vista previa</span><?php endif; ?></div>
  <nav class="tabs" aria-label="Secciones">
    <a href="#solicitudes" data-view="solicitudes">Solicitudes<span class="badge" id="badge-nuevas" hidden></span></a>
    <a href="#cotizar" data-view="cotizar">Cotizar</a>
    <a href="#rutas" data-view="rutas">Rutas guardadas</a>
    <a href="#historial" data-view="historial">Historial</a>
    <a href="#choferes" data-view="choferes">Choferes<span class="badge" id="badge-servicios" hidden></span></a>
    <a href="#parametros" data-view="parametros">Parámetros</a>
  </nav>
  <div class="who"><button type="button" class="small ghost tema-btn" id="btn-tema" aria-pressed="false">Modo oscuro</button><span><?= e($u['nombre']) ?></span>
    <form method="post" action="salir.php"><input type="hidden" name="csrf" value="<?= e($_SESSION['csrf']) ?>"><button type="submit" class="small ghost">Salir</button></form>
  </div>
</header>
<div class="status" id="status"></div>

<main>
<!-- ============ SOLICITUDES ============ -->
<section class="view" id="v-solicitudes">
  <div class="stack">
    <div class="inline" style="justify-content:space-between">
      <div class="sol-filtros" id="sol-filtros" role="group" aria-label="Filtrar por estatus"></div>
      <div class="inline">
        <input id="sol-buscar" placeholder="Buscar nombre, teléfono o destino" style="width:240px" aria-label="Buscar solicitudes">
        <label class="check" for="sol-pruebas"><input type="checkbox" id="sol-pruebas"> Ver pruebas</label>
        <button type="button" class="small" id="sol-recargar">Actualizar</button>
      </div>
    </div>
    <p class="hint" id="sol-resumen"></p>
    <div class="sols" id="sols"></div>
    <p class="msg" id="sol-msg"></p>
  </div>
</section>

<!-- ============ COTIZAR ============ -->
<section class="view" id="v-cotizar">
 <div class="grid">
  <div class="stack">
   <p class="chip-ruta" id="sol-vinculo" hidden></p>
   <div class="card">
    <h2><small>1</small> Cliente y servicio</h2>
    <div class="row two">
      <label for="q-cliente">Cliente / empresa<input id="q-cliente" data-q="cliente" placeholder="Nombre o razón social"></label>
      <label for="q-contacto">Contacto<input id="q-contacto" data-q="contacto" placeholder="Persona que solicita"></label>
    </div>
    <div class="row">
      <label for="q-telefono">WhatsApp (10 dígitos)<input id="q-telefono" data-q="telefono" inputmode="tel" placeholder="55 1234 5678"></label>
      <label for="q-correo">Correo<input id="q-correo" data-q="correo" type="email" placeholder="cliente@empresa.com"></label>
      <label for="q-fecha">Fecha del servicio<input id="q-fecha" data-q="fecha" type="date"></label>
      <label for="q-pasajeros">Pasajeros<input id="q-pasajeros" data-q="pasajeros" type="number" min="1" step="1"></label>
    </div>
    <div class="row">
      <label for="q-categoria">Tipo de servicio<select id="q-categoria" data-q="categoria">
        <option>Traslado sencillo</option><option>Viaje redondo</option><option>Servicio aeroportuario</option><option>Viaje foráneo</option><option>Unidad a disposición</option><option>Ruta recurrente de personal</option>
      </select></label>
      <label for="q-tipoViaje">Recorrido<select id="q-tipoViaje" data-q="tipoViaje"><option value="sencillo">Sencillo (solo ida)</option><option value="redondo">Redondo (ida y vuelta)</option></select></label>
      <label for="q-servicios">No. de servicios<input id="q-servicios" data-q="servicios" type="number" min="1" step="1"></label>
    </div>
    <div class="row">
      <label for="q-horaSalida">Hora de salida<input id="q-horaSalida" data-q="horaSalida" type="time" step="900"></label>
      <label for="q-fechaRegreso" class="solo-redondo">Fecha de regreso<input id="q-fechaRegreso" data-q="fechaRegreso" type="date"></label>
      <label for="q-horaRegreso" class="solo-redondo">Hora de regreso<input id="q-horaRegreso" data-q="horaRegreso" type="time" step="900"></label>
    </div>
   </div>

   <div class="card">
    <h2><small>2</small> Ruta</h2>
    <div class="row two">
      <label for="ruta-cargar">Cargar ruta guardada<select id="ruta-cargar"><option value="">— Ruta nueva —</option></select></label>
      <label for="q-rutaNombre">Nombre de la ruta<input id="q-rutaNombre" data-q="rutaNombre" placeholder="Ej. CDMX – Querétaro"></label>
    </div>
    <div class="stack" style="gap:6px">
      <label for="q-mapsLink">Enlace de Google Maps (opcional)
        <span class="inline" style="flex-wrap:nowrap"><input id="q-mapsLink" data-q="mapsLink" inputmode="url" placeholder="Pega aquí el enlace de la ruta de Google Maps"><button type="button" id="maps-leer" style="flex:none">Leer ruta</button></span>
      </label>
      <p class="msg" id="maps-msg"></p>
    </div>
    <div class="row two">
      <label for="q-origen">Origen<input id="q-origen" data-q="origen" placeholder="Dirección, hotel o terminal"></label>
      <label for="q-destino">Destino<input id="q-destino" data-q="destino" placeholder="Dirección o ciudad"></label>
    </div>
    <div class="stack" style="gap:8px">
      <span class="hint">Paradas intermedias, en el orden del recorrido</span>
      <div class="stack" style="gap:8px" id="paradas-list"></div>
      <div class="inline"><button type="button" class="small" id="parada-add">+ Agregar parada</button><span class="msg err" id="paradas-aviso"></span></div>
    </div>

    <div class="auto">
      <div class="inline"><button type="button" class="primary" id="btn-auto">Calcular ruta con Google Maps</button><span class="hint">Km y tiempo con tráfico para la fecha y hora de salida, casetas (tarifa de auto) y km en vacío desde la base.</span></div>
      <p class="msg" id="auto-msg" role="status"></p>
    </div>
    <div class="steps">
      <div class="step">
        <b>RUTA COMPLETA · GOOGLE MAPS</b>
        <p class="hint">Abre la ruta completa, elige la opción por autopista y anota el total que marca Google Maps. Sirve para cuadrar la suma de los tramos.</p>
        <div class="inline">
          <a class="linkbtn primary" id="lnk-maps" target="_blank" rel="noopener">Abrir ruta completa</a>
          <a class="linkbtn" id="lnk-maps-base" target="_blank" rel="noopener">Ruta desde la base</a>
        </div>
        <div class="row">
          <label for="q-mapsKmIda">Km totales ida (Maps)<input class="from-maps" id="q-mapsKmIda" data-q="mapsKmIda" type="number" min="0" step="0.1"></label>
          <label for="q-mapsHorasIda">Horas totales ida (Maps)<input class="from-maps" id="q-mapsHorasIda" data-q="mapsHorasIda" type="number" min="0" step="0.25"></label>
          <label for="q-mapsKmReg" class="solo-redondo">Km totales regreso (Maps)<input class="from-maps" id="q-mapsKmReg" data-q="mapsKmReg" type="number" min="0" step="0.1" placeholder="Igual a la ida"></label>
        </div>
      </div>
      <div class="step">
        <b>RUTA COMPLETA · CAPUFE</b>
        <p class="hint" id="capufe-completa-hint">Traza la ruta completa y anota el total de casetas. Sirve para cuadrar contra la suma de los tramos.</p>
        <div class="inline">
          <a class="linkbtn primary" href="https://tarifascapufe.com.mx/traza-tu-ruta/" target="_blank" rel="noopener">Abrir Traza tu ruta</a>
          <button type="button" class="small" data-copy="origen">Copiar origen</button>
          <button type="button" class="small" data-copy="destino">Copiar destino</button>
        </div>
        <label for="q-capufeTotalIda">Total casetas ida, ruta completa (CAPUFE)<input id="q-capufeTotalIda" data-q="capufeTotalIda" type="number" min="0" step="1" placeholder="Opcional"></label>
        <p class="hint" id="clase-hint"></p>
      </div>
    </div>
    <div class="row">
      <label for="q-kmVacio">Km en vacío (base ↔ servicio)<input id="q-kmVacio" data-q="kmVacio" type="number" min="0" step="0.1"></label>
      <label for="q-casetasVacio">Casetas del tramo en vacío ($ total)<input id="q-casetasVacio" data-q="casetasVacio" type="number" min="0" step="1"></label>
    </div>
    <p class="hint">Km en vacío: lo que recorre la unidad sin pasajeros desde la base hasta el origen y de regreso. Usa "Ruta desde la base" y resta los km del servicio.</p>
   </div>

   <div class="card">
    <div class="inline" style="justify-content:space-between"><h2><small>3</small> Tramos, casetas y cuadre</h2><span class="pill" id="tramos-progreso"></span></div>
    <p class="hint">Un tramo por cada par de puntos. Consulta cada tramo en Google Maps y en CAPUFE, captura km, horas y casetas, y márcalo como revisado.</p>
    <div class="row two">
      <label class="check solo-redondo" for="q-simetrico" style="align-self:end"><input type="checkbox" id="q-simetrico"> Regreso por la misma ruta (simétrico)</label>
      <label for="q-kmBase">Km para cotizar<select id="q-kmBase" data-q="kmBase">
        <option value="mayor">El mayor entre tramos y Google Maps</option>
        <option value="tramos">Suma de tramos</option>
        <option value="maps">Total de Google Maps</option>
      </select></label>
    </div>
    <div class="stack" id="tramos-list"></div>
    <div class="cuadre">
      <h3 class="hint" style="margin:0 0 6px">Cuadre contra la ruta completa</h3>
      <div class="tablewrap"><table><thead><tr><th>Concepto</th><th class="n">Suma de tramos</th><th class="n">Ruta completa</th><th class="n">Diferencia</th><th>Estado</th></tr></thead><tbody id="cuadre-body"></tbody></table></div>
    </div>
    <div class="row">
      <label for="q-estacionamientos">Estacionamientos y accesos ($ total)<input id="q-estacionamientos" data-q="estacionamientos" type="number" min="0" step="1"></label>
      <label for="q-casetasFecha">Tarifas consultadas el<input id="q-casetasFecha" data-q="casetasFecha" type="date"></label>
    </div>
   </div>

   <div class="card">
    <h2><small>4</small> Unidad y operación</h2>
    <div class="row">
      <label for="q-vehiculo">Vehículo<select id="q-vehiculo" data-q="vehiculo"></select></label>
      <label for="q-unidades">Unidades<input id="q-unidades" data-q="unidades" type="number" min="1" step="1"></label>
      <label for="q-diasChofer">Días de chófer<input id="q-diasChofer" data-q="diasChofer" type="number" min="0" step="0.5"></label>
      <label for="q-diasViaticos">Días con viáticos<input id="q-diasViaticos" data-q="diasViaticos" type="number" min="0" step="0.5"></label>
      <label for="q-horasEspera">Horas de espera<input id="q-horasEspera" data-q="horasEspera" type="number" min="0" step="0.5"></label>
    </div>
    <p class="hint" id="cap-warn"></p>
    <p class="hint" id="dias-hint"></p>
    <h3 class="hint" style="margin-top:4px">Extras (se cobran a precio de catálogo, sin margen adicional)</h3>
    <div class="tablewrap"><table><thead><tr><th>Servicio</th><th>Unidad</th><th class="n">Precio</th><th class="n" style="width:90px">Cant.</th></tr></thead><tbody id="extras-body"></tbody></table></div>
    <label for="q-notas">Notas para el cliente<textarea id="q-notas" data-q="notas" placeholder="Itinerario, horarios, condiciones especiales…"></textarea></label>
   </div>
  </div>

  <!-- Resumen -->
  <aside class="sum">
   <div class="card">
    <div class="inline" style="justify-content:space-between"><h2>Cotización</h2><span class="hint num" id="sum-folio">Folio al guardar</span></div>
    <div class="pkgs" id="pkgs"></div>
    <div class="total"><span class="sub">Total con IVA</span><span class="big" id="sum-total">$0.00</span><span class="sub" id="sum-sub"></span></div>
    <div class="lights" id="lights"><span class="dot"></span><span id="lights-txt"></span></div>
    <div class="chip-ruta" id="chip-ruta"></div>
    <label for="q-precioOfertado">Precio a ofertar sin IVA (opcional, reemplaza al del paquete)<input id="q-precioOfertado" data-q="precioOfertado" type="number" min="0" step="10" placeholder="Dejar vacío para usar el paquete"></label>
    <div id="auth-box" style="display:none" class="stack">
      <label for="q-autorizacion">Debajo del margen mínimo. Motivo de la autorización<input id="q-autorizacion" data-q="autorizacion" placeholder="Quién autoriza y por qué"></label>
    </div>
    <dl class="break" id="breakdown"></dl>
    <div class="actions">
      <button type="button" class="primary wide" id="btn-guardar">Guardar cotización</button>
      <button type="button" id="btn-pdf">Descargar PDF</button>
      <button type="button" id="btn-copiar">Copiar mensaje</button>
      <a class="linkbtn wide" id="lnk-wa" target="_blank" rel="noopener">Enviar por WhatsApp</a>
      <button type="button" class="ghost" id="btn-ruta">Guardar ruta</button>
      <button type="button" class="ghost" id="btn-nueva">Nueva cotización</button>
    </div>
    <p class="msg" id="sum-msg"></p>
   </div>
  </aside>
 </div>
</section>

<!-- ============ RUTAS ============ -->
<section class="view" id="v-rutas">
  <div class="card">
    <h2>Rutas guardadas</h2>
    <p class="hint">Rutas frecuentes con km de Google Maps y casetas de CAPUFE. Revisa las tarifas de casetas antes de reutilizar una ruta con más de 60 días.</p>
    <div class="tablewrap"><table><thead><tr><th>Ruta</th><th class="n">Km/trayecto</th><th class="n">Horas</th><th class="n">Casetas/trayecto</th><th>Tarifas al</th><th></th></tr></thead><tbody id="rutas-body"></tbody></table></div>
  </div>
</section>

<!-- ============ HISTORIAL ============ -->
<section class="view" id="v-historial">
  <div class="stack">
    <div class="kpis" id="kpis"></div>
    <div class="card">
      <div class="inline" style="justify-content:space-between"><h2>Historial de cotizaciones</h2>
        <div class="inline"><input id="hist-buscar" placeholder="Buscar cliente o ruta" style="width:220px" aria-label="Buscar cotizaciones"><button type="button" id="btn-csv">Exportar CSV</button></div></div>
      <div class="tablewrap"><table><thead><tr><th>Folio</th><th>Fecha</th><th>Cliente</th><th>Ruta</th><th>Paquete</th><th class="n">Total</th><th class="n">Margen</th><th>Estatus</th><th></th></tr></thead><tbody id="hist-body"></tbody></table></div>
      <p class="msg" id="hist-msg"></p>
    </div>
  </div>
</section>

<!-- ============ CHOFERES ============ -->
<section class="view" id="v-choferes">
  <div class="stack">
    <div class="card">
      <h2>Próximos servicios</h2>
      <p class="hint">Cotizaciones aceptadas de hoy en adelante. Asigna chofer y unidad; un día antes, avisa al cliente quién lo recogerá y manda al chofer los datos del servicio.</p>
      <div class="servs" id="servs"></div>
    </div>
    <div class="card">
      <h2>Choferes</h2>
      <div class="tablewrap"><table><thead><tr><th>Nombre</th><th>WhatsApp</th><th>Licencia vence</th><th>Notas</th><th>Activo</th><th></th></tr></thead><tbody id="chof-body"></tbody></table></div>
      <p class="msg" id="chof-msg"></p>
    </div>
    <div class="card">
      <h2>Unidades</h2>
      <p class="hint">Incluye las de transportistas aliados (desmarca "Propia"). El cliente recibe modelo, color y placas.</p>
      <div class="tablewrap"><table><thead><tr><th>Modelo</th><th>Placas</th><th>Color</th><th class="n">Pasajeros</th><th class="n">Año modelo</th><th>Propia</th><th>Verifica SCT</th><th>Notas</th><th>Activa</th><th></th></tr></thead><tbody id="unid-body"></tbody></table></div>
      <p class="msg" id="unid-msg"></p>
    </div>
    <div class="card">
      <h2>Verificación físico-mecánica</h2>
      <p class="hint">Periodo según el dígito de la placa (circular de la SCT, NOM-068-SCT-2-2014): 5 y 6 enero–abril · 7 y 8 marzo–junio · 3 y 4 mayo–agosto · 1 y 2 julio–octubre · 9 y 0 septiembre–diciembre. Las unidades nuevas quedan exentas 2 años desde su año-modelo. Se avisa por correo al empezar el periodo y cada semana hasta que la marques como verificada.</p>
      <div class="servs" id="verifs"></div>
      <p class="msg" id="verif-msg"></p>
    </div>
  </div>
</section>

<!-- ============ PARÁMETROS ============ -->
<section class="view" id="v-parametros">
  <div class="stack">
    <p class="hint" id="param-lock"></p>
    <div class="card">
      <h2>Costos y política comercial</h2>
      <div class="row" id="param-fields"></div>
    </div>
    <div class="card">
      <h2>Paquetes</h2>
      <p class="hint">Margen sobre costo total. El margen objetivo y el mínimo definen el semáforo.</p>
      <div class="tablewrap"><table><thead><tr><th>Paquete</th><th class="n" style="width:130px">Margen (%)</th><th>Qué incluye (aparece en el PDF)</th></tr></thead><tbody id="pkg-body"></tbody></table></div>
    </div>
    <div class="card">
      <h2>Vehículos</h2>
      <div class="tablewrap"><table><thead><tr><th>Tipo</th><th class="n">Pax</th><th class="n">Km/L</th><th class="n">Mant. $/km</th><th class="n">Deprec. $/km</th><th>Clase en CAPUFE</th><th></th></tr></thead><tbody id="veh-body"></tbody></table></div>
      <div><button type="button" class="small" id="veh-add">+ Agregar vehículo</button></div>
    </div>
    <div class="card">
      <h2>Catálogo de extras</h2>
      <div class="tablewrap"><table><thead><tr><th>Servicio</th><th>Unidad</th><th class="n">Precio ($)</th><th></th></tr></thead><tbody id="ext-body"></tbody></table></div>
      <div><button type="button" class="small" id="ext-add">+ Agregar extra</button></div>
    </div>
    <div class="card">
      <h2>Datos de la empresa (para el PDF)</h2>
      <div class="row two" id="emp-fields"></div>
    </div>
    <div class="inline"><button type="button" class="primary" id="btn-param-save">Guardar parámetros</button><span class="msg" id="param-msg"></span></div>
  </div>
</section>
</main>

<div class="mobilebar"><span class="money" id="mb-total">$0.00</span><button type="button" class="primary" id="mb-guardar">Guardar</button></div>
</body>
</html>
