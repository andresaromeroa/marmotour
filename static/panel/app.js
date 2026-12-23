"use strict";
// Panel interno de Marmotour: bandeja de solicitudes del sitio + cotizador de rutas.
// El motor de cálculo es el mismo del cotizador original (hoja "Cotizador Rápido" del Excel).

// ================= Motor de cálculo =================
function calcular(q, cfg) {
  const n = (v) => { const x = parseFloat(v); return isFinite(x) ? x : 0; };
  const p = cfg.parametros;
  const veh = (cfg.vehiculos || []).find((v) => v.nombre === q.vehiculo) || { rendimiento: 0, mantenimiento: 0, depreciacion: 0, capacidad: 0 };
  const factor = q.tipoViaje === "redondo" ? 2 : 1;
  const servicios = Math.max(1, n(q.servicios));
  const unidades = Math.max(1, n(q.unidades));
  // Ida y regreso pueden diferir (ruta asimétrica). Sin datos de regreso, se asume igual a la ida.
  const kmIda = q.kmIda !== undefined ? n(q.kmIda) : n(q.kmTrayecto);
  const kmReg = q.kmRegreso !== undefined && q.kmRegreso !== "" ? n(q.kmRegreso) : kmIda;
  const kmTrayecto = kmIda;
  const kmViaje = kmIda + (factor === 2 ? kmReg : 0);
  const kmServicio = kmViaje * servicios;
  const kmVacio = n(q.kmVacio);
  const kmUnidad = kmServicio + kmVacio;          // km que recorre cada unidad
  const kmTotal = kmUnidad * unidades;            // km de toda la flota asignada
  const casetasTrayecto = q.casetasIda !== undefined ? n(q.casetasIda) : (q.casetas || []).reduce((s, c) => s + n(c.costo), 0);
  const casetasReg = q.casetasRegreso !== undefined && q.casetasRegreso !== "" ? n(q.casetasRegreso) : casetasTrayecto;
  const casetasViaje = casetasTrayecto + (factor === 2 ? casetasReg : 0);
  const casetasVacio = n(q.casetasVacio);
  const costos = {
    combustible: veh.rendimiento > 0 ? (kmTotal / n(veh.rendimiento)) * n(p.combustible) : 0,
    casetas: (casetasViaje * servicios + casetasVacio) * unidades,
    estacionamientos: n(q.estacionamientos),
    chofer: n(p.chofer) * n(q.diasChofer) * unidades,
    viaticos: n(p.viaticos) * n(q.diasViaticos) * unidades,
    mantenimiento: kmTotal * n(veh.mantenimiento),
    depreciacion: kmTotal * n(veh.depreciacion),
    seguro: n(p.seguro) * n(q.diasChofer) * unidades,
    espera: n(p.espera) * n(q.horasEspera) * unidades,
  };
  const costoDirecto = Object.values(costos).reduce((a, b) => a + b, 0);
  const admin = costoDirecto * n(p.admin);
  const costoTotal = costoDirecto + admin;
  const extras = (q.extras || []).reduce((s, e) => s + n(e.precio) * n(e.cantidad), 0);
  const iva = n(p.iva);
  const paquetes = {};
  for (const k of ["esencial", "ejecutivo", "premium"]) {
    const m = n((cfg.paquetes[k] || {}).margen);
    const utilidad = costoTotal * m;
    const subtotal = costoTotal + utilidad + extras;
    paquetes[k] = { margen: m, utilidad, subtotal, iva: subtotal * iva, total: subtotal * (1 + iva) };
  }
  const elegido = paquetes[q.paquete] || paquetes.esencial;
  const override = n(q.precioOfertado);
  const subtotal = override > 0 ? override : elegido.subtotal;
  const utilidad = subtotal - extras - costoTotal;
  const margenReal = costoTotal > 0 ? utilidad / costoTotal : 0; // fórmula K: sobre costo total
  const semaforo = margenReal >= n(p.margenObjetivo) - 1e-9 ? "verde" : margenReal >= n(p.margenMinimo) - 1e-9 ? "amarillo" : "rojo";
  const total = subtotal * (1 + iva);
  // Términos: 50% de anticipo; 25% si el precio total (con IVA) supera el umbral ($50,000).
  const anticipoPct = n(p.umbralAnticipo) > 0 && total > n(p.umbralAnticipo) ? n(p.anticipoGrande) : n(p.anticipo);
  return {
    veh, factor, servicios, unidades, kmIda, kmReg, kmTrayecto, kmViaje, casetasReg, casetasViaje, kmServicio, kmVacio, kmUnidad, kmTotal, casetasTrayecto,
    costos, costoDirecto, admin, costoTotal, extras, paquetes,
    subtotal, utilidad, margenReal, semaforo, iva: subtotal * iva, total,
    anticipoPct, anticipo: total * anticipoPct,
    porPasajero: n(q.pasajeros) > 0 ? total / n(q.pasajeros) : 0,
    porKm: kmTotal > 0 ? subtotal / kmTotal : 0,
    costoKm: kmTotal > 0 ? costoDirecto / kmTotal : 0,
  };
}

// Tramos: un tramo por cada par de puntos consecutivos (origen → paradas → destino).
// El regreso es simétrico (mismos km y casetas en sentido inverso) salvo que se capture distinto.
function puntosRuta(q) {
  const par = (q.paradas || []).map((x) => String(x || "").trim()).filter(Boolean);
  return [String(q.origen || "").trim(), ...par, String(q.destino || "").trim()];
}
function tramoVacio(de, a) {
  return { de, a, km: "", horas: "", casetas: [], kmR: "", horasR: "", casetasR: [], ok: false, okR: false };
}
function sincronizarTramos(q) {
  const pts = puntosRuta(q);
  const prev = Array.isArray(q.tramos) ? q.tramos : [];
  const key = (t) => (t.de + "→" + t.a).toLowerCase();
  const usados = new Set();
  const nuevos = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const de = pts[i], a = pts[i + 1];
    let j = prev.findIndex((t, k) => !usados.has(k) && key(t) === (de + "→" + a).toLowerCase());
    if (j < 0 && prev.length === pts.length - 1 && !usados.has(i)) j = i; // mismo número de tramos: se edita en su lugar
    if (j >= 0) { usados.add(j); nuevos.push(Object.assign({}, prev[j], { de, a })); }
    else nuevos.push(tramoVacio(de, a));
  }
  q.tramos = nuevos;
  return nuevos;
}
function derivarRuta(q) {
  const n = (v) => { const x = parseFloat(v); return isFinite(x) ? x : 0; };
  const vacio = (v) => v === undefined || v === null || String(v).trim() === "";
  const suma = (arr) => (arr || []).reduce((s, c) => s + n(c.costo), 0);
  const capturadas = (arr) => (arr || []).some((c) => !vacio(c.costo));
  const redondo = q.tipoViaje === "redondo";
  const sim = q.simetrico !== false;
  const tramos = q.tramos || [];
  let kmIda = 0, kmReg = 0, hIda = 0, hReg = 0, cIda = 0, cReg = 0, ok = 0, total = 0, sinKm = 0;
  const detalle = tramos.map((t) => {
    const ida = { km: n(t.km), horas: n(t.horas), casetas: suma(t.casetas) };
    const reg = {
      km: sim || vacio(t.kmR) ? ida.km : n(t.kmR),
      horas: sim || vacio(t.horasR) ? ida.horas : n(t.horasR),
      casetas: sim || !capturadas(t.casetasR) ? ida.casetas : suma(t.casetasR),
    };
    reg.igual = reg.km === ida.km && reg.casetas === ida.casetas;
    kmIda += ida.km; hIda += ida.horas; cIda += ida.casetas;
    kmReg += reg.km; hReg += reg.horas; cReg += reg.casetas;
    if (vacio(t.km)) sinKm++;
    total += 1; ok += t.ok ? 1 : 0;
    if (redondo && !sim) { total += 1; ok += t.okR ? 1 : 0; }
    return { ida, reg };
  });
  const cuadre = (suma, ref) => {
    if (!(ref > 0)) return { ref: 0, dif: 0, pct: 0, estado: "sin-dato" };
    const dif = suma - ref, pct = dif / ref;
    return { ref, dif, pct, estado: Math.abs(pct) <= 0.02 ? "cuadra" : Math.abs(pct) <= 0.05 ? "revisar" : "no-cuadra" };
  };
  const mapsIda = n(q.mapsKmIda);
  const mapsReg = vacio(q.mapsKmReg) ? mapsIda : n(q.mapsKmReg);
  const cuadreIda = cuadre(kmIda, mapsIda);
  const cuadreReg = cuadre(kmReg, mapsReg);
  const cuadreHoras = cuadre(hIda, n(q.mapsHorasIda));
  const capIda = n(q.capufeTotalIda);
  const cuadreCasetas = capIda > 0 ? { ref: capIda, dif: cIda - capIda, estado: Math.abs(cIda - capIda) <= 1 ? "cuadra" : "revisar" } : { ref: 0, dif: 0, estado: "sin-dato" };
  const elegir = (sumaTramos, maps) => {
    const modo = q.kmBase || "mayor";
    if (modo === "tramos" || !(maps > 0)) return sumaTramos;
    if (modo === "maps") return maps;
    return Math.max(sumaTramos, maps);
  };
  const kmIdaCotizar = elegir(kmIda, mapsIda);
  const kmRegCotizar = elegir(kmReg, mapsReg);
  const manejo = (hIda + (redondo ? hReg : 0)) * Math.max(1, n(q.servicios));
  return {
    detalle, sumas: { kmIda, kmReg, hIda, hReg, cIda, cReg },
    cuadreIda, cuadreReg, cuadreHoras, cuadreCasetas,
    verificados: ok, porVerificar: total, sinKm,
    manejo,
    // valores que usa el motor de cálculo
    kmIda: kmIdaCotizar, kmRegreso: kmRegCotizar, casetasIda: cIda, casetasRegreso: cReg,
  };
}

// ================= Valores por defecto (tomados del Excel MARMOTOUR_Cotizador.xlsx) =================
const CONDICIONES_ANT = "Anticipo del 50% para confirmar la reserva (25% en servicios de más de $50,000). El saldo se paga por transferencia cuando el operador se presenta en el punto de partida. Cancelación con más de 72 horas de anticipación: se reembolsa todo el anticipo. Dentro de las 72 horas previas al servicio: se conserva el 25% del precio total como única penalización.";
const CONDICIONES = "Anticipo del 50% para confirmar la reserva (25% en servicios de más de $50,000). El saldo se paga cuando el operador se presenta en el punto de partida, por transferencia, en efectivo o con tarjeta vía PayPal. Si requiere factura, solicítela al reservar para recibir los datos de pago correspondientes. Cancelación con más de 72 horas de anticipación: se reembolsa todo el anticipo. Dentro de las 72 horas previas al servicio: se conserva el 25% del precio total como única penalización.";
const DEFAULTS = {
  parametros: { combustible: 24.5, chofer: 1700, viaticos: 625, seguro: 180, espera: 120, admin: 0, margenObjetivo: 0.15, margenMinimo: 0.10, iva: 0.16, anticipo: 0.50, anticipoGrande: 0.25, umbralAnticipo: 50000, vigencia: 3, jornada: 10 },
  paquetes: {
    esencial: { margen: 0.15, incluye: "Unidad con operador, combustible, casetas y seguro de ocupante." },
    ejecutivo: { margen: 0.22, incluye: "Todo lo de Esencial, agua embotellada y monitoreo del servicio." },
    premium: { margen: 0.30, incluye: "Todo lo de Ejecutivo, atención preferente y flexibilidad de horario." }
  },
  vehiculos: [
    { nombre: "Toyota Hiace ejecutiva", capacidad: 11, rendimiento: 7, mantenimiento: 2.2, depreciacion: 3.8, clase: "Automóvil" },
    { nombre: "Van 11 pax", capacidad: 11, rendimiento: 7, mantenimiento: 2, depreciacion: 3.5, clase: "Automóvil" },
    { nombre: "Van 19 pax", capacidad: 19, rendimiento: 8, mantenimiento: 2.3, depreciacion: 4, clase: "Verificar" },
    { nombre: "Sprinter ejecutiva", capacidad: 16, rendimiento: 7.5, mantenimiento: 2.8, depreciacion: 5.5, clase: "Verificar" },
    { nombre: "Autobús 40 pax", capacidad: 40, rendimiento: 4, mantenimiento: 3.5, depreciacion: 7, clase: "Autobús 2 ejes" },
    { nombre: "Sedán ejecutivo", capacidad: 4, rendimiento: 12, mantenimiento: 1.5, depreciacion: 3, clase: "Automóvil" }
  ],
  extras: [
    { nombre: "Coordinador / anfitrión bilingüe", unidad: "por día", precio: 1200 },
    { nombre: "Seguro de viajero adicional", unidad: "por día / unidad", precio: 180 },
    { nombre: "Monitoreo y recepción de vuelos", unidad: "incluido", precio: 0 },
    { nombre: "Operador profesional adicional", unidad: "por día", precio: 900 },
    { nombre: "Acceso adicional al aeropuerto", unidad: "por acceso", precio: 600 },
    { nombre: "Cambio de itinerario fuera de lo razonable", unidad: "por evento", precio: 500 }
  ],
  empresa: { nombre: "MARMOTOUR", rfc: "MAR2504054ZA", direccion: "Insurgentes Sur 3493, Villa Olímpica, Alcaldía Tlalpan, 14020, CDMX", correo: "hola@marmotour.mx", whatsapp: "55 3418 3298", vendedor: "", base: "Insurgentes Sur 3493, Villa Olímpica, Tlalpan, 14020 Ciudad de México", condiciones: CONDICIONES }
};
const PKG_NAMES = { esencial: "Esencial", ejecutivo: "Ejecutivo", premium: "Premium" };
const CLASES = ["Automóvil", "Autobús 2 ejes", "Autobús 3 ejes", "Camión 2 ejes", "Verificar"];
const TIPOS_SOL = { aeropuerto: "Aeropuerto", empresa: "Empresa", tour: "Tour o paseo", evento: "Evento o grupo" };
const ESTATUS_SOL = { nueva: "Nueva", contactada: "Contactada", cotizada: "Cotizada", ganada: "Ganada", perdida: "Perdida", descartada: "Descartada" };
const ACTIVAS = ["nueva", "contactada", "cotizada"];

