/* Gemi Takip: a static page, no server of its own.
   Positions, search, tracks and the "all ships" layer come live from the
   Open Waters AIS API (https://openwaters.io/api/ais/), called by the browser.
   data/directory.json and data/wikidata.json only help the search: they find
   ships by IMO number or by a word inside the name, which the API does not.
   data/bulk.json, emsa.json, usa.json and asia.json say which ships are bulk carriers: AIS itself
   only says "cargo". A ship without an MMSI in any file goes by the id "imo1234567"
   until lookup() finds it in the live source.
   Positions are never stored in the repository: the source terms forbid
   passing them on as data files. */
(() => {
  "use strict";

  const API = "https://ais.openwaters.io/v1";
  const REFRESH_MS = 2 * 60 * 1000;
  const TRACK_MS = 30 * 60 * 1000;   // tracks are half-hourly, no need to ask more often
  const LIST_MAX = 10;               // MMSIs per request without an API key
  const STALE_H = 2;
  const FADE_H = 6;                  // older ships are drawn pale in the "all ships" layer
  const PALETTE = ["#2f7df6", "#e8590c", "#2b8a3e", "#c2255c", "#7048e8",
                   "#0c8599", "#e67700", "#5c940d", "#a61e4d", "#1864ab"];
  const VIEWED = "#d6336c";          // a ship that is looked at but not tracked
  const SHIP_TYPES = [
    [20, 29, "Kanat etkili araç"], [30, 30, "Balıkçı"], [31, 32, "Römorkör (çekme)"],
    [33, 33, "Tarama"], [34, 34, "Dalış"], [35, 35, "Askerî"], [36, 36, "Yelkenli"],
    [37, 37, "Gezi teknesi"], [40, 49, "Yüksek hızlı tekne"], [50, 50, "Kılavuz"],
    [51, 51, "Arama-kurtarma"], [52, 52, "Römorkör"], [53, 53, "Liman hizmet"],
    [54, 54, "Kirlilik önleme"], [55, 55, "Kolluk"], [58, 58, "Tıbbi"],
    [60, 69, "Yolcu"], [70, 79, "Kargo"], [80, 89, "Tanker"], [90, 99, "Diğer"],
  ];
  const NAV_STATUS = {
    0: "Seyirde (makine)", 1: "Demirde", 2: "Manevra kabiliyeti yok", 3: "Kısıtlı manevra",
    4: "Su çekimi nedeniyle kısıtlı", 5: "Bağlı (rıhtımda)", 6: "Karaya oturmuş",
    7: "Balıkçılık yapıyor", 8: "Seyirde (yelken)", 14: "AIS-SART (acil)",
  };
  const bulkImo = new Set(), bulkMmsi = new Map(), bulkNames = new Set();   // bulkMmsi: mmsi -> imo or null
  function isBulk({ mmsi, imo, type, name, length }) {
    if (type && type < 70) return false;             // the MMSI now belongs to a tug, a yacht...
    if (imo && bulkImo.has(imo)) return true;
    if (bulkMmsi.has(mmsi) && !(imo && bulkMmsi.get(mmsi))) return true;
    // map tiles carry no IMO number: a big cargo ship with the name of a listed bulk carrier
    return !imo && type >= 70 && type < 80 && length >= 100 && bulkNames.has(norm(name));
  }
  // Merchant ships: cargo, tanker and bulk. A ship that sends no type counts when it has an IMO number or is large.
  const isTrade = (s) => (s.type ? s.type >= 70 && s.type < 90 : Boolean(s.imo) || s.length >= 100) || isBulk(s);
  const FILTERS = {
    trade: { test: isTrade, label: "Ticaret gemileri", text: "ticaret gemileri" },
    bulk: { test: isBulk, label: "Dökme yük gemileri", text: "dökme yük gemileri" },
    all: { test: () => true, label: "Tüm gemiler", text: "bütün gemiler" },
  };
  let filter = localStorage.getItem("suzgec");
  if (!Object.hasOwn(FILTERS, filter)) filter = "trade";
  const kindOf = (s) => (isBulk(s) ? "Dökme yük" : shipType(s.type));
  const shipType = (t) => (SHIP_TYPES.find(([a, b]) => t >= a && t <= b) || [])[2] || null;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (n) => n.toLocaleString("en-US");

  let list = [];             // tracked ships: [{mmsi, label}]
  let selected = null;       // MMSI, tracked or not
  const states = new Map();  // mmsi -> last known state from the API
  const tracks = new Map();  // mmsi -> {days, at, points: [{t, lat, lon, sog, cog, heading, nav}]}
  const markers = new Map(); // mmsi -> L.marker
  const lines = new Map();   // mmsi -> L.polyline

  // ---------------------------------------------------------------- watch list
  // Kept in this browser. A link with #g=... carries it to another device.
  const saveList = () => localStorage.setItem("gemiler", JSON.stringify(list));
  const listLink = () => `${location.origin}${location.pathname}#g=${list.map((s) => s.mmsi + (s.label ? `~${encodeURIComponent(s.label)}` : "")).join(",")}`;
  const isTracked = (mmsi) => list.some((s) => s.mmsi === mmsi);

  async function loadList() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("gemiler")); } catch { /* damaged: start over */ }
    if (Array.isArray(saved)) list = saved;
    else {
      list = await fetch("data/ships.json").then((r) => (r.ok ? r.json() : [])).catch(() => []);
    }
    const m = location.hash.match(/^#g=(.+)/);
    if (m) {
      for (const part of m[1].split(",")) {
        const [mmsi, label] = part.split("~");
        let text = "";
        try { text = decodeURIComponent(label || "").slice(0, 60); } catch { /* damaged link: keep the ship, drop the label */ }
        if (/^\d{9}$/.test(mmsi) && !isTracked(mmsi)) list.push({ mmsi, label: text });
      }
      saveList();
      history.replaceState(null, "", location.pathname + location.search);
    }
  }

  // Every change can be undone from the message at the bottom
  function changeList(next, text) {
    const before = list;
    list = next;
    saveList(); render(); renderResults();
    toast(text, () => { list = before; saveList(); render(); renderResults(); refresh(); });
  }
  function track(mmsi) {
    if (isTracked(mmsi)) return;
    changeList([...list, { mmsi, label: "" }], `${nameOf(ship(mmsi))} listeye eklendi.`);
    refresh();
  }
  function untrack(mmsi) {
    changeList(list.filter((s) => s.mmsi !== mmsi), `${nameOf(ship(mmsi))} listeden çıkarıldı.`);
  }

  let toastTimer, undo = null;
  function toast(text, onUndo) {
    undo = onUndo;
    $("toastText").textContent = text;
    $("toast").hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, 7000);
  }

  // ---------------------------------------------------------------- API
  // Limits without a key: 12 tracks, 20 lists and 120 requests in all per minute.
  // Each kind waits on its own, so a busy track queue does not block the search.
  const held = { track: 0, list: 0, other: 0 };
  class Busy extends Error {}
  async function api(path, kind = "other") {
    if (Date.now() < held[kind]) throw new Busy("kaynağın dakika sınırı doldu, birazdan yeniden denenecek");
    const r = await fetch(`${API}${path}`);
    if (r.status === 429) {
      held[kind] = Date.now() + 1000 * (Number(r.headers.get("Retry-After")) || 60);
      throw new Busy("kaynağın dakika sınırı doldu, birazdan yeniden denenecek");
    }
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`kaynak yanıt vermedi (HTTP ${r.status})`);
    return r.json();
  }

  function toState(f) {
    const p = f.properties, c = f.geometry?.coordinates;
    return {
      mmsi: String(p.mmsi).padStart(9, "0"), name: p.name, type: p.type, imo: p.imo, callsign: p.callsign, flag: p.flag,
      sog: p.sog, cog: p.cog, heading: p.heading, nav: p.nav_status, destination: p.destination, eta: p.eta,
      length: p.length, beam: p.beam, draught: p.draught, near: p.near, fromTile: false,
      ts: p.seen ? Date.parse(p.seen) / 1000 : null, ...(c && { lat: c[1], lon: c[0] }),
    };
  }
  function remember(s) {
    states.set(s.mmsi, { ...states.get(s.mmsi), ...JSON.parse(JSON.stringify(s)) });
    const row = s.imo && byMmsi.get(`imo${s.imo}`);
    if (row) {                                       // its MMSI is known from now on
      byMmsi.delete(`imo${s.imo}`);
      byMmsi.set(s.mmsi, { r: [s.mmsi, row.r[1], s.type, s.imo, s.callsign], key: row.key });
      results = results.map((m) => (m === `imo${s.imo}` ? s.mmsi : m));
    }
    return s;
  }
  const hasMmsi = (id) => !id.startsWith("imo");

  // The MMSI a listed ship uses now, found by its name and checked by IMO number
  async function lookup(id) {
    const { imo, name } = ship(id);
    if (!imo || !name) return null;
    const d = await api(`/vessels?kind=vessel&q=${encodeURIComponent(norm(name))}`, "list");
    const f = d?.features.find((x) => x.properties.imo === imo);
    return f ? remember(toState(f)).mmsi : null;
  }

  async function loadStates() {
    const ids = list.map((s) => s.mmsi);
    for (let i = 0; i < ids.length; i += LIST_MAX) {
      const d = await api(`/vessels?mmsi=${ids.slice(i, i + LIST_MAX).join(",")}`, "list");
      d?.features.forEach((f) => remember(toState(f)));
    }
  }

  async function loadShip(mmsi) {      // one ship with all its details
    const f = await api(`/vessels/${mmsi}`);
    if (f) remember(toState(f));
    return Boolean(f);
  }

  async function loadTrack(mmsi) {
    const days = Number($("range").value), old = tracks.get(mmsi);
    if (old && old.days === days && Date.now() - old.at < TRACK_MS) return;
    const from = new Date(Date.now() - days * 864e5).toISOString();
    let to = "", points = [];
    for (let page = 0; page < 3; page++) {   // at most 1,000 positions per answer
      const d = await api(`/vessels/${mmsi}/track?interval=30m&from=${from}${to && `&to=${to}`}`, "track");
      const g = d?.geometry, p = d?.properties;
      if (!g || !p.times?.length) break;
      const cs = g.type === "Point" ? [g.coordinates] : g.coordinates;
      points = cs.map((c, i) => ({ t: p.times[i], lat: c[1], lon: c[0], sog: p.sog?.[i], cog: p.cog?.[i],
                                   heading: p.heading?.[i], nav: p.nav_status?.[i] })).concat(points);
      if (!p.truncated) break;
      to = new Date(Date.parse(p.times[0]) - 1000).toISOString();
    }
    tracks.set(mmsi, { days, at: Date.now(), points });
  }

  // ---------------------------------------------------------------- map
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const map = L.map("map", { worldCopyJump: true }).setView([39.5, 30], 5);
  const esri = (path, attribution, maxZoom = 16) =>
    L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${path}/MapServer/tile/{z}/{y}/{x}`, { maxZoom, attribution });
  const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  });
  const darkGray = esri("Canvas/World_Dark_Gray_Base", "&copy; Esri, HERE, Garmin, &copy; OpenStreetMap");
  const ocean = esri("Ocean/World_Ocean_Base", "&copy; Esri, GEBCO, NOAA, National Geographic", 13);
  const satellite = esri("World_Imagery", "Görüntü &copy; Esri, Maxar, Earthstar Geographics", 18);
  const seamarks = L.tileLayer("https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png", {
    maxZoom: 18, attribution: '&copy; <a href="https://www.openseamap.org">OpenSeaMap</a>',
  });
  const baseMap = dark ? darkGray : osm;
  baseMap.addTo(map);
  map.attributionControl.addAttribution('Gemi verisi: <a href="https://openwaters.io/ais/#license">Open Waters AIS</a>, ' +
    '<a href="https://www.aishub.net">AISHub contributors</a>, <a href="https://www.barentswatch.no">BarentsWatch / Kystverket (NLOD)</a>, ' +
    '<a href="https://www.digitraffic.fi">Fintraffic (CC BY 4.0)</a>. ' +
    'Dökme yük listesi: <a href="https://mrv.emsa.europa.eu/#public/emission-report">EMSA THETIS-MRV</a>, USACE, data.gov.tw, DATA.GOV.HK, Wikidata');

  // Every ship, from the source's vector tiles
  const AllShips = L.GridLayer.extend({
    createTile(xyz, done) {
      const size = this.getTileSize(), dpr = window.devicePixelRatio || 1;
      const tile = L.DomUtil.create("canvas", "leaflet-tile");
      tile.width = size.x * dpr; tile.height = size.y * dpr;
      tile.ships = []; tile.z = xyz.z;
      Promise.all([
        fetch(`${API}/vessels/tiles/${xyz.z}/${xyz.x}/${xyz.y}?kind=vessel&max_age_moving=24h`).then((r) => {
          if (r.status === 204 || r.status === 404) return null;
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          return r.arrayBuffer();
        }),
        import("https://cdn.jsdelivr.net/npm/@mapbox/vector-tile@2.0.3/+esm"),
        import("https://cdn.jsdelivr.net/npm/pbf@4.0.1/+esm"),
      ]).then(([buf, { VectorTile }, { default: Pbf }]) => {
        const layer = buf?.byteLength ? new VectorTile(new Pbf(new Uint8Array(buf))).layers.vessels : null;
        tile.getContext("2d").scale(dpr, dpr);
        for (let i = 0; i < (layer?.length || 0); i++) {
          const f = layer.feature(i), p = f.properties, pt = f.loadGeometry()[0][0];
          const x = pt.x / layer.extent * size.x, y = pt.y / layer.extent * size.y;
          tile.ships.push({ x: xyz.x * size.x + x, y: xyz.y * size.y + y, tx: x, ty: y, p,
                            mmsi: String(p.mmsi).padStart(9, "0"), type: p.type, name: p.name, length: p.length, ts: Date.now() / 1000 - p.age_s });
        }
        paint(tile);
        done(null, tile);
      }).catch((err) => done(err, tile));
      return tile;
    },
  });
  const drawn = (s) => FILTERS[filter].test(s);
  function paint(tile) {
    const ctx = tile.getContext("2d");
    ctx.clearRect(0, 0, tile.width, tile.height);
    for (const s of tile.ships) if (drawn(s)) drawShip(ctx, s.tx, s.ty, s.p, tile.z);
  }
  function drawShip(ctx, x, y, p, zoom) {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = p.age_s > FADE_H * 3600 ? .4 : .95;
    ctx.fillStyle = dark ? "#ffb454" : "#c2410c";
    ctx.strokeStyle = "#fff";
    ctx.beginPath();
    if (zoom >= 9 && p.sog >= .5 && p.hdg != null) {
      ctx.rotate(p.hdg * Math.PI / 180);
      ctx.moveTo(0, -8); ctx.lineTo(4.8, 6); ctx.lineTo(0, 3.4); ctx.lineTo(-4.8, 6); ctx.closePath();
      ctx.lineWidth = 1; ctx.fill(); ctx.stroke();
    } else {
      ctx.arc(0, 0, zoom < 5 ? 1.4 : zoom < 9 ? 2.4 : 4, 0, 7);
      ctx.fill();
      if (zoom >= 9) ctx.stroke();
    }
    ctx.restore();
  }
  const allShips = new AllShips({ maxNativeZoom: 14, maxZoom: 19, noWrap: false, updateWhenZooming: false, zIndex: 5 });
  allShips.on("tileerror", () => { $("worldHint").textContent = "Haritadaki gemiler şu an yüklenemiyor."; });
  function hint() {
    $("worldHint").textContent = `Turuncu: alıcıların duyduğu ${FILTERS[filter].text} (soluk: ${FADE_H} saatten eski). Ayrıntı için birine dokunun.`;
  }
  allShips.on("load", () => { hint(); showNear(); });
  map.on("moveend", () => showNear());

  // Bulk carriers in the part of the map on screen, most recently heard first
  function bulkInView() {
    const z = allShips._tileZoom, b = map.getBounds(), size = allShips.getTileSize(), found = new Map();
    if (!map.hasLayer(allShips) || z == null) return [];
    const nw = map.project(b.getNorthWest(), z), se = map.project(b.getSouthEast(), z);
    for (const { el, coords } of Object.values(allShips._tiles)) {
      if (coords.z !== z) continue;
      for (const s of el.ships) {
        const x = coords.x * size.x + s.tx, y = coords.y * size.y + s.ty;
        if (x < nw.x || x > se.x || y < nw.y || y > se.y || !isBulk(s)) continue;
        found.set(s.mmsi, s);
        const old = states.get(s.mmsi);
        if (!old || old.fromTile) states.set(s.mmsi, { mmsi: s.mmsi, name: s.name, type: s.type, length: s.length, flag: s.p.flag, ts: s.ts, fromTile: true });
      }
    }
    return [...found.values()].sort((a, c) => c.ts - a.ts).map((s) => s.mmsi);
  }

  map.on("click", (ev) => {
    if (!map.hasLayer(allShips)) return;
    const z = allShips._tileZoom, scale = map.getZoomScale(map.getZoom(), z);
    const c = map.project(ev.latlng.wrap(), z);
    let best = null, bestD = 14 / scale;
    for (const { el, coords } of Object.values(allShips._tiles)) {
      if (coords.z !== z) continue;
      for (const s of el.ships) {
        if (!drawn(s)) continue;
        const d = Math.hypot(s.x - c.x, s.y - c.y);
        if (d < bestD) { bestD = d; best = s.mmsi; }
      }
    }
    if (best) select(best, false);
  });

  L.control.layers(
    { "Harita": baseMap, ...(dark ? { "Açık harita": osm } : { "Koyu harita": darkGray }), "Okyanus": ocean, "Uydu görüntüsü": satellite },
    { "Deniz işaretleri": seamarks },
  ).addTo(map);
  L.control.scale({ imperial: false }).addTo(map);

  function icon(s, big) {
    const size = big ? 30 : 22;
    const moving = (s.sog ?? 0) >= 0.5 && (s.heading != null || s.cog != null);
    const rot = s.heading ?? s.cog ?? 0;
    const html = moving
      ? `<svg width="${size}" height="${size}" viewBox="-12 -12 24 24"><g transform="rotate(${rot})"><path d="M0 -10 L6 8 L0 4.5 L-6 8 Z" fill="${s.color}" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></g></svg>`
      : `<svg width="${size}" height="${size}" viewBox="-12 -12 24 24"><circle r="${big ? 6 : 4.5}" fill="${s.color}" stroke="#fff" stroke-width="1.6"/></svg>`;
    return L.divIcon({ className: "vessel-icon", html, iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
  }

  // ---------------------------------------------------------------- helpers
  function ago(ts) {
    if (!ts) return null;
    const m = Math.max(0, (Date.now() / 1000 - ts) / 60);
    if (m < 1) return "az önce";
    if (m < 60) return `${Math.round(m)} dk önce`;
    if (m < 60 * 24) return `${Math.round(m / 60)} sa önce`;
    return `${Math.round(m / 1440)} gün önce`;
  }
  const localTime = (ts) => new Date(ts * 1000).toLocaleString("tr-TR", { dateStyle: "short", timeStyle: "short" });
  const fmt = (n, d = 1) => (n == null || n === "" ? "—" : Number(n).toFixed(d));
  const coord = (lat, lon) => {
    const f = (x, p, n) => `${Math.abs(x).toFixed(4)}° ${x >= 0 ? p : n}`;
    return `${f(lat, "K", "G")}, ${f(lon, "D", "B")}`;
  };
  const country = (code) => { try { return new Intl.DisplayNames("tr", { type: "region" }).of(code); } catch { return code; } };
  const etaText = (e) => { const m = /^(\d\d)-(\d\d)(?: (.+))?$/.exec(e || ""); return m ? `${m[2]}.${m[1]}${m[3] ? ` ${m[3]} UTC` : ""}` : e; };

  // Everything known about a ship: watch list + live state + search files
  function ship(mmsi) {
    const i = list.findIndex((s) => s.mmsi === mmsi), d = byMmsi.get(mmsi);
    return {
      name: d?.r[1], type: d?.r[2], imo: d?.r[3], callsign: d?.r[4], ...states.get(mmsi), mmsi,
      type: states.get(mmsi)?.type || d?.r[2],
      tracked: i >= 0, label: list[i]?.label, color: i >= 0 ? PALETTE[i % PALETTE.length] : VIEWED,
    };
  }
  const nameOf = (s) => s.label || s.name || `MMSI ${s.mmsi}`;

  // ---------------------------------------------------------------- render
  function renderList() {
    const ul = $("watchlist");
    $("count").textContent = list.length;
    $("emptyMsg").hidden = list.length > 0;
    $("downloadAll").disabled = $("shareBtn").disabled = !list.length;
    ul.innerHTML = list.map(({ mmsi }) => {
      const s = ship(mmsi), stale = s.ts && Date.now() / 1000 - s.ts > STALE_H * 3600;
      return `<li class="ship${selected === mmsi ? " selected" : ""}" data-show="${mmsi}">
        <span class="bar" style="background:${s.color}"></span>
        <div class="ship-info">
          <div class="name">${esc(nameOf(s))}</div>
          <div class="sub">MMSI ${mmsi}</div>
          ${s.destination ? `<div class="sub">→ ${esc(s.destination)}</div>` : ""}
        </div>
        <div class="meta">
          ${s.sog != null && s.ts ? `<div class="spd">${fmt(s.sog)} kn</div>` : ""}
          <div>${s.ts ? `<span class="${stale ? "stale" : ""}">${ago(s.ts)}</span>` : `<span class="nosig">konum yok</span>`}</div>
        </div>
        <button class="icon-btn remove" data-untrack="${mmsi}" title="Listeden çıkar" aria-label="${esc(nameOf(s))} listeden çıkar">✕</button></li>`;
    }).join("");
  }

  function renderMap() {
    const shown = new Set(list.map((s) => s.mmsi));
    if (selected) shown.add(selected);
    for (const [m, layer] of [...markers, ...lines]) {
      if (!shown.has(m)) { map.removeLayer(layer); markers.delete(m); lines.delete(m); }
    }
    for (const mmsi of shown) {
      const s = ship(mmsi), big = selected === mmsi;
      const pts = (tracks.get(mmsi)?.points || []).map((p) => [p.lat, p.lon]);
      if (pts.length && s.lat != null) pts.push([s.lat, s.lon]);
      if (lines.has(mmsi)) lines.get(mmsi).setLatLngs(pts).setStyle({ color: s.color });
      else lines.set(mmsi, L.polyline(pts, { color: s.color, weight: 2.5, opacity: .75, interactive: false }).addTo(map));
      if (s.lat == null) continue;
      let mk = markers.get(mmsi);
      if (!mk) {
        mk = L.marker([s.lat, s.lon], { icon: icon(s, big), zIndexOffset: 1000 }).addTo(map);
        mk.on("click", () => select(mmsi, false));
        mk.bindTooltip("", { permanent: true, direction: "right", offset: [12, 0], className: "vessel-label" });
        markers.set(mmsi, mk);
      }
      mk.setLatLng([s.lat, s.lon]).setIcon(icon(s, big)).setTooltipContent(esc(nameOf(s)));
    }
  }

  let detailNote = "";       // loading or error text in the detail box
  function renderDetail() {
    const box = $("detail");
    if (!selected) { box.hidden = true; return; }
    const s = ship(selected), n = tracks.get(selected)?.points.length;
    const kv = [
      ["Son konum", s.ts ? `${localTime(s.ts)} (${ago(s.ts)})` : null],
      ["Durum", NAV_STATUS[s.nav]],
      ["Hız", s.sog != null ? `${fmt(s.sog)} knot` : null],
      ["Rota", s.cog != null ? `${fmt(s.cog, 0)}°` : null],
      ["Varış yeri", s.destination], ["Tahmini varış", etaText(s.eta)],
      ["Konum", s.lat != null ? coord(s.lat, s.lon) : null],
      ["Bayrak", s.flag ? country(s.flag) : null],
      ["MMSI", hasMmsi(s.mmsi) ? s.mmsi : null], ["IMO", s.imo], ["Çağrı işareti", s.callsign],
      ["Boyut", s.length ? `${s.length} × ${s.beam ?? "?"} m` : null],
      ["Su çekimi", s.draught ? `${s.draught} m` : null],
    ].filter(([, v]) => v != null && v !== "");
    $("detailBody").innerHTML = `
      <h3>${esc(nameOf(s))}</h3>
      <div class="type">${esc(kindOf(s) || "Tipi bilinmiyor")}</div>
      <div class="actions">
        ${s.tracked ? `<button class="btn danger" data-untrack="${s.mmsi}">Listeden çıkar</button>`
                    : `<button class="btn primary" data-track="${s.mmsi}" ${hasMmsi(s.mmsi) ? "" : "disabled"}>+ Listeye ekle</button>`}
        <button class="btn" data-csv="${s.mmsi}" ${n ? "" : "disabled"}>Konumlarını indir${n ? ` (${num(n)})` : ""}</button>
      </div>
      <dl class="kv">${kv.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
      ${detailNote ? `<p class="ext">${esc(detailNote)}</p>` : ""}
      ${s.ts && Date.now() / 1000 - s.ts > STALE_H * 3600 ? `<p class="ext">Son konum ${STALE_H} saatten eski: gemi alıcıların menzili dışında ya da vericisi kapalı olabilir.</p>` : ""}`;
    box.hidden = false;
  }
  const render = () => { renderMap(); renderList(); renderDetail(); };

  // Centre a ship in the part of the map the detail box leaves free
  function focus(s) {
    const zoom = Math.max(map.getZoom(), 9), wide = !matchMedia("(max-width: 760px)").matches;
    const c = map.project([s.lat, s.lon], zoom).add(wide ? [170, 0] : [0, map.getSize().y * .3]);
    map.setView(map.unproject(c, zoom), zoom, { animate: false });
  }

  // Show any ship, tracked or not
  async function select(mmsi, pan) {
    if (!hasMmsi(mmsi)) { selectListed(mmsi, pan); return; }
    selected = mmsi; detailNote = "Yükleniyor…";
    const go = () => { const s = ship(mmsi); if (pan && s.lat != null) focus(s); return s.lat != null; };
    const moved = go();
    render();
    let note = "";
    try {
      const found = await loadShip(mmsi);
      if (!found && !isTracked(mmsi)) {              // the ship may have changed flag, and MMSI with it
        const now = await lookup(mmsi);
        if (now && now !== mmsi) {
          results = [...new Set(results.map((m) => (m === mmsi ? now : m)))];
          renderResults();
          if (selected === mmsi) select(now, pan);
          return;
        }
      }
      if (selected === mmsi) {
        if (!moved) go();
        if (!found || ship(mmsi).lat == null) note = "Bu geminin sinyali kaynakta kayıtlı değil, bu yüzden haritada gösterilemiyor. Listeye eklerseniz duyulduğunda konumu gelir.";
        else { detailNote = "Rota yükleniyor…"; render(); await loadTrack(mmsi); }
      }
    } catch (err) {
      note = `Rota ya da ayrıntılar yüklenemedi: ${err.message}.`;
      if (err instanceof Busy) {
        setTimeout(() => { if (selected === mmsi) select(mmsi, false); }, Math.max(held.track, held.other) - Date.now() + 1000);
      }
    }
    if (selected === mmsi) { detailNote = note; render(); }
  }

  // A ship known only by name and IMO number: find its MMSI first
  async function selectListed(id, pan, add = false) {
    selected = id; detailNote = "Canlı kaynakta aranıyor…"; render();
    let mmsi = null, note = "Bu geminin sinyali kaynakta kayıtlı değil: konumu gösterilemiyor, MMSI numarası bilinmediği için listeye de eklenemiyor.";
    try { mmsi = await lookup(id); } catch (err) { note = `Gemi aranamadı: ${err.message}.`; }
    renderResults();
    if (mmsi && add) track(mmsi);
    if (selected !== id) return;
    if (mmsi) select(mmsi, pan);
    else { detailNote = note; render(); }
  }

  function fitAll() {
    const lls = list.map((s) => states.get(s.mmsi)).filter((s) => s?.lat != null).map((s) => [s.lat, s.lon]);
    if (lls.length === 1) map.setView(lls[0], 9, { animate: false });
    else if (lls.length) map.fitBounds(lls, { padding: [60, 60], maxZoom: 10, animate: false });
  }

  // ---------------------------------------------------------------- CSV
  function download(ids, file) {
    const cols = ["time_utc", "mmsi", "name", "lat", "lon", "speed_kn", "course", "heading", "nav_status"];
    const q = (v) => (/[",\n]/.test(v ?? "") ? `"${String(v).replace(/"/g, '""')}"` : v ?? "");
    const out = [cols.join(",")];
    for (const id of ids) {
      for (const p of tracks.get(id)?.points || []) {
        out.push([p.t, id, nameOf(ship(id)), p.lat.toFixed(5), p.lon.toFixed(5), p.sog, p.cog, p.heading, p.nav].map(q).join(","));
      }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + out.join("\n") + "\n"], { type: "text/csv" }));
    a.download = `${file.replace(/[^\w-]+/g, "_")}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------------------------------------------------------------- refresh
  let firstLoad = true, busy = true;   // busy until the watch list is loaded
  async function refresh() {
    if (busy) return;
    busy = true;
    try {
      await loadStates();
      if (selected && hasMmsi(selected) && !isTracked(selected)) await loadShip(selected);
      if (firstLoad) { fitAll(); firstLoad = false; }
      render();
      $("status").className = "status live";
      $("statusText").textContent = `Canlı. Son yenileme ${new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })}`;
    } catch (err) {
      $("status").className = "status error";
      $("statusText").textContent = `Veri alınamadı: ${err.message}`;
    } finally { busy = false; }
    // tracks after the positions; what does not fit in the limit comes with the next refresh
    try {
      for (const s of [...list]) { await loadTrack(s.mmsi); render(); }
    } catch (err) { if (!(err instanceof Busy)) console.warn(err); }
  }

  // ---------------------------------------------------------------- search
  const TR = { "İ": "I", "I": "I", "ı": "I", "Ş": "S", "ş": "S", "Ğ": "G", "ğ": "G", "Ü": "U", "ü": "U", "Ö": "O", "ö": "O", "Ç": "C", "ç": "C" };
  const norm = (s) => String(s || "").replace(/[İIıŞşĞğÜüÖöÇç]/g, (c) => TR[c]).toUpperCase().replace(/[^A-Z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  let byMmsi = new Map();    // mmsi -> {r: [mmsi, name, type, imo, callsign], key}
  let dirLoading = null, dirLoaded = false;
  const PAGE = 30;
  let limit = PAGE, results = [], hidden = 0, searchNo = 0;   // hidden: found, but left out by the filter

  function loadDirectory() {
    dirLoading ??= Promise.all([getRows("directory.json"), getRows("wikidata.json"), listed]).then(([heard, wiki, eu]) => {
      const imos = new Set(heard.map((r) => r[3]).filter(Boolean));
      for (const r of heard) byMmsi.set(r[0], { r, key: norm(r[1]) });
      for (const r of wiki) if (!byMmsi.has(r[0]) && !(r[3] && imos.has(r[3]))) byMmsi.set(r[0], { r, key: norm(r[1]) });
      const byImo = new Map();
      for (const [m, { r }] of byMmsi) if (r[3]) byImo.set(r[3], m);
      for (const s of states.values()) if (s.imo) byImo.set(s.imo, s.mmsi);
      for (const [imo, name, year, mmsi] of eu) {
        const m = byImo.get(imo), d = byMmsi.get(m), key = norm(name);
        if (!m) {
          const same = mmsi && byMmsi.get(mmsi);
          if (same && !same.r[3] && same.key === key) { same.r[3] = imo; continue; }   // known, but without its IMO
          const id = mmsi && !same ? mmsi : `imo${imo}`;
          byMmsi.set(id, { r: [id, name, null, imo, null], key });
        }
        else if (!d) byMmsi.set(m, { r: [m, name, null, imo, null], key });
        else if (!d.key.split("|").includes(key)) {      // renamed: both names can be searched
          d.key += `|${key}`;
          if (year >= 2024 && d.r[2] == null) d.r[1] = name;   // newer than the Wikidata name
        }
      }
      dirLoaded = true;
    });
    return dirLoading;
  }

  const getRows = (file) => fetch(`data/${file}`).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  // Port and emission lists, one row per ship under its latest name: [imo, name, year, mmsi or null]
  const listed = Promise.all(["emsa.json", "usa.json", "asia.json"].map(getRows)).then((lists) => {
    const ships = new Map();
    for (const [imo, name, year, mmsi = null] of lists.flat()) {
      const old = ships.get(imo);
      ships.set(imo, !old ? [imo, name, year, mmsi] : year > old[2] ? [imo, name, year, mmsi || old[3]] : [...old.slice(0, 3), old[3] || mmsi]);
    }
    return [...ships.values()];
  });
  const loadBulk = () => Promise.all([getRows("bulk.json"), listed]).then(([rows, eu]) => {
    for (const [mmsi, imo] of rows) { bulkMmsi.set(mmsi, imo); if (imo) bulkImo.add(imo); }
    for (const [imo, name, , mmsi] of eu) { bulkImo.add(imo); bulkNames.add(norm(name)); if (mmsi) bulkMmsi.set(mmsi, imo); }
  });

  function searchFiles(q) {
    const hits = [], digits = /^\d+$/.test(q);
    // "bulk", "bulk carrier", "dökme yük": every bulk carrier, after those with the word in the name
    const kind = /^(BULK( CARRIERS?)?|BULKERS?|DOKME( YUK)?( GEMI(SI|LERI)?)?)$/.test(q);
    for (const { r, key } of byMmsi.values()) {
      if (kind && !key.includes(q)) { if (isBulk({ mmsi: r[0], type: r[2], imo: r[3] })) hits.push({ mmsi: r[0], rank: 3, key }); }
      else if (digits ? String(r[3]) === q || r[0].startsWith(q) : key.includes(q)) hits.push({ mmsi: r[0], rank: key.split("|").includes(q) ? 0 : key.startsWith(q) ? 1 : 2, key });
    }
    return hits.sort((a, b) => a.rank - b.rank || a.key.localeCompare(b.key)).map((h) => h.mmsi);
  }

  function renderResults() {
    const now = Date.now() / 1000;
    let html = results.slice(0, limit).map((mmsi) => {
      const s = ship(mmsi);
      const sub = [kindOf(s), s.flag ? country(s.flag) : null, hasMmsi(mmsi) ? `MMSI ${mmsi}` : null, s.imo ? `IMO ${s.imo}` : null].filter(Boolean).join(" · ");
      const pos = s.ts ? `<span class="r-pos${now - s.ts > 86400 ? " old" : ""}">${s.near ? `${esc(s.near)}, ` : ""}${ago(s.ts)}</span>` : `<span class="r-pos old">Konumu görmek için dokunun</span>`;
      const act = s.tracked ? `<button class="btn on" data-untrack="${mmsi}" title="Listeden çıkar">✓ Listede</button>` : `<button class="btn primary" data-track="${mmsi}">+ Ekle</button>`;
      return `<li class="result"><button class="r-info" data-show="${mmsi}"><span class="r-name">${esc(s.name || `MMSI ${mmsi}`)}</span><span class="r-sub">${esc(sub)}</span>${pos}</button>${act}</li>`;
    }).join("");
    if (results.length > limit) html += `<li class="result"><button class="btn more" data-more>Daha fazla göster</button></li>`;
    if (hidden) html += `<li class="result"><button class="btn more" data-all>Süzgeç dışında ${num(hidden)} gemi daha var: tümünü göster</button></li>`;
    $("results").innerHTML = html;
  }

  // With the bulk filter on and nothing typed, the list follows the map
  function showNear() {
    if (filter !== "bulk" || norm($("searchInput").value)) return;
    results = bulkInView();
    renderResults();
    $("searchMsg").textContent = !map.hasLayer(allShips) ? "Listelemek için haritadaki gemiler düğmesini açın."
      : results.length ? `Haritada ${num(results.length)} dökme yük gemisi görünüyor. Yakınlaştırınca daha çoğu çıkar.`
      : "Haritanın bu bölümünde dökme yük gemisi görünmüyor. Haritayı kaydırın ya da ad yazın.";
  }

  async function runSearch() {
    const q = norm($("searchInput").value), no = ++searchNo, msg = $("searchMsg");
    limit = PAGE; results = []; hidden = 0;
    if (q.length < 2) { renderResults(); msg.textContent = q ? "En az 2 karakter yazın." : ""; showNear(); return; }
    msg.textContent = "Aranıyor…";
    let live = [], failed = "", waiting = 2;
    const show = (files) => {              // each source is shown as soon as it answers
      if (no !== searchNo) return;         // user kept typing
      waiting--;
      const liveImos = new Set(live.map((m) => ship(m).imo).filter(Boolean));     // same ship under an old MMSI
      const found = [...new Set([...live, ...(files || dirLoaded ? searchFiles(q).filter((m) => !liveImos.has(ship(m).imo)) : [])])];
      // a full MMSI or IMO number names one ship: shown whatever its type
      const asked = /^\d{7}(\d\d)?$/.test(q) ? (m) => m === q || String(ship(m).imo) === q : () => false;
      results = found.filter((m) => asked(m) || FILTERS[filter].test(ship(m)));
      hidden = found.length - results.length;
      if (/^\d{9}$/.test(q) && !results.includes(q)) results.push(q);
      renderResults();
      msg.textContent = waiting ? (results.length ? `${num(results.length)} gemi bulundu, arama sürüyor…` : "Aranıyor…")
        : failed ? `Canlı arama yapılamadı (${failed}); kayıtlı adlar gösteriliyor.`
        : results.length ? `${num(results.length)} gemi listelendi. Haritada görmek için gemiye dokunun.`
        : hidden ? `${FILTERS[filter].label} arasında bulunamadı.`
        : "Bulunamadı. Adın başını yazmayı ya da 9 haneli MMSI numarasını deneyin.";
    };
    api(`/vessels?kind=vessel&q=${encodeURIComponent(q)}`).then((d) => {
      const exact = (m) => (norm(ship(m).name) === q || m === q ? 0 : 1);
      live = (d?.features || []).map((f) => remember(toState(f)).mmsi)
        .sort((a, b) => exact(a) - exact(b));    // otherwise most recently heard first
    }).catch((err) => { failed = err.message; }).then(() => show(false));
    loadDirectory().then(() => show(true));
  }

  // ---------------------------------------------------------------- events
  let searchTimer;
  $("searchInput").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 400); });
  document.addEventListener("click", (ev) => {
    const on = (attr) => ev.target.closest(`[data-${attr}]`)?.dataset[attr];
    if (on("track")) { if (hasMmsi(on("track"))) track(on("track")); else selectListed(on("track"), false, true); }
    else if (on("untrack")) untrack(on("untrack"));
    else if (on("csv")) download([on("csv")], `${nameOf(ship(on("csv")))}_konumlar`);
    else if (on("all") != null) setFilter("all");
    else if (on("more") != null) { limit += 100; renderResults(); }
    else if (on("show")) {
      select(on("show"), true);
      if (matchMedia("(max-width: 760px)").matches) window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });
  $("searchInput").addEventListener("keydown", (ev) => {      // Enter: first result on the map
    if (ev.key === "Enter" && results.length) select(results[0], true);
  });
  $("undoBtn").addEventListener("click", () => { $("toast").hidden = true; undo?.(); undo = null; });
  $("searchInput").addEventListener("focus", loadDirectory, { once: true });   // ready by the time the name is typed
  function showWorld(on) {
    if (on) allShips.addTo(map); else allShips.remove();
    $("worldBtn").setAttribute("aria-pressed", on);
    $("worldHint").hidden = !on;
    showNear();
  }
  $("worldBtn").addEventListener("click", () => showWorld(!map.hasLayer(allShips)));
  const repaint = () => { for (const { el } of Object.values(allShips._tiles)) paint(el); };
  function showFilter() {
    document.querySelector(`#filter [value=${filter}]`).checked = true;
    $("worldBtn").textContent = FILTERS[filter].label;
  }
  function setFilter(name) {
    filter = name;
    localStorage.setItem("suzgec", filter);
    showFilter();
    if (!map.hasLayer(allShips)) showWorld(true);
    repaint(); hint(); runSearch();
  }
  $("filter").addEventListener("change", (ev) => setFilter(ev.target.value));
  $("shareBtn").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(listLink()); $("shareMsg").textContent = "Bağlantı kopyalandı. Öbür cihazda açınca bu gemiler oradaki listeye eklenir."; }
    catch { prompt("Bu bağlantıyı öbür cihazda açın:", listLink()); }
  });
  $("range").addEventListener("change", () => { refresh(); if (selected && hasMmsi(selected) && !isTracked(selected)) loadTrack(selected).then(render, () => {}); });
  $("fitBtn").addEventListener("click", fitAll);
  $("downloadAll").addEventListener("click", () => download(list.map((s) => s.mmsi), "gemi-konumlari"));
  $("detailClose").addEventListener("click", () => { selected = null; render(); });

  showFilter();
  allShips.addTo(map);
  loadBulk().then(() => { render(); repaint(); if (filter === "bulk") runSearch(); });
  new ResizeObserver(() => map.invalidateSize({ animate: false })).observe($("map"));
  loadList().then(() => { busy = false; render(); refresh(); });
  setInterval(() => { if (!document.hidden) { refresh(); if (map.hasLayer(allShips)) allShips.redraw(); } }, REFRESH_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
})();
