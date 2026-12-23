/* Marmotour — comportamiento del sitio. Sin dependencias. */
(function () {
  "use strict";
  var CFG = window.MARMOTOUR || {};
  var Q = CFG.quote || {};
  var loadedAt = Date.now();

  function track(name, params) {
    window.dataLayer = window.dataLayer || [];
    var ev = { event: name };
    for (var k in params) if (Object.prototype.hasOwnProperty.call(params, k)) ev[k] = params[k];
    window.dataLayer.push(ev);
  }

  /* Enlaces medidos: WhatsApp, teléfono, redes */
  document.addEventListener("click", function (e) {
    var a = e.target.closest && e.target.closest("[data-track]");
    if (a) track(a.getAttribute("data-track"), { link_location: a.getAttribute("data-location") || "" });
  });

  /* Menú móvil */
  var toggle = document.querySelector(".menu-toggle");
  var menu = document.getElementById("menu");
  if (toggle && menu) {
    toggle.addEventListener("click", function () {
      var open = menu.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", open ? "true" : "false");
      toggle.setAttribute("aria-label", toggle.getAttribute(open ? "data-close" : "data-open"));
    });
    menu.addEventListener("click", function (e) {
      if (e.target.closest("a")) { menu.classList.remove("is-open"); toggle.setAttribute("aria-expanded", "false"); }
    });
  }

  /* Aviso de cookies (informativo, no bloquea la analítica) */
  var cookies = document.querySelector(".cookies");
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (err) { return null; } }
  if (cookies) {
    if (!store("mt_cookies")) cookies.hidden = false;
    document.addEventListener("click", function (e) {
      if (e.target.closest("[data-cookies-ok]")) { store("mt_cookies", "ok"); cookies.hidden = true; }
      if (e.target.closest("[data-cookies-open]")) { cookies.hidden = false; }
    });
  }


  /* Filtro de rutas por tiempo de trayecto */
  var filterBox = document.querySelector("[data-filters]");
  if (filterBox) {
    var tiles = document.querySelectorAll("[data-grupo]");
    var countEl = document.querySelector("[data-count]");
    filterBox.addEventListener("click", function (e) {
      var b = e.target.closest("[data-filter]"); if (!b) return;
      var id = b.getAttribute("data-filter"), n = 0;
      filterBox.querySelectorAll("[data-filter]").forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
      tiles.forEach(function (t) { var show = id === "todas" || t.getAttribute("data-grupo") === id; t.hidden = !show; if (show) n++; });
      if (countEl) countEl.textContent = n + " " + countEl.getAttribute(n === 1 ? "data-one" : "data-many");
    });
  }

  /* Índice de páginas legales, construido desde los títulos */
  var toc = document.querySelector("[data-toc] ol");
  var prose = document.querySelector("[data-prose]");
  if (toc && prose) {
    prose.querySelectorAll("h2[id]").forEach(function (h) {
      var li = document.createElement("li"), a = document.createElement("a");
      a.href = "#" + h.id; a.textContent = h.textContent; li.appendChild(a); toc.appendChild(li);
    });
    if (!toc.children.length) toc.parentNode.hidden = true;
  }

  /* Formulario de socios comerciales */
  var pform = document.querySelector("[data-partner-form]");
  if (pform) {
    var pstatus = pform.querySelector("[data-form-status]");
    pform.addEventListener("submit", function (e) {
      e.preventDefault();
      var bad = null;
      pform.querySelectorAll("input[data-err]").forEach(function (inp) {
        var v = inp.value.trim(), msg = "";
        if (inp.name === "telefono") msg = v.replace(/\D/g, "").length < 10 ? inp.getAttribute("data-err") : "";
        else if (inp.type === "email") msg = v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? inp.getAttribute("data-err") : "";
        else msg = v.length < 2 ? inp.getAttribute("data-err") : "";
        var err = document.getElementById(inp.id + "-err");
        if (err) err.textContent = msg;
        if (msg) { inp.setAttribute("aria-invalid", "true"); if (!bad) bad = inp; } else inp.removeAttribute("aria-invalid");
      });
      if (bad) { bad.focus(); return; }
      pform.t.value = String(Math.round((Date.now() - loadedAt) / 1000));
      var btn = pform.querySelector('[type="submit"]');
      btn.disabled = true; btn.classList.add("is-loading"); pstatus.textContent = pform.getAttribute("data-sending");
      pstatus.classList.remove("error");
      fetch(pform.action, { method: "POST", body: new FormData(pform), headers: { Accept: "application/json" } })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          if (!j || !j.ok) throw new Error("send");
          var msg = document.createElement("p"); msg.className = "done-msg"; msg.setAttribute("tabindex", "-1");
          msg.textContent = pform.getAttribute("data-done"); pform.appendChild(msg); pform.classList.add("is-done"); msg.focus();
          track("generate_lead", { method: "socios" });
        })
        .catch(function () { pstatus.textContent = pform.getAttribute("data-error"); pstatus.classList.add("error"); })
        .then(function () { btn.disabled = false; btn.classList.remove("is-loading"); });
    });
  }

  /* Cotizador en 3 pasos */
  var form = document.querySelector("[data-quote]");
  if (!form) return;
  var panels = form.querySelectorAll("[data-panel]");
  var label = form.querySelector("[data-step-label]");
  var bar = form.querySelector("[data-progress]");
  var done = form.querySelector("[data-done]");
  var status = form.querySelector("[data-form-status]");
  var step = 1;
  var started = false;
  var E = Q.errors || {};

  function show(n, focus) {
    step = n;
    for (var i = 0; i < panels.length; i++) panels[i].classList.toggle("is-active", Number(panels[i].getAttribute("data-panel")) === n);
    if (label) label.textContent = (Q.step || "Paso") + " " + n + " " + (Q.of || "de") + " 3";
    if (bar) bar.style.width = (n / 3 * 100) + "%";
    if (focus) {
      var first = form.querySelector('[data-panel="' + n + '"] input:not([type=hidden]):not(.hp)');
      if (first) first.focus();
    }
  }

  function setError(input, msg) {
    var err = document.getElementById(input.id + "-err");
    if (msg) { input.setAttribute("aria-invalid", "true"); input.setAttribute("aria-describedby", input.id + "-err"); }
    else { input.removeAttribute("aria-invalid"); input.removeAttribute("aria-describedby"); }
    if (err) err.textContent = msg || "";
    // La nota gris de la fecha mínima se oculta mientras se muestra un error en la fecha (evita el texto repetido).
    if (input.name === "fecha") { var h = form.querySelector("[data-min-hint]"); if (h) h.hidden = !!msg || minDate() === today(); }
    return !msg;
  }

  function today() { var d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); }
  // Primera fecha cotizable: hoy o la de data/site.yml (fecha_minima), la que sea mayor.
  function minDate() { var m = form.getAttribute("data-min-date") || "", t = today(); return m > t ? m : t; }

  function check(input) {
    var v = (input.value || "").trim();
    switch (input.name) {
      case "fecha": return setError(input, !v ? E.date : (v < today() ? E.date_past : (v < minDate() ? E.date_unavailable : "")));
      case "pasajeros": var n = Number(v); return setError(input, (!v || n < 1 || n > 99 || Math.floor(n) !== n) ? E.pax : "");
      case "origen": return setError(input, v.length < 3 ? E.origin : "");
      case "destino": return setError(input, v.length < 3 ? E.destination : "");
      case "nombre": return setError(input, v.length < 2 ? E.name : "");
      case "telefono": return setError(input, v.replace(/\D/g, "").length < 10 ? E.phone : "");
      case "correo": return setError(input, v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? E.email : "");
      case "hora_salida": return setError(input, !/^\d{2}:\d{2}$/.test(v) ? E.time : "");
      case "hora_regreso":
        if (!form.redondo.checked || !v) return setError(input, "");
        return setError(input, form.fecha_regreso.value === form.fecha.value && form.hora_salida.value && v <= form.hora_salida.value ? E.return_time_before : "");
      case "fecha_regreso":
        if (!form.redondo.checked) return setError(input, "");
        return setError(input, !v ? E.return_date : (form.fecha.value && v < form.fecha.value ? E.return_before : ""));
    }
    return true;
  }

  function validPanel(n) {
    var inputs = form.querySelectorAll('[data-panel="' + n + '"] input[name]');
    var firstBad = null;
    for (var i = 0; i < inputs.length; i++) if (!check(inputs[i]) && !firstBad) firstBad = inputs[i];
    if (firstBad) firstBad.focus();
    return !firstBad;
  }

  document.documentElement.classList.add("js");
  var dateInput = form.querySelector('[name="fecha"]');
  if (dateInput) dateInput.min = minDate();
  var minHint = form.querySelector("[data-min-hint]");
  if (minHint) minHint.hidden = minDate() === today();
  show(1, false);

  /* Tipo y destino precargados: página de ruta (data-preset-*) o enlace con ?tipo=&destino= */
  function preset(tipo, destino) {
    if (tipo) { var rr = form.querySelector('input[name="tipo"][value="' + tipo + '"]'); if (rr) rr.checked = true; }
    if (destino && form.destino && !form.destino.value) form.destino.value = destino;
  }
  var presetBox = document.querySelector("[data-preset-type]");
  if (presetBox) preset(presetBox.getAttribute("data-preset-type"), presetBox.getAttribute("data-preset-destination"));
  try {
    var params = new URLSearchParams(window.location.search);
    preset(params.get("tipo"), params.get("destino"));
  } catch (err) { /* navegador sin URLSearchParams */ }

  /* Regreso del envío sin JavaScript (?cotizacion=enviada | error) */
  var qs = window.location.search;
  if (qs.indexOf("cotizacion=enviada") > -1) { form.classList.add("is-done"); for (var p = 0; p < panels.length; p++) panels[p].classList.remove("is-active"); done.hidden = false; }
  else if (qs.indexOf("cotizacion=error") > -1) { show(3, false); status.textContent = E.send || "Error"; status.classList.add("error"); }

  form.addEventListener("click", function (e) {
    if (e.target.closest("[data-next]")) {
      if (step === 1 && !started) { started = true; track("form_start", { tipo_viaje: form.tipo.value }); }
      if (step > 1 && !validPanel(step)) return;
      track("form_step", { step: step + 1, tipo_viaje: form.tipo.value });
      show(step + 1, true);
    }
    if (e.target.closest("[data-back]")) show(step - 1, true);
    if (e.target.closest("[data-restart]")) {
      form.reset(); form.querySelectorAll('input[type="hidden"][name$="_lat"], input[type="hidden"][name$="_lng"], input[type="hidden"][name$="_pid"]').forEach(function (h) { h.value = ""; }); form.classList.remove("is-done"); done.hidden = true; started = false; syncReturn();
      if (dateInput) dateInput.min = minDate();
      show(1, true);
    }
  });

  form.addEventListener("input", function (e) {
    if (e.target.getAttribute("aria-invalid") === "true") check(e.target);
  });

  /* Fecha de regreso: aparece solo con viaje redondo */
  var returnWrap = form.querySelector("[data-return-field]");
  var returnInput = form.fecha_regreso;
  function syncReturn() {
    if (!returnWrap) return;
    var on = form.redondo.checked;
    returnWrap.classList.toggle("is-visible", on);
    returnInput.required = on;
    returnInput.min = form.fecha.value || minDate();
    if (on && !returnInput.value && form.fecha.value) returnInput.value = form.fecha.value;
    if (!on) { returnInput.value = ""; setError(returnInput, ""); form.hora_regreso.value = ""; setError(form.hora_regreso, ""); }
  }
  form.addEventListener("change", function (e) {
    if (e.target === form.redondo) { syncReturn(); if (form.redondo.checked) returnInput.focus(); }
    if (e.target === form.fecha) {
      // Algunos calendarios (iPhone/Safari) ignoran "min": si eligen una fecha anterior, se borra y se avisa.
      var fv = form.fecha.value;
      if (fv && fv < minDate()) { form.fecha.value = ""; setError(form.fecha, fv < today() ? E.date_past : E.date_unavailable); }
      else if (form.fecha.value) setError(form.fecha, "");
      syncReturn();
    }
    if (e.target === returnInput && returnInput.value && returnInput.value < (form.fecha.value || minDate())) { returnInput.value = ""; setError(returnInput, E.return_before); }
  });
  syncReturn();

  /* Botones de otras secciones que preseleccionan tipo o destino */
  document.addEventListener("click", function (e) {
    var a = e.target.closest("[data-quote-type]");
    if (!a) return;
    var radio = form.querySelector('input[name="tipo"][value="' + a.getAttribute("data-quote-type") + '"]');
    if (radio) radio.checked = true;
    var dest = a.getAttribute("data-quote-destination");
    if (dest && form.destino && !form.destino.value) form.destino.value = dest;
    show(1, false);
    setTimeout(function () { var r = form.querySelector('input[name="tipo"]:checked'); if (r) r.focus({ preventScroll: true }); }, 400);
  });

  /* Direcciones sugeridas por Google Maps (Places API New). Sin llave o si Google falla, los campos siguen siendo texto libre. */
  var places = null, placesFailed = false, sessionToken = null;
  function loadPlaces() {
    if (places || placesFailed || !CFG.mapsKey) return Promise.resolve(places);
    return new Promise(function (resolve) {
      window.gm_authFailure = function () { placesFailed = true; resolve(null); };
      window.__mtMapsReady = function () {
        google.maps.importLibrary("places").then(function (lib) { places = lib; resolve(lib); }, function () { placesFailed = true; resolve(null); });
      };
      var sc = document.createElement("script");
      sc.src = "https://maps.googleapis.com/maps/api/js?key=" + encodeURIComponent(CFG.mapsKey) + "&v=weekly&loading=async&callback=__mtMapsReady&language=" + (CFG.lang || "es") + "&region=MX";
      sc.async = true;
      sc.onerror = function () { placesFailed = true; resolve(null); };
      document.head.appendChild(sc);
    });
  }
  function setupPlace(input) {
    var list = document.getElementById(input.id + "-list");
    var hid = { lat: form[input.name + "_lat"], lng: form[input.name + "_lng"], pid: form[input.name + "_pid"] };
    var items = [], active = -1, timer = null, seq = 0;
    function clearGeo() { hid.lat.value = ""; hid.lng.value = ""; hid.pid.value = ""; }
    function close() { list.hidden = true; list.innerHTML = ""; items = []; active = -1; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); }
    function mark(i) {
      active = i;
      for (var k = 0; k < list.children.length; k++) list.children[k].classList.toggle("is-active", k === i);
      if (i >= 0 && list.children[i]) input.setAttribute("aria-activedescendant", list.children[i].id); else input.removeAttribute("aria-activedescendant");
    }
    function render() {
      if (!items.length) { close(); return; }
      list.innerHTML = items.map(function (it, i) {
        var p = it.placePrediction;
        var main = p.mainText ? p.mainText.text : p.text.text, sec = p.secondaryText ? p.secondaryText.text : "";
        return '<li role="option" id="' + input.id + '-opt-' + i + '" data-i="' + i + '"><strong></strong><span></span></li>';
      }).join("") + '<li class="place-credit" aria-hidden="true">' + (Q.places_google || "Google Maps") + "</li>";
      items.forEach(function (it, i) {
        var p = it.placePrediction, li = list.children[i];
        li.querySelector("strong").textContent = p.mainText ? p.mainText.text : p.text.text;
        li.querySelector("span").textContent = p.secondaryText ? p.secondaryText.text : "";
      });
      list.hidden = false; input.setAttribute("aria-expanded", "true"); mark(-1);
    }
    function suggest() {
      var v = input.value.trim(), my = ++seq;
      if (v.length < 3) { close(); return; }
      loadPlaces().then(function (lib) {
        if (!lib || my !== seq) return;
        if (!sessionToken) sessionToken = new lib.AutocompleteSessionToken();
        lib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
          input: v, sessionToken: sessionToken, includedRegionCodes: ["mx"], language: CFG.lang || "es", region: "mx",
          locationBias: { center: { lat: 19.4326, lng: -99.1332 }, radius: 50000 }
        }).then(function (r) { if (my !== seq) return; items = (r.suggestions || []).filter(function (x) { return x.placePrediction; }).slice(0, 5); render(); }, close);
      });
    }
    function choose(i) {
      var p = items[i] && items[i].placePrediction; if (!p) return;
      var label = p.text.text;
      close();
      input.value = label.slice(0, 160); check(input);
      var place = p.toPlace();
      place.fetchFields({ fields: ["displayName", "formattedAddress", "location"] }).then(function () {
        var name = place.displayName || "", addr = place.formattedAddress || "";
        input.value = (addr && name && addr.indexOf(name) !== 0 ? name + ", " + addr : (addr || label)).slice(0, 160);
        if (place.location) { hid.lat.value = place.location.lat().toFixed(7); hid.lng.value = place.location.lng().toFixed(7); }
        hid.pid.value = place.id || "";
      }).catch(function () { /* se queda el texto elegido */ });
      sessionToken = null; /* la sesión termina al elegir */
    }
    input.addEventListener("focus", function () { loadPlaces(); });
    input.addEventListener("input", function () { clearGeo(); clearTimeout(timer); timer = setTimeout(suggest, 250); });
    input.addEventListener("keydown", function (e) {
      if (list.hidden) return;
      if (e.key === "ArrowDown") { e.preventDefault(); mark(Math.min(active + 1, items.length - 1)); }
      else if (e.key === "ArrowUp") { e.preventDefault(); mark(Math.max(active - 1, 0)); }
      else if (e.key === "Enter" && active >= 0) { e.preventDefault(); choose(active); }
      else if (e.key === "Escape") close();
    });
    input.addEventListener("blur", function () { setTimeout(close, 150); });
    list.addEventListener("mousedown", function (e) { var li = e.target.closest("[data-i]"); if (li) { e.preventDefault(); choose(Number(li.getAttribute("data-i"))); } });
  }
  form.querySelectorAll("[data-place]").forEach(setupPlace);

  function waMessage() {
    var F = Q.wa_fields || {};
    var tipo = form.querySelector('input[name="tipo"]:checked');
    var tipoName = tipo ? tipo.parentNode.querySelector("strong").textContent : "";
    var lines = [Q.wa_intro || "",
      "• " + F.type + ": " + tipoName,
      "• " + F.date + ": " + form.fecha.value + " " + form.hora_salida.value,
      "• " + F.pax + ": " + form.pasajeros.options[form.pasajeros.selectedIndex].text,
      "• " + F.origin + ": " + form.origen.value.trim(),
      "• " + F.destination + ": " + form.destino.value.trim(),
      "• " + F.round + ": " + (form.redondo.checked ? F.answer_yes + " (" + F.return_date + ": " + form.fecha_regreso.value + (form.hora_regreso.value ? " " + form.hora_regreso.value : "") + ")" : F.answer_no),
      "• " + F.name + ": " + form.nombre.value.trim()];
    return "https://wa.me/" + CFG.whatsapp + "?text=" + encodeURIComponent(lines.join("\n"));
  }

  function finish() {
    form.classList.add("is-done");
    for (var i = 0; i < panels.length; i++) panels[i].classList.remove("is-active");
    var link = done.querySelector("[data-wa-continue]");
    if (link) link.href = waMessage();
    done.hidden = false;
    done.focus();
    track("generate_lead", { method: "form", tipo_viaje: form.tipo.value });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (!validPanel(3)) return;
    form.t.value = String(Math.round((Date.now() - loadedAt) / 1000));
    var btn = form.querySelector('[type="submit"]');
    btn.disabled = true; btn.classList.add("is-loading"); btn.setAttribute("aria-busy", "true");
    form.classList.add("is-sending");
    status.textContent = Q.sending || "…";
    status.classList.remove("error");
    var backBtn = form.querySelector('[data-panel="3"] [data-back]');
    if (backBtn) backBtn.disabled = true;
    function idle() {
      btn.disabled = false; btn.classList.remove("is-loading"); btn.removeAttribute("aria-busy");
      form.classList.remove("is-sending"); if (backBtn) backBtn.disabled = false;
    }

    if (!CFG.backend) { setTimeout(function () { idle(); status.textContent = ""; finish(); }, 600); return; } /* vista previa sin servidor */

    fetch(CFG.endpoint, { method: "POST", body: new FormData(form), headers: { Accept: "application/json" } })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok || !res.j || !res.j.ok) throw new Error((res.j && res.j.error) || "send");
        status.textContent = "";
        finish();
      })
      .catch(function () {
        status.textContent = E.send || "Error";
        status.classList.add("error");
      })
      .then(idle);
  });
})();