const clone = (o) => JSON.parse(JSON.stringify(o));
const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const fmt = (v) => "$" + (Number(v) || 0).toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmt0 = (v) => "$" + Math.round(Number(v) || 0).toLocaleString("es-MX");
const pct = (v) => ((Number(v) || 0) * 100).toFixed(1) + "%";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Primera fecha cotizable (temporal: el operador empieza el 5 de enero de 2027).
const FECHA_MINIMA = "2027-01-05";
const fechaMin = () => (FECHA_MINIMA > hoy() ? FECHA_MINIMA : hoy());
const hoy = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const slug = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || ("ruta-" + Date.now());

function mergeCfg(raw) {
  const c = clone(DEFAULTS);
  if (!raw) return c;
  Object.assign(c.parametros, raw.parametros || {});
  for (const k of Object.keys(c.paquetes)) Object.assign(c.paquetes[k], (raw.paquetes || {})[k] || {});
  if (Array.isArray(raw.vehiculos) && raw.vehiculos.length) c.vehiculos = raw.vehiculos;
  if (Array.isArray(raw.extras)) c.extras = raw.extras;
  Object.assign(c.empresa, raw.empresa || {});
  if (c.empresa.condiciones === CONDICIONES_ANT) c.empresa.condiciones = CONDICIONES;
  // Parámetros guardados antes de precisar que el seguro es de ocupante.
  if (c.paquetes.esencial.incluye === "Unidad con operador, combustible, casetas y seguro.") c.paquetes.esencial.incluye = DEFAULTS.paquetes.esencial.incluye;
  return c;
}

function nuevaQ() {
  return {
    cliente: "", contacto: "", telefono: "", correo: "", fecha: "", pasajeros: 11,
    categoria: "Traslado sencillo", tipoViaje: "sencillo", servicios: 1,
    rutaNombre: "", mapsLink: "", origen: "", destino: "", paradas: [],
    tramos: [], simetrico: true, kmBase: "mayor", mapsKmIda: "", mapsHorasIda: "", mapsKmReg: "", capufeTotalIda: "", kmVacio: "",
    casetasVacio: "", estacionamientos: "", casetasFecha: "",
    vehiculo: (state.cfg.vehiculos[0] || {}).nombre || "", unidades: 1, diasChofer: 1, diasViaticos: 0, horasEspera: 0,
    extras: [], notas: "", paquete: "esencial", precioOfertado: "", autorizacion: "", folio: "", solicitudId: "",
    horaSalida: "", fechaRegreso: "", horaRegreso: "", origenGeo: null, destinoGeo: null, auto: null
  };
}

const state = { cfg: clone(DEFAULTS), rutas: [], cots: [], sols: [], choferes: [], unidades: [], asig: {}, q: null, usuario: null, csrf: "", entorno: "produccion",
  solFiltro: "activas", verPruebas: false, canWrite: true, canAdmin: true, cargado: false };
state.q = nuevaQ();

// ================= Servidor =================
async function api(accion, body) {
  let r;
  try {
    r = await fetch("api.php?accion=" + encodeURIComponent(accion), body ? {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF": state.csrf }, body: JSON.stringify(body)
    } : { credentials: "same-origin" });
  } catch { throw { code: "red" }; }
  if (r.status === 401) { location.href = "login.php"; throw { code: "sesion" }; }
  let j = null;
  try { j = await r.json(); } catch { j = null; }
  if (!j || !j.ok) throw { code: (j && j.error) || "servidor" };
  return j;
}
function errorTexto(e) {
  const c = e && e.code;
  if (c === "red") return "Sin conexión con el servidor. Revisa tu internet e inténtalo de nuevo.";
  if (c === "csrf") return "La sesión cambió en otra pestaña. Recarga la página.";
  if (c === "datos") return "Faltan datos o hay un dato inválido.";
  return "No se pudo guardar. Inténtalo de nuevo; si sigue fallando, recarga la página.";
}
async function cargar(silencioso) {
  if (!silencioso) setStatus("Cargando…");
  try {
    const j = await api("cargar");
    state.usuario = j.usuario; state.csrf = j.csrf; state.entorno = j.entorno;
    if (!state.cargado) state.verPruebas = j.entorno === "staging";
    state.cfg = mergeCfg(j.config);
    state.rutas = (j.rutas || []).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), "es"));
    state.cots = j.cotizaciones || [];
    state.sols = j.solicitudes || [];
    state.choferes = j.choferes || []; state.unidades = j.unidades || []; state.asig = j.asignaciones || {};
    if (!state.cargado) { $("#sol-pruebas").checked = state.verPruebas; fillForm(); }
    state.cargado = true;
    renderParams(); renderRutas(); renderHist(); renderSols(); renderChoferes();
    setStatus("");
  } catch (e) {
    if (e.code !== "sesion") setStatus("No se pudo cargar la información. " + errorTexto(e));
  }
}

// ================= Estado de conexión =================
function setStatus(t) { const s = $("#status"); s.textContent = t || ""; s.classList.toggle("show", !!t); }

