/* Bharat Clinical Pathlab: catalogue, search, basket, booking, UPI and tracking.
   One source of truth for every number: the basket state. Everything derived renders from it. */
(function () {
  "use strict";

  var CFG = window.BCPL_CONFIG, DICT = window.BCPL_I18N;
  var LS = { lang: "bcpl-lang", basket: "bcpl-basket", cat: "bcpl-cat-v1", preview: "bcpl-preview-bookings", consent: "bcpl-analytics", last: "bcpl-last-booking" };
  var CACHE_MS = 15 * 60 * 1000, PAGE = 12, MAX_RX = 5 * 1024 * 1024, MAX_RAW_IMAGE = 25 * 1024 * 1024;
  var ID_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

  var state = {
    lang: "en", tests: [], packages: [], byKey: {}, sample: false, loaded: false,
    q: "", cat: "all", shown: PAGE, basket: [], book: null
  };

  /* ---------- helpers ---------- */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function t(key, vars) {
    var s = (DICT[state.lang] && DICT[state.lang][key]) || DICT.en[key] || key;
    vars = vars || {};
    if (s.indexOf("{phone}") > -1 && vars.phone == null) vars.phone = phoneFmt();
    return s.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] != null ? vars[k] : m; });
  }
  var inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 });
  function money(n) { return inr.format(Number(n) || 0); }
  function phoneFmt() { var p = CFG.lab.phone; return p.slice(0, 5) + " " + p.slice(5); }
  function svg(id, cls) { return '<svg class="' + (cls || "ico-sm") + '" aria-hidden="true"><use href="#' + id + '"/></svg>'; }
  function nm(o) { return state.lang === "hi" && o.name_hi ? o.name_hi : o.name_en; }
  function fld(o, k) { return state.lang === "hi" && o[k + "_hi"] ? o[k + "_hi"] : o[k + "_en"]; }
  function yes(v) { return String(v).toLowerCase() === "yes" || v === true; }
  function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } }
  function load(k, d) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function toast(msg) {
    var el = $("#toast"); el.textContent = msg; el.classList.add("show");
    clearTimeout(toast._t); toast._t = setTimeout(function () { el.classList.remove("show"); }, 2400);
  }
  function waLink(text) { return "https://wa.me/" + CFG.lab.whatsapp + (text ? "?text=" + encodeURIComponent(text) : ""); }

  /* IST clock, regardless of the visitor's device timezone */
  function ist(d) {
    var p = {};
    new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" })
      .formatToParts(d || new Date()).forEach(function (x) { p[x.type] = x.value; });
    return { date: p.year + "-" + p.month + "-" + p.day, min: Number(p.hour) * 60 + Number(p.minute), wd: p.weekday };
  }
  function addDays(dateStr, n) {
    var d = new Date(dateStr + "T12:00:00+05:30"); d.setUTCDate(d.getUTCDate() + n);
    return ist(d).date;
  }
  function dayLabel(dateStr, idx) {
    var d = new Date(dateStr + "T12:00:00+05:30");
    var loc = state.lang === "hi" ? "hi-IN" : "en-IN";
    return {
      top: idx === 0 ? t("s2.today") : idx === 1 ? t("s2.tomorrow") : new Intl.DateTimeFormat(loc, { weekday: "short", timeZone: "Asia/Kolkata" }).format(d),
      num: new Intl.DateTimeFormat("en-IN", { day: "numeric", timeZone: "Asia/Kolkata" }).format(d),
      long: new Intl.DateTimeFormat(loc, { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Kolkata" }).format(d)
    };
  }
  function slotStart(s) { var a = s.split("-")[0].split(":"); return Number(a[0]) * 60 + Number(a[1]); }
  function slotLabel(s) {
    return s.split("-").map(function (x) {
      var a = x.split(":"), h = Number(a[0]), m = a[1], ap = h >= 12 ? "PM" : "AM", hh = h % 12 || 12;
      return hh + ":" + m + " " + ap;
    }).join(" – ");
  }

  /* ---------- API (Apps Script), with an honest preview fallback ---------- */
  var live = !!CFG.API_URL;
  function timeout(ms) { return new Promise(function (_, rej) { setTimeout(function () { rej(new Error("timeout")); }, ms); }); }
  function apiGet(action, params) {
    if (!live) return mock(action, params);
    var u = CFG.API_URL + "?action=" + encodeURIComponent(action);
    Object.keys(params || {}).forEach(function (k) { u += "&" + k + "=" + encodeURIComponent(params[k]); });
    return Promise.race([fetch(u, { redirect: "follow" }).then(function (r) { return r.json(); }), timeout(12000)]);
  }
  function apiPost(body) {
    if (!live) return mock(body.action, body);
    /* text/plain avoids a CORS preflight, which Apps Script cannot answer */
    return Promise.race([fetch(CFG.API_URL, { method: "POST", redirect: "follow", headers: { "Content-Type": "text/plain;charset=utf-8" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); }), timeout(45000)]);
  }
  function rid() { var a = new Uint32Array(4); (window.crypto || window.msCrypto).getRandomValues(a); return Array.prototype.map.call(a, function (n) { return n.toString(36); }).join("").slice(0, 32).padEnd(16, "0"); }
  function newId(date) {
    var s = ""; var a = new Uint32Array(4); (window.crypto || window.msCrypto).getRandomValues(a);
    for (var i = 0; i < 4; i++) s += ID_CHARS[a[i] % ID_CHARS.length];
    return "BCPL-" + date.replace(/-/g, "") + "-" + s;
  }
  function mock(action, p) {
    var all = load(LS.preview, []);
    return new Promise(function (res) {
      setTimeout(function () {
        if (action === "slots") {
          var c = {}; all.forEach(function (b) { if (b.collection_date === p.date && b.status !== "Cancelled") c[b.time_slot] = (c[b.time_slot] || 0) + 1; });
          res({ ok: true, counts: c });
        } else if (action === "book") {
          var total = priceOf(p.items);
          var b = { booking_id: newId(ist().date), status: "New", collection_date: p.collection_date, time_slot: p.time_slot, items_count: p.items.length || 0,
            mobile: p.mobile, payment_status: "Pending", visit_type: p.visit_type, total_inr: total };
          all.push(b); store(LS.preview, all);
          res({ ok: true, booking_id: b.booking_id, total_inr: total, preview: true });
        } else if (action === "utr") {
          all.forEach(function (b) { if (b.booking_id === p.booking_id) { b.payment_status = "UPI Ref Submitted"; } }); store(LS.preview, all);
          res({ ok: true });
        } else if (action === "track") {
          var f = all.filter(function (b) { return b.booking_id === p.id && String(b.mobile).slice(-4) === p.m4; })[0];
          res(f ? { ok: true, found: true, status: f.status, collection_date: f.collection_date, time_slot: f.time_slot, items_count: f.items_count, payment_status: f.payment_status, visit_type: f.visit_type } : { ok: true, found: false });
        } else res({ ok: false, error: "unknown" });
      }, action === "book" ? 700 : 250);
    });
  }

  /* ---------- catalogue ---------- */
  function ingest(data) {
    var priced = function (x) { return isFinite(Number(x.price_inr)) && Number(x.price_inr) > 0; };
    var tests = (data.tests || []).filter(function (x) { return yes(x.active) && priced(x); });
    var packages = (data.packages || []).filter(function (x) { return yes(x.active) && priced(x); });
    state.tests = tests; state.packages = packages; state.sample = !!data.sample_rates; state.byKey = {};
    tests.forEach(function (x) {
      x._key = "T:" + x.test_id; x._fast = yes(x.fasting_required);
      x._hay = norm([x.test_id, x.name_en, x.name_hi, x.aliases, x.category_en, x.category_hi].join(" "));
      x._words = x._hay.split(" ");
      state.byKey[x._key] = x;
    });
    packages.forEach(function (x) { x._key = "P:" + x.package_id; x._fast = yes(x.fasting_required); state.byKey[x._key] = x; });
    if (data.config) applyConfig(data.config);
    state.loaded = true;
  }
  function applyConfig(c) {
    var list = function (v) { return String(v || "").split(",").map(function (s) { return s.trim(); }).filter(Boolean); };
    if (c.slots) CFG.slots = list(c.slots);
    if (c.fasting_slots) CFG.fasting_slots = list(c.fasting_slots);
    if (c.serviceable_pincodes) CFG.serviceable_pincodes = list(c.serviceable_pincodes);
    ["max_bookings_per_slot", "lead_time_hours", "booking_days_ahead", "collection_fee_inr"].forEach(function (k) { if (c[k] !== "" && c[k] != null && !isNaN(c[k])) CFG[k] = Number(c[k]); });
    if (c.upi_vpa) CFG.upi_vpa = c.upi_vpa;
    if (c.upi_payee_name) CFG.upi_payee_name = c.upi_payee_name;
  }
  function loadCatalogue() {
    var cached = load(LS.cat, null);
    if (cached && cached.data && Date.now() - cached.t < CACHE_MS && cached.src === (CFG.API_URL || "local")) {
      ingest(cached.data); state.priceSrc = cached.src; return Promise.resolve();
    }
    var src = "local";
    var fromApi = live ? apiGet("catalogue").then(function (d) { if (!d || !d.ok || !d.tests || !d.tests.length) throw new Error("bad"); src = CFG.API_URL; return d; }) : Promise.reject(new Error("preview"));
    return fromApi.catch(function () {
      return fetch("catalogue.json").then(function (r) { return r.json(); });
    }).then(function (d) {
      ingest(d); state.priceSrc = src;
      if (src !== "local" || !live) store(LS.cat, { t: Date.now(), src: src, data: { tests: d.tests, packages: d.packages, sample_rates: d.sample_rates, config: d.config } });
    }).catch(function () {
      if (cached && cached.data) ingest(cached.data);
    });
  }

  /* ---------- search ---------- */
  function norm(s) { return String(s || "").toLowerCase().replace(/[(),.;:/+\-_*]+/g, " ").replace(/\s+/g, " ").trim(); }
  function score(x, q, toks) {
    if (!q) return 1;
    var id = x.test_id.toLowerCase(), en = x.name_en.toLowerCase(), hi = (x.name_hi || "").toLowerCase();
    if (id === q) return 100;
    if (en.indexOf(q) === 0 || hi.indexOf(q) === 0) return 80;
    var s = 0;
    for (var i = 0; i < toks.length; i++) {
      var tk = toks[i], best = 0;
      for (var j = 0; j < x._words.length; j++) {
        var w = x._words[j];
        if (w === tk) { best = 3; break; }
        if (w.indexOf(tk) === 0) best = Math.max(best, 2);
      }
      if (!best && x._hay.indexOf(tk) > -1) best = 1;
      if (!best) return 0;
      s += best;
    }
    return 10 + s * 10;
  }
  function results(q, cat) {
    var nq = norm(q), toks = nq ? nq.split(" ") : [];
    var out = [];
    for (var i = 0; i < state.tests.length; i++) {
      var x = state.tests[i];
      if (cat && cat !== "all" && x.category_en !== cat) continue;
      var s = score(x, nq, toks);
      if (s) out.push([s + (yes(x.popular) ? 0.5 : 0), x]);
    }
    out.sort(function (a, b) { return b[0] - a[0] || nm(a[1]).localeCompare(nm(b[1])); });
    return out.map(function (r) { return r[1]; });
  }

  /* ---------- basket ---------- */
  function inBasket(key) { return state.basket.indexOf(key) > -1; }
  function basketItems() { return state.basket.map(function (k) { return state.byKey[k]; }).filter(Boolean); }
  function priceOf(keys) { return (keys || state.basket).reduce(function (s, k) { var x = state.byKey[k]; return s + (x ? Number(x.price_inr) || 0 : 0); }, 0); }
  function toggle(key) {
    var i = state.basket.indexOf(key);
    if (i > -1) state.basket.splice(i, 1); else state.basket.push(key);
    store(LS.basket, state.basket); syncBasket();
  }
  function fastingItems() { return basketItems().filter(function (x) { return x._fast; }); }
  /* the strictest rule wins: with FBS (8-10) and Lipid (10-12) the patient fasts 10 to 12 hours */
  function fastHours() {
    var lo = 0, hi = 0;
    fastingItems().forEach(function (x) { var m = String(x.fasting_hours || "").match(/(\d+)\D*(\d+)?/); if (m) { lo = Math.max(lo, Number(m[1])); hi = Math.max(hi, Number(m[2] || m[1])); } });
    if (!lo) return t("fast.hours_default");
    return lo === hi ? String(lo) : lo + (state.lang === "hi" ? " से " : " to ") + hi;
  }
  /* a test that is already part of a chosen package */
  function overlaps() {
    var out = [], items = basketItems();
    items.filter(function (p) { return p._key.indexOf("P:") === 0; }).forEach(function (p) {
      var inc = String(p.included_tests_en || "").split(";").map(function (s) { return s.trim().toLowerCase(); });
      items.forEach(function (x) { if (x._key.indexOf("T:") === 0 && inc.indexOf(x.name_en.toLowerCase()) > -1) out.push({ test: x, pkg: p }); });
    });
    return out;
  }
  function syncBasket() {
    var n = state.basket.length, total = priceOf();
    $("#basket-count").textContent = n;
    $("#basket-count-label").textContent = t("basket.count", { n: n });
    paintAdds(document);
    $$(".pkg").forEach(function (c) { c.classList.toggle("is-in", inBasket(c.getAttribute("data-pkg"))); });
    var bar = $("#mbar"), open = !!document.querySelector(".sheet.open");
    $("#mbar-n").textContent = n ? t("bar.selected", { n: n }) : t("bar.empty_top");
    $("#mbar-total").textContent = n ? money(total) : t("bar.empty_sub");
    $("button", bar).textContent = n ? t("bar.continue") : t("cta.book_short");
    var showBar = (n > 0 || state.heroOut) && !open;
    bar.classList.toggle("is-off", !showBar); bar.setAttribute("aria-hidden", showBar ? "false" : "true");
    $("button", bar).tabIndex = showBar ? 0 : -1;
    document.body.classList.toggle("has-basket", n > 0);
    renderFastBanner($("#fast-banner"));
    if (state.book && state.book.step === 1 && state.book.mode === "tests") renderBookStep(true);
  }
  function paintAdds(root) {
    $$("[data-key]", root).forEach(function (b) {
      var on = inBasket(b.getAttribute("data-key")), x = state.byKey[b.getAttribute("data-key")];
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.innerHTML = on ? svg("i-check") + "<span>" + esc(t("item.added")) + "</span>" : svg("i-plus") + "<span>" + esc(t("item.add")) + "</span>";
      if (x) b.setAttribute("aria-label", t(on ? "item.remove_aria" : "item.add_aria", { name: nm(x) }));
    });
  }
  function renderFastBanner(el) {
    var f = fastingItems();
    if (!f.length) { el.hidden = true; el.innerHTML = ""; return; }
    el.hidden = false;
    el.innerHTML = svg("i-alert", "ico") + "<div><b>" + esc(t("fast.banner_t", { name: f.map(nm).join(", ") })) + "</b><span>" + esc(t("fast.banner_d", { h: fastHours() })) + "</span></div>";
  }

  /* ---------- render: packages ---------- */
  function renderPackages() {
    var g = $("#pkg-grid"), pn = $("#pkg-sample-note"); if (pn) pn.hidden = !state.sample;
    if (!state.loaded) { g.innerHTML = '<div class="pkg"><div class="skel"></div></div><div class="pkg"><div class="skel"></div></div><div class="pkg"><div class="skel"></div></div>'; return; }
    var open = {}; $$(".pkg-more", g).forEach(function (b) { if (b.getAttribute("aria-expanded") === "true") open[b.getAttribute("data-for")] = 1; });
    g.innerHTML = state.packages.filter(function (p) { return yes(p.featured); }).map(function (p) {
      var items = String(fld(p, "included_tests")).split(";").map(function (s) { return s.trim(); }).filter(Boolean);
      var first = items.slice(0, 4), rest = items.slice(4), saved = Number(p.mrp_inr) - Number(p.price_inr);
      var li = function (s) { return "<li>" + svg("i-check") + "<span>" + esc(s) + "</span></li>"; };
      var isOpen = !!open[p._key];
      return '<article class="pkg" data-pkg="' + esc(p._key) + '">' +
        '<div class="pkg-body"><div class="pkg-top"><span class="num">' + esc(t("pk.tests", { n: items.length })) + "</span>" +
        (p._fast ? '<span class="badge badge-fast">' + esc(t("pk.fasting")) + "</span>" : '<span class="badge badge-teal">' + esc(fld(p, "report_time")) + "</span>") + "</div>" +
        "<h3>" + esc(nm(p)) + '</h3><p class="pkg-tag">' + esc(fld(p, "tagline")) + "</p>" +
        '<ul class="pkg-list">' + first.map(li).join("") + "</ul>" +
        (rest.length ? '<div class="expand' + (isOpen ? " open" : "") + '" id="x-' + esc(p.package_id) + '"' + (isOpen ? "" : " inert") + '><div><ul class="pkg-list" style="margin-top:var(--s-2)">' + rest.map(li).join("") + "</ul></div></div>" +
          '<button type="button" class="pkg-more" data-for="' + esc(p._key) + '" aria-controls="x-' + esc(p.package_id) + '" aria-expanded="' + isOpen + '"><span>' + esc(isOpen ? t("pk.hide") : t("pk.show", { n: items.length })) + "</span>" + svg("i-down") + "</button>" : "") +
        '</div><div class="pkg-foot"><div><div class="price"><b>' + money(p.price_inr) + "</b>" + (saved > 0 ? "<s>" + money(p.mrp_inr) + "</s>" : "") + "</div>" +
        (saved > 0 ? '<div class="save num">' + esc(t("pk.save", { amt: money(saved) })) + "</div>" : "") + "</div>" +
        '<button type="button" class="add" data-key="' + esc(p._key) + '"></button></div></article>';
    }).join("");
    syncBasket();
  }

  /* ---------- render: catalogue list ---------- */
  function cats() {
    var seen = {}, out = [];
    state.tests.forEach(function (x) { if (!seen[x.category_en]) { seen[x.category_en] = 1; out.push(x); } });
    return out;
  }
  function renderChips() {
    var c = $("#chips");
    c.setAttribute("aria-label", t("cat.search_label"));
    c.innerHTML = '<button type="button" class="chip" data-cat="all" aria-pressed="' + (state.cat === "all") + '">' + esc(t("cat.all")) + "</button>" +
      cats().map(function (x) { return '<button type="button" class="chip" data-cat="' + esc(x.category_en) + '" aria-pressed="' + (state.cat === x.category_en) + '">' + esc(fld(x, "category")) + "</button>"; }).join("");
  }
  function rowHtml(x) {
    var meta = '<span class="num">' + esc(x.test_id) + "</span><span>" + esc(x.sample_type) + "</span>" +
      '<span>' + esc(t("cat.report", { t: fld(x, "report_time") })) + "</span>" +
      (x._fast ? '<span class="badge badge-fast">' + esc(t("fast.badge")) + "</span>" : "");
    var mrp = Number(x.mrp_inr) > Number(x.price_inr) ? "<s>" + money(x.mrp_inr) + "</s>" : "";
    return '<div class="list-row"><div><div class="t-name">' + esc(nm(x)) + '</div><div class="t-meta">' + meta + "</div></div>" +
      '<div class="t-price"><b>' + money(x.price_inr) + "</b>" + mrp + "</div>" +
      '<button type="button" class="add" data-key="' + esc(x._key) + '"></button></div>';
  }
  function renderList(keepScroll) {
    var list = $("#list"), count = $("#cat-count");
    if (!state.loaded) { list.innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel"></div><div class="skel"></div>'; count.textContent = t("cat.loading"); return; }
    $("#sample-note").hidden = !(state.sample || (live && state.priceSrc === "local"));
    $("#sample-note").textContent = state.sample ? t("cat.sample_note") : t("cat.stale_note");
    var r = results(state.q, state.cat);
    count.textContent = r.length === 1 ? t("cat.count_one") : t("cat.count", { n: r.length });
    if (!r.length) {
      list.innerHTML = '<div class="empty"><h3>' + esc(t("cat.empty", { q: state.q })) + "</h3><p>" + esc(t("cat.empty_hint")) + '</p>' +
        '<div class="hero-actions" style="justify-content:center;margin-top:0"><button type="button" class="btn btn-secondary btn-sm" data-act="clear">' + esc(t("cat.clear")) + '</button>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-open="rx">' + svg("i-upload") + "<span>" + esc(t("hero.rx")) + "</span></button></div></div>";
      return;
    }
    var page = r.slice(0, state.shown), more = r.length - page.length;
    list.innerHTML = page.map(rowHtml).join("") +
      (more > 0 ? '<div class="list-more"><button type="button" class="btn btn-secondary btn-sm" data-act="more">' + esc(t("cat.more", { n: Math.min(more, PAGE) })) + "</button></div>" : "");
    syncBasket();
  }

  /* ---------- FAQ ---------- */
  function renderFaq() {
    var f = $("#faq-list"), open = {};
    $$(".faq-q", f).forEach(function (b) { if (b.getAttribute("aria-expanded") === "true") open[b.id] = 1; });
    var html = "";
    for (var i = 1; i <= 6; i++) {
      var o = !!open["fq" + i];
      html += '<div class="faq-item"><h3><button type="button" class="faq-q" id="fq' + i + '" aria-expanded="' + o + '" aria-controls="fa' + i + '"><span>' + esc(t("faq.q" + i)) + "</span>" + svg("i-plus", "ico") + "</button></h3>" +
        '<div class="expand faq-a' + (o ? " open" : "") + '" id="fa' + i + '" role="region" aria-labelledby="fq' + i + '"' + (o ? "" : " inert") + "><div><p>" + esc(t("faq.a" + i)) + "</p></div></div></div>";
    }
    f.innerHTML = html;
  }
  function toggleExpand(btn, panel) {
    var o = btn.getAttribute("aria-expanded") !== "true";
    btn.setAttribute("aria-expanded", o ? "true" : "false");
    panel.classList.toggle("open", o);
    if (o) panel.removeAttribute("inert"); else panel.setAttribute("inert", "");
    return o;
  }

  /* ---------- language ---------- */
  var ALT = {
    en: { "alt.hero": "A smiling phlebotomist holding sealed blood collection tubes in a pathology laboratory", "alt.home": "A collector in gloves taking a blood sample from an elderly man at home, with his daughter beside him", "alt.lab": "A lab technician loading blood sample tubes into an automated analyser" },
    hi: { "alt.hero": "पैथोलॉजी लैब में सीलबंद ब्लड ट्यूब पकड़े मुस्कुराती हुई कर्मचारी", "alt.home": "घर पर एक बुज़ुर्ग से दस्ताने पहनकर खून का सैंपल लेते कर्मचारी, पास में उनकी बेटी", "alt.lab": "ऑटोमेटिक एनालाइज़र में खून के सैंपल की ट्यूब लगाती लैब टेक्नीशियन" }
  };
  function placeThumb(group, thumb, active) {
    if (!active) return;
    thumb.style.width = active.offsetWidth + "px";
    thumb.style.transform = "translateX(" + (active.offsetLeft - parseFloat(getComputedStyle(group).paddingLeft || 0)) + "px)";
  }
  function applyLang(lang, first) {
    state.lang = lang === "hi" ? "hi" : "en";
    document.documentElement.lang = state.lang;
    store(LS.lang, state.lang);
    $$("[data-i18n]").forEach(function (el) { el.textContent = t(el.getAttribute("data-i18n")); });
    $$("[data-i18n-placeholder]").forEach(function (el) { el.placeholder = t(el.getAttribute("data-i18n-placeholder")); });
    $$("[data-i18n-aria]").forEach(function (el) { el.setAttribute("aria-label", t(el.getAttribute("data-i18n-aria"))); });
    $$("[data-i18n-alt]").forEach(function (el) { el.alt = ALT[state.lang][el.getAttribute("data-i18n-alt")]; });
    $$("[data-i18n-lab]").forEach(function (el) { var k = el.getAttribute("data-i18n-lab"); el.textContent = k === "name" ? (state.lang === "hi" ? CFG.lab.name_hi : CFG.lab.name) : (state.lang === "hi" ? CFG.lab.address_hi : CFG.lab.address_en); });
    $("#foot-rights").textContent = t("foot.rights", { y: new Date().getFullYear() });
    var rib = $("#preview-ribbon"); rib.hidden = live; if (!live) rib.textContent = t("preview.ribbon");
    renderLast();
    $$(".lang button").forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-lang") === state.lang ? "true" : "false"); });
    $$(".wa-link").forEach(function (a) { a.href = waLink(t("wa.ask")); });
    if (!first) {
      renderPackages(); renderChips(); renderList(); renderFaq(); syncBasket();
      if (state.book) renderBookStep(true);
      if (document.querySelector("#sheet-track.open")) renderTrack();
    }
  }

  /* ---------- sheets ---------- */
  var openSheet = null, returnFocus = null;
  function lockScroll(on) { document.documentElement.style.overflow = on ? "hidden" : ""; }
  function focusables(el) { return $$('a[href],button:not([disabled]),input:not([disabled]),select,textarea,[tabindex]:not([tabindex="-1"])', el).filter(function (x) { return x.offsetParent !== null && !x.closest("[inert]"); }); }
  function show(id, opener) {
    if (openSheet && openSheet.id !== id) hide(true);
    var el = document.getElementById(id);
    returnFocus = returnFocus || opener || document.activeElement;
    openSheet = el;
    $("#scrim").classList.add("open"); el.classList.add("open"); lockScroll(true);
    if (!(history.state && history.state.bcplSheet)) { try { history.pushState({ bcplSheet: 1 }, ""); } catch (e) { /* file:// previews */ } }
    $$("body > :not(.sheet):not(.scrim):not(.toast):not(svg):not(script)").forEach(function (n) { n.setAttribute("inert", ""); });
    syncBasket();
    requestAnimationFrame(function () { var h = $("h2", el); if (h) h.focus({ preventScroll: true }); });
  }
  function hide(swap, fromPop) {
    if (!openSheet) return;
    if (!swap && state.book && state.book.busy && openSheet.id === "sheet-book") { if (fromPop) { try { history.pushState({ bcplSheet: 1 }, ""); } catch (e) { /* ignore */ } } toast(t("s4.confirming")); return; }
    if (!swap && !fromPop && history.state && history.state.bcplSheet) { closingByCode = true; history.back(); }
    openSheet.classList.remove("open");
    var was = openSheet; openSheet = null;
    if (!swap) {
      $("#scrim").classList.remove("open"); lockScroll(false);
      $$("[inert]").forEach(function (n) { if (!n.closest(".sheet") && !n.classList.contains("expand")) n.removeAttribute("inert"); });
      if (was.id === "sheet-book" && state.book && state.book.done) { state.book = null; renderLast(); }
      syncBasket();
      var rf = returnFocus; returnFocus = null;
      if (rf && document.contains(rf) && rf.offsetParent !== null) rf.focus({ preventScroll: true });
    }
  }
  /* phone Back button: steps back through the booking, then closes the sheet */
  var closingByCode = false;
  window.addEventListener("popstate", function () {
    if (closingByCode) { closingByCode = false; return; }
    if (!openSheet) return;
    var b = state.book;
    if (openSheet.id === "sheet-book" && b && b.step > 1 && !b.done && !b.failed) { back(); try { history.pushState({ bcplSheet: 1 }, ""); } catch (e) { /* ignore */ } }
    else hide(false, true);
  });
  document.addEventListener("keydown", function (e) {
    if (!openSheet) return;
    if (e.key === "Escape") { e.preventDefault(); hide(); return; }
    if (e.key === "Tab") {
      var f = focusables(openSheet); if (!f.length) return;
      var a = f[0], z = f[f.length - 1];
      if (e.shiftKey && (document.activeElement === a || !openSheet.contains(document.activeElement))) { e.preventDefault(); z.focus(); }
      else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    }
  });
  $("#scrim").addEventListener("click", function () { hide(); });

  /* ---------- booking flow ---------- */
  var STEP_KEYS = ["st.tests", "st.slot", "st.details", "st.pay"];
  function newBooking(mode) {
    var saved = state.book && !state.book.done ? state.book : null;
    if (saved) { if (mode) { saved.mode = mode; saved.step = 1; } return saved; }
    return { rid: rid(), mode: mode || "tests", step: 1, visit: "home", date: null, slot: null, counts: {}, d: { name: "", age: "", gender: "", mobile: "", address: "", landmark: "", pincode: "497001", notes: "", consent: false }, pay: "upi", rx: null, errors: {}, busy: false };
  }
  function openBooking(mode, opener) {
    state.book = newBooking(mode);
    show("sheet-book", opener);
    renderBookStep();
  }
  function bookTotal() { return state.book && state.book.mode === "rx" ? 0 : priceOf(); }
  function setFoot(html) { var f = $("#book-foot"); f.innerHTML = html; f.classList.toggle("foot-stack", html.indexOf("foot-spacer") !== -1); }
  function footTotal() {
    var b = state.book;
    if (b.mode === "rx") return '<div class="total">' + esc(t("rx.label")) + "<b>" + esc(t("s4.rx_total")) + "</b></div>";
    return '<div class="total num">' + esc(t("basket.count", { n: state.basket.length })) + "<b>" + money(bookTotal()) + "</b></div>";
  }
  function renderBookStep(soft) {
    var b = state.book; if (!b) return;
    var body = $("#book-body"), prog = $$("#book-progress span");
    $("#book-back").hidden = b.step === 1 || !!b.done;
    if (b.done) { prog.forEach(function (s) { s.classList.add("done"); }); return renderDone(soft); }
    if (b.failed) return renderFail();
    prog.forEach(function (s, i) { s.classList.toggle("done", i < b.step); });
    $("#book-step-lbl").textContent = t("sheet.step", { a: b.step, b: 4 });
    $("#book-step-title").textContent = t(STEP_KEYS[b.step - 1]);
    var html = [step1, step2, step3, step4][b.step - 1]();
    var scroll = body.scrollTop, active = document.activeElement && document.activeElement.id;
    body.innerHTML = '<div class="' + (soft ? "" : "step ") + 'stack">' + html + "</div>";
    if (soft) { body.scrollTop = scroll; if (active && document.getElementById(active)) { var el = document.getElementById(active); el.focus({ preventScroll: true }); if (el.setSelectionRange && el.value) el.setSelectionRange(el.value.length, el.value.length); } }
    else body.scrollTop = 0;
    afterRender();
  }
  function afterRender() {
    var b = state.book;
    paintAdds($("#book-body"));
    $$(".seg").forEach(function (g) { placeThumbNow(g); });
    if (b.step === 2 && !b._loadingFor) loadSlots();
  }
  function placeThumbNow(g) {
    var th = $(".seg-thumb", g), act = $('[aria-checked="true"],[aria-selected="true"]', g);
    th.style.transition = "none"; placeThumb(g, th, act); th.getBoundingClientRect(); th.style.transition = "";
  }

  /* step 1: tests or prescription */
  function step1() {
    var b = state.book;
    var seg = '<div class="seg" role="radiogroup" aria-label="' + esc(t("st.tests")) + '"><span class="seg-thumb" aria-hidden="true"></span>' +
      '<button type="button" role="radio" data-mode="tests" aria-checked="' + (b.mode === "tests") + '">' + esc(t("s1.mode_tests")) + "</button>" +
      '<button type="button" role="radio" data-mode="rx" aria-checked="' + (b.mode === "rx") + '">' + esc(t("s1.mode_rx")) + "</button></div>";
    return seg + '<div class="stack" id="s1-main">' + step1Main() + "</div>";
  }
  function step1Main() {
    var b = state.book, main;
    if (b.mode === "tests") {
      var items = basketItems();
      var sel = items.length ? items.map(function (x) {
        return '<div class="mini-row"><span class="n">' + esc(nm(x)) + (x._fast ? ' <span class="badge badge-fast">' + esc(t("fast.badge")) + "</span>" : "") + '</span><span class="p">' + money(x.price_inr) + "</span>" +
          '<button type="button" class="icon-btn" data-rm="' + esc(x._key) + '" aria-label="' + esc(t("item.remove_aria", { name: nm(x) })) + '">' + svg("i-x") + "</button></div>";
      }).join("") : '<div class="mini-empty">' + esc(t("s1.none")) + "</div>";
      var q = b.q || "", r = results(q, "all").slice(0, q ? 12 : 8);
      var res = r.map(function (x) {
        return '<div class="mini-row"><span class="n">' + esc(nm(x)) + '<span class="note" style="display:block">' + esc(x.test_id) + " · " + money(x.price_inr) + "</span></span>" +
          '<button type="button" class="add" data-key="' + esc(x._key) + '"></button></div>';
      }).join("") || '<div class="mini-empty">' + esc(t("cat.empty", { q: q })) + "</div>";
      var fb = document.createElement("div"); fb.className = "banner"; renderFastBanner(fb);
      var ov = overlaps();
      main = '<div class="stack-sm"><h3 class="h-sm">' + esc(t("s1.selected")) + '</h3><div class="mini">' + sel + "</div></div>" +
        (ov.length ? '<div class="banner banner-info" role="status">' + svg("i-alert", "ico") + "<span>" + esc(ov.map(function (o) { return t("s1.overlap", { test: nm(o.test), pkg: nm(o.pkg) }); }).join(" ")) + "</span></div>" : "") +
        (fb.hidden ? "" : fb.outerHTML) +
        (b.err1 ? '<p class="err" role="alert">' + esc(b.err1) + "</p>" : "") +
        '<div class="stack-sm"><h3 class="h-sm">' + esc(t("s1.add_more")) + '</h3><div class="search sm">' + svg("i-search", "ico") +
        '<label class="sr" for="bq">' + esc(t("cat.search_label")) + '</label><input id="bq" type="search" autocomplete="off" value="' + esc(q) + '" placeholder="' + esc(t("cat.search")) + '"></div>' +
        '<div class="results">' + res + "</div></div>";
      setFoot(footTotal() + '<button type="button" class="btn btn-primary" data-next>' + esc(t("st.slot")) + "</button>");
    } else {
      var f = b.rx;
      var card = f ? '<div class="file-card">' + (f.type.indexOf("image") === 0 ? '<img src="' + f.preview + '" alt="">' : '<span class="pdf">PDF</span>') +
        '<span class="n">' + esc(f.name) + '<span>' + (f.size / 1024 / 1024).toFixed(1) + " MB</span></span>" +
        '<button type="button" class="icon-btn" data-act="rx-remove" aria-label="' + esc(t("s1.rx_remove")) + '">' + svg("i-x") + "</button></div>" : "";
      main = '<div class="drop" id="drop">' + svg("i-file", "ico") + '<h3 class="h-sm">' + esc(t("s1.rx_title")) + "</h3><p>" + esc(t("s1.rx_help")) + "</p>" +
        '<label class="btn btn-secondary btn-sm" for="rx-file">' + svg("i-upload") + "<span>" + esc(f ? t("s1.rx_change") : t("s1.rx_pick")) + "</span></label>" +
        '<input id="rx-file" class="sr" type="file" accept="image/jpeg,image/png,application/pdf,image/*" aria-label="' + esc(t("s1.rx_pick")) + '"></div>' + card +
        (b.err1 ? '<p class="err" role="alert">' + esc(b.err1) + "</p>" : "");
      setFoot(footTotal() + '<button type="button" class="btn btn-primary" data-next>' + esc(t("st.slot")) + "</button>");
    }
    return main;
  }

  /* step 2: visit, date, time */
  function dateList() {
    var today = ist().date, out = [];
    for (var i = 0; i < (CFG.booking_days_ahead || 7); i++) out.push(addDays(today, i));
    return out;
  }
  function slotState(date, s) {
    var b = state.book, now = ist();
    if (date === now.date && slotStart(s) < now.min) return "passed";
    if (date === now.date && slotStart(s) < now.min + (CFG.lead_time_hours || 0) * 60) return "soon";
    var c = (b.counts[date] || {})[s] || 0;
    if (c >= CFG.max_bookings_per_slot) return "full";
    return "open";
  }
  function step2() {
    var b = state.book, dates = dateList();
    if (!b.date) {
      b.date = dates.filter(function (d) { return CFG.slots.some(function (s) { return slotState(d, s) === "open"; }); })[0] || dates[0];
    }
    var fast = b.mode === "tests" && fastingItems().length > 0;
    var visit = '<div class="stack-sm"><h3 class="h-sm" id="vis-lbl">' + esc(t("s2.visit")) + '</h3><div class="choices" role="radiogroup" aria-labelledby="vis-lbl">' +
      ["home", "lab"].map(function (v) { return '<button type="button" class="choice" role="radio" data-visit="' + v + '" aria-checked="' + (b.visit === v) + '"><b>' + esc(t("s2." + v)) + "</b><span>" + esc(v === "home" && CFG.collection_fee_inr ? t("s2.home_fee", { amt: money(CFG.collection_fee_inr) }) : t("s2." + v + "_d")) + "</span></button>"; }).join("") + "</div></div>";
    var dl = '<div class="stack-sm"><h3 class="h-sm" id="date-lbl">' + esc(t("s2.date")) + '</h3><div class="dates" role="radiogroup" aria-labelledby="date-lbl">' +
      dates.map(function (d, i) { var L = dayLabel(d, i); return '<button type="button" class="date" role="radio" data-date="' + d + '" aria-checked="' + (b.date === d) + '" aria-label="' + esc(L.long) + '"><small>' + esc(L.top) + "</small><b>" + esc(L.num) + "</b></button>"; }).join("") + "</div></div>";
    var loading = !b.counts[b.date];
    var sl = '<div class="stack-sm"><h3 class="h-sm" id="slot-lbl">' + esc(t("s2.time")) + "</h3>" +
      (loading ? '<p class="note" role="status">' + esc(t("s2.loading")) + "</p>" : "") +
      '<div class="slots" role="radiogroup" aria-labelledby="slot-lbl"' + (loading ? ' aria-busy="true"' : "") + ">" +
      CFG.slots.map(function (s) {
        var st = loading ? "open" : slotState(b.date, s), c = (b.counts[b.date] || {})[s] || 0, left = CFG.max_bookings_per_slot - c;
        var isFast = fast && CFG.fasting_slots.indexOf(s) > -1;
        var sub = st === "full" ? t("s2.full") : st === "passed" ? t("s2.passed") : st === "soon" ? t("s2.soon") : isFast ? t("s2.fasting_pick") : (left <= 2 && !loading ? t("s2.left", { n: left }) : "");
        var dis = st !== "open" || loading;
        return '<button type="button" class="slot' + (isFast ? " fasting" : "") + '" role="radio" data-slot="' + esc(s) + '" aria-checked="' + (b.slot === s && !dis) + '"' + (dis ? ' aria-disabled="true"' : "") + ">" +
          '<span>' + esc(slotLabel(s)) + "</span>" + (sub ? "<small>" + esc(sub) + "</small>" : "<small>&nbsp;</small>") + "</button>";
      }).join("") + "</div>" +
      (b.err2 ? '<p class="err" role="alert">' + esc(b.err2) + "</p>" : "") +
      '<p class="note">' + esc(b.visit === "lab" ? t("s2.lab_note") : t("s2.night")) + "</p></div>";
    var fb = document.createElement("div"); fb.className = "banner"; if (b.mode === "tests") renderFastBanner(fb); else fb.hidden = true;
    setFoot(footTotal() + '<button type="button" class="btn btn-primary" data-next>' + esc(t("st.details")) + "</button>");
    return visit + (fb.hidden ? "" : fb.outerHTML) + dl + sl;
  }
  function loadSlots() {
    var b = state.book, d = b.date;
    if (b.counts[d]) return;
    b._loadingFor = d;
    apiGet("slots", { date: d }).then(function (r) { b.counts[d] = (r && r.counts) || {}; })
      .catch(function () { b.counts[d] = {}; })
      .then(function () { b._loadingFor = null; if (state.book === b && b.step === 2) { if (b.slot && slotState(d, b.slot) !== "open") b.slot = null; renderBookStep(true); } });
  }

  /* step 3: details */
  function field(id, label, input, help) {
    var e = state.book.errors[id];
    return '<div class="field"><label for="f-' + id + '">' + esc(label) + "</label>" + input.replace("{aria}", (e ? 'aria-invalid="true" ' : "") + 'aria-describedby="h-' + id + '"') +
      (e ? '<p class="err" id="h-' + id + '">' + esc(e) + "</p>" : help ? '<p class="help" id="h-' + id + '">' + esc(help) + "</p>" : '<span id="h-' + id + '" hidden></span>') + "</div>";
  }
  function step3() {
    var b = state.book, d = b.d;
    var g = ["m", "f", "o"].map(function (k) { return '<option value="' + k + '"' + (d.gender === k ? " selected" : "") + ">" + esc(t("s3.g_" + k)) + "</option>"; }).join("");
    var html = field("name", t("s3.name"), '<input class="input" id="f-name" autocomplete="name" value="' + esc(d.name) + '" {aria}>') +
      '<div class="grid-age">' + field("age", t("s3.age"), '<input class="input num" id="f-age" inputmode="numeric" maxlength="3" value="' + esc(d.age) + '" {aria}>') +
      field("gender", t("s3.gender"), '<select class="input" id="f-gender" {aria}><option value=""></option>' + g + "</select>") + "</div>" +
      field("mobile", t("s3.mobile"), '<div class="prefix"><span>+91</span><input class="input" id="f-mobile" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="16" value="' + esc(d.mobile) + '" {aria}></div>', t("s3.mobile_help"));
    if (b.visit === "home") {
      html += field("address", t("s3.address"), '<textarea class="input" id="f-address" autocomplete="street-address" rows="2" {aria}>' + esc(d.address) + "</textarea>") +
        '<div class="grid2">' + field("landmark", t("s3.landmark"), '<input class="input" id="f-landmark" value="' + esc(d.landmark) + '" placeholder="' + esc(t("s3.landmark_ph")) + '" {aria}>') +
        field("pincode", t("s3.pincode"), '<input class="input num" id="f-pincode" inputmode="numeric" maxlength="6" autocomplete="postal-code" value="' + esc(d.pincode) + '" {aria}>') + "</div>";
    }
    html += field("notes", t("s3.notes"), '<input class="input" id="f-notes" value="' + esc(d.notes) + '" placeholder="' + esc(t("s3.notes_ph")) + '" {aria}>');
    var ce = b.errors.consent;
    html += '<div class="field"><label class="check" for="f-consent"><input type="checkbox" id="f-consent"' + (d.consent ? " checked" : "") + (ce ? ' aria-invalid="true" aria-describedby="h-consent"' : "") + "><span>" +
      esc(t("s3.consent")).replace(esc(t("s3.privacy")), '<a href="privacy.html" target="_blank" rel="noopener">' + esc(t("s3.privacy")) + "</a>") + "</span></label>" +
      (ce ? '<p class="err" id="h-consent">' + esc(ce) + "</p>" : "") + "</div>";
    setFoot(footTotal() + '<button type="button" class="btn btn-primary" data-next>' + esc(t("st.pay")) + "</button>");
    return '<form class="stack" id="details" novalidate>' + html + "</form>";
  }
  function readDetails() {
    var d = state.book.d, v = function (id) { var el = document.getElementById("f-" + id); return el ? el.value : d[id]; };
    d.name = v("name").trim(); d.age = v("age").trim(); d.gender = v("gender"); d.mobile = v("mobile").replace(/\D/g, "");
    d.address = v("address").trim(); d.landmark = v("landmark").trim(); d.pincode = v("pincode").replace(/\D/g, ""); d.notes = v("notes").trim();
    var c = document.getElementById("f-consent"); if (c) d.consent = c.checked;
  }
  function validate() {
    var b = state.book, d = b.d, e = {};
    if (d.name.length < 2) e.name = t("e.name");
    var age = Number(d.age); if (d.age === "" || isNaN(age) || age < 0 || age > 120) e.age = t("e.age");
    if (!d.gender) e.gender = t("e.gender");
    if (!/^[6-9]\d{9}$/.test(d.mobile)) e.mobile = t("e.mobile");
    if (b.visit === "home") {
      if (d.address.length < 5) e.address = t("e.address");
      if (!/^\d{6}$/.test(d.pincode)) e.pincode = t("e.pincode");
      else if (CFG.serviceable_pincodes.length && CFG.serviceable_pincodes.indexOf(d.pincode) < 0) e.pincode = t("e.pincode_out", { pin: d.pincode });
    }
    if (!d.consent) e.consent = t("e.consent");
    b.errors = e; return Object.keys(e);
  }

  /* step 4: summary and payment */
  function step4() {
    var b = state.book, d = b.d, rx = b.mode === "rx", est = state.sample || (live && state.priceSrc === "local");
    var noUpi = rx || est;
    if (noUpi) b.pay = "later";
    var L = dayLabel(b.date, dateList().indexOf(b.date));
    var rows = [
      [t("s4.patient"), d.name + ", " + d.age + " · +91 " + d.mobile],
      [t("s4.when"), L.long + ", " + slotLabel(b.slot)],
      [t("s4.where"), b.visit === "home" ? d.address + (d.landmark ? ", " + d.landmark : "") + ", " + d.pincode : t("s2.lab")],
      [t("s4.tests"), rx ? t("rx.label") + ": " + b.rx.name : basketItems().map(nm).join(", ")]
    ];
    var sum = '<div class="stack-sm"><h3 class="h-sm">' + esc(t("s4.summary")) + '</h3><div class="sum">' +
      rows.map(function (r) { return '<div class="sum-row"><span class="k">' + esc(r[0]) + '</span><span class="v">' + esc(r[1]) + "</span></div>"; }).join("") +
      (rx ? '<div class="sum-row total"><span class="k">' + esc(t("s4.total")) + '</span><span class="v">' + esc(t("s4.rx_total")) + "</span></div>" :
        '<div class="sum-row"><span class="k">' + esc(t("s4.subtotal")) + '</span><span class="v">' + money(priceOf()) + "</span></div>" +
        (b.visit === "home" ? '<div class="sum-row"><span class="k">' + esc(t("s4.fee")) + '</span><span class="v">' + (CFG.collection_fee_inr ? money(CFG.collection_fee_inr) : esc(t("s4.free"))) + "</span></div>" : "") +
        '<div class="sum-row total"><span class="k">' + esc(est ? t("s4.total_est") : t("s4.total")) + '</span><span class="v">' + money(grandTotal()) + "</span></div>") + "</div>" +
      (est && !rx ? '<p class="note">' + esc(t("s4.est_note")) + "</p>" : "") + "</div>";
    var pay = '<div class="stack-sm"><h3 class="h-sm" id="pay-lbl">' + esc(t("s4.pay_how")) + '</h3><div class="choices" role="radiogroup" aria-labelledby="pay-lbl">' +
      '<button type="button" class="choice" role="radio" data-pay="upi" aria-checked="' + (b.pay === "upi") + '"' + (noUpi ? ' aria-disabled="true"' : "") + "><b>" + esc(t("s4.upi")) + "</b><span>" + esc(t("s4.upi_d")) + "</span></button>" +
      '<button type="button" class="choice" role="radio" data-pay="later" aria-checked="' + (b.pay === "later") + '"><b>' + esc(t("s4.later")) + "</b><span>" + esc(t("s4.later_d")) + "</span></button></div>" +
      (rx ? '<p class="note">' + esc(t("s4.rx_pay_note")) + "</p>" : est ? '<p class="note">' + esc(t("s4.est_pay_note")) + "</p>" : "") + "</div>";
    setFoot((rx ? footTotal() : '<div class="total">' + esc(est ? t("s4.total_est") : t("s4.total")) + '<b class="num">' + money(grandTotal()) + "</b></div>") +
      '<button type="button" class="btn btn-primary" data-act="confirm"' + (b.busy ? " disabled" : "") + ">" + esc(b.busy ? t("s4.confirming") : t("s4.confirm")) + "</button>");
    return sum + pay;
  }
  function grandTotal() { var b = state.book; return b.mode === "rx" ? 0 : priceOf() + (b.visit === "home" ? (CFG.collection_fee_inr || 0) : 0); }

  function next() {
    var b = state.book;
    if (b.step === 1) {
      if (b.mode === "tests" && !state.basket.length) { b.err1 = t("s1.tests_needed"); return renderBookStep(true); }
      if (b.mode === "rx" && !b.rx) { b.err1 = t("s1.rx_needed"); return renderBookStep(true); }
      b.err1 = null;
    } else if (b.step === 2) {
      if (!b.slot || slotState(b.date, b.slot) !== "open") { b.err2 = t("s2.slot_needed"); return renderBookStep(true); }
      b.err2 = null;
    } else if (b.step === 3) {
      readDetails();
      var bad = validate();
      if (bad.length) { renderBookStep(true); var f = document.getElementById("f-" + bad[0]); if (f) f.focus(); return; }
    }
    b.step++; renderBookStep();
    $("#book-title").focus({ preventScroll: true });
  }
  function back() {
    var b = state.book; if (!b || b.step <= 1) return;
    if (b.step === 3) readDetails();
    b.step--; renderBookStep(); $("#book-title").focus({ preventScroll: true });
  }

  function itemsPayload() {
    return basketItems().map(function (x) { return { key: x._key, name: x.name_en, price: Number(x.price_inr) }; });
  }
  function waText() {
    var b = state.book, d = b.d, L = dayLabel(b.date, 2);
    var lines = [t("wa.book_head")];
    if (b.result) lines.push(t("ok.id") + ": " + b.result.booking_id);
    lines.push(t("s4.patient") + ": " + d.name + " (" + d.age + ")", "+91 " + d.mobile, t("s4.when") + ": " + L.long + ", " + slotLabel(b.slot),
      t("s4.where") + ": " + (b.visit === "home" ? d.address + (d.landmark ? ", " + d.landmark : "") + ", " + d.pincode : t("s2.lab")));
    if (b.mode === "rx") lines.push(t("s4.tests") + ": " + t("rx.label") + (b.result ? "" : " (" + b.rx.name + ")"));
    else { lines.push(t("s4.tests") + ":"); var charged = {}; ((b.result && b.result.items) || []).forEach(function (it) { charged[it.key] = it.price; });
      (b.doneItems || basketItems()).forEach(function (x) { lines.push("• " + nm(x) + " " + money(charged[x._key] != null ? charged[x._key] : x.price_inr)); }); lines.push(t("s4.total") + ": " + money(b.doneTotal != null ? b.doneTotal : grandTotal())); }
    lines.push(t("s4.pay_how") + " " + (b.pay === "upi" ? t("s4.upi") : t("s4.later")));
    return lines.join("\n");
  }
  function confirmBooking() {
    var b = state.book; if (b.busy) return;
    b.busy = true; b.failed = false; renderBookStep(true);
    var d = b.d;
    var payload = {
      action: "book", request_id: b.rid, website: "", language: state.lang, booking_type: b.mode === "rx" ? "Prescription" : "Catalogue",
      patient_name: d.name, age: d.age, gender: { m: "Male", f: "Female", o: "Other" }[d.gender], mobile: d.mobile,
      visit_type: b.visit === "home" ? "Home Collection" : "Lab Visit",
      address: b.visit === "home" ? d.address : "", landmark: b.visit === "home" ? d.landmark : "", pincode: b.visit === "home" ? d.pincode : "",
      collection_date: b.date, time_slot: b.slot, notes: d.notes,
      items: b.mode === "rx" ? [] : state.basket.slice(), items_detail: b.mode === "rx" ? [] : itemsPayload(),
      client_total: grandTotal(), payment_method: b.pay === "upi" ? "UPI Online" : "Pay at Collection",
      rx: b.mode === "rx" && b.rx ? { name: b.rx.name, type: b.rx.upType, data: b.rx.data } : null
    };
    apiPost(payload).then(function (r) {
      b.busy = false;
      if (r && r.ok && r.booking_id) {
        b.result = r; b.done = true; b.fast = b.mode === "tests" && fastingItems().length ? fastHours() : null;
        b.doneItems = basketItems(); b.clientTotal = grandTotal(); b.doneTotal = r.total_inr != null ? Number(r.total_inr) : b.clientTotal;
        b.est = state.sample; b.waDone = waText();
        if (b.mode === "tests") { state.basket = []; store(LS.basket, []); }   /* the tests are booked: empty the basket now, not on "Done" */
        saveLast(b); syncBasket();
        renderBookStep();
        $("#book-title").focus({ preventScroll: true });
      } else if (r && (r.error === "slot_full" || r.error === "slot_passed")) {
        b.counts = {}; b.slot = null; b.step = 2; b.err2 = t("slotfull.err"); renderBookStep();
      } else { b.failed = true; b.unsure = false; b.failRef = (r && r.ref) || (r && r.error) || "no-response"; renderBookStep(); }
    }).catch(function (e) { b.busy = false; b.failed = true; b.unsure = true; b.failRef = String(e && e.message || "network"); renderBookStep(); });
  }

  function upiUri(amount, id) {
    return "upi://pay?pa=" + encodeURIComponent(CFG.upi_vpa) + "&pn=" + encodeURIComponent(CFG.upi_payee_name) +
      "&am=" + Number(amount).toFixed(2) + "&cu=INR&tn=" + encodeURIComponent(id);
  }
  function qrSvg(text) {
    var q = window.qrcode(0, "M"); q.addData(text); q.make();
    var n = q.getModuleCount(), p = "";
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c)) p += "M" + c + " " + r + "h1v1h-1z";
    return '<svg viewBox="0 0 ' + n + " " + n + '" role="img" aria-label="UPI QR code" shape-rendering="crispEdges"><path d="' + p + '" fill="#0b2545"/></svg>';
  }
  function renderDone() {
    var b = state.book, r = b.result, d = b.d, id = r.booking_id;
    $("#book-step-lbl").textContent = id; $("#book-step-title").textContent = r.preview ? t("ok.title_preview") : t("ok.title");
    var amt = b.doneTotal;
    var pay, changed = b.mode === "tests" && b.clientTotal != null && amt !== b.clientTotal;
    if (b.mode === "rx") pay = '<div class="banner banner-info">' + svg("i-alert", "ico") + "<span>" + esc(t("ok.rx_later")) + "</span></div>";
    else if (b.est) pay = '<div class="banner banner-info">' + svg("i-rupee", "ico") + '<span class="num">' + esc(t("ok.est_later", { amt: money(amt) })) + "</span></div>";
    else if (b.pay === "upi" && amt > 0) {
      var uri = upiUri(amt, id);
      pay = '<div class="pay-card"><h3 class="h-sm num">' + esc(t("ok.pay_title", { amt: money(amt) })) + "</h3>" +
        '<a class="btn btn-primary btn-block" href="' + esc(uri) + '">' + esc(t("ok.pay_app")) + "</a>" +
        '<div class="qr">' + qrSvg(uri) + "<p>" + esc(t("ok.pay_scan")) + "<br>" + esc(t("ok.pay_to", { vpa: CFG.upi_vpa })) + "</p></div>" +
        (b.utrDone ? '<p class="banner banner-info" role="status">' + svg("i-check", "ico") + "<span>" + esc(t("ok.utr_done", { utr: b.utrDone })) + "</span></p>" :
          '<form class="field" id="utr-form" novalidate><label for="utr">' + esc(t("ok.utr_label")) + '</label><div class="utr-row"><input class="input" id="utr" inputmode="numeric" maxlength="12" autocomplete="off" aria-describedby="utr-h"' + (b.utrErr ? ' aria-invalid="true"' : "") + ">" +
          '<button type="submit" class="btn btn-secondary"' + (b.utrBusy ? " disabled" : "") + ">" + esc(b.utrBusy ? t("ok.utr_sending") : t("ok.utr_send")) + "</button></div>" +
          (b.utrErr ? '<p class="err" id="utr-h">' + esc(b.utrErr) + "</p>" : '<p class="help" id="utr-h">' + esc(t("ok.utr_help")) + "</p>") + "</form>") + "</div>";
    } else pay = '<div class="banner banner-info">' + svg("i-rupee", "ico") + '<span class="num">' + esc(t("ok.later", { amt: money(amt) })) + "</span></div>";
    var html = '<div class="stack"><div class="stack-sm"><span class="done-ico">' + svg("i-check", "ico") + "</span>" +
      '<p>' + esc(r.preview ? t("ok.lead_preview") : t("ok.lead", { mobile: "+91 " + d.mobile })) + "</p></div>" +
      (changed ? '<div class="banner banner-info" role="status">' + svg("i-alert", "ico") + '<span class="num">' + esc(t("ok.price_changed", { amt: money(amt) })) + "</span></div>" : "") +
      (r.preview ? '<div class="banner">' + svg("i-alert", "ico") + "<span>" + esc(t("ok.preview")) + "</span></div>" : "") +
      '<div class="idbox"><div><span class="k">' + esc(t("ok.id")) + "</span><code>" + esc(id) + '</code></div><button type="button" class="btn btn-secondary btn-sm" data-act="copy">' + esc(t("ok.copy")) + "</button></div>" +
      (b.fast ? '<div class="banner">' + svg("i-alert", "ico") + "<span>" + esc(t("ok.fast", { h: b.fast })) + "</span></div>" : "") +
      pay + "</div>";
    $("#book-body").innerHTML = '<div class="step">' + html + "</div>";
    setFoot('<a class="btn btn-secondary" target="_blank" rel="noopener" href="' + esc(waLink(b.waDone || waText())) + '">' + svg("i-chat") + "<span>" + esc(t("ok.wa")) + "</span></a>" +
      '<span class="foot-spacer" style="flex:1"></span><button type="button" class="btn btn-primary" data-act="finish">' + esc(t("ok.done")) + "</button>");
  }
  function renderFail() {
    var b = state.book;
    var title = b.unsure ? t("fail.unsure_title") : t("fail.title"), lead = b.unsure ? t("fail.unsure_lead") : t("fail.lead");
    $("#book-step-title").textContent = title;
    $("#book-body").innerHTML = '<div class="step stack"><span class="done-ico bad">' + svg("i-alert", "ico") + "</span><h3 class=\"h-sm\">" + esc(title) + "</h3><p>" + esc(lead) + '</p><p class="note num">' + esc(t("fail.ref", { ref: b.failRef })) + "</p></div>";
    setFoot('<button type="button" class="btn btn-secondary" data-act="retry">' + esc(t("fail.retry")) + '</button><span class="foot-spacer" style="flex:1"></span><a class="btn btn-primary" target="_blank" rel="noopener" href="' + esc(waLink(waText())) + '">' + svg("i-chat") + "<span>" + esc(t("fail.wa")) + "</span></a>");
  }

  /* the last booking survives closing the sheet or reloading, so the ID and payment are never lost */
  function saveLast(b) {
    var keep = { t: Date.now(), mode: b.mode, pay: b.pay, est: b.est, fast: b.fast, date: b.date, slot: b.slot, visit: b.visit, d: { name: b.d.name, age: b.d.age, mobile: b.d.mobile, address: b.d.address, landmark: b.d.landmark, pincode: b.d.pincode },
      result: b.result, doneTotal: b.doneTotal, clientTotal: b.clientTotal, waDone: b.waDone, doneItems: (b.doneItems || []).map(function (x) { return x._key; }) };
    store(LS.last, keep);
  }
  function renderLast() {
    var el = $("#last-booking"), L = load(LS.last, null);
    if (!L || Date.now() - L.t > 36 * 3600 * 1000 || !L.result) { el.hidden = true; return; }
    el.hidden = false;
    el.innerHTML = '<div class="wrap"><span>' + svg("i-check") + " " + esc(t("last.text", { id: L.result.booking_id })) + '</span><span class="last-actions"><button type="button" class="btn btn-sm btn-secondary" data-act="last-open">' + esc(t("last.open")) + '</button><button type="button" class="icon-btn" data-act="last-hide" aria-label="' + esc(t("last.hide")) + '">' + svg("i-x") + "</button></span></div>";
  }
  function openLast(opener) {
    var L = load(LS.last, null); if (!L) return;
    state.book = Object.assign(newBooking(L.mode), L, { done: true, step: 4, d: Object.assign(newBooking().d, L.d), doneItems: (L.doneItems || []).map(function (k) { return state.byKey[k]; }).filter(Boolean) });
    show("sheet-book", opener); renderBookStep();
  }

  /* prescription files: images are resized on the phone so uploads stay small on 4G */
  function takeFile(file) {
    var b = state.book;
    if (!file) return;
    var okType = /^image\//.test(file.type) || file.type === "application/pdf";
    if (!okType) { b.err1 = t("s1.rx_bad_type"); return renderBookStep(true); }
    if (!file.size) { b.err1 = t("s1.rx_empty"); return renderBookStep(true); }
    var isPdf = file.type === "application/pdf";
    if (file.size > (isPdf ? MAX_RX : MAX_RAW_IMAGE)) { b.err1 = t("s1.rx_too_big"); return renderBookStep(true); }
    b.err1 = null;
    var rd = new FileReader();
    rd.onload = function () {
      if (file.type === "application/pdf") {
        b.rx = { name: file.name, size: file.size, type: file.type, upType: file.type, data: String(rd.result).split(",")[1] };
        return renderBookStep(true);
      }
      var img = new Image();
      img.onload = function () {
        var max = 1800, w = img.width, h = img.height, k = Math.min(1, max / Math.max(w, h));
        var cv = document.createElement("canvas"); cv.width = Math.round(w * k); cv.height = Math.round(h * k);
        cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
        var url = cv.toDataURL("image/jpeg", 0.82);
        if (url.length * 0.75 > MAX_RX) { b.err1 = t("s1.rx_too_big"); return renderBookStep(true); }
        b.rx = { name: file.name, size: Math.round(url.length * 0.75), type: file.type, upType: "image/jpeg", data: url.split(",")[1], preview: url };
        renderBookStep(true);
      };
      img.onerror = function () { b.err1 = t("s1.rx_bad_type"); renderBookStep(true); };
      img.src = rd.result;
    };
    rd.readAsDataURL(file);
  }

  /* ---------- tracking ---------- */
  var trackState = { id: "", m4: "", busy: false, res: null, err: null };
  var FLOW = ["New", "Confirmed", "Phlebotomist Assigned", "Sample Collected", "Processing", "Report Sent"];
  function renderTrack() {
    var s = trackState, html = "<p>" + esc(t("tr.lead")) + "</p>" +
      '<form class="stack" id="track-form" novalidate><div class="field"><label for="tr-id">' + esc(t("tr.id")) + '</label><input class="input num" id="tr-id" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="' + esc(t("tr.id_ph")) + '" value="' + esc(s.id) + '"></div>' +
      '<div class="field"><label for="tr-m4">' + esc(t("tr.m4")) + '</label><input class="input num" id="tr-m4" inputmode="numeric" maxlength="4" autocomplete="off" value="' + esc(s.m4) + '" style="max-width:160px"></div>' +
      (s.err ? '<p class="err" role="alert">' + esc(s.err) + "</p>" : "") +
      '<button type="submit" class="btn btn-primary"' + (s.busy ? " disabled" : "") + ">" + esc(s.busy ? t("tr.going") : t("tr.go")) + "</button></form>";
    if (s.res && s.res.found) {
      var r = s.res, idx = FLOW.indexOf(r.status), cancelled = r.status === "Cancelled";
      var list = cancelled ? '<li class="now">' + esc(t("status.Cancelled")) + "</li>" : FLOW.map(function (st, i) { return '<li class="' + (i < idx ? "done" : i === idx ? "now" : "") + '">' + esc(t("status." + st)) + "</li>"; }).join("");
      html += '<div class="stack-sm" role="status"><h3 class="h-sm">' + esc(t("tr.status")) + '</h3><ol class="status-list">' + list + '</ol><div class="sum">' +
        '<div class="sum-row"><span class="k">' + esc(t("tr.slot")) + '</span><span class="v">' + esc(dayLabel(r.collection_date, 2).long + ", " + slotLabel(r.time_slot)) + "</span></div>" +
        '<div class="sum-row"><span class="k">' + esc(t("tr.items")) + '</span><span class="v">' + esc(r.items_count ? t("cat.count", { n: r.items_count }) : t("rx.label")) + "</span></div>" +
        '<div class="sum-row"><span class="k">' + esc(t("tr.payment")) + '</span><span class="v">' + esc(t("pay." + r.payment_status)) + "</span></div></div></div>";
    }
    $("#track-body").innerHTML = '<div class="stack">' + html + "</div>";
  }
  function doTrack() {
    var s = trackState;
    s.id = $("#tr-id").value.trim().toUpperCase().replace(/\s+/g, ""); s.m4 = $("#tr-m4").value.replace(/\D/g, "");
    s.res = null;
    if (!/^BCPL-\d{8}-[A-Z0-9]{4}$/.test(s.id) || s.m4.length !== 4) { s.err = t("tr.bad"); renderTrack(); return; }
    s.err = null; s.busy = true; renderTrack();
    apiGet("track", { id: s.id, m4: s.m4 }).then(function (r) {
      s.busy = false;
      if (r && r.found) s.res = r; else s.err = t("tr.none");
      renderTrack(); var h = $('#track-body [role="status"]'); if (h) h.scrollIntoView({ block: "nearest" });
    }).catch(function () { s.busy = false; s.err = t("tr.none"); renderTrack(); });
  }

  /* ---------- events ---------- */
  document.addEventListener("click", function (e) {
    var el = e.target.closest("button, a"); if (!el) return;
    var open = el.getAttribute("data-open");
    if (open) {
      e.preventDefault();
      if (open === "book") openBooking(null, el);
      else if (open === "rx") openBooking("rx", el);
      else if (open === "track") { show("sheet-track", el); renderTrack(); }
      else if (open === "menu") show("sheet-menu", el);
      return;
    }
    if (el.hasAttribute("data-close")) { var href = el.getAttribute("href"); hide(); if (href && href[0] === "#") { e.preventDefault(); var tg = $(href); if (tg) setTimeout(function () { tg.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }, 60); } return; }
    var key = el.getAttribute("data-key"); if (key) { toggle(key); return; }
    var rm = el.getAttribute("data-rm"); if (rm) { toggle(rm); return; }
    if (el.classList.contains("chip")) { state.cat = el.getAttribute("data-cat"); state.shown = PAGE; renderChips(); renderList(); return; }
    if (el.classList.contains("pkg-more")) {
      var p = state.byKey[el.getAttribute("data-for")], o = toggleExpand(el, document.getElementById(el.getAttribute("aria-controls")));
      var n = String(fld(p, "included_tests")).split(";").filter(function (s) { return s.trim(); }).length;
      $("span", el).textContent = o ? t("pk.hide") : t("pk.show", { n: n }); return;
    }
    if (el.classList.contains("faq-q")) { toggleExpand(el, document.getElementById(el.getAttribute("aria-controls"))); return; }
    var lang = el.getAttribute("data-lang"); if (lang) { if (lang !== state.lang) applyLang(lang); return; }
    var act = el.getAttribute("data-act");
    if (act === "more") { state.shown += PAGE; renderList(); return; }
    if (act === "last-open") { openLast(el); return; }
    if (act === "last-hide") { try { localStorage.removeItem(LS.last); } catch (e) { /* ignore */ } renderLast(); return; }
    if (act === "clear") { state.q = ""; $("#q").value = ""; $("#q-clear").hidden = true; state.shown = PAGE; renderList(); $("#q").focus(); return; }
    var b = state.book; if (!b) return;
    if (el.hasAttribute("data-next")) { next(); return; }
    if (el.id === "book-back") { back(); return; }
    var mode = el.getAttribute("data-mode");
    if (mode) {
      if (mode !== b.mode) {
        b.mode = mode; b.err1 = null;
        var g = el.closest(".seg");
        $$("[data-mode]", g).forEach(function (x) { x.setAttribute("aria-checked", x === el ? "true" : "false"); });
        placeThumb(g, $(".seg-thumb", g), el);   /* the thumb glides; only the content below is replaced */
        var m = $("#s1-main"); m.innerHTML = step1Main(); m.classList.remove("step"); void m.offsetWidth; m.classList.add("step");
        paintAdds(m);
      }
      return;
    }
    var vis = el.getAttribute("data-visit"); if (vis) { b.visit = vis; renderBookStep(true); return; }
    var dt = el.getAttribute("data-date"); if (dt) { b.date = dt; b.slot = null; b.err2 = null; renderBookStep(true); loadSlots(); return; }
    var sl = el.getAttribute("data-slot"); if (sl) { if (el.getAttribute("aria-disabled") !== "true") { b.slot = sl; b.err2 = null; renderBookStep(true); } return; }
    var pay = el.getAttribute("data-pay"); if (pay) { if (el.getAttribute("aria-disabled") !== "true") { b.pay = pay; renderBookStep(true); } return; }
    if (act === "confirm") { confirmBooking(); return; }
    if (act === "retry") { b.failed = false; confirmBooking(); return; }
    if (act === "rx-remove") { b.rx = null; renderBookStep(true); return; }
    if (act === "copy") {
      var id = b.result.booking_id;
      (navigator.clipboard ? navigator.clipboard.writeText(id) : Promise.reject()).then(function () { el.textContent = t("ok.copied"); toast(t("ok.copied") + ": " + id); }).catch(function () { toast(id); });
      return;
    }
    if (act === "finish") { hide(); state.book = null; renderLast(); syncBasket(); return; }
  });
  document.addEventListener("input", function (e) {
    var el = e.target;
    if (el.id === "q") { state.q = el.value; state.shown = PAGE; $("#q-clear").hidden = !el.value; clearTimeout(document._qt); document._qt = setTimeout(renderList, 60); }
    if (el.id === "bq") { state.book.q = el.value; clearTimeout(document._bqt); document._bqt = setTimeout(function () { renderBookStep(true); }, 60); }
    if (el.id === "f-mobile") { var m = el.value.replace(/\D/g, ""); if (m.length > 10 && m.indexOf("91") === 0) m = m.slice(2); if (m.length > 10 && m[0] === "0") m = m.slice(1); m = m.slice(0, 10); if (m !== el.value) el.value = m; }
    else if (/^(f-age|f-pincode|pin-in|tr-m4|utr)$/.test(el.id)) { var v = el.value.replace(/\D/g, ""); if (v !== el.value) el.value = v; }
  });
  document.addEventListener("change", function (e) {
    if (e.target.id === "rx-file") takeFile(e.target.files && e.target.files[0]);
    if (e.target.id === "f-consent" && state.book) state.book.d.consent = e.target.checked;
  });
  document.addEventListener("submit", function (e) {
    var f = e.target;
    if (f.id === "track-form") { e.preventDefault(); doTrack(); }
    if (f.id === "details") { e.preventDefault(); next(); }
    if (f.id === "pin-form") {
      e.preventDefault();
      var pin = $("#pin-in").value.replace(/\D/g, ""), msg = $("#pin-msg");
      msg.classList.remove("ok");
      if (pin.length !== 6) msg.textContent = t("pin.bad");
      else if (CFG.serviceable_pincodes.indexOf(pin) > -1) { msg.textContent = CFG.collection_fee_inr ? t("pin.ok_fee", { pin: pin, amt: money(CFG.collection_fee_inr) }) : t("pin.ok", { pin: pin }); msg.classList.add("ok"); }
      else msg.textContent = t("pin.no", { pin: pin });
    }
    if (f.id === "utr-form") {
      e.preventDefault();
      var b = state.book, u = $("#utr").value.replace(/\D/g, "");
      if (u.length !== 12) { b.utrErr = t("ok.utr_bad"); renderDone(); $("#utr").focus(); return; }
      b.utrErr = null; b.utrBusy = true; renderDone();
      apiPost({ action: "utr", booking_id: b.result.booking_id, mobile: b.d.mobile, utr: u }).then(function (r) {
        b.utrBusy = false; if (r && r.ok) b.utrDone = u; else b.utrErr = t("fail.title"); renderDone();
      }).catch(function () { b.utrBusy = false; b.utrErr = t("fail.title"); renderDone(); });
    }
  });
  document.addEventListener("keydown", function (e) {
    var g = e.target.closest && e.target.closest('[role="radiogroup"]');
    if (!g || ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].indexOf(e.key) < 0) return;
    var opts = $$('[role="radio"]:not([aria-disabled="true"])', g), i = opts.indexOf(e.target);
    if (i < 0) return;
    e.preventDefault();
    var n = opts[(i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : opts.length - 1)) % opts.length];
    var sel = ["data-mode", "data-visit", "data-date", "data-slot", "data-pay"].filter(function (a) { return n.hasAttribute(a); })[0];
    var val = n.getAttribute(sel);
    n.click();
    var again = document.querySelector("[" + sel + '="' + val + '"]'); if (again) again.focus();
  });
  document.addEventListener("dragover", function (e) { var d = e.target.closest && e.target.closest("#drop"); if (d) { e.preventDefault(); d.classList.add("over"); } });
  document.addEventListener("dragleave", function (e) { var d = e.target.closest && e.target.closest("#drop"); if (d) d.classList.remove("over"); });
  document.addEventListener("drop", function (e) { var d = e.target.closest && e.target.closest("#drop"); if (d) { e.preventDefault(); d.classList.remove("over"); takeFile(e.dataTransfer.files[0]); } });
  window.addEventListener("resize", function () { $$(".seg").forEach(placeThumbNow); });

  /* header primary appears only once the hero's primary has scrolled away, so there is never a second filled button in view */
  function watchHero() {
    var hb = $("#hero-book"), btn = $(".header-book");
    if (!("IntersectionObserver" in window)) { btn.classList.remove("is-off"); btn.removeAttribute("aria-hidden"); btn.tabIndex = 0; return; }
    new IntersectionObserver(function (en) {
      var vis = en[0].isIntersecting;
      state.heroOut = !vis && en[0].boundingClientRect.top < 0; syncBasket();
      btn.classList.toggle("is-off", vis); btn.tabIndex = vis ? -1 : 0;
      if (vis) btn.setAttribute("aria-hidden", "true"); else btn.removeAttribute("aria-hidden");
    }, { rootMargin: "-72px 0px 0px 0px" }).observe(hb);
  }

  /* optional, consent-gated analytics */
  function analytics() {
    var id = CFG.ANALYTICS_ID; if (!id) return;
    var c = load(LS.consent, null);
    var start = function () { var s = document.createElement("script"); s.async = true; s.src = "https://www.googletagmanager.com/gtag/js?id=" + id; document.head.appendChild(s); window.dataLayer = window.dataLayer || []; window.gtag = function () { dataLayer.push(arguments); }; gtag("js", new Date()); gtag("config", id, { anonymize_ip: true }); };
    if (c === "yes") return start();
    if (c === "no") return;
    var el = $("#consent"); el.hidden = false;
    el.innerHTML = "<p>" + esc(t("consent.text")) + '</p><div><button type="button" class="btn btn-primary btn-sm" id="c-yes">' + esc(t("consent.accept")) + '</button><button type="button" class="btn btn-secondary btn-sm" id="c-no">' + esc(t("consent.decline")) + "</button></div>";
    $("#c-yes").onclick = function () { store(LS.consent, "yes"); el.hidden = true; start(); };
    $("#c-no").onclick = function () { store(LS.consent, "no"); el.hidden = true; };
  }

  /* ---------- boot ---------- */
  state.basket = load(LS.basket, []);
  var qs = new URLSearchParams(location.search);
  applyLang(qs.get("lang") || load(LS.lang, null) || "en", true);
  $("#maps-link").href = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(CFG.lab.maps_query);
  renderPackages(); renderList(); renderFaq(); watchHero(); analytics();
  loadCatalogue().then(function () {
    state.basket = state.basket.filter(function (k) { return state.byKey[k]; });
    renderPackages(); renderChips(); renderList(); syncBasket();
    var o = qs.get("open") || location.hash.slice(1);
    if (o === "track") { show("sheet-track"); renderTrack(); }
    else if (o === "book") openBooking();
    else if (o === "rx") openBooking("rx");
  });
  window.BCPL = { state: state, results: results, priceOf: priceOf, ingest: ingest, renderList: renderList, ist: ist };
})();