// ================= Navegación =================
const VISTAS = ["solicitudes", "cotizar", "rutas", "historial", "choferes", "parametros"];
function route() {
  const v = (location.hash || "#solicitudes").slice(1);
  const ok = VISTAS.includes(v) ? v : "solicitudes";
  $$(".view").forEach((el) => el.classList.toggle("on", el.id === "v-" + ok));
  $$("nav.tabs a").forEach((a) => { a.classList.toggle("on", a.dataset.view === ok); if (a.dataset.view === ok) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  document.body.classList.toggle("ver-cotizar", ok === "cotizar");
}
window.addEventListener("hashchange", () => { route(); window.scrollTo(0, 0); });

// ================= Formulario de cotización =================
function fillForm() {
  const q = state.q;
  $("#q-vehiculo").innerHTML = state.cfg.vehiculos.map((v) => `<option>${esc(v.nombre)}</option>`).join("");
  if (!state.cfg.vehiculos.some((v) => v.nombre === q.vehiculo) && state.cfg.vehiculos[0]) q.vehiculo = state.cfg.vehiculos[0].nombre;
  q.paradas = normalizarParadas(q);
  $$("[data-q]").forEach((el) => { el.value = q[el.dataset.q] ?? ""; });
  $("#q-fecha").min = fechaMin(); $("#q-fechaRegreso").min = fechaMin();
  migrarRutaAntigua(q);
  $("#q-simetrico").checked = q.simetrico !== false;
  renderParadas();
  renderVinculo();
  firmaTramos = ""; renderExtras(); recalc();
}
document.addEventListener("input", (e) => {
  const k = e.target.dataset && e.target.dataset.q;
  if (!k) return;
  state.q[k] = e.target.value;
  if (k === "origen") state.q.origenGeo = null;
  if (k === "destino") state.q.destinoGeo = null;
  if (k === "categoria") {
    if (e.target.value === "Viaje redondo") { state.q.tipoViaje = "redondo"; $("#q-tipoViaje").value = "redondo"; }
  }
  recalc();
});
document.addEventListener("change", (e) => { if (e.target.dataset && e.target.dataset.q) { state.q[e.target.dataset.q] = e.target.value; recalc(); } });

// ================= Tramos =================
function leerTablaCapufe(txt) {
  const money = /\$\s*([\d.,]+)/g, rows = [];
  for (const raw of String(txt || "").split(/\r?\n/)) {
    const line = raw.replace(/\t+/g, " ").trim();
    if (!line) continue;
    const ms = [...line.matchAll(money)];
    if (!ms.length) continue;
    const costo = parseFloat(ms[ms.length - 1][1].replace(/,/g, ""));
    if (!isFinite(costo) || costo <= 0) continue;
    if (/total|combustible|gasolina|di[eé]sel/i.test(line)) continue;
    let nombre = line.slice(0, ms[0].index).replace(/^\d+\s*[.)-]?\s*/, "").replace(/\s{2,}/g, " ").trim();
    nombre = nombre.split(/\s(?:\d+(?:\.\d+)?\s?km|\d+\s?(?:h|hr|min))/i)[0].trim().slice(0, 70);
    rows.push({ nombre: nombre || "Caseta", costo: costo.toFixed(2) });
  }
  return rows;
}
const etiqueta = (s, fb) => s ? esc(s) : `<span class="hint">${fb}</span>`;
function tablaCasetas(i, dir, list, placeholder) {
  const filas = list.map((c, k) => `<tr>
    <td><input aria-label="Caseta ${k + 1}" data-t="${i}" data-dir="${dir}" data-c="${k}" data-f="nombre" value="${esc(c.nombre)}" placeholder="Nombre de la caseta"></td>
    <td class="n" style="width:130px"><input aria-label="Costo caseta ${k + 1}" data-t="${i}" data-dir="${dir}" data-c="${k}" data-f="costo" type="number" min="0" step="1" value="${esc(c.costo)}" style="text-align:right"></td>
    <td style="width:40px"><button type="button" class="small ghost" data-t="${i}" data-dir="${dir}" data-cdel="${k}" aria-label="Quitar caseta">✕</button></td></tr>`).join("");
  return `<div class="tablewrap"><table><tbody>${filas || `<tr><td colspan="3" class="hint">${placeholder}</td></tr>`}</tbody></table></div>
    <div class="inline"><button type="button" class="small" data-t="${i}" data-dir="${dir}" data-cadd="1">+ Caseta</button>
    <details style="flex:1;min-width:220px"><summary class="hint" style="cursor:pointer">Pegar tabla de CAPUFE de este tramo</summary>
      <div class="stack" style="margin-top:8px;gap:8px"><textarea data-t="${i}" data-dir="${dir}" data-paste="1" placeholder="Pega aquí la tabla de casetas copiada de tarifascapufe.com.mx"></textarea>
      <div class="inline"><button type="button" class="small" data-t="${i}" data-dir="${dir}" data-leer="1">Leer casetas</button><span class="msg" data-pmsg="${i}-${dir}"></span></div></div></details></div>`;
}
let firmaTramos = "";
function renderTramos() {
  const q = state.q, redondo = q.tipoViaje === "redondo", sim = q.simetrico !== false;
  firmaTramos = firma();
  $("#tramos-list").innerHTML = q.tramos.map((t, i) => {
    const de = etiqueta(t.de, "Origen"), a = etiqueta(t.a, "Destino");
    const ida = `<div class="dir"><span class="dir-t">Ida · ${de} → ${a}</span>
      <div class="inline">
        <a class="linkbtn small" ${t.de && t.a ? `href="${esc(mapsUrl([t.de, t.a]))}"` : 'aria-disabled="true"'} target="_blank" rel="noopener">Google Maps</a>
        <a class="linkbtn small" href="https://tarifascapufe.com.mx/traza-tu-ruta/" target="_blank" rel="noopener">CAPUFE</a>
        <button type="button" class="small ghost" data-copytxt="${esc(t.de)}">Copiar origen</button>
        <button type="button" class="small ghost" data-copytxt="${esc(t.a)}">Copiar destino</button>
      </div>
      <div class="row"><label>Km (Maps)<input class="from-maps" data-t="${i}" data-f="km" type="number" min="0" step="0.1" value="${esc(t.km)}"></label>
        <label>Horas (Maps)<input class="from-maps" data-t="${i}" data-f="horas" type="number" min="0" step="0.05" value="${esc(t.horas)}"></label></div>
      ${tablaCasetas(i, "ida", t.casetas || [], "Sin casetas capturadas. Si el tramo no tiene casetas, déjalo vacío.")}
      <label class="check"><input type="checkbox" data-t="${i}" data-f="ok"${t.ok ? " checked" : ""}> Ida revisada en Google Maps y CAPUFE</label></div>`;
    let reg = "";
    if (redondo && sim) reg = `<div class="eco">Regreso ${a} → ${de}: igual a la ida (simétrico).</div>`;
    if (redondo && !sim) reg = `<div class="dir"><span class="dir-t">Regreso · ${a} → ${de}</span>
      <div class="inline">
        <a class="linkbtn small" ${t.de && t.a ? `href="${esc(mapsUrl([t.a, t.de]))}"` : 'aria-disabled="true"'} target="_blank" rel="noopener">Google Maps</a>
        <a class="linkbtn small" href="https://tarifascapufe.com.mx/traza-tu-ruta/" target="_blank" rel="noopener">CAPUFE</a>
      </div>
      <div class="row"><label>Km regreso<input class="from-maps" data-t="${i}" data-f="kmR" type="number" min="0" step="0.1" value="${esc(t.kmR)}" placeholder="Igual a la ida"></label>
        <label>Horas regreso<input class="from-maps" data-t="${i}" data-f="horasR" type="number" min="0" step="0.05" value="${esc(t.horasR)}" placeholder="Igual a la ida"></label></div>
      ${tablaCasetas(i, "reg", t.casetasR || [], "Sin casetas capturadas: se usan las de la ida. Si el regreso no paga casetas, agrega una fila con costo 0.")}
      <label class="check"><input type="checkbox" data-t="${i}" data-f="okR"${t.okR ? " checked" : ""}> Regreso revisado</label></div>`;
    return `<div class="tramo${t.ok && (!redondo || sim || t.okR) ? " ok" : ""}" id="tramo-${i}">
      <div class="tramo-head"><h3><span>Tramo ${i + 1}</span>${de} → ${a}</h3><span class="hint num" id="t-sum-${i}"></span></div>${ida}${reg}</div>`;
  }).join("");
}
function firma() { const q = state.q; return puntosRuta(q).join("|") + "#" + q.tipoViaje + "#" + (q.simetrico !== false); }
function tramoListas(t, dir) { const k = dir === "reg" ? "casetasR" : "casetas"; if (!Array.isArray(t[k])) t[k] = []; return t[k]; }
$("#tramos-list").addEventListener("input", (e) => {
  const d = e.target.dataset; if (d.t === undefined || d.paste) return;
  const t = state.q.tramos[+d.t]; if (!t) return;
  if (d.c !== undefined) tramoListas(t, d.dir)[+d.c][d.f] = e.target.value;
  else if (d.f === "ok" || d.f === "okR") { t[d.f] = e.target.checked; const red = state.q.tipoViaje === "redondo", sim = state.q.simetrico !== false; $("#tramo-" + d.t).classList.toggle("ok", !!t.ok && (!red || sim || !!t.okR)); }
  else t[d.f] = e.target.value;
  recalc();
});
$("#tramos-list").addEventListener("change", (e) => { if (e.target.type === "checkbox") e.target.dispatchEvent(new Event("input", { bubbles: true })); });
$("#tramos-list").addEventListener("click", async (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const d = b.dataset;
  if (d.copytxt !== undefined) { const orig = b.textContent; try { await navigator.clipboard.writeText(d.copytxt); b.textContent = "Copiado"; } catch { b.textContent = "Selecciona y copia"; } setTimeout(() => { b.textContent = orig; }, 1500); return; }
  const t = state.q.tramos[+d.t]; if (!t) return;
  const list = tramoListas(t, d.dir);
  if (d.cadd) { list.push({ nombre: "", costo: "" }); renderTramos(); recalc(); const ins = $$(`#tramo-${d.t} input[data-dir="${d.dir}"][data-f="nombre"]`); if (ins.length) ins[ins.length - 1].focus(); }
  else if (d.cdel !== undefined) { list.splice(+d.cdel, 1); renderTramos(); recalc(); }
  else if (d.leer) {
    const ta = $(`#tramo-${d.t} textarea[data-dir="${d.dir}"]`);
    const rows = leerTablaCapufe(ta ? ta.value : "");
    if (!rows.length) { const m = $(`[data-pmsg="${d.t}-${d.dir}"]`); m.className = "msg err"; m.textContent = "No encontré importes con signo $. Captura las casetas a mano."; return; }
    t[d.dir === "reg" ? "casetasR" : "casetas"] = rows;
    if (!state.q.casetasFecha) { state.q.casetasFecha = hoy(); $("#q-casetasFecha").value = state.q.casetasFecha; }
    renderTramos(); recalc();
    say("#sum-msg", `Tramo ${+d.t + 1}: leí ${rows.length} casetas. Revisa nombres e importes.`, "ok");
  }
});
$("#q-simetrico").addEventListener("change", (e) => { state.q.simetrico = e.target.checked; recalc(); });

function migrarRutaAntigua(q) {
  // Cotizaciones y rutas guardadas antes de los tramos: un solo km y una sola lista de casetas.
  if ((q.tramos && q.tramos.length) || (q.kmTrayecto === undefined && q.casetas === undefined)) { delete q.kmTrayecto; delete q.horasTrayecto; delete q.casetas; return; }
  sincronizarTramos(q);
  const cas = (q.casetas || []).filter((c) => c.nombre || c.costo !== "").map((c) => ({ nombre: c.nombre, costo: c.costo }));
  if (q.tramos.length === 1) Object.assign(q.tramos[0], { km: q.kmTrayecto || "", horas: q.horasTrayecto || "", casetas: cas });
  else { q.mapsKmIda = q.mapsKmIda || q.kmTrayecto || ""; q.mapsHorasIda = q.mapsHorasIda || q.horasTrayecto || ""; if (q.tramos[0]) q.tramos[0].casetas = cas; }
  delete q.kmTrayecto; delete q.horasTrayecto; delete q.casetas;
}

function renderExtras() {
  const sel = Object.fromEntries((state.q.extras || []).map((e) => [e.nombre, e.cantidad]));
  $("#extras-body").innerHTML = state.cfg.extras.map((x, i) => `<tr><td>${esc(x.nombre)}</td><td class="hint">${esc(x.unidad)}</td><td class="n money">${fmt0(x.precio)}</td>
    <td class="n"><input aria-label="Cantidad de ${esc(x.nombre)}" data-ext="${i}" type="number" min="0" step="1" value="${esc(sel[x.nombre] || "")}" style="text-align:right"></td></tr>`).join("");
}
$("#extras-body").addEventListener("input", (e) => {
  const i = e.target.dataset.ext; if (i === undefined) return;
  const x = state.cfg.extras[+i];
  const cant = parseFloat(e.target.value) || 0;
  state.q.extras = (state.q.extras || []).filter((y) => y.nombre !== x.nombre);
  if (cant > 0) state.q.extras.push({ nombre: x.nombre, unidad: x.unidad, precio: x.precio, cantidad: cant });
  recalc();
});

// ================= Paradas intermedias =================
function normalizarParadas(o) {
  const arr = Array.isArray(o.paradas) ? o.paradas.slice() : [o.parada1, o.parada2];
  delete o.parada1; delete o.parada2;
  return arr.map((x) => String(x || "").trim()).filter(Boolean);
}
function renderParadas() {
  const list = state.q.paradas;
  $("#paradas-list").innerHTML = list.length ? list.map((s, i) => `<div class="inline" style="flex-wrap:nowrap">
    <span class="num hint" style="width:22px;flex:none">${i + 1}</span>
    <input aria-label="Parada ${i + 1}" data-par="${i}" value="${esc(s)}" placeholder="Dirección o lugar">
    <button type="button" class="small ghost" data-par-up="${i}" aria-label="Subir parada ${i + 1}"${i ? "" : " disabled"}>↑</button>
    <button type="button" class="small ghost" data-par-down="${i}" aria-label="Bajar parada ${i + 1}"${i < list.length - 1 ? "" : " disabled"}>↓</button>
    <button type="button" class="small ghost" data-par-del="${i}" aria-label="Quitar parada ${i + 1}">✕</button></div>`).join("")
    : `<p class="hint" style="margin:0">Sin paradas: el recorrido va directo del origen al destino.</p>`;
}
$("#paradas-list").addEventListener("input", (e) => { const i = e.target.dataset.par; if (i === undefined) return; state.q.paradas[+i] = e.target.value; recalc(); });
$("#paradas-list").addEventListener("click", (e) => {
  const b = e.target.closest("button"); if (!b) return;
  const L = state.q.paradas, d = b.dataset;
  if (d.parDel !== undefined) L.splice(+d.parDel, 1);
  else if (d.parUp !== undefined) { const i = +d.parUp; [L[i - 1], L[i]] = [L[i], L[i - 1]]; }
  else if (d.parDown !== undefined) { const i = +d.parDown; [L[i + 1], L[i]] = [L[i], L[i + 1]]; }
  else return;
  renderParadas(); recalc();
});
$("#parada-add").addEventListener("click", () => { state.q.paradas.push(""); renderParadas(); const ins = $$("#paradas-list input"); ins[ins.length - 1].focus(); });
const paradasLimpias = (q) => (q.paradas || []).map((x) => String(x || "").trim()).filter(Boolean);
const rutaTexto = (q, sep) => [q.origen, ...paradasLimpias(q), q.destino].filter(Boolean).join(sep);

// ================= Leer un enlace de Google Maps =================
function leerEnlaceMaps(texto) {
  const m = String(texto || "").match(/https?:\/\/\S+/);
  if (!m) return { error: "Pega un enlace que empiece con https://" };
  let u; try { u = new URL(m[0]); } catch { return { error: "El enlace no es válido. Cópialo completo desde la barra de direcciones." }; }
  const host = u.hostname.toLowerCase();
  if (/goo\.gl$|^maps\.app\.goo\.gl$/.test(host)) return { corto: true, error: "Es un enlace corto (maps.app.goo.gl). Ábrelo en el navegador y copia el enlace completo de la barra de direcciones; o captura origen y destino a mano." };
  if (!/(^|\.)google\.[a-z.]+$/.test(host)) return { error: "El enlace no es de Google Maps." };
  const dec = (s) => { try { return decodeURIComponent(String(s).replace(/\+/g, " ")).trim(); } catch { return String(s).replace(/\+/g, " ").trim(); } };
  let paradas = [];
  const sp = u.searchParams;
  if (sp.get("origin") || sp.get("destination")) {
    paradas = [sp.get("origin"), ...(sp.get("waypoints") || "").split("|"), sp.get("destination")].map((x) => (x || "").trim());
  } else if (sp.get("saddr") || sp.get("daddr")) {
    paradas = [sp.get("saddr"), ...(sp.get("daddr") || "").split(/\s+to:\s*/i)].map((x) => (x || "").trim());
  } else {
    const i = u.pathname.indexOf("/dir/");
    if (i < 0) return { error: "El enlace no trae una ruta. En Google Maps pulsa Cómo llegar, agrega origen y destino, y copia el enlace." };
    for (const seg of u.pathname.slice(i + 5).split("/")) {
      if (!seg) continue;
      if (seg.startsWith("@") || seg.startsWith("data=") || seg.startsWith("am=")) break;
      paradas.push(dec(seg));
    }
  }
  paradas = paradas.filter(Boolean);
  if (paradas.length < 2) return { error: "El enlace tiene menos de dos puntos. Revisa que incluya origen y destino." };
  return { origen: paradas[0], destino: paradas[paradas.length - 1], intermedias: paradas.slice(1, -1), url: u.toString() };
}
function aplicarEnlaceMaps() {
  const r = leerEnlaceMaps(state.q.mapsLink);
  if (r.error) { say("#maps-msg", r.error, "err"); return; }
  const q = state.q;
  Object.assign(q, { origen: r.origen, destino: r.destino, paradas: r.intermedias.slice() });
  ["origen", "destino"].forEach((k) => { $("#q-" + k).value = q[k]; });
  renderParadas();
  if (!q.rutaNombre) { q.rutaNombre = `${r.origen.split(",")[0]} – ${r.destino.split(",")[0]}`; $("#q-rutaNombre").value = q.rutaNombre; }
  say("#maps-msg", `Ruta leída: ${[r.origen, ...r.intermedias, r.destino].join(" → ").replace(/\.$/, "")}. Ahora anota km y horas.`, "ok");
  recalc();
}
$("#maps-leer").addEventListener("click", aplicarEnlaceMaps);
$("#q-mapsLink").addEventListener("paste", () => setTimeout(() => { state.q.mapsLink = $("#q-mapsLink").value; aplicarEnlaceMaps(); }, 0));

// ================= Enlaces =================
function mapsUrl(stops) {
  const s = stops.filter((x) => x && x.trim());
  if (s.length < 2) return "";
  const u = new URL("https://www.google.com/maps/dir/");
  u.searchParams.set("api", "1");
  u.searchParams.set("origin", s[0]);
  u.searchParams.set("destination", s[s.length - 1]);
  if (s.length > 2) u.searchParams.set("waypoints", s.slice(1, -1).join("|"));
  u.searchParams.set("travelmode", "driving");
  return u.toString();
}
function setLink(el, href) { if (href) { el.href = href; el.classList.remove("disabled"); el.removeAttribute("aria-disabled"); } else { el.removeAttribute("href"); el.classList.add("disabled"); el.setAttribute("aria-disabled", "true"); } }

// Número para wa.me: 10 dígitos se toman como México (+52); con "+" se respeta la lada internacional.
function waNumber(t) {
  const raw = String(t || "").trim(); let d = raw.replace(/\D/g, "");
  if (raw.startsWith("+") || d.startsWith("00")) { d = d.replace(/^00/, ""); return d.length >= 11 ? d : ""; }
  if (d.length === 10) d = "52" + d;
  return d.length >= 12 ? d : "";
}

function mensaje(r) {
  const q = state.q, e = state.cfg.empresa;
  const ruta = rutaTexto(q, " → ");
  const lines = [
    `*${e.nombre}* · Cotización ${q.folio || "(borrador)"}`,
    q.contacto || q.cliente ? `Hola ${q.contacto || q.cliente}, te comparto la cotización solicitada:` : "Te comparto la cotización solicitada:",
    "",
    `• Servicio: ${q.categoria} (${q.tipoViaje === "redondo" ? "ida y vuelta" : "solo ida"})`,
    ruta ? `• Ruta: ${ruta}` : null,
    q.fecha ? `• Salida: ${fechaLarga(q.fecha)}${q.horaSalida ? " a las " + q.horaSalida : ""}` : null,
    q.tipoViaje === "redondo" && q.fechaRegreso ? `• Regreso: ${fechaLarga(q.fechaRegreso)}${q.horaRegreso ? " a las " + q.horaRegreso : ""}` : null,
    `• Unidad: ${q.unidades} × ${q.vehiculo} o similar · ${q.pasajeros || "-"} pasajeros`,
    `• Paquete: ${PKG_NAMES[q.paquete]}`,
    (q.extras || []).length ? `• Extras: ${q.extras.map((x) => `${x.cantidad} × ${x.nombre}`).join(", ")}` : null,
    "",
    `Subtotal: ${fmt(r.subtotal)}`,
    `IVA: ${fmt(r.iva)}`,
    `*Total: ${fmt(r.total)} MXN*`,
    `Anticipo para confirmar (${Math.round(r.anticipoPct * 100)}%): ${fmt(r.anticipo)}`,
    "",
    `Vigencia: ${state.cfg.parametros.vigencia} días. ${e.condiciones}`,
    q.notas ? "\n" + q.notas : null
  ];
  return lines.filter((l) => l !== null).join("\n");
}
function fechaLarga(iso) { if (!iso) return ""; const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long", year: "numeric" }); }
function fechaCorta(iso) { if (!iso) return ""; const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short", year: "numeric" }); }

// ================= Recalcular =================
let last = null, lastRuta = null;
function recalc() {
  const q = state.q, cfg = state.cfg;
  const redondo = q.tipoViaje === "redondo", sim = q.simetrico !== false;
  document.body.classList.toggle("es-redondo", redondo);
  sincronizarTramos(q);
  if (firma() !== firmaTramos) renderTramos();
  const d = derivarRuta(q); lastRuta = d;
  const r = calcular(Object.assign({}, q, d), cfg); last = r;
  // Tramos y cuadre
  const n1 = (v) => (Number(v) || 0).toLocaleString("es-MX", { maximumFractionDigits: 1 });
  d.detalle.forEach((x, i) => { const el = $("#t-sum-" + i); if (el) el.textContent = `${n1(x.ida.km)} km · ${n1(x.ida.horas)} h · ${fmt0(x.ida.casetas)}` + (redondo && !sim && !x.reg.igual ? ` | regreso ${n1(x.reg.km)} km · ${fmt0(x.reg.casetas)}` : ""); });
  const prog = $("#tramos-progreso");
  prog.textContent = `${d.verificados} de ${d.porVerificar} revisados`;
  prog.className = "pill " + (d.verificados === d.porVerificar && d.porVerificar ? "verificada" : "pendiente");
  const estTxt = { "cuadra": "Cuadra", "revisar": "Revisar", "no-cuadra": "No cuadra", "sin-dato": "Falta dato" };
  const filaC = (concepto, suma, c, fx, extra) => `<tr><td>${concepto}</td><td class="n num">${fx(suma)}</td><td class="n num">${c.ref ? fx(c.ref) : "—"}</td>
    <td class="n num">${c.ref ? (c.dif >= 0 ? "+" : "") + fx(c.dif) + (c.pct !== undefined && c.ref ? ` (${(c.pct * 100).toFixed(1)}%)` : "") : "—"}</td><td><span class="est ${c.estado}">${estTxt[c.estado]}</span>${extra || ""}</td></tr>`;
  const km = (v) => n1(v) + " km", hh = (v) => n1(v) + " h";
  $("#cuadre-body").innerHTML = filaC("Km ida", d.sumas.kmIda, d.cuadreIda, km)
    + (redondo ? filaC("Km regreso", d.sumas.kmReg, d.cuadreReg, km) : "")
    + filaC("Horas ida", d.sumas.hIda, Object.assign({}, d.cuadreHoras, { pct: d.cuadreHoras.pct }), hh)
    + filaC("Casetas ida", d.sumas.cIda, d.cuadreCasetas, fmt)
    + (redondo ? `<tr><td>Casetas regreso</td><td class="n num">${fmt(d.sumas.cReg)}</td><td class="n">—</td><td class="n">—</td><td><span class="est ${d.sumas.cReg === d.sumas.cIda ? "cuadra" : "revisar"}">${d.sumas.cReg === d.sumas.cIda ? "Simétrico" : "Distinto a la ida"}</span></td></tr>` : "")
    + `<tr><td><b>Km por viaje que se cotizan</b></td><td class="n num" colspan="3"><b>${km(r.kmViaje)}</b></td><td class="hint">${redondo ? `${km(d.kmIda)} ida + ${km(d.kmRegreso)} regreso` : "solo ida"}</td></tr>`;
  const np2 = paradasLimpias(q).length;
  $("#capufe-completa-hint").textContent = np2 > 2 ? `Con ${np2} paradas CAPUFE no traza la ruta completa (acepta 2 destinos extra). Traza los tramos abajo; si quieres cuadrar, suma bloques de hasta 3 tramos en CAPUFE.` : "Traza la ruta completa y anota el total de casetas. Sirve para cuadrar contra la suma de los tramos.";
  const rango = { "no-cuadra": 3, "revisar": 2, "sin-dato": 1, "cuadra": 0 };
  const cands = [d.cuadreIda].concat(redondo ? [d.cuadreReg] : []);
  const peor = cands.reduce((a, c) => (rango[c.estado] > rango[a.estado] || (rango[c.estado] === rango[a.estado] && Math.abs(c.pct) > Math.abs(a.pct)) ? c : a));
  const chip = $("#chip-ruta");
  chip.innerHTML = d.sinKm ? `Ruta: faltan km en ${d.sinKm} tramo${d.sinKm > 1 ? "s" : ""}.` :
    peor.estado === "sin-dato" ? "Ruta: anota los km totales de Google Maps para cuadrar." :
    peor.estado === "cuadra" ? `<span style="color:var(--ok)">Ruta cuadra con Google Maps</span> (dif. ${(peor.pct * 100).toFixed(1)}%). Tramos revisados: ${d.verificados}/${d.porVerificar}.` :
    `<span style="color:var(--${peor.estado === "revisar" ? "warn" : "bad"})">Ruta ${peor.estado === "revisar" ? "por revisar" : "no cuadra"}</span>: ${(peor.pct * 100).toFixed(1)}% contra Google Maps. Se cotizan ${km(r.kmViaje)} por viaje.`;
  // Jornada
  const jornada = +cfg.parametros.jornada || 10;
  const horasDia = d.manejo + (+q.horasEspera || 0);
  const sugeridos = horasDia > 0 ? Math.ceil(horasDia / jornada) : 0;
  $("#dias-hint").textContent = d.manejo > 0 ? `Manejo estimado: ${n1(d.manejo)} h${+q.horasEspera ? ` + ${n1(q.horasEspera)} h de espera` : ""}. Con jornada de ${jornada} h se sugieren ${sugeridos} día${sugeridos === 1 ? "" : "s"} de chófer.` : "";
  $("#dias-hint").style.color = sugeridos > (+q.diasChofer || 0) ? "var(--warn)" : "";
  const veh = cfg.vehiculos.find((v) => v.nombre === q.vehiculo);
  $("#clase-hint").textContent = veh ? `Clase sugerida para ${veh.nombre}: ${veh.clase || "Verificar"}. Confírmala contra el comprobante de caseta.` : "";
  $("#cap-warn").textContent = veh && (+q.pasajeros > veh.capacidad * (+q.unidades || 1)) ? `Atención: ${q.pasajeros} pasajeros exceden la capacidad de ${q.unidades} × ${veh.nombre} (${veh.capacidad} pax c/u).` : "";
  $("#cap-warn").style.color = $("#cap-warn").textContent ? "var(--warn)" : "";
  // Enlaces
  const stops = [q.origen, ...paradasLimpias(q), q.destino];
  const np = paradasLimpias(q).length;
  $("#paradas-aviso").textContent = np > 9 ? `Google Maps abre hasta 9 paradas por enlace; tienes ${np}. Mide el recorrido en tramos.` : "";
  const propio = (q.mapsLink || "").match(/https?:\/\/\S+/);
  const lp = propio ? leerEnlaceMaps(propio[0]) : null;
  const coincide = lp && !lp.error && [lp.origen, ...lp.intermedias, lp.destino].join("|") === stops.filter(Boolean).join("|");
  setLink($("#lnk-maps"), coincide ? propio[0] : mapsUrl(stops));
  const base = cfg.empresa.base;
  const baseStops = q.tipoViaje === "redondo" ? [base, ...stops, ...stops.slice(0, 1), base] : [base, ...stops, base];
  setLink($("#lnk-maps-base"), q.origen && q.destino ? mapsUrl(baseStops.filter((x, i, a) => x && x !== a[i - 1])) : "");
  // Paquetes
  $("#pkgs").innerHTML = Object.keys(PKG_NAMES).map((k) => `<button type="button" class="pkg ${q.paquete === k ? "on" : ""}" data-pkg="${k}" aria-pressed="${q.paquete === k}">
    <span class="t">${PKG_NAMES[k]}</span><span class="p">${fmt0(r.paquetes[k].total)}</span><span class="m">margen ${pct(r.paquetes[k].margen)}</span></button>`).join("");
  // Total
  $("#sum-total").textContent = fmt(r.total);
  $("#mb-total").textContent = fmt(r.total);
  $("#sum-sub").textContent = `${fmt(r.subtotal)} + IVA · anticipo ${Math.round(r.anticipoPct * 100)}% ${fmt(r.anticipo)}${r.porPasajero ? " · " + fmt(r.porPasajero) + " por pasajero" : ""}`;
  $("#sum-folio").textContent = q.folio || "Folio al guardar";
  // Semáforo
  const L = $("#lights"); L.className = "lights " + r.semaforo;
  const p = cfg.parametros;
  $("#lights-txt").textContent = r.costoTotal <= 0 ? "Captura km y operación para calcular el margen." :
    r.semaforo === "verde" ? `Margen ${pct(r.margenReal)} sobre costo. Cumple el objetivo (${pct(p.margenObjetivo)}).` :
    r.semaforo === "amarillo" ? `Margen ${pct(r.margenReal)}. Debajo del objetivo (${pct(p.margenObjetivo)}), arriba del mínimo (${pct(p.margenMinimo)}).` :
    `Margen ${pct(r.margenReal)}. Debajo del mínimo autorizado (${pct(p.margenMinimo)}).`;
  const rojo = r.semaforo === "rojo" && r.costoTotal > 0;
  $("#auth-box").style.display = rojo ? "grid" : "none";
  const bloqueado = rojo && !(q.autorizacion || "").trim();
  // Desglose
  const c = r.costos;
  const rows = [
    ["Km por unidad", r.kmUnidad.toLocaleString("es-MX", { maximumFractionDigits: 1 }) + " km"],
    ["Combustible", fmt(c.combustible)], ["Casetas", fmt(c.casetas)], ["Estacionamientos", fmt(c.estacionamientos)],
    ["Chófer", fmt(c.chofer)], ["Viáticos", fmt(c.viaticos)], ["Mantenimiento", fmt(c.mantenimiento)], ["Depreciación", fmt(c.depreciacion)],
    ["Seguro", fmt(c.seguro)], ["Espera", fmt(c.espera)], ["sep"],
    ["Costo directo", fmt(r.costoDirecto), 1], ["Gastos administrativos", fmt(r.admin)], ["Costo total", fmt(r.costoTotal), 1],
    ["Utilidad", fmt(r.utilidad)], ["Extras", fmt(r.extras)], ["sep"],
    ["Costo por km", fmt(r.costoKm)], ["Precio por km", fmt(r.porKm)]
  ];
  $("#breakdown").innerHTML = rows.map((x) => x[0] === "sep" ? `<span class="sep"></span>` : `<dt${x[2] ? ' class="strong"' : ""}>${x[0]}</dt><dd${x[2] ? ' class="strong"' : ""}>${x[1]}</dd>`).join("");
  // Acciones
  const listo = r.costoTotal > 0;
  ["#btn-guardar", "#mb-guardar", "#btn-pdf", "#btn-copiar"].forEach((s) => { $(s).disabled = !listo || bloqueado; });
  $("#btn-ruta").disabled = !(q.origen && q.destino && d.kmIda > 0);
  const wa = waNumber(q.telefono);
  setLink($("#lnk-wa"), listo && !bloqueado ? (wa ? `https://wa.me/${wa}?text=` : "https://wa.me/?text=") + encodeURIComponent(mensaje(r)) : "");
  $("#lnk-wa").textContent = wa ? `Enviar por WhatsApp a ${q.telefono}` : "Enviar por WhatsApp";
}
$("#pkgs").addEventListener("click", (e) => { const b = e.target.closest("[data-pkg]"); if (!b) return; state.q.paquete = b.dataset.pkg; recalc(); });

function say(sel, text, kind) { const m = $(sel); m.textContent = text; m.className = "msg" + (kind ? " " + kind : ""); }

// Copiar
$$("[data-copy]").forEach((b) => b.addEventListener("click", async () => {
  const v = state.q[b.dataset.copy] || "";
  try { await navigator.clipboard.writeText(v); b.textContent = "Copiado"; } catch { b.textContent = "Selecciona y copia"; }
  setTimeout(() => { b.textContent = b.dataset.copy === "origen" ? "Copiar origen" : "Copiar destino"; }, 1500);
}));
$("#btn-copiar").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText(mensaje(last)); say("#sum-msg", "Mensaje copiado. Pégalo en WhatsApp o en el correo.", "ok"); }
  catch { say("#sum-msg", "El navegador no permitió copiar. Usa el botón de WhatsApp.", "err"); }
});

// Nueva
$("#btn-nueva").addEventListener("click", () => { state.q = nuevaQ(); $("#ruta-cargar").value = ""; fillForm(); say("#sum-msg", ""); });

// ================= Guardar cotización =================
async function guardarCotizacion() {
  const q = state.q, r = last;
  if (!q.cliente.trim()) { say("#sum-msg", "Escribe el nombre del cliente antes de guardar.", "err"); $("#q-cliente").focus(); return; }
  const doc = {
    folio: q.folio || "", creada: new Date().toISOString(), actualizada: new Date().toISOString(),
    estatus: "Enviada", cliente: q.cliente, ruta: [q.origen, q.destino].filter(Boolean).join(" → "),
    paquete: q.paquete, total: r.total, subtotal: r.subtotal, costoTotal: r.costoTotal, utilidad: r.utilidad, margenReal: r.margenReal,
    semaforo: r.semaforo, autorizacion: q.autorizacion || "", vendedor: (state.usuario || {}).nombre || "", q: clone(q)
  };
  $("#btn-guardar").disabled = true; $("#mb-guardar").disabled = true;
  try {
    const j = await api("cotizacion_guardar", { doc });
    q.folio = j.folio;
    const i = state.cots.findIndex((c) => c.folio === j.folio);
    if (i >= 0) state.cots[i] = j.doc; else state.cots.unshift(j.doc);
    if (q.solicitudId) {
      const s = state.sols.find((x) => x.id === +q.solicitudId);
      if (s) { s.cotizacion_folio = j.folio; if (s.estatus === "nueva" || s.estatus === "contactada") s.estatus = "cotizada"; }
    }
    say("#sum-msg", `Guardada como ${j.folio}.`, "ok");
    renderHist(); renderSols();
  } catch (e) { say("#sum-msg", errorTexto(e), "err"); }
  recalc();
}
$("#btn-guardar").addEventListener("click", guardarCotizacion);
$("#mb-guardar").addEventListener("click", guardarCotizacion);

// Guardar ruta
$("#btn-ruta").addEventListener("click", async () => {
  const q = state.q;
  const nombre = (q.rutaNombre || `${q.origen} – ${q.destino}`).trim();
  const d = lastRuta;
  const limpia = (arr) => (arr || []).filter((c) => c.nombre || String(c.costo) !== "").map((c) => ({ nombre: c.nombre || "", costo: String(c.costo) === "" ? "" : +c.costo }));
  const ruta = { nombre, mapsLink: q.mapsLink || "", origen: q.origen, destino: q.destino, paradas: paradasLimpias(q),
    tramos: q.tramos.map((x) => ({ de: x.de, a: x.a, km: x.km, horas: x.horas, casetas: limpia(x.casetas), kmR: x.kmR || "", horasR: x.horasR || "", casetasR: limpia(x.casetasR), ok: !!x.ok, okR: !!x.okR })),
    simetrico: q.simetrico !== false, kmBase: q.kmBase || "mayor", mapsKmIda: q.mapsKmIda || "", mapsHorasIda: q.mapsHorasIda || "", mapsKmReg: q.mapsKmReg || "", capufeTotalIda: q.capufeTotalIda || "",
    kmVacio: +q.kmVacio || 0, casetasVacio: +q.casetasVacio || 0,
    resumen: { kmIda: d.kmIda, horasIda: d.sumas.hIda, casetasIda: d.sumas.cIda, cuadre: d.cuadreIda.estado },
    casetasFecha: q.casetasFecha || "", verificada: d.verificados === d.porVerificar && !!q.casetasFecha, actualizada: new Date().toISOString() };
  const id = slug(nombre);
  try {
    await api("ruta_guardar", { id, doc: ruta });
    state.rutas = state.rutas.filter((x) => x._id !== id).concat([Object.assign({ _id: id }, ruta)]).sort((a, b) => String(a.nombre).localeCompare(String(b.nombre), "es"));
    renderRutas(); $("#ruta-cargar").value = id;
    q.rutaNombre = nombre; $("#q-rutaNombre").value = nombre; say("#sum-msg", `Ruta "${nombre}" guardada.`, "ok");
  } catch (e) { say("#sum-msg", errorTexto(e), "err"); }
});

function cargarRuta(r) {
  const q = state.q;
  Object.assign(q, { rutaNombre: r.nombre, mapsLink: r.mapsLink || "", origen: r.origen || "", destino: r.destino || "", paradas: normalizarParadas(clone(r)),
    kmVacio: r.kmVacio || "", casetasVacio: r.casetasVacio || "", casetasFecha: r.casetasFecha || "",
    simetrico: r.simetrico !== false, kmBase: r.kmBase || "mayor", mapsKmIda: r.mapsKmIda || "", mapsHorasIda: r.mapsHorasIda || "", mapsKmReg: r.mapsKmReg || "", capufeTotalIda: r.capufeTotalIda || "",
    tramos: clone(r.tramos || []) });
  delete q.kmTrayecto; delete q.horasTrayecto; delete q.casetas;
  if (!(r.tramos && r.tramos.length)) Object.assign(q, { tramos: [], kmTrayecto: r.kmTrayecto || "", horasTrayecto: r.horasTrayecto || "", casetas: clone(r.casetas || []) });
  fillForm();
  const dias = r.casetasFecha ? (Date.now() - new Date(r.casetasFecha + "T12:00:00")) / 864e5 : Infinity;
  say("#sum-msg", dias > 60 ? "Ruta cargada. Las tarifas de casetas tienen más de 60 días o no se han verificado: revísalas en CAPUFE." : "Ruta cargada.", dias > 60 ? "err" : "ok");
}
$("#ruta-cargar").addEventListener("change", (e) => { const r = state.rutas.find((x) => x._id === e.target.value); if (r) cargarRuta(r); });

// ================= Rutas guardadas =================
function renderRutas() {
  const actual = $("#ruta-cargar").value;
  $("#ruta-cargar").innerHTML = `<option value="">— Ruta nueva —</option>` + state.rutas.map((r) => `<option value="${esc(r._id)}">${esc(r.nombre)}</option>`).join("");
  $("#ruta-cargar").value = state.rutas.some((r) => r._id === actual) ? actual : "";
  const body = $("#rutas-body");
  if (!state.rutas.length) { body.innerHTML = `<tr><td colspan="6" class="hint">Aún no hay rutas guardadas. Cotiza una ruta y usa "Guardar ruta".</td></tr>`; return; }
  body.innerHTML = state.rutas.map((r) => {
    const res = r.resumen || { kmIda: r.kmTrayecto, horasIda: r.horasTrayecto, casetasIda: (r.casetas || []).reduce((s, c) => s + (+c.costo || 0), 0) };
    const cas = res.casetasIda || 0, nt = (r.tramos || []).length || 1;
    const ver = r.verificada ? `<span class="pill verificada">${esc(r.casetasFecha)}</span>` : `<span class="pill pendiente">Verificar</span>`;
    return `<tr><td><b>${esc(r.nombre)}</b><div class="hint">${esc([r.origen, ...(r.paradas || []), r.destino].join(" → "))} · ${nt} tramo${nt > 1 ? "s" : ""}</div></td><td class="n">${(+res.kmIda || 0).toLocaleString("es-MX", { maximumFractionDigits: 1 })}</td><td class="n">${res.horasIda ? (+res.horasIda).toLocaleString("es-MX", { maximumFractionDigits: 1 }) : "-"}</td><td class="n money">${fmt(cas)}</td><td>${ver}</td>
      <td class="inline" style="justify-content:flex-end"><button type="button" class="small" data-usar="${esc(r._id)}">Cotizar</button><button type="button" class="small ghost" data-borrar="${esc(r._id)}">Borrar</button></td></tr>`;
  }).join("");
}
$("#rutas-body").addEventListener("click", async (e) => {
  const u = e.target.dataset.usar, b = e.target.dataset.borrar;
  if (u) { const r = state.rutas.find((x) => x._id === u); state.q = nuevaQ(); cargarRuta(r); $("#ruta-cargar").value = u; location.hash = "#cotizar"; }
  if (b) {
    if (e.target.dataset.confirm !== "1") { e.target.dataset.confirm = "1"; e.target.textContent = "¿Borrar?"; setTimeout(() => { e.target.dataset.confirm = ""; e.target.textContent = "Borrar"; }, 3000); return; }
    try { await api("ruta_borrar", { id: b }); state.rutas = state.rutas.filter((x) => x._id !== b); renderRutas(); } catch (err) { setStatus(errorTexto(err)); }
  }
});

// ================= Historial =================
function renderHist() {
  const f = ($("#hist-buscar").value || "").toLowerCase();
  const list = state.cots.filter((c) => !f || (c.cliente + " " + c.ruta + " " + c.folio).toLowerCase().includes(f));
  const body = $("#hist-body");
  body.innerHTML = list.length ? list.map((c) => `<tr><td class="num">${esc(c.folio)}</td><td>${esc((c.creada || "").slice(0, 10))}</td><td>${esc(c.cliente)}${c.vendedor ? `<div class="hint">${esc(c.vendedor)}</div>` : ""}</td><td class="hint">${esc(c.ruta)}</td><td>${esc(PKG_NAMES[c.paquete] || "")}</td>
    <td class="n money">${fmt(c.total)}</td><td class="n num" style="color:var(--${c.semaforo === "verde" ? "ok" : c.semaforo === "amarillo" ? "warn" : "bad"})">${pct(c.margenReal)}</td>
    <td><select aria-label="Estatus de ${esc(c.folio)}" data-est="${esc(c.folio)}" style="width:auto;padding:4px 6px">${["Enviada", "Aceptada", "Rechazada", "Vencida"].map((s) => `<option${s === c.estatus ? " selected" : ""}>${s}</option>`).join("")}</select></td>
    <td class="inline"><button type="button" class="small" data-abrir="${esc(c.folio)}">Abrir</button><button type="button" class="small ghost" data-dup="${esc(c.folio)}">Duplicar</button></td></tr>`).join("")
    : `<tr><td colspan="9" class="hint">${state.cots.length ? "Ninguna cotización coincide con la búsqueda." : "Todavía no hay cotizaciones guardadas."}</td></tr>`;
  // Indicadores
  const n = state.cots.length, acc = state.cots.filter((c) => c.estatus === "Aceptada");
  const sumT = (a) => a.reduce((s, c) => s + (+c.subtotal || 0), 0);
  const util = acc.reduce((s, c) => s + (+c.utilidad || 0), 0);
  const cerradas = state.cots.filter((c) => c.estatus === "Aceptada" || c.estatus === "Rechazada").length;
  $("#kpis").innerHTML = [
    ["Cotizaciones", n.toLocaleString("es-MX")], ["Cotizado sin IVA", fmt0(sumT(state.cots))], ["Vendido sin IVA", fmt0(sumT(acc))],
    ["Utilidad vendida", fmt0(util)], ["Conversión", cerradas ? Math.round(acc.length / cerradas * 100) + "% de " + cerradas + " cerradas" : "—"]
  ].map(([l, v]) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div></div>`).join("");
}
$("#hist-buscar").addEventListener("input", renderHist);
$("#hist-body").addEventListener("change", async (e) => {
  const f = e.target.dataset.est; if (!f) return;
  try {
    await api("cotizacion_estatus", { folio: f, estatus: e.target.value });
    const c = state.cots.find((x) => x.folio === f); if (c) c.estatus = e.target.value;
    const map = { Aceptada: "ganada", Rechazada: "perdida" };
    const s = state.sols.find((x) => x.cotizacion_folio === f);
    if (s && map[e.target.value]) { s.estatus = map[e.target.value]; renderSols(); }
    say("#hist-msg", `${f}: ${e.target.value}.`, "ok"); renderHist(); renderChoferes();
  } catch (err) { say("#hist-msg", errorTexto(err), "err"); }
});
$("#hist-body").addEventListener("click", (e) => {
  const a = e.target.dataset.abrir, d = e.target.dataset.dup;
  abrirCotizacion(a || d, !!d);
});
function abrirCotizacion(folio, duplicar) {
  const c = state.cots.find((x) => x.folio === folio); if (!c || !c.q) return;
  state.q = Object.assign(nuevaQ(), clone(c.q));
  if (duplicar) { state.q.folio = ""; state.q.fecha = ""; state.q.autorizacion = ""; state.q.solicitudId = ""; }
  fillForm(); location.hash = "#cotizar";
  say("#sum-msg", duplicar ? `Copia de ${c.folio}. Revisa fecha, km y casetas; al guardar recibirá un folio nuevo.` : `Abriste ${c.folio}. Al guardar se actualiza el mismo folio.`, "ok");
}
$("#btn-csv").addEventListener("click", () => {
  const head = ["Folio", "Fecha", "Cliente", "Ruta", "Paquete", "Subtotal", "Total", "Costo total", "Utilidad", "Margen sobre costo", "Semáforo", "Estatus", "Autorización", "Atendió"];
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [head.join(",")].concat(state.cots.map((c) => [c.folio, (c.creada || "").slice(0, 10), c.cliente, c.ruta, PKG_NAMES[c.paquete], (+c.subtotal).toFixed(2), (+c.total).toFixed(2), (+c.costoTotal).toFixed(2), (+c.utilidad).toFixed(2), (+c.margenReal).toFixed(4), c.semaforo, c.estatus, c.autorizacion, c.vendedor].map(q).join(",")));
  guardarArchivo(`MARMOTOUR_historial_${hoy()}.csv`, "﻿" + lines.join("\r\n"), "text/csv", "#hist-msg");
});
function guardarArchivo(nombre, data, tipo, msgSel) {
  try {
    const url = URL.createObjectURL(new Blob([data], { type: tipo }));
    const a = document.createElement("a"); a.href = url; a.download = nombre; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    say(msgSel, `${nombre} listo.`, "ok");
  } catch { say(msgSel, "No se pudo generar la descarga.", "err"); }
}

// ================= PDF para el cliente (sin costos internos) =================
$("#btn-pdf").addEventListener("click", () => {
  if (!window.jspdf) { say("#sum-msg", "No cargó el generador de PDF. Recarga la página.", "err"); return; }
  const { jsPDF } = window.jspdf; const q = state.q, r = last, e = state.cfg.empresa, P = state.cfg.parametros;
  const d = new jsPDF({ unit: "pt", format: "letter" });
  const W = 612, M = 48; let y = 56;
  const gold = [180, 140, 60], ink = [25, 25, 25], gray = [110, 110, 110];
  d.setFillColor(15, 15, 14); d.rect(0, 0, W, 92, "F");
  d.setTextColor(...gold); d.setFont("times", "bold"); d.setFontSize(24); d.text(e.nombre.split("").join(" "), M, 54);
  d.setFont("helvetica", "normal"); d.setFontSize(9); d.setTextColor(220, 215, 205); d.text("Transporte ejecutivo, corporativo y turístico", M, 72);
  d.setFontSize(10); d.text("COTIZACIÓN", W - M, 44, { align: "right" }); d.setFontSize(13); d.setTextColor(...gold); d.text(q.folio || "BORRADOR", W - M, 62, { align: "right" });
  y = 124; d.setTextColor(...ink); d.setFontSize(10);
  const emit = new Date(); const venc = new Date(emit.getTime() + (+P.vigencia || 3) * 864e5);
  const kv = (k, v, x, yy) => { d.setTextColor(...gray); d.text(k, x, yy); d.setTextColor(...ink); d.text(String(v || "—"), x + 92, yy, { maxWidth: 170 }); };
  kv("Cliente", q.cliente, M, y); kv("Fecha", emit.toLocaleDateString("es-MX"), 330, y); y += 16;
  kv("Contacto", q.contacto, M, y); kv("Vigencia", venc.toLocaleDateString("es-MX"), 330, y); y += 16;
  kv("Teléfono", q.telefono, M, y); kv("Atiende", (state.usuario || {}).nombre || e.vendedor, 330, y); y += 16;
  kv("Correo", q.correo, M, y); kv("RFC", e.rfc, 330, y); y += 28;
  d.setDrawColor(...gold); d.setLineWidth(1); d.line(M, y, W - M, y); y += 22;
  d.setFont("helvetica", "bold"); d.setFontSize(11); d.text("Detalle del servicio", M, y); y += 18; d.setFont("helvetica", "normal"); d.setFontSize(10);
  const ruta = rutaTexto(q, "  –  "); // jsPDF no trae la flecha en sus fuentes
  const det = [
    ["Servicio", `${q.categoria} · ${q.tipoViaje === "redondo" ? "ida y vuelta" : "solo ida"}${+q.servicios > 1 ? " · " + q.servicios + " servicios" : ""}`],
    ["Ruta", ruta], ["Salida", q.fecha ? fechaLarga(q.fecha) + (q.horaSalida ? ", " + q.horaSalida + " h" : "") : ""],
    ["Regreso", q.tipoViaje === "redondo" && q.fechaRegreso ? fechaLarga(q.fechaRegreso) + (q.horaRegreso ? ", " + q.horaRegreso + " h" : "") : ""],
    ["Unidad", `${q.unidades} × ${q.vehiculo} o similar, de capacidad igual o superior`], ["Pasajeros", q.pasajeros],
    ["Distancia estimada", r.kmServicio ? r.kmServicio.toLocaleString("es-MX", { maximumFractionDigits: 0 }) + " km en total" + (lastRuta.sumas.hIda ? ` · ${lastRuta.sumas.hIda.toLocaleString("es-MX", { maximumFractionDigits: 1 })} h de manejo por trayecto de ida` : "") : ""],
    ["Paquete", `${PKG_NAMES[q.paquete]}: ${state.cfg.paquetes[q.paquete].incluye}`]
  ];
  for (const [k, v] of det) { if (!v) continue; d.setTextColor(...gray); d.text(k, M, y); d.setTextColor(...ink); const t = d.splitTextToSize(String(v), W - M - 180); d.text(t, M + 130, y); y += 14 * t.length + 4; }
  // Itinerario por tramos
  const tr = q.tramos, conNombre = tr.filter((x) => x.de && x.a).length;
  if (conNombre > 1 || (q.tipoViaje === "redondo" && conNombre)) {
    y += 4; d.setFont("helvetica", "bold"); d.setFontSize(10); d.text("Itinerario por tramos", M, y); y += 14; d.setFont("helvetica", "normal"); d.setFontSize(9);
    const filas = lastRuta.detalle.map((x, i) => [`${i + 1}. ${tr[i] ? tr[i].de + " – " + tr[i].a : ""}`, x.ida.km, x.ida.horas]);
    if (q.tipoViaje === "redondo") lastRuta.detalle.slice().reverse().forEach((x, k) => { const i = lastRuta.detalle.length - 1 - k; if (tr[i]) filas.push([`R${k + 1}. ${tr[i].a} – ${tr[i].de}`, x.reg.km, x.reg.horas]); });
    for (const [k, km, h] of filas) {
      if (y > 700) { d.addPage(); y = 56; }
      const tt = d.splitTextToSize(k, W - 2 * M - 150); d.setTextColor(...ink); d.text(tt, M + 8, y);
      d.setTextColor(...gray); d.text(`${(+km || 0).toLocaleString("es-MX", { maximumFractionDigits: 1 })} km`, W - M - 70, y, { align: "right" }); d.text(`${(+h || 0).toLocaleString("es-MX", { maximumFractionDigits: 1 })} h`, W - M - 8, y, { align: "right" });
      y += 12 * tt.length + 2;
    }
    d.setFontSize(10); d.setTextColor(...ink);
  }
  y += 10;
  if (y > 600) { d.addPage(); y = 56; }
  // Tabla de precios
  d.setFillColor(245, 241, 232); d.rect(M, y - 12, W - 2 * M, 20, "F"); d.setFont("helvetica", "bold"); d.text("Concepto", M + 8, y + 2); d.text("Importe", W - M - 8, y + 2, { align: "right" }); y += 24; d.setFont("helvetica", "normal");
  const transporte = r.subtotal - r.extras;
  const items = [[`Servicio de transporte — paquete ${PKG_NAMES[q.paquete]} (incluye combustible, casetas y operador)`, transporte]].concat((q.extras || []).map((x) => [`${x.cantidad} × ${x.nombre} (${x.unidad})`, x.precio * x.cantidad]));
  for (const [k, v] of items) { const t = d.splitTextToSize(k, W - 2 * M - 120); d.text(t, M + 8, y); d.text(fmt(v), W - M - 8, y, { align: "right" }); y += 14 * t.length + 6; }
  d.setDrawColor(220, 215, 205); d.line(M, y - 4, W - M, y - 4); y += 12;
  const tot = (k, v, b) => { d.setFont("helvetica", b ? "bold" : "normal"); d.setFontSize(b ? 13 : 10); d.text(k, W - M - 150, y, { align: "right" }); d.text(v, W - M - 8, y, { align: "right" }); y += b ? 22 : 16; };
  tot("Subtotal", fmt(r.subtotal)); tot(`IVA ${Math.round(P.iva * 100)}%`, fmt(r.iva)); d.setTextColor(...gold); tot("Total MXN", fmt(r.total), true); d.setTextColor(...ink);
  tot(`Anticipo ${Math.round(r.anticipoPct * 100)}% para confirmar`, fmt(r.anticipo));
  y += 14; d.setFontSize(9); d.setTextColor(...gray);
  const fuentes = q.auto && q.auto.trafico
    ? "Tiempos estimados con datos de tráfico de Google Maps para el día y hora de salida indicados; pueden variar por condiciones del camino, clima o eventos."
    : "Tiempos y distancias estimados con Google Maps.";
  const casetasTxt = q.auto && q.auto.casetas === "Google" ? `Casetas estimadas con Google Maps${q.casetasFecha ? " al " + q.casetasFecha : ""}.` : `Casetas según tarifas vigentes${q.casetasFecha ? " al " + q.casetasFecha : ""}.`;
  const cond = [e.condiciones, "Seguro de ocupante: cubre a los pasajeros mientras viajan a bordo de la unidad.", `Cotización válida por ${P.vigencia} días. Precios en pesos mexicanos. ${fuentes} ${casetasTxt}`, q.notas].filter(Boolean).join("\n\n");
  const ct = d.splitTextToSize(cond, W - 2 * M); d.text(ct, M, y); y += ct.length * 12 + 30;
  d.setTextColor(...ink); d.setFontSize(10); d.line(M, Math.max(y, 640), M + 200, Math.max(y, 640)); d.text("Aceptación del cliente", M, Math.max(y, 640) + 14);
  d.setFontSize(8.5); d.setTextColor(...gray); d.text(`${e.nombre} · RFC ${e.rfc} · ${e.direccion} · ${e.correo}${e.whatsapp ? " · " + e.whatsapp : ""}`, W / 2, 760, { align: "center", maxWidth: W - 2 * M });
  const nombre = `${q.folio || "Borrador"}_${slug(q.cliente || "cliente")}.pdf`;
  guardarArchivo(nombre, d.output("arraybuffer"), "application/pdf", "#sum-msg");
});

// ================= Parámetros =================
const PARAM_FIELDS = [
  ["combustible", "Combustible ($/litro)", 1], ["chofer", "Chófer ($/día)", 1], ["viaticos", "Viáticos ($/día)", 1], ["seguro", "Seguro ($/día por unidad)", 1],
  ["espera", "Hora de espera ($/hora)", 1], ["admin", "Gastos administrativos (%)", 100], ["margenObjetivo", "Margen objetivo (%)", 100], ["margenMinimo", "Margen mínimo autorizado (%)", 100],
  ["iva", "IVA (%)", 100], ["anticipo", "Anticipo (%)", 100], ["anticipoGrande", "Anticipo en servicios grandes (%)", 100], ["umbralAnticipo", "Servicio grande desde ($ total con IVA)", 1],
  ["vigencia", "Vigencia de la cotización (días)", 1], ["jornada", "Jornada máxima de manejo (h/día)", 1]
];
const EMP_FIELDS = [["nombre", "Nombre comercial"], ["rfc", "RFC"], ["direccion", "Dirección fiscal"], ["correo", "Correo"], ["whatsapp", "WhatsApp de la empresa"], ["base", "Dirección de la base (para km en vacío)"], ["condiciones", "Condiciones comerciales"]];
let draft = null;
function renderParams() {
  draft = clone(state.cfg);
  $("#param-lock").textContent = "Los cambios aplican a todas las cotizaciones nuevas. Las ya guardadas conservan su precio.";
  $("#param-fields").innerHTML = PARAM_FIELDS.map(([k, l, m]) => `<label for="p-${k}">${l}<input id="p-${k}" data-p="${k}" data-m="${m}" type="number" step="any" value="${+(draft.parametros[k] * m).toFixed(4)}"></label>`).join("");
  $("#pkg-body").innerHTML = Object.keys(PKG_NAMES).map((k) => `<tr><td>${PKG_NAMES[k]}</td><td class="n"><input aria-label="Margen ${PKG_NAMES[k]}" data-pk="${k}" data-f="margen" type="number" step="any" value="${+(draft.paquetes[k].margen * 100).toFixed(2)}" style="text-align:right"></td><td><input aria-label="Qué incluye ${PKG_NAMES[k]}" data-pk="${k}" data-f="incluye" value="${esc(draft.paquetes[k].incluye)}"></td></tr>`).join("");
  $("#veh-body").innerHTML = draft.vehiculos.map((v, i) => `<tr>
    <td><input aria-label="Tipo" data-veh="${i}" data-f="nombre" value="${esc(v.nombre)}"></td>
    ${["capacidad", "rendimiento", "mantenimiento", "depreciacion"].map((f) => `<td class="n"><input aria-label="${f}" data-veh="${i}" data-f="${f}" type="number" step="any" value="${esc(v[f])}" style="text-align:right;width:90px"></td>`).join("")}
    <td><select aria-label="Clase CAPUFE" data-veh="${i}" data-f="clase">${CLASES.map((c) => `<option${c === v.clase ? " selected" : ""}>${c}</option>`).join("")}</select></td>
    <td><button type="button" class="small ghost" data-veh-del="${i}" aria-label="Quitar vehículo">✕</button></td></tr>`).join("");
  $("#ext-body").innerHTML = draft.extras.map((x, i) => `<tr><td><input aria-label="Servicio" data-ext2="${i}" data-f="nombre" value="${esc(x.nombre)}"></td><td><input aria-label="Unidad" data-ext2="${i}" data-f="unidad" value="${esc(x.unidad)}"></td>
    <td class="n"><input aria-label="Precio" data-ext2="${i}" data-f="precio" type="number" step="any" value="${esc(x.precio)}" style="text-align:right;width:110px"></td><td><button type="button" class="small ghost" data-ext-del="${i}" aria-label="Quitar extra">✕</button></td></tr>`).join("");
  $("#emp-fields").innerHTML = EMP_FIELDS.map(([k, l]) => k === "condiciones"
    ? `<label for="e-${k}" style="grid-column:1/-1">${l}<textarea id="e-${k}" data-emp="${k}">${esc(draft.empresa[k])}</textarea></label>`
    : `<label for="e-${k}">${l}<input id="e-${k}" data-emp="${k}" value="${esc(draft.empresa[k])}"></label>`).join("");
}
$("#v-parametros").addEventListener("input", (e) => {
  const t = e.target, ds = t.dataset; if (!draft) return;
  const num = (v) => (v === "" ? 0 : parseFloat(v));
  if (ds.p) draft.parametros[ds.p] = num(t.value) / +ds.m;
  else if (ds.pk) draft.paquetes[ds.pk][ds.f] = ds.f === "margen" ? num(t.value) / 100 : t.value;
  else if (ds.veh !== undefined) draft.vehiculos[+ds.veh][ds.f] = ["nombre", "clase"].includes(ds.f) ? t.value : num(t.value);
  else if (ds.ext2 !== undefined) draft.extras[+ds.ext2][ds.f] = ds.f === "precio" ? num(t.value) : t.value;
  else if (ds.emp) draft.empresa[ds.emp] = t.value;
});
$("#v-parametros").addEventListener("change", (e) => { if (e.target.tagName === "SELECT") e.target.dispatchEvent(new Event("input", { bubbles: true })); });
$("#v-parametros").addEventListener("click", (e) => {
  const v = e.target.dataset.vehDel, x = e.target.dataset.extDel;
  if (v !== undefined) { draft.vehiculos.splice(+v, 1); renderParamsKeep(draft); }
  if (x !== undefined) { draft.extras.splice(+x, 1); renderParamsKeep(draft); }
});
function renderParamsKeep(d) { const keep = state.cfg; state.cfg = d; renderParams(); state.cfg = keep; }
$("#veh-add").addEventListener("click", () => { draft.vehiculos.push({ nombre: "Nuevo vehículo", capacidad: 0, rendimiento: 0, mantenimiento: 0, depreciacion: 0, clase: "Verificar" }); renderParamsKeep(draft); });
$("#ext-add").addEventListener("click", () => { draft.extras.push({ nombre: "Nuevo extra", unidad: "por evento", precio: 0 }); renderParamsKeep(draft); });
$("#btn-param-save").addEventListener("click", async () => {
  const P = draft.parametros;
  if (P.margenMinimo > P.margenObjetivo) { say("#param-msg", "El margen mínimo no puede ser mayor que el objetivo.", "err"); return; }
  if (draft.vehiculos.some((v) => !v.nombre || !(v.rendimiento > 0))) { say("#param-msg", "Cada vehículo necesita nombre y rendimiento mayor a 0 km/L.", "err"); return; }
  try {
    await api("config_guardar", { doc: draft, antes: state.cfg.parametros });
    state.cfg = clone(draft); fillForm(); renderParams();
    say("#param-msg", "Parámetros guardados.", "ok");
  } catch (err) { say("#param-msg", errorTexto(err), "err"); }
});

// ================= Bandeja de solicitudes =================
const FILTROS = [["activas", "Por atender"], ["nueva", "Nuevas"], ["contactada", "Contactadas"], ["cotizada", "Cotizadas"], ["ganada", "Ganadas"], ["perdida", "Perdidas"], ["descartada", "Descartadas"], ["todas", "Todas"]];
function solsVisibles() { return state.sols.filter((s) => state.verPruebas || s.entorno !== "staging"); }
function renderSols() {
  const base = solsVisibles();
  const cuenta = (f) => f === "todas" ? base.length : f === "activas" ? base.filter((s) => ACTIVAS.includes(s.estatus)).length : base.filter((s) => s.estatus === f).length;
  $("#sol-filtros").innerHTML = FILTROS.map(([f, l]) => `<button type="button" class="small${state.solFiltro === f ? " on" : ""}" data-filtro="${f}" aria-pressed="${state.solFiltro === f}">${l} · ${cuenta(f)}</button>`).join("");
  const nuevas = base.filter((s) => s.estatus === "nueva").length;
  const badge = $("#badge-nuevas"); badge.textContent = nuevas; badge.hidden = !nuevas;
  const txt = ($("#sol-buscar").value || "").toLowerCase().trim();
  const lista = base.filter((s) => state.solFiltro === "todas" || (state.solFiltro === "activas" ? ACTIVAS.includes(s.estatus) : s.estatus === state.solFiltro))
    .filter((s) => !txt || [s.folio, s.nombre, s.telefono, s.correo, s.origen, s.destino].join(" ").toLowerCase().includes(txt));
  // Primero lo que toca hoy (próximo contacto vencido), luego lo más reciente.
  const h = hoy();
  const toca = (s) => ACTIVAS.includes(s.estatus) && s.proximo_contacto && s.proximo_contacto <= h;
  lista.sort((a, b) => (toca(b) - toca(a)) || String(b.creada).localeCompare(String(a.creada)));
  const pendientesHoy = base.filter(toca).length;
  $("#sol-resumen").textContent = `${lista.length} solicitud${lista.length === 1 ? "" : "es"}` + (pendientesHoy ? ` · ${pendientesHoy} con seguimiento para hoy o atrasado` : "") + (state.entorno === "staging" || state.verPruebas ? "" : " · las pruebas de la vista previa están ocultas");
  $("#sols").innerHTML = lista.length ? lista.map(tarjetaSol).join("") : `<p class="hint">No hay solicitudes en esta vista.</p>`;
}
function tarjetaSol(s) {
  const wa = waNumber(s.telefono);
  const atiende = (state.usuario || {}).nombre || "";
  const saludo = s.idioma === "en"
    ? `Hi ${s.nombre}, this is ${atiende} from Marmotour. We received your request ${s.folio} for ${s.destino} on ${fechaCorta(s.fecha_viaje)}.`
    : `Hola ${s.nombre}, soy ${atiende} de Marmotour. Recibimos tu solicitud ${s.folio} para ${s.destino} el ${fechaCorta(s.fecha_viaje)}.`;
  const creada = new Date(String(s.creada).replace(" ", "T"));
  const tags = [
    s.entorno === "staging" ? `<span class="tag prueba">Prueba</span>` : "",
    s.idioma && s.idioma !== "es" ? `<span class="tag">${esc(s.idioma.toUpperCase())}</span>` : "",
    s.factura ? `<span class="tag">Factura</span>` : "",
    ACTIVAS.includes(s.estatus) && s.proximo_contacto && s.proximo_contacto <= hoy() ? `<span class="tag hoy">Seguimiento ${s.proximo_contacto < hoy() ? "atrasado" : "hoy"}</span>` : "",
  ].join(" ");
  const hs = s.hora_salida ? ` ${s.hora_salida}` : "", hr = s.hora_regreso ? ` ${s.hora_regreso}` : "";
  const viaje = !s.redondo ? `${fechaCorta(s.fecha_viaje)}${hs} · solo ida` : s.fecha_regreso === s.fecha_viaje ? `${fechaCorta(s.fecha_viaje)}${hs} · regreso el mismo día${hr}` : `${fechaCorta(s.fecha_viaje)}${hs} → regreso ${s.fecha_regreso ? fechaCorta(s.fecha_regreso) : "sin fecha"}${hr}`;
  return `<article class="sol ${esc(s.estatus)}" data-sol="${s.id}">
    <div class="sol-head"><h3><span class="folio">${esc(s.folio)}</span>${esc(s.nombre)}</h3>
      <span class="hint">${tags} Recibida ${isNaN(creada) ? esc(s.creada) : creada.toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span></div>
    <dl class="sol-datos">
      <div><dt>Tipo</dt><dd>${esc(TIPOS_SOL[s.tipo] || s.tipo)}</dd></div>
      <div><dt>Viaje</dt><dd>${esc(viaje)}</dd></div>
      <div><dt>Pasajeros</dt><dd>${s.pasajeros >= 12 ? "12 o más (confirmar)" : s.pasajeros}</dd></div>
      <div><dt>Ruta</dt><dd>${esc(s.origen)} → ${esc(s.destino)}</dd></div>
      <div><dt>Teléfono</dt><dd><a href="tel:${esc(String(s.telefono).replace(/[^\d+]/g, ""))}">${esc(s.telefono)}</a></dd></div>
      <div><dt>Correo</dt><dd>${s.correo ? `<a href="mailto:${esc(s.correo)}">${esc(s.correo)}</a>` : "—"}</dd></div>
      ${s.cotizacion_folio ? `<div><dt>Cotización</dt><dd><button type="button" class="small" data-abrir-cot="${esc(s.cotizacion_folio)}">${esc(s.cotizacion_folio)}</button></dd></div>` : ""}
    </dl>
    <div class="sol-edit">
      <label>Estatus<select data-sol-f="estatus">${Object.entries(ESTATUS_SOL).map(([k, l]) => `<option value="${k}"${k === s.estatus ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      <label>Próximo contacto<input type="date" data-sol-f="proximo_contacto" value="${esc(s.proximo_contacto || "")}"></label>
      <label class="notas">Notas internas<textarea data-sol-f="notas" placeholder="Qué se habló, qué falta…">${esc(s.notas || "")}</textarea></label>
    </div>
    <div class="sol-acciones">
      <button type="button" class="primary small" data-cotizar="${s.id}">${s.cotizacion_folio ? "Nueva cotización" : "Cotizar"}</button>
      ${wa ? `<a class="linkbtn small" href="https://wa.me/${wa}?text=${encodeURIComponent(saludo)}" target="_blank" rel="noopener" data-contacto="${s.id}">WhatsApp</a>` : ""}
      <a class="linkbtn small" href="tel:${esc(String(s.telefono).replace(/[^\d+]/g, ""))}" data-contacto="${s.id}">Llamar</a>
      <span class="msg" data-sol-msg="${s.id}"></span>
    </div>
  </article>`;
}
async function actualizarSol(id, cambios) {
  const s = state.sols.find((x) => x.id === id); if (!s) return;
  const m = $(`[data-sol-msg="${id}"]`);
  try {
    await api("solicitud_actualizar", Object.assign({ id }, cambios));
    Object.assign(s, cambios);
    if (m) { m.textContent = "Guardado."; m.className = "msg ok"; setTimeout(() => { if (m.isConnected) m.textContent = ""; }, 2000); }
    if ("estatus" in cambios || "proximo_contacto" in cambios) renderSols();
  } catch (e) { if (m) { m.textContent = errorTexto(e); m.className = "msg err"; } }
}
$("#sols").addEventListener("change", (e) => {
  const f = e.target.dataset.solF; if (!f) return;
  const id = +e.target.closest("[data-sol]").dataset.sol;
  actualizarSol(id, { [f]: e.target.value });
});
$("#sols").addEventListener("click", (e) => {
  const c = e.target.closest("[data-cotizar]"), a = e.target.closest("[data-abrir-cot]"), k = e.target.closest("[data-contacto]");
  if (c) cotizarSolicitud(+c.dataset.cotizar);
  if (a) abrirCotizacion(a.dataset.abrirCot, false);
  if (k) { const s = state.sols.find((x) => x.id === +k.dataset.contacto); if (s && s.estatus === "nueva") actualizarSol(s.id, { estatus: "contactada" }); }
});
$("#sol-filtros").addEventListener("click", (e) => { const b = e.target.closest("[data-filtro]"); if (!b) return; state.solFiltro = b.dataset.filtro; renderSols(); });
$("#sol-buscar").addEventListener("input", renderSols);
$("#sol-pruebas").addEventListener("change", (e) => { state.verPruebas = e.target.checked; renderSols(); });
$("#sol-recargar").addEventListener("click", () => cargar());

function cotizarSolicitud(id) {
  const s = state.sols.find((x) => x.id === id); if (!s) return;
  const q = nuevaQ();
  const cat = { aeropuerto: "Servicio aeroportuario", empresa: "Traslado sencillo", tour: "Viaje foráneo", evento: "Traslado sencillo" }[s.tipo] || "Traslado sencillo";
  Object.assign(q, {
    cliente: s.nombre, contacto: s.nombre, telefono: s.telefono, correo: s.correo || "", fecha: s.fecha_viaje, pasajeros: s.pasajeros,
    categoria: s.redondo && cat === "Traslado sencillo" ? "Viaje redondo" : cat, tipoViaje: s.redondo ? "redondo" : "sencillo",
    origen: s.origen, destino: s.destino, rutaNombre: "", solicitudId: s.id,
    horaSalida: s.hora_salida || "", fechaRegreso: s.redondo ? (s.fecha_regreso || s.fecha_viaje) : "", horaRegreso: s.hora_regreso || "",
    origenGeo: s.origen_geo || null, destinoGeo: s.destino_geo || null,
    notas: s.redondo && s.fecha_regreso && s.fecha_regreso !== s.fecha_viaje ? `Regreso: ${fechaLarga(s.fecha_regreso)}.` : ""
  });
  // Si ya hay una ruta guardada con el mismo origen y destino, se carga.
  const r = state.rutas.find((x) => String(x.origen).trim().toLowerCase() === s.origen.trim().toLowerCase() && String(x.destino).trim().toLowerCase() === s.destino.trim().toLowerCase());
  state.q = q;
  if (r) { cargarRuta(r); $("#ruta-cargar").value = r._id; } else { $("#ruta-cargar").value = ""; fillForm(); say("#sum-msg", ""); calcularAuto(); }
  location.hash = "#cotizar";
  window.scrollTo(0, 0);
}
function renderVinculo() {
  const el = $("#sol-vinculo"); const id = +state.q.solicitudId;
  const s = id ? state.sols.find((x) => x.id === id) : null;
  if (!s) { el.hidden = true; el.textContent = ""; return; }
  const dias = s.redondo && s.fecha_regreso ? Math.round((new Date(s.fecha_regreso) - new Date(s.fecha_viaje)) / 864e5) : 0;
  el.hidden = false;
  el.innerHTML = `Cotizando la solicitud <b>${esc(s.folio)}</b> de ${esc(s.nombre)}.` + (s.factura ? " Pidió factura." : "")
    + (dias > 0 ? ` Regresa ${dias} día${dias === 1 ? "" : "s"} después: ajusta días de chófer y viáticos.` : "")
    + (s.idioma === "en" ? " Escribió en inglés." : "");
}

// ================= Cálculo automático (Google Maps: km, tráfico y casetas) =================
async function calcularAuto() {
  const q = state.q, btn = $("#btn-auto");
  const geo = (g) => g && isFinite(+g.lat) && isFinite(+g.lng) ? { lat: +g.lat, lng: +g.lng } : {};
  const puntos = [Object.assign({ texto: q.origen }, geo(q.origenGeo))]
    .concat(paradasLimpias(q).map((x) => ({ texto: x })))
    .concat([Object.assign({ texto: q.destino }, geo(q.destinoGeo))]);
  if (!String(q.origen).trim() || !String(q.destino).trim()) { say("#auto-msg", "Escribe origen y destino primero.", "err"); return; }
  const body = { puntos, fecha: q.fecha, hora: q.horaSalida, redondo: q.tipoViaje === "redondo",
    fecha_regreso: q.fechaRegreso || q.fecha, hora_regreso: q.horaRegreso, base: state.cfg.empresa.base };
  btn.disabled = true; btn.classList.add("is-loading"); say("#auto-msg", "Calculando ruta, tráfico y casetas…");
  let j = null;
  try {
    const r = await fetch("api.php?accion=ruta_auto", { method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-CSRF": state.csrf }, body: JSON.stringify(body) });
    if (r.status === 401) { location.href = "login.php"; return; }
    j = await r.json();
  } catch { j = { ok: false, error: "Sin conexión con el servidor." }; }
  btn.disabled = false; btn.classList.remove("is-loading");
  if (!j || !j.ok) { say("#auto-msg", (j && j.error) || "No se pudo calcular la ruta.", "err"); return; }
  // Los tramos del formulario siguen el orden de los puntos; se llenan con lo que regresó el servidor.
  sincronizarTramos(q);
  const conRegreso = j.tramos.some((t) => t.km_reg !== undefined);
  q.tramos.forEach((t, i) => {
    const x = j.tramos[i]; if (!x) return;
    t.km = x.km; t.horas = x.horas;
    if (x.casetas_total !== null && x.casetas_total !== undefined) t.casetas = x.casetas.map((c) => ({ nombre: c.nombre, costo: c.costo }));
    t.ok = false;
    if (conRegreso) { t.kmR = x.km_reg; t.horasR = x.horas_reg; t.casetasR = (x.casetas_reg || []).map((c) => ({ nombre: c.nombre, costo: c.costo })); t.okR = false; }
  });
  q.simetrico = !conRegreso;
  q.mapsKmIda = j.total_km; q.mapsHorasIda = j.total_horas; q.mapsKmReg = "";
  q.capufeTotalIda = "";
  if (j.vacio) { q.kmVacio = j.vacio.km; if (j.vacio.casetas !== null && j.vacio.casetas !== undefined) q.casetasVacio = j.vacio.casetas; }
  q.casetasFecha = hoy(); q.kmBase = "tramos";
  q.auto = { fecha: hoy(), trafico: !!j.trafico, casetas: j.casetas_fuente };
  $$("[data-q]").forEach((el) => { el.value = q[el.dataset.q] ?? ""; });
  $("#q-simetrico").checked = q.simetrico;
  firmaTramos = ""; recalc();
  const h = (v) => (+v || 0).toLocaleString("es-MX", { maximumFractionDigits: 1 });
  const lineas = [`Listo: ${h(j.total_km)} km y ${h(j.total_horas)} h de ida${j.trafico ? " con tráfico para la salida indicada" : " (sin tráfico)"}.`,
    j.vacio ? `En vacío desde la base: ${h(j.vacio.km)} km.` : "",
    "Casetas: Google Maps, tarifa de auto.",
    "Revisa cada tramo y márcalo como revisado."].concat(j.avisos || []).filter(Boolean);
  say("#auto-msg", lineas.join("\n"), (j.avisos || []).length ? "" : "ok");
}
$("#btn-auto").addEventListener("click", calcularAuto);

// ================= Choferes, unidades y próximos servicios =================
function diasHasta(iso) { const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); const t = new Date(); return Math.round((new Date(y, m - 1, d) - new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 864e5); }
function cuando(n) { return n === 0 ? "Hoy" : n === 1 ? "Mañana" : `En ${n} días`; }
function proximosServicios() {
  return state.cots.filter((c) => c.estatus === "Aceptada" && c.q && c.q.fecha && diasHasta(c.q.fecha) >= 0)
    .sort((a, b) => (a.q.fecha + (a.q.horaSalida || "")).localeCompare(b.q.fecha + (b.q.horaSalida || "")));
}
function etiquetaUnidad(u) { return [u.modelo, u.color, u.placas].filter(Boolean).join(" · ") + (u.propia ? "" : " (aliado)"); }
function idiomaDe(c) { const s = c.q.solicitudId ? state.sols.find((x) => x.id === +c.q.solicitudId) : null; return s && s.idioma === "en" ? "en" : "es"; }
function msgCliente(c, ch, u) {
  const q = c.q, nombre = q.contacto || q.cliente, hora = q.horaSalida || "";
  const unidad = [u.modelo, u.color && (idiomaDe(c) === "en" ? `${u.color}` : `color ${u.color}`), u.placas && (idiomaDe(c) === "en" ? `plates ${u.placas}` : `placas ${u.placas}`)].filter(Boolean).join(", ");
  if (idiomaDe(c) === "en") {
    const f = new Date(q.fecha + "T12:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
    return `Hi ${nombre}, this is Marmotour confirming your trip ${c.folio} on ${f}.\nYour driver will be ${ch.nombre}, who will pick you up${hora ? ` at ${hora}` : ""} at ${q.origen}.\nVehicle: ${unidad}.\nIf you have any questions, just reply here. Have a great trip!`;
  }
  return `Hola ${nombre}, te escribimos de Marmotour para confirmar tu servicio ${c.folio} del ${fechaLarga(q.fecha)}.\nTu chofer será ${ch.nombre} y te recogerá${hora ? ` a las ${hora}` : ""} en ${q.origen}.\nUnidad: ${unidad}.\nCualquier duda, escríbenos por aquí. ¡Buen viaje!`;
}
function msgChofer(c, ch, u) {
  const q = c.q, stops = [q.origen, ...paradasLimpias(q), q.destino];
  return [
    `*Servicio ${c.folio}*`,
    `Fecha: ${fechaLarga(q.fecha)}${q.horaSalida ? ", " + q.horaSalida + " h" : ""}`,
    `Recoger en: ${q.origen}`,
    paradasLimpias(q).length ? `Paradas: ${paradasLimpias(q).join(" → ")}` : null,
    `Destino: ${q.destino}`,
    q.tipoViaje === "redondo" ? `Regreso: ${q.fechaRegreso ? fechaLarga(q.fechaRegreso) : "mismo día"}${q.horaRegreso ? ", " + q.horaRegreso + " h" : ""}` : "Solo ida",
    `Pasajeros: ${q.pasajeros || "-"}`,
    `Cliente: ${q.contacto || q.cliente} · ${q.telefono}`,
    u ? `Unidad: ${etiquetaUnidad(u)}` : null,
    mapsUrl(stops) ? `Ruta: ${mapsUrl(stops)}` : null,
    q.notas ? `Notas: ${q.notas}` : null,
  ].filter(Boolean).join("\n");
}
function renderChoferes() {
  const fechaHora = (v) => v ? new Date(String(v).replace(" ", "T")).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  const activosC = state.choferes.filter((x) => x.activo), activosU = state.unidades.filter((x) => x.activo);
  const servs = proximosServicios();
  const pendientes = servs.filter((c) => diasHasta(c.q.fecha) <= 1 && !(state.asig[c.folio] || {}).aviso_cliente).length;
  const badge = $("#badge-servicios"); badge.textContent = pendientes; badge.hidden = !pendientes;
  $("#servs").innerHTML = servs.length ? servs.map((c) => {
    const q = c.q, a = state.asig[c.folio] || {}, n = diasHasta(q.fecha);
    const ch = state.choferes.find((x) => x.id === a.chofer_id), u = state.unidades.find((x) => x.id === a.unidad_id);
    const waCli = waNumber(q.telefono), waCho = ch ? waNumber(ch.telefono) : "";
    const avisos = [];
    if (ch && ch.licencia_vigencia && ch.licencia_vigencia < q.fecha) avisos.push(`La licencia de ${esc(ch.nombre)} vence antes del servicio.`);
    if (u && +q.pasajeros > u.capacidad) avisos.push(`${q.pasajeros} pasajeros no caben en esta unidad (${u.capacidad}).`);
    if (!waCli) avisos.push("El teléfono del cliente no es válido para WhatsApp.");
    const opt = (lista, sel, txt) => `<option value="">— Elegir —</option>` + lista.map((x) => `<option value="${x.id}"${x.id === sel ? " selected" : ""}>${esc(txt(x))}</option>`).join("")
      + (sel && !lista.some((x) => x.id === sel) ? `<option value="${sel}" selected>(inactivo)</option>` : "");
    const listo = a.aviso_cliente && a.aviso_chofer;
    return `<article class="serv${listo ? " listo" : n <= 1 ? " pronto" : ""}" data-folio="${esc(c.folio)}">
      <div class="serv-head"><h3><span class="folio">${esc(c.folio)}</span>${esc(q.contacto || q.cliente)}</h3>
        <span class="hint"><b>${cuando(n)}</b> · ${esc(fechaCorta(q.fecha))}${q.horaSalida ? " · " + esc(q.horaSalida) : ""} · ${esc(q.pasajeros || "-")} pax</span></div>
      <p class="hint" style="margin:0">${esc(rutaTexto(q, " → "))}${q.tipoViaje === "redondo" ? " · viaje redondo" : ""}</p>
      <div class="serv-asig">
        <label>Chofer<select data-asig="chofer_id">${opt(activosC, a.chofer_id, (x) => x.nombre)}</select></label>
        <label>Unidad<select data-asig="unidad_id">${opt(activosU, a.unidad_id, etiquetaUnidad)}</select></label>
      </div>
      ${avisos.length ? `<p class="warn-txt" style="margin:0">${avisos.join(" ")}</p>` : ""}
      <div class="inline">
        ${ch && u && waCli ? `<a class="linkbtn small primary" target="_blank" rel="noopener" data-aviso="cliente" href="https://wa.me/${waCli}?text=${encodeURIComponent(msgCliente(c, ch, u))}">Avisar al cliente</a>` : `<span class="linkbtn small disabled" title="Elige chofer y unidad">Avisar al cliente</span>`}
        ${a.aviso_cliente ? `<span class="ok-txt">✓ Cliente avisado ${esc(fechaHora(a.aviso_cliente))}</span>` : ""}
        ${ch && waCho ? `<a class="linkbtn small" target="_blank" rel="noopener" data-aviso="chofer" href="https://wa.me/${waCho}?text=${encodeURIComponent(msgChofer(c, ch, u))}">Enviar servicio al chofer</a>` : `<span class="linkbtn small disabled" title="Elige chofer">Enviar servicio al chofer</span>`}
        ${a.aviso_chofer ? `<span class="ok-txt">✓ Chofer avisado ${esc(fechaHora(a.aviso_chofer))}</span>` : ""}
        <button type="button" class="small ghost" data-abrir-cot="${esc(c.folio)}">Ver cotización</button>
      </div>
    </article>`;
  }).join("") : `<p class="hint">No hay servicios aceptados próximos. Cuando marques una cotización como "Aceptada" en Historial, aparecerá aquí.</p>`;
  const filaC = (x) => `<tr data-chofer="${x.id || ""}">
    <td><input data-f="nombre" value="${esc(x.nombre || "")}" placeholder="Nombre completo" aria-label="Nombre"></td>
    <td><input data-f="telefono" value="${esc(x.telefono || "")}" placeholder="55 1234 5678" inputmode="tel" aria-label="WhatsApp"></td>
    <td><input data-f="licencia_vigencia" type="date" value="${esc(x.licencia_vigencia || "")}" aria-label="Licencia vence"></td>
    <td><input data-f="notas" value="${esc(x.notas || "")}" aria-label="Notas"></td>
    <td><input data-f="activo" type="checkbox"${x.activo !== 0 ? " checked" : ""} aria-label="Activo" style="width:auto"></td>
    <td><button type="button" class="small${x.id ? "" : " primary"}" data-guardar-chofer>${x.id ? "Guardar" : "Agregar"}</button></td></tr>`;
  $("#chof-body").innerHTML = state.choferes.map(filaC).join("") + filaC({ activo: 1 });
  const filaU = (x) => `<tr data-unidad="${x.id || ""}">
    <td><input data-f="modelo" value="${esc(x.modelo || "")}" placeholder="Toyota Hiace 2025" aria-label="Modelo"></td>
    <td><input data-f="placas" value="${esc(x.placas || "")}" aria-label="Placas"></td>
    <td><input data-f="color" value="${esc(x.color || "")}" aria-label="Color"></td>
    <td class="n"><input data-f="capacidad" type="number" min="1" max="99" value="${esc(x.capacidad || 11)}" style="width:70px;text-align:right" aria-label="Pasajeros"></td>
    <td class="n"><input data-f="anio_modelo" type="number" min="1980" max="2100" value="${esc(x.anio_modelo || "")}" placeholder="2025" style="width:84px;text-align:right" aria-label="Año modelo"></td>
    <td><input data-f="propia" type="checkbox"${x.propia !== 0 ? " checked" : ""} aria-label="Propia" style="width:auto"></td>
    <td><input data-f="verif_aplica" type="checkbox"${x.verif_aplica !== 0 ? " checked" : ""} aria-label="Verifica SCT" style="width:auto"></td>
    <td><input data-f="notas" value="${esc(x.notas || "")}" aria-label="Notas"></td>
    <td><input data-f="activo" type="checkbox"${x.activo !== 0 ? " checked" : ""} aria-label="Activa" style="width:auto"></td>
    <td><button type="button" class="small${x.id ? "" : " primary"}" data-guardar-unidad>${x.id ? "Guardar" : "Agregar"}</button></td></tr>`;
  $("#unid-body").innerHTML = state.unidades.map(filaU).join("") + filaU({ activo: 1, propia: 1, capacidad: 11, verif_aplica: 1 });
  const conVerif = state.unidades.filter((x) => x.activo && x.verif && x.verif.estado !== "no_aplica");
  $("#verifs").innerHTML = conVerif.length ? conVerif.map((x) => {
    const v = x.verif, puedeMarcar = ["en_periodo", "vencida", "proxima"].includes(v.estado);
    return `<article class="serv ${esc(v.estado)}" data-unidad-verif="${x.id}" data-anio="${v.anio || ""}">
      <div class="serv-head"><h3>${esc(x.modelo)} <span class="hint">· ${esc(x.placas || "sin placas")}</span></h3>
        <span class="hint">${v.digito !== undefined ? `Dígito ${esc(v.digito)} · ${esc(v.meses)}` : ""}</span></div>
      <p class="est-txt ${esc(v.estado)}" style="margin:0">${esc(v.texto)}</p>
      ${puedeMarcar ? `<div class="inline"><label class="inline" style="gap:6px">Verificada el <input type="date" data-verif-fecha value="${hoy()}" max="${hoy()}" style="width:auto"></label><button type="button" class="small primary" data-verif-marcar>Marcar verificada ${v.anio}</button></div>` : ""}
      ${v.estado === "verificada" ? `<div><button type="button" class="small ghost" data-verif-deshacer>Deshacer</button></div>` : ""}
    </article>`;
  }).join("") : `<p class="hint">Agrega tus unidades con placas para ver su periodo de verificación.</p>`;
  const verifPend = conVerif.filter((x) => ["en_periodo", "vencida"].includes(x.verif.estado)).length;
  badge.textContent = pendientes + verifPend; badge.hidden = !(pendientes + verifPend);
}
function leerFila(tr) {
  const o = {};
  tr.querySelectorAll("[data-f]").forEach((el) => { o[el.dataset.f] = el.type === "checkbox" ? el.checked : el.value; });
  return o;
}
$("#chof-body").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-guardar-chofer]"); if (!b) return;
  const tr = b.closest("tr"), d = Object.assign(leerFila(tr), { id: +tr.dataset.chofer || 0 });
  if (d.nombre.trim().length < 2 || d.telefono.replace(/\D/g, "").length < 10) { say("#chof-msg", "Escribe el nombre y un WhatsApp de 10 dígitos.", "err"); return; }
  try { const j = await api("chofer_guardar", d); d.id = j.id; d.activo = d.activo ? 1 : 0;
    const i = state.choferes.findIndex((x) => x.id === d.id); if (i >= 0) state.choferes[i] = d; else state.choferes.push(d);
    renderChoferes(); say("#chof-msg", `${d.nombre} guardado.`, "ok");
  } catch (err) { say("#chof-msg", errorTexto(err), "err"); }
});
$("#verifs").addEventListener("click", async (e) => {
  const mk = e.target.closest("[data-verif-marcar]"), un = e.target.closest("[data-verif-deshacer]");
  if (!mk && !un) return;
  const art = e.target.closest("[data-unidad-verif]");
  const body = { unidad_id: +art.dataset.unidadVerif, anio: +art.dataset.anio };
  if (un) body.deshacer = true; else body.fecha = art.querySelector("[data-verif-fecha]").value;
  try { await api("unidad_verificada", body); await cargar(true); say("#verif-msg", un ? "Se quitó la verificación." : "Verificación registrada.", "ok"); }
  catch (err) { say("#verif-msg", errorTexto(err), "err"); }
});
$("#unid-body").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-guardar-unidad]"); if (!b) return;
  const tr = b.closest("tr"), d = Object.assign(leerFila(tr), { id: +tr.dataset.unidad || 0 });
  if (d.modelo.trim().length < 2 || !(+d.capacidad >= 1)) { say("#unid-msg", "Escribe el modelo y cuántos pasajeros lleva.", "err"); return; }
  try { const j = await api("unidad_guardar", d); d.id = j.id; d.capacidad = +d.capacidad; d.propia = d.propia ? 1 : 0; d.activo = d.activo ? 1 : 0; d.placas = d.placas.toUpperCase();
    const i = state.unidades.findIndex((x) => x.id === d.id); if (i >= 0) state.unidades[i] = d; else state.unidades.push(d);
    await cargar(true); say("#unid-msg", "Unidad guardada.", "ok");
  } catch (err) { say("#unid-msg", errorTexto(err), "err"); }
});
async function guardarAsignacion(folio, cambios) {
  try { const j = await api("asignacion_guardar", Object.assign({ folio }, cambios)); state.asig[folio] = j.asignacion; renderChoferes(); }
  catch (err) { setStatus(errorTexto(err)); }
}
$("#servs").addEventListener("change", (e) => {
  const k = e.target.dataset.asig; if (!k) return;
  guardarAsignacion(e.target.closest("[data-folio]").dataset.folio, { [k]: e.target.value });
});
$("#servs").addEventListener("click", (e) => {
  const av = e.target.closest("[data-aviso]"), ab = e.target.closest("[data-abrir-cot]");
  if (av) guardarAsignacion(av.closest("[data-folio]").dataset.folio, { ["aviso_" + av.dataset.aviso]: true });
  if (ab) abrirCotizacion(ab.dataset.abrirCot, false);
});

// ================= Modo claro / oscuro =================
function pintarTema() {
  const oscuro = document.documentElement.dataset.tema === "oscuro";
  const b = $("#btn-tema"); b.textContent = oscuro ? "Modo claro" : "Modo oscuro"; b.setAttribute("aria-pressed", String(oscuro));
}
$("#btn-tema").addEventListener("click", () => {
  const nuevo = document.documentElement.dataset.tema === "oscuro" ? "claro" : "oscuro";
  document.documentElement.dataset.tema = nuevo;
  try { localStorage.setItem("mt_tema", nuevo); } catch { /* sin almacenamiento: dura hasta recargar */ }
  pintarTema();
});
pintarTema();

// ================= Arranque =================
route(); renderParams(); renderRutas(); renderHist(); fillForm();
cargar();
// Revisa solicitudes nuevas cada 2 minutos, salvo que se esté escribiendo o cotizando.
setInterval(() => {
  const escribiendo = document.activeElement && document.activeElement.closest && document.activeElement.closest("#sols, #sol-buscar");
  if (document.visibilityState === "visible" && !escribiendo && !["#cotizar", "#parametros", "#choferes"].includes(location.hash)) cargar(true);
}, 120000);
