/* Gemi Takip: a static page, no server of its own.
   Positions, search, tracks and the "all ships" layer come live from the
   Open Waters AIS API (https://openwaters.io/api/ais/), called by the browser.
   data/directory.json and data/wikidata.json only help the search: they find
   ships by IMO number or by a word inside the name, which the API does not.
   data/ports.json lists the ports; who lies in one is asked live, by area.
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
  const VIEWED = "#b04be0";          // a ship that is looked at but not tracked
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
  // Ship types that can be switched on and off, one colour each, the same on the map and in the lists
  const KINDS = { bulk: "Dökme yük", cargo: "Kargo", tanker: "Tanker", passenger: "Yolcu", sail: "Yelkenli ve yat", fishing: "Balıkçı", other: "Römorkör ve diğer" };
  const TRADE = ["bulk", "cargo", "tanker"];
  const kindKey = (s) => (isBulk(s) ? "bulk" : s.type === 30 ? "fishing" : s.type === 36 || s.type === 37 ? "sail"
    : { 6: "passenger", 7: "cargo", 8: "tanker" }[Math.floor(s.type / 10)] || "other");
  // What the Filtre menu has switched on: ship types, "mine", "ports" and the layers in NATURE
  const NATURE = { storm: "Fırtınalar", wind: "Rüzgâr", wave: "Dalga", current: "Akıntı", quake: "Deprem ve tsunami", ice: "Buzdağları" };
  const SWITCHES = ["mine", "ports", ...Object.keys(KINDS), ...Object.keys(NATURE)];
  const shown = new Set(["mine", "ports", "storm", ...TRADE]);
  try {
    const saved = JSON.parse(localStorage.getItem("filtre")), old = localStorage.getItem("suzgec");   // suzgec: the choice made before this menu
    if (Array.isArray(saved)) { shown.clear(); saved.filter((k) => SWITCHES.includes(k)).forEach((k) => shown.add(k)); }
    else if (old === "bulk") { shown.delete("cargo"); shown.delete("tanker"); }
    else if (old === "all") Object.keys(KINDS).forEach((k) => shown.add(k));
  } catch { /* damaged: the defaults */ }
  const kindsOn = () => Object.keys(KINDS).filter((k) => shown.has(k));
  const tradeOnly = () => { const on = kindsOn(); return on.length > 0 && on.every((k) => TRADE.includes(k)); };
  // A large ship that sends no type counts as a merchant ship
  const passes = (s) => shown.has(kindKey(s)) || (!s.type && (Boolean(s.imo) || s.length >= 100) && TRADE.some((k) => shown.has(k)));
  const inLists = (s) => passes(s) || !kindsOn().length;       // with every type off, lists show all of them
  const css = getComputedStyle(document.documentElement);
  const COLORS = Object.fromEntries(Object.keys(KINDS).map((k) => [k, css.getPropertyValue(`--${k}`).trim()]));
  const colorOf = (s) => COLORS[kindKey(s)];
  const kindTag = (s, text) => `<span class="kind" style="--c:${colorOf(s)}">${esc(text)}</span>`;
  const kindOf = (s) => (isBulk(s) ? "Dökme yük" : shipType(s.type));
  const shipType = (t) => (SHIP_TYPES.find(([a, b]) => t >= a && t <= b) || [])[2] || null;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const num = (n) => n.toLocaleString("en-US");

  let list = [];             // tracked ships: [{mmsi, label}]
  let selected = null;       // MMSI, tracked or not
  let portList = [];         // followed ports: [{id, km}]
  let port = null;           // id of the port whose card is open; a ship opened from that card keeps it
  const states = new Map();  // mmsi -> last known state from the API
  const tracks = new Map();  // mmsi -> {days, at, points: [{t, lat, lon, sog, cog, heading, nav}]}
  const markers = new Map(); // mmsi -> L.marker
  const lines = new Map();   // mmsi -> L.polyline

  // ---------------------------------------------------------------- watch list
  // Kept in this browser. A link with #g=... carries it to another device.
  const saveList = () => { localStorage.setItem("gemiler", JSON.stringify(list)); localStorage.setItem("limanlar", JSON.stringify(portList)); };
  const listLink = () => `${location.origin}${location.pathname}#g=${list.map((s) => s.mmsi + (s.label ? `~${encodeURIComponent(s.label)}` : "")).join(",")}` +
    (portList.length ? `&l=${portList.map((p) => `${p.id}~${p.km}`).join(",")}` : "");
  const isTracked = (mmsi) => list.some((s) => s.mmsi === mmsi);

  async function loadList() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem("gemiler")); } catch { /* damaged: start over */ }
    if (Array.isArray(saved)) list = saved;
    else {
      list = await fetch("data/ships.json").then((r) => (r.ok ? r.json() : [])).catch(() => []);
    }
    try { saved = JSON.parse(localStorage.getItem("limanlar")); } catch { saved = null; }
    if (Array.isArray(saved)) portList = saved;
    const m = location.hash.match(/^#g=([^&]*)(?:&l=(.+))?/);
    if (m) {
      for (const part of (m[2] || "").split(",")) {
        const [, id, km] = part.match(/^([\w-]+)~(\d+)$/) || [];
        if (id && PORT_KM.includes(Number(km)) && !portList.some((p) => p.id === id)) portList.push({ id, km: Number(km) });
      }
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
  function changeList(next, text, nextPorts = portList) {
    const before = list, portsBefore = portList;
    list = next; portList = nextPorts;
    saveList(); render(); renderResults(); repaint();
    toast(text, () => { list = before; portList = portsBefore; saveList(); render(); renderResults(); repaint(); refresh(); });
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

  // ---------------------------------------------------------------- ports
  const PORT_KM = [5, 10, 20, 40];
  const ports = new Map();       // id -> {id, name, en, cc, lat, lon, main, key}
  const portShips = new Map();   // id -> {at, all, km, ids, cut} or {error}
  let viewKm = 10;               // area of a port that is looked at but not followed
  const plain = (s) => norm(String(s || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, ""));
  const portsReady = fetch(`data/ports.json${new URL(document.currentScript.src).search}`).then((r) => (r.ok ? r.json() : [])).catch(() => []).then((rows) => {
    for (const [id, name, en, cc, lat, lon, main] of rows) ports.set(id, { id, name, en, cc, lat, lon, main: Boolean(main), key: ` ${plain(name)} | ${plain(en)}` });
  });
  const isFollowed = (id) => portList.some((p) => p.id === id);
  const kmOf = (id) => portList.find((p) => p.id === id)?.km || viewKm;

  // Ships in a circle around the port. Those lying still are kept by the source for 7 days, moving ones for 30 minutes.
  async function loadPort(id) {
    const p = ports.get(id), km = kmOf(id), all = !tradeOnly(), old = portShips.get(id);
    if (!p || (old && !old.error && old.km === km && old.all === all && Date.now() - old.at < 60e3)) return;
    const dLat = km / 111.2, dLon = dLat / Math.cos(p.lat * Math.PI / 180);
    const box = [p.lat - dLat, Math.max(-180, p.lon - dLon), p.lat + dLat, Math.min(180, p.lon + dLon)].map((v) => v.toFixed(4));
    let d;
    try { d = await api(`/vessels?kind=vessel&bbox=${box}${all ? "" : "&type=0,70-89"}`, "list"); }
    catch (err) { if (!old || old.error) portShips.set(id, { error: err.message }); throw err; }
    if (km !== kmOf(id) || all === tradeOnly()) return;      // changed meanwhile: a newer request is on its way
    const near = (d?.features || []).filter((f) => map.distance([p.lat, p.lon], [f.geometry.coordinates[1], f.geometry.coordinates[0]]) <= km * 1000);
    portShips.set(id, { at: Date.now(), all, km, ids: near.map((f) => remember(toState(f)).mmsi), cut: d?.truncated });
  }
  // Many ships at a berth never set their status: those are counted apart, not as berthed
  const GROUPS = [["moored", "Yanaşmış"], ["anchor", "Demirde"], ["still", "Duran"], ["moving", "Hareketli"]];
  function lying(s) {
    const v = s.sog ?? 0;
    if (s.nav === 5 && v < 1) return "moored";
    if (s.nav === 1 && v < 2) return "anchor";
    return v < .5 ? "still" : "moving";
  }
  function portGroups(id) {
    const d = portShips.get(id);
    if (!d?.ids) return null;
    const g = { moored: [], anchor: [], still: [], moving: [] };
    for (const m of d.ids) { const s = ship(m); if (inLists(s)) g[lying(s)].push(s); }
    for (const k in g) g[k].sort((a, b) => nameOf(a).localeCompare(nameOf(b), "tr"));
    return g;
  }
  function follow(id) {
    if (!isFollowed(id)) changeList(list, `${ports.get(id).name} takibe alındı.`, [...portList, { id, km: kmOf(id) }]);
    loadPort(id).then(render, render);
  }
  const unfollow = (id) => changeList(list, `${ports.get(id)?.name || "Liman"} takipten çıkarıldı.`, portList.filter((p) => p.id !== id));
  async function openPort(id, pan) {
    const p = ports.get(id);
    if (!p) return;
    selected = null; port = id; detailNote = "";
    render();
    $("detail").scrollTop = 0;
    if (pan) fitPort();
    try { await loadPort(id); } catch { /* shown in the card */ }
    render();
  }
  function fitPort() {
    const p = ports.get(port), { left, right } = covered();
    map.fitBounds(L.latLng(p.lat, p.lon).toBounds(kmOf(port) * 2000), { paddingTopLeft: [left + 10, 60], paddingBottomRight: [right + 10, 50], animate: false });
  }
  function searchPorts(q) {
    const k = plain(q);
    if (k.length < 2 || /^\d+$/.test(k)) return [];
    const rank = (p) => (p.key.startsWith(` ${k} `) ? 0 : p.key.includes(` ${k} `) ? 1 : 2) + (p.main ? 0 : 3);
    return [...ports.values()].filter((p) => p.key.includes(` ${k}`)).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, "tr")).map((p) => p.id);
  }

  // ---------------------------------------------------------------- map
  const scheme = matchMedia("(prefers-color-scheme: dark)"), dark = scheme.matches;
  scheme.addEventListener("change", () => location.reload());   // the map and ship colours are chosen at load
  const map = L.map("map", { worldCopyJump: true, zoomControl: false, minZoom: 2 }).setView([39.5, 30], 5);
  const esri = (path, attribution, maxZoom = 16, className = "") =>
    L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${path}/MapServer/tile/{z}/{y}/{x}`, { maxZoom, attribution, className });
  const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  });
  const darkGray = esri("Canvas/World_Dark_Gray_Base", "&copy; Esri, HERE, Garmin, &copy; OpenStreetMap", 16, "navy");
  const lightGray = esri("Canvas/World_Light_Gray_Base", "&copy; Esri, HERE, Garmin, &copy; OpenStreetMap", 16, "sea");
  const ocean = esri("Ocean/World_Ocean_Base", "&copy; Esri, GEBCO, NOAA, National Geographic", 13);
  const satellite = esri("World_Imagery", "Görüntü &copy; Esri, Maxar, Earthstar Geographics", 18);
  const seamarks = L.tileLayer("https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png", {
    maxZoom: 18, attribution: '&copy; <a href="https://www.openseamap.org">OpenSeaMap</a>',
  });
  const baseMap = dark ? darkGray : lightGray;
  baseMap.addTo(map);
  map.attributionControl.addAttribution('Gemi verisi: <a href="https://openwaters.io/ais/#license">Open Waters AIS</a>, ' +
    '<a href="https://www.aishub.net">AISHub contributors</a>, <a href="https://www.barentswatch.no">BarentsWatch / Kystverket (NLOD)</a>, ' +
    '<a href="https://www.digitraffic.fi">Fintraffic (CC BY 4.0)</a>. Limanlar: Wikidata, Natural Earth. ' +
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
  const repaint = () => { for (const { el } of Object.values(allShips._tiles || {})) if (el.ships) paint(el); };
  const drawn = (s) => passes(s) && !isTracked(s.mmsi);      // tracked ships have a marker of their own
  function paint(tile) {
    const ctx = tile.getContext("2d");
    ctx.clearRect(0, 0, tile.width, tile.height);
    for (const s of tile.ships) if (drawn(s)) drawShip(ctx, s, tile.z);
  }
  function drawShip(ctx, s, zoom) {
    const p = s.p;
    ctx.save();
    ctx.translate(s.tx, s.ty);
    ctx.globalAlpha = p.age_s > FADE_H * 3600 ? .4 : .95;
    ctx.fillStyle = colorOf(s);
    ctx.strokeStyle = dark ? "#0b1420" : "#fff";
    ctx.beginPath();
    if (zoom >= 9 && p.sog >= .5 && p.hdg != null) {
      ctx.rotate(p.hdg * Math.PI / 180);
      ctx.moveTo(0, -8); ctx.lineTo(4.8, 6); ctx.lineTo(0, 3.4); ctx.lineTo(-4.8, 6); ctx.closePath();
      ctx.lineWidth = 1; ctx.fill(); ctx.stroke();
    } else {
      ctx.arc(0, 0, zoom < 5 ? 1.6 : zoom < 9 ? 2.8 : 4.2, 0, 7);
      ctx.fill();
      if (zoom >= 9) ctx.stroke();
    }
    ctx.restore();
  }
  const allShips = new AllShips({ maxNativeZoom: 14, maxZoom: 19, noWrap: false, updateWhenZooming: false, zIndex: 5 });
  allShips.on("tileerror", () => { $("worldHint").textContent = "Haritadaki gemiler şu an yüklenemiyor."; });
  function hint() {
    const on = kindsOn(), flows = ["wind", "wave", "current"].filter((k) => shown.has(k));
    $("worldHint").innerHTML = on.map((k) => `<span class="kind" style="--c:${COLORS[k]}">${KINDS[k]}</span>`).join("") +
      (on.length ? `<span class="old">Soluk: ${FADE_H} saatten eski</span>` : "") +
      flows.map((k) => `<span class="flow ${k}">${ARROW(90)}${NATURE[k]} (${k === "wave" ? "m" : "knot"})</span>`).join("");
    $("worldHint").hidden = !on.length && !flows.length;
  }
  allShips.on("load", () => { hint(); showNear(); });
  map.on("moveend", () => { showNear(); drawPorts(); drawFlows(); });

  // Ports: the followed ones always, the others when the map is close enough
  const portLayer = L.layerGroup().addTo(map), portMarks = new Map();
  const ANCHOR = '<svg viewBox="0 0 24 24" width="100%" height="100%" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" d="M12 8v13M5 13c0 5 3.5 8 7 8s7-3 7-8M8.5 11.5h7M12 3a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z"/></svg>';
  const portArea = L.circle([0, 0], { radius: 1, weight: 1.5, dashArray: "5 5", fillOpacity: .06, interactive: false, className: "port-area" });
  function drawPorts() {
    const b = map.getBounds().pad(.1), z = map.getZoom(), want = new Map(), taken = [];
    const place = (p, on) => { want.set(p.id, on); taken.push(map.project([p.lat, p.lon], z)); };
    for (const p of ports.values()) if (p.id === port || isFollowed(p.id)) place(p, true);
    for (const p of ports.values()) {       // the main ports come first in the file; no icon on top of another
      if (!shown.has("ports")) break;
      if (want.has(p.id) || z < (p.main ? 7 : 11) || !b.contains([p.lat, p.lon])) continue;
      const at = map.project([p.lat, p.lon], z);
      if (taken.every((t) => at.distanceTo(t) > 44)) place(p, false);
    }
    for (const [id, m] of portMarks) if (want.get(id) !== m.followed) { portLayer.removeLayer(m); portMarks.delete(id); }
    for (const [id, on] of want) {
      if (portMarks.has(id)) continue;
      const p = ports.get(id), size = on ? 26 : 18;
      const m = L.marker([p.lat, p.lon], { icon: L.divIcon({ className: `port-icon${on ? " on" : ""}`, html: ANCHOR, iconSize: [size, size] }), zIndexOffset: on ? 500 : 0, alt: p.name });
      m.followed = on;
      m.addEventListener("click", () => openPort(id, false));
      m.bindTooltip(esc(p.name), { permanent: on, direction: "bottom", offset: [0, size / 2], className: "vessel-label" });
      portMarks.set(id, m); portLayer.addLayer(m);
    }
    const p = ports.get(port);
    if (p) portArea.setLatLng([p.lat, p.lon]).setRadius(kmOf(port) * 1000).addTo(map); else portArea.remove();
  }

  // Bulk carriers in the part of the map on screen, most recently heard first
  function bulkInView() {
    const z = allShips._tileZoom, b = map.getBounds(), size = allShips.getTileSize(), found = new Map();
    if (!map.hasLayer(allShips) || z == null) return [];
    const nw = map.project(b.getNorthWest(), z), se = map.project(b.getSouthEast(), z);
    nw.x += covered().left * map.getZoomScale(z, map.getZoom());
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

  const layerMenu = L.control.layers(
    { "Sade harita": baseMap, "Ayrıntılı harita": osm, "Okyanus": ocean, "Uydu görüntüsü": satellite },
    { "Deniz işaretleri": seamarks }, { position: "bottomright" },
  );
  L.control.scale({ imperial: false, position: "bottomright" }).addTo(map);
  L.control.zoom({ position: "bottomright" }).addTo(map);
  layerMenu.addTo(map);

  // Pixels of the map hidden by the panel and the ship card
  const wide = () => !matchMedia("(max-width: 760px)").matches;
  const covered = () => (wide() ? { left: document.querySelector(".panel").offsetWidth + 24, right: selected || port ? $("detail").offsetWidth + 24 : 0 } : { left: 0, right: 0 });

  function shipSvg(s, size) {
    const big = size > 24;
    const moving = (s.sog ?? 0) >= 0.5 && (s.heading != null || s.cog != null);
    const rot = s.heading ?? s.cog ?? 0;
    return moving
      ? `<svg width="${size}" height="${size}" viewBox="-12 -12 24 24"><g transform="rotate(${rot})"><path d="M0 -10 L6 8 L0 4.5 L-6 8 Z" fill="${s.color}" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></g></svg>`
      : `<svg width="${size}" height="${size}" viewBox="-12 -12 24 24"><circle r="${big ? 6 : 4.5}" fill="${s.color}" stroke="#fff" stroke-width="1.6"/></svg>`;
  }
  function icon(s, big) {
    const size = big ? 32 : 24, html = shipSvg(s, size);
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
    $("emptyMsg").hidden = list.length + portList.length > 0;
    $("downloadAll").disabled = !list.length;
    $("shareBtn").disabled = !list.length && !portList.length;
    $("portHead").hidden = !portList.length;
    $("portCount").textContent = portList.length;
    $("portlist").innerHTML = portList.map(({ id }) => {
      const p = ports.get(id), g = portGroups(id), name = p?.name || "Bilinmeyen liman", d = portShips.get(id);
      return `<li class="ship${port === id ? " selected" : ""}" data-port="${id}">
        <span class="ship-icon port-badge">${ANCHOR}</span>
        <div class="ship-info">
          <div class="name">${esc(name)}</div>
          <div class="sub">${g ? `${num(g.anchor.length)} demirde, ${num(g.still.length)} duran` : d?.error ? "Gemiler alınamadı" : "Yükleniyor…"}</div>
        </div>
        <div class="meta">${g ? `<div class="spd">${num(g.moored.length)}</div><div>yanaşmış</div>` : ""}</div>
        <button class="icon-btn remove" data-unfollow="${id}" title="Takipten çıkar" aria-label="${esc(name)} takipten çıkar">✕</button></li>`;
    }).join("");
    ul.innerHTML = list.map(({ mmsi }) => {
      const s = ship(mmsi), stale = s.ts && Date.now() / 1000 - s.ts > STALE_H * 3600;
      return `<li class="ship${selected === mmsi ? " selected" : ""}" data-show="${mmsi}">
        <span class="ship-icon" style="--c:${s.color}">${shipSvg(s, 24)}</span>
        <div class="ship-info">
          <div class="name">${esc(nameOf(s))}</div>
          <div class="sub">${esc(s.destination ? `→ ${s.destination}` : NAV_STATUS[s.nav] || kindOf(s) || `MMSI ${mmsi}`)}</div>
          ${stormNear(s) ? `<div class="sub stale">⚠ ${esc(stormNear(s))}</div>` : ""}
        </div>
        <div class="meta">
          ${s.sog != null && s.ts ? `<div class="spd">${fmt(s.sog)} kn</div>` : ""}
          <div>${s.ts ? `<span class="${stale ? "stale" : ""}">${ago(s.ts)}</span>` : `<span class="nosig">konum yok</span>`}</div>
        </div>
        <button class="icon-btn remove" data-untrack="${mmsi}" title="Listeden çıkar" aria-label="${esc(nameOf(s))} listeden çıkar">✕</button></li>`;
    }).join("");
  }

  function renderMap() {
    const show = new Set(shown.has("mine") ? list.map((s) => s.mmsi) : []);
    if (selected) show.add(selected);
    for (const [m, layer] of [...markers, ...lines]) {
      if (!show.has(m)) { map.removeLayer(layer); markers.delete(m); lines.delete(m); }
    }
    for (const mmsi of show) {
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
    if (!selected && port) { renderPort(); box.hidden = false; return; }
    if (!selected) { box.hidden = true; return; }
    const s = ship(selected), n = tracks.get(selected)?.points.length;
    const kv = [
      ["Durum", NAV_STATUS[s.nav]],
      ["Varış yeri", s.destination], ["Tahmini varış", etaText(s.eta)],
      ["Son konum", s.ts ? localTime(s.ts) : null],
      ["Koordinat", s.lat != null ? coord(s.lat, s.lon) : null],
      ["MMSI", hasMmsi(s.mmsi) ? s.mmsi : null], ["IMO", s.imo], ["Çağrı işareti", s.callsign],
      ["Boyut", s.length ? `${s.length} × ${s.beam ?? "?"} m` : null],
      ["Su çekimi", s.draught ? `${s.draught} m` : null],
    ].filter(([, v]) => v != null && v !== "");
    $("detailBody").innerHTML = `
      ${port ? `<button class="back" data-port="${port}">← ${esc(ports.get(port).name)}</button>` : ""}
      <h3>${esc(nameOf(s))}</h3>
      <div class="type">${kindTag(s, [kindOf(s) || "Tipi bilinmiyor", s.flag && country(s.flag)].filter(Boolean).join(", "))}</div>
      ${s.ts ? `<dl class="stats">
        <div><dt>Hız</dt><dd>${fmt(s.sog)} <small>knot</small></dd></div>
        <div><dt>Rota</dt><dd>${s.cog != null ? `${fmt(s.cog, 0)}°` : "—"}</dd></div>
        <div><dt>Sinyal</dt><dd class="${Date.now() / 1000 - s.ts > STALE_H * 3600 ? "stale" : ""}">${ago(s.ts).replace(/ önce$/, "").replace(/(\d+) (.+)/, "$1 <small>$2 önce</small>")}</dd></div>
      </dl>` : `<p class="ext"></p>`}
      <div class="actions">
        ${s.tracked ? `<button class="btn danger" data-untrack="${s.mmsi}">Listeden çıkar</button>`
                    : `<button class="btn primary" data-track="${s.mmsi}" ${hasMmsi(s.mmsi) ? "" : "disabled"}>+ Listeye ekle</button>`}
        <button class="btn" data-csv="${s.mmsi}" ${n ? "" : "disabled"} title="${n ? `${num(n)} konum, CSV` : "Bu süre için konum yok"}">Konumları indir</button>
      </div>
      ${weatherHtml(s)}
      <dl class="kv">${kv.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
      ${detailNote ? `<p class="ext">${esc(detailNote)}</p>` : ""}
      ${s.ts && Date.now() / 1000 - s.ts > STALE_H * 3600 ? `<p class="ext">Son konum ${STALE_H} saatten eski: gemi alıcıların menzili dışında ya da vericisi kapalı olabilir.</p>` : ""}`;
    box.hidden = false;
  }
  // Wind, waves and current now at a ship's last position: model values from Open-Meteo (free for non-commercial use, CC BY 4.0)
  const weather = new Map();     // "lat,lon" to a tenth of a degree -> {at, wind, sea, error}
  const FROM = ["kuzeyden", "kuzeydoğudan", "doğudan", "güneydoğudan", "güneyden", "güneybatıdan", "batıdan", "kuzeybatıdan"];
  const TO = ["kuzeye", "kuzeydoğuya", "doğuya", "güneydoğuya", "güneye", "güneybatıya", "batıya", "kuzeybatıya"];
  function weatherAt(s) {
    const lat = s.lat.toFixed(1), lon = s.lon.toFixed(1), key = `${lat},${lon}`, old = weather.get(key);
    if (old && Date.now() - old.at < (old.error ? 2 : 15) * 60e3) return old;
    const w = { at: Date.now(), wind: old?.wind, sea: old?.sea };
    weather.set(key, w);
    const get = (url) => fetch(`${url}?latitude=${s.lat.toFixed(2)}&longitude=${s.lon.toFixed(2)}` + (url.includes("marine")
      ? "&current=wave_height,wave_direction,ocean_current_velocity,ocean_current_direction"
      : "&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=kn")).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then((d) => d.current);
    Promise.allSettled([get("https://api.open-meteo.com/v1/forecast"), get("https://marine-api.open-meteo.com/v1/marine")]).then(([wind, sea]) => {
      if (wind.value) w.wind = wind.value;
      if (sea.value) w.sea = sea.value;
      w.error = wind.status === "rejected" || sea.status === "rejected";
      w.done = true;
      if (selected && ship(selected).lat != null) renderDetail();
    });
    return w;
  }
  function weatherHtml(s) {
    if (s.lat == null) return "";
    const { wind = {}, sea = {}, done, error } = weatherAt(s);
    // the arrow points where it goes; wind and waves are named by where they come from, a current by where it goes
    const cell = (title, value, unit, deg, names, hard = Infinity) => {
      const towards = names === FROM ? deg + 180 : deg;
      return `<div><dt>${title}</dt><dd${value >= hard ? ' class="stale"' : ""}>${value == null ? "—" : `${fmt(value)} <small>${unit}</small>`}</dd>${
        value == null || deg == null ? "" : `<span class="dir">${ARROW(towards)}${names[Math.round(deg / 45) % 8]}</span>`}</div>`;
    };
    const flow = sea.ocean_current_velocity;                                     // km/h
    const note = !done && !wind.time ? "Hava ve deniz durumu yükleniyor…"
      : !wind.time && !sea.time ? "Hava ve deniz durumu şu an alınamadı."
      : `${wind.wind_gusts_10m != null ? `Hamle ${fmt(wind.wind_gusts_10m)} knot. ` : ""}${error ? "Bir bölümü alınamadı. " : sea.wave_height == null ? "Bu noktada dalga verisi yok. " : ""}Son konumdaki güncel model tahmini, `;
    const storm = stormNear(s);
    return `<h4>Hava ve deniz</h4>${storm ? `<p class="alert">⚠ ${esc(storm)}</p>` : ""}<dl class="stats sea-now">
        ${cell("Rüzgâr", wind.wind_speed_10m, "knot", wind.wind_direction_10m, FROM, HARD.wind)}
        ${cell("Dalga", sea.wave_height, "m", sea.wave_direction, FROM, HARD.wave)}
        ${cell("Akıntı", flow == null ? null : flow / 1.852, "knot", sea.ocean_current_direction, TO)}
      </dl><p class="src">${note}${note.endsWith(", ") ? '<a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0).' : ""}</p>`;
  }

  // ---------------------------------------------------------------- nature
  const ARROW = (deg) => `<svg viewBox="-6 -6 12 12" width="11" height="11" aria-hidden="true"><path transform="rotate(${deg})" d="M0-5 4 4 0 2-4 4Z" fill="currentColor"/></svg>`;
  const HARD = { wind: 28, wave: 4 };              // from here on marked as hard weather: Beaufort 7 (knot), "very rough" sea (m)
  const STORM_KM = 500;                            // a ship this close to a storm gets a warning
  const events = { storm: [], quake: [], ice: [] }, eventAt = {}, eventLayer = L.layerGroup().addTo(map);
  const seaEvents = "https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=";
  const recent = (days) => (e) => Date.now() / 1000 - e.ts < days * 86400;
  const stormName = (t) => t.replace(/^Tropical Cyclone/, "Tropikal siklon").replace(/^Tropical Storm/, "Tropikal fırtına").replace(/^(Super )?Typhoon/, "Tayfun").replace(/^Hurricane/, "Kasırga");
  const eonet = (rows, name) => rows.events.filter((e) => e.geometry.at(-1)?.type === "Point").map((e) => {
    const g = e.geometry.at(-1);
    return { name: name(e.title), lat: g.coordinates[1], lon: g.coordinates[0], ts: Date.parse(g.date) / 1000, size: g.magnitudeValue, unit: g.magnitudeUnit,
             path: e.geometry.filter((x) => x.type === "Point").map((x) => [x.coordinates[1], x.coordinates[0]]) };
  });
  const SOURCES = {
    storm: [`${seaEvents}severeStorms`, (d) => eonet(d, stormName).filter(recent(4))],
    ice: [`${seaEvents}seaLakeIce`, (d) => eonet(d, (t) => t.replace(/^Iceberg/, "Buzdağı")).filter(recent(60))],
    quake: ["https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson", (d) => d.features.filter((f) => f.properties.mag >= 6 || f.properties.tsunami)
      .map((f) => ({ name: `Deprem ${fmt(f.properties.mag)}`, place: f.properties.place, tsunami: f.properties.tsunami, mag: f.properties.mag, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], ts: f.properties.time / 1000 }))],
  };
  async function loadEvents() {
    await Promise.all(Object.entries(SOURCES).map(async ([k, [url, read]]) => {
      if (!shown.has(k) || Date.now() - (eventAt[k] || 0) < 30 * 60e3) return;
      eventAt[k] = Date.now();
      try { const r = await fetch(url); if (!r.ok) throw new Error(`HTTP ${r.status}`); events[k] = read(await r.json()); events[k].failed = false; }
      catch (err) { console.warn(k, err); events[k].failed = true; eventAt[k] = Date.now() - 28 * 60e3; }     // again in two minutes
    }));
    drawEvents(); drawFilter(); render();
  }
  const EVENT_ICON = {
    storm: '<path d="M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7ZM8.5 12C8.5 7 12 4 17.5 4M15.5 12c0 5-3.5 8-9 8"/>',
    quake: '<path d="M2 12h4l2.5-6 4 13 3.5-10 1.5 3H22"/>',
    ice: '<path d="M3 13h18M6 13l4-8 3 4 2-2 3 6M7 17l3 3 4-1 3-2"/>',
  };
  function drawEvents() {
    eventLayer.clearLayers();
    for (const k of Object.keys(events)) {
      if (!shown.has(k)) continue;
      for (const e of events[k]) {
        const facts = k === "storm" ? [e.size && `En yüksek rüzgâr ${num(Math.round(e.size))} knot`] : k === "ice" ? [e.size && `Alanı yaklaşık ${num(Math.round(e.size * 3.43))} km²`]
          : [e.place, e.tsunami && "Bu deprem için tsunami bilgisi yayımlandı"];
        if (k === "storm" && e.path.length > 1) L.polyline(e.path, { className: "storm-path", weight: 2, interactive: false }).addTo(eventLayer);
        L.marker([e.lat, e.lon], { icon: L.divIcon({ className: `event ${k}${k === "storm" && e.lat < 0 ? " south" : ""}`, iconSize: [28, 28], html: `<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${EVENT_ICON[k]}</g></svg>` }), zIndexOffset: k === "storm" ? 900 : 300, alt: e.name })
          .bindPopup(`<strong>${esc(e.name)}</strong><br>${facts.filter(Boolean).map(esc).join("<br>")}${facts.some(Boolean) ? "<br>" : ""}<small>${ago(e.ts)}, kaynak: ${k === "quake" ? "USGS" : "NASA EONET"}</small>`).addTo(eventLayer);
      }
    }
  }
  function stormNear(s) {
    if (s.lat == null || !shown.has("storm")) return null;
    const near = events.storm.map((e) => ({ e, km: map.distance([s.lat, s.lon], [e.lat, e.lon]) / 1000 })).filter((x) => x.km <= STORM_KM).sort((a, b) => a.km - b.km)[0];
    return near ? `${near.e.name}: ${num(Math.round(near.km))} km uzakta` : null;
  }

  // Wind, waves and current as arrows on a grid of sea points. The free source allows 600 points a minute:
  // the grid is wide, its points are fixed, and an answer is kept for half an hour.
  const flowLayer = L.layerGroup().addTo(map), flowAt = { wind: new Map(), sea: new Map() };
  let flowTimer, flowNo = 0;
  function drawFlows() {
    clearTimeout(flowTimer);
    if (!FLOWS.some((k) => shown.has(k))) { flowLayer.clearLayers(); moveFlows(); return; }
    moveFlows();                                   // what is already known moves at once, the rest when it arrives
    flowTimer = setTimeout(loadFlows, 500);
  }
  const FLOWS = ["wind", "wave", "current"];
  const flowStep = () => { const perDeg = 256 * 2 ** map.getZoom() / 360; return [.1, .2, .5, 1, 2, 5, 10, 20, 30].find((d) => d * perDeg >= (wide() ? 130 : 95)) || 30; };
  function flowPoint(x, y, step) {
    const lat = +(y * step).toFixed(2), lng = +(x * step).toFixed(2), lon = +L.latLng(lat, lng).wrap().lng.toFixed(2);
    return { lat, lng, lon, key: `${lat},${lon}` };
  }
  // Strength and direction (towards, in degrees) of one flow at a grid point, or null
  function flowOf(kind, key) {
    const w = flowAt.wind.get(key), s = flowAt.sea.get(key);
    const [v, deg] = kind === "wind" ? [w?.wind_speed_10m, w?.wind_direction_10m + 180] : kind === "wave" ? [s?.wave_height, s?.wave_direction + 180]
      : [s?.ocean_current_velocity == null ? null : s.ocean_current_velocity / 1.852, s?.ocean_current_direction];
    return v == null || !Number.isFinite(deg) ? null : { v, deg };
  }
  async function loadFlows() {
    const no = ++flowNo, size = map.getSize(), { left, right } = covered(), step = flowStep(), points = [];
    const a = map.containerPointToLatLng([0, size.y]), b = map.containerPointToLatLng([size.x, 0]);
    // one point beyond each edge, so that the movement reaches the edges
    for (let y = Math.floor(a.lat / step); y <= Math.ceil(b.lat / step); y++) {
      if (Math.abs(y * step) > 75) continue;
      for (let x = Math.floor(a.lng / step); x <= Math.ceil(b.lng / step); x++) points.push(flowPoint(x, y, step));
    }
    const load = async (kind, url, fields) => {
      const store = flowAt[kind], need = [...new Map(points.map((p) => [p.key, p])).values()].filter((p) => !(Date.now() - store.get(p.key)?.at < 30 * 60e3)).slice(0, 150);
      if (!need.length) return;
      const r = await fetch(`${url}?latitude=${need.map((p) => p.lat)}&longitude=${need.map((p) => p.lon)}&current=${fields}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      [await r.json()].flat().forEach((d, i) => store.set(need[i].key, { at: Date.now(), sea: !(d.elevation > 0), ...d.current }));
    };
    const jobs = [];
    if (shown.has("wind")) jobs.push(load("wind", "https://api.open-meteo.com/v1/forecast", "wind_speed_10m,wind_direction_10m&wind_speed_unit=kn"));
    if (shown.has("wave") || shown.has("current")) jobs.push(load("sea", "https://marine-api.open-meteo.com/v1/marine", "wave_height,wave_direction,ocean_current_velocity,ocean_current_direction"));
    const failed = (await Promise.allSettled(jobs)).some((j) => j.status === "rejected");
    if (no !== flowNo) return;
    flowFailed = failed; drawFilter(); moveFlows();
    flowLayer.clearLayers();
    for (const p of points) {
      const at = map.latLngToContainerPoint([p.lat, p.lng]), rows = [];
      if (at.x < left || at.x > size.x - right || at.y < 0 || at.y > size.y) continue;      // under a panel or outside the map
      for (const k of FLOWS) {
        const f = shown.has(k) && (k !== "wind" || flowAt.wind.get(p.key)?.sea) && flowOf(k, p.key);
        if (f) rows.push(`<span class="flow ${k}${f.v >= HARD[k] ? " hard" : ""}">${ARROW(f.deg)}${fmt(f.v, k === "wind" ? 0 : 1)}</span>`);
      }
      if (rows.length) L.marker([p.lat, p.lng], { icon: L.divIcon({ className: "flows", html: rows.join(""), iconSize: [48, 20 * rows.length] }), interactive: false, keyboard: false, zIndexOffset: -500 }).addTo(flowLayer);
    }
  }
  let flowFailed = false;

  // The same values as movement: wind as streaks, waves as crests, current as slower, thicker streaks.
  // Between the grid points the values are interpolated; the speed on the screen follows the strength.
  const still = matchMedia("(prefers-reduced-motion: reduce)"), flowCanvas = document.createElement("canvas"), pen = flowCanvas.getContext("2d");
  const CELL = 16, FLOW_COLORS = Object.fromEntries(Object.entries({ wind: "--accent", wave: "--sail", current: "--current", hard: "--warn" }).map(([k, v]) => [k, css.getPropertyValue(v).trim()]));
  const PACE = { wind: (v) => 14 + 2.4 * v, wave: (v) => 9 + 6 * v, current: (v) => 8 + 16 * v };     // pixels a second
  let fields = {}, cols = 0, drops = [], frame = 0, lastFrame = 0, corner = null;
  map.createPane("flow").style.cssText = "z-index:250;pointer-events:none";
  map.getPane("flow").append(flowCanvas);
  map.on("zoomstart", () => { fields = {}; drops = []; corner = null; pen.clearRect(0, 0, flowCanvas.width, flowCanvas.height); });

  function moveFlows() {
    const on = still.matches ? [] : FLOWS.filter((k) => shown.has(k)), size = map.getSize(), step = flowStep(), dense = Math.min(devicePixelRatio || 1, 2);
    const at = map.containerPointToLayerPoint([0, 0]);
    if (corner) for (const d of drops) { d.x += corner.x - at.x; d.y += corner.y - at.y; }     // the map was dragged: they stay in their place
    corner = at;
    L.DomUtil.setPosition(flowCanvas, at);
    if (flowCanvas.width !== size.x * dense || flowCanvas.height !== size.y * dense) {
      flowCanvas.width = size.x * dense; flowCanvas.height = size.y * dense;
      flowCanvas.style.width = `${size.x}px`; flowCanvas.style.height = `${size.y}px`;
    }
    pen.setTransform(dense, 0, 0, dense, 0, 0);
    cols = Math.ceil(size.x / CELL) + 1;
    const rows = Math.ceil(size.y / CELL) + 1;
    const lngs = Array.from({ length: cols }, (_, i) => map.containerPointToLatLng([i * CELL, 0]).lng / step);
    const lats = Array.from({ length: rows }, (_, i) => map.containerPointToLatLng([0, i * CELL]).lat / step);
    fields = {};
    for (const k of on) {
      const nodes = new Map(), field = new Float32Array(cols * rows * 3).fill(NaN);
      const node = (x, y) => {
        const id = `${x},${y}`;
        if (!nodes.has(id)) {
          const f = flowOf(k, flowPoint(x, y, step).key), r = f && f.deg * Math.PI / 180;
          nodes.set(id, f && [f.v, Math.sin(r), -Math.cos(r)]);
        }
        return nodes.get(id);
      };
      for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
        const x = Math.floor(lngs[i]), y = Math.floor(lats[j]), fx = lngs[i] - x, fy = lats[j] - y;
        let sum = 0, v = 0, dx = 0, dy = 0;
        for (const [n, w] of [[node(x, y), (1 - fx) * (1 - fy)], [node(x + 1, y), fx * (1 - fy)], [node(x, y + 1), (1 - fx) * fy], [node(x + 1, y + 1), fx * fy]]) {
          if (n) { sum += w; v += w * n[0]; dx += w * n[1]; dy += w * n[2]; }
        }
        const long = Math.hypot(dx, dy);
        if (sum >= .5 && long > 0) field.set([v / sum, dx / long, dy / long], (j * cols + i) * 3);
      }
      fields[k] = field;
    }
    const each = Math.min(420, Math.round(size.x * size.y / 3200 / Math.max(1, on.length * .7)));
    drops = on.flatMap((k) => { const old = drops.filter((d) => d.k === k).slice(0, each); return [...old, ...Array.from({ length: each - old.length }, () => ({ k, age: 1, life: 0 }))]; });
    if (on.length && !frame) { lastFrame = 0; frame = requestAnimationFrame(animate); }
    if (!on.length) pen.clearRect(0, 0, size.x, size.y);
  }
  function animate(now) {
    frame = drops.length || FLOWS.some((k) => shown.has(k)) && !still.matches ? requestAnimationFrame(animate) : 0;
    if (now - lastFrame < 30) return;                // about 30 pictures a second is enough
    const dt = Math.min(.1, (now - lastFrame) / 1000), size = map.getSize();
    lastFrame = now;
    pen.clearRect(0, 0, size.x, size.y);
    pen.lineCap = "round";
    for (const d of drops) {
      const field = fields[d.k];
      if (!field) continue;
      if ((d.age += dt) > d.life) { d.x = Math.random() * size.x; d.y = Math.random() * size.y; const first = !d.life; d.life = 1.5 + Math.random() * 2.5; d.age = first ? Math.random() * d.life : 0; }      // not all born at once
      const i = (Math.round(d.y / CELL) * cols + Math.round(d.x / CELL)) * 3, v = field[i], dx = field[i + 1], dy = field[i + 2];
      if (d.x < 0 || d.y < 0 || d.x > size.x || d.y > size.y || !(v >= 0)) { d.life = 0; continue; }
      const pace = PACE[d.k](v);
      d.x += dx * pace * dt; d.y += dy * pace * dt;
      const strength = Math.sin(Math.PI * Math.min(1, d.age / d.life));
      pen.strokeStyle = v >= HARD[d.k] ? FLOW_COLORS.hard : FLOW_COLORS[d.k];
      if (d.k === "wave") {
        const w = 5 + Math.min(9, 2 * v);
        pen.globalAlpha = .75 * strength; pen.lineWidth = 1.6;
        pen.beginPath(); pen.moveTo(d.x - dy * w - dx * 3, d.y + dx * w - dy * 3);
        pen.quadraticCurveTo(d.x + dx * 4, d.y + dy * 4, d.x + dy * w - dx * 3, d.y - dx * w - dy * 3); pen.stroke();
        continue;
      }
      const long = d.k === "wind" ? 8 + Math.min(26, .9 * v) : 7 + Math.min(16, 5 * v);
      pen.lineWidth = d.k === "wind" ? 1.7 : 2.6;
      for (const [part, alpha] of [[1, .35], [.45, .7]]) {       // faint tail, clear head
        pen.globalAlpha = alpha * strength;
        pen.beginPath(); pen.moveTo(d.x - dx * long * part, d.y - dy * long * part); pen.lineTo(d.x, d.y); pen.stroke();
      }
    }
    pen.globalAlpha = 1;
  }
  still.addEventListener("change", moveFlows);

  // ---------------------------------------------------------------- the Filtre menu
  function drawFilter() {
    const note = (k) => (k in events ? (!shown.has(k) || !eventAt[k] ? "" : events[k].failed ? "alınamadı" : events[k].length ? `şu an ${events[k].length}` : "şu an yok")
      : ["wind", "wave", "current"].includes(k) && shown.has(k) && flowFailed ? "alınamadı" : "");
    const row = (k, text, mark = "") => `<label class="switch"><span class="s-text">${mark}${text}</span><small>${note(k)}</small><input type="checkbox" role="switch" value="${k}"${shown.has(k) ? " checked" : ""}><i></i></label>`;
    const dot = (k) => `<span class="kind" style="--c:${COLORS[k]}"></span>`, on = kindsOn().length;
    const focused = document.activeElement?.closest?.("#filterMenu") ? document.activeElement.value : null;
    $("filterMenu").innerHTML = `${row("mine", "Takip ettiklerim")}
      <div class="f-head"><h4>Diğer gemiler</h4><button class="link" data-kinds="${on ? "none" : "all"}">${on ? "Hepsini kapat" : "Hepsini aç"}</button></div>
      ${Object.entries(KINDS).map(([k, t]) => row(k, t, dot(k))).join("")}
      <div class="f-head"><h4>Limanlar ve doğa olayları</h4></div>
      ${row("ports", "Limanlar")}${Object.entries(NATURE).map(([k, t]) => row(k, t)).join("")}
      <p class="src">Doğa verisi: <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0), <a href="https://eonet.gsfc.nasa.gov/" target="_blank" rel="noopener">NASA EONET</a>, <a href="https://earthquake.usgs.gov/" target="_blank" rel="noopener">USGS</a>. Seyir kararı için kullanmayın.</p>`;
    if (focused) $("filterMenu").querySelector(`[value=${focused}]`)?.focus();
  }
  function applyFilter() {
    if (kindsOn().length) { if (!map.hasLayer(allShips)) allShips.addTo(map); } else allShips.remove();
    repaint(); hint(); render(); drawEvents(); drawFlows(); loadEvents();
  }
  function setShown(keys, on) {
    for (const k of keys) if (on) shown.add(k); else shown.delete(k);
    localStorage.setItem("filtre", JSON.stringify([...shown]));
    drawFilter(); applyFilter(); searchAll = false; runSearch();
    if (keys.some((k) => k in KINDS) && (port || portList.length)) refresh();
  }

  // Who lies in the port
  function renderPort() {
    const p = ports.get(port), d = portShips.get(port), g = portGroups(port), km = kmOf(port), now = Date.now() / 1000;
    const titles = { moored: "Yanaşmış", anchor: "Demirde", still: "Duran (bağlı mı demirli mi, bildirmemiş)", moving: "Hareketli" };
    const row = (s) => `<li><button class="p-ship" data-show="${s.mmsi}"><span class="r-name">${esc(nameOf(s))}</span><span class="p-ago${now - s.ts > 86400 ? " stale" : ""}">${ago(s.ts) || ""}</span>
      <span class="r-sub">${kindTag(s, [kindOf(s) || "Tipi bilinmiyor", s.flag && country(s.flag), s.length && `${s.length} m`].filter(Boolean).join(" · "))}</span></button></li>`;
    const total = g && GROUPS.reduce((n, [k]) => n + g[k].length, 0);
    $("detailBody").innerHTML = `
      <h3>${esc(p.name)}</h3>
      <div class="type">${esc(["Liman", p.cc && country(p.cc)].filter(Boolean).join(", "))}</div>
      <dl class="stats four">${GROUPS.map(([k, t]) => `<div><dt>${t}</dt><dd>${g ? num(g[k].length) : "—"}</dd></div>`).join("")}</dl>
      <div class="actions">
        ${isFollowed(port) ? `<button class="btn danger" data-unfollow="${port}">Takipten çıkar</button>` : `<button class="btn primary" data-follow="${port}">+ Limanı takip et</button>`}
        <select id="portKm" aria-label="Limanın çevresi">${PORT_KM.map((k) => `<option value="${k}"${k === km ? " selected" : ""}>${k} km çevre</option>`).join("")}</select>
      </div>
      ${!d ? `<p class="ext">Gemiler yükleniyor…</p>` : d.error ? `<p class="ext">Gemiler alınamadı: ${esc(d.error)}.</p>` : ""}
      ${g ? GROUPS.filter(([k]) => g[k].length).map(([k]) => `<h4>${titles[k]} (${num(g[k].length)})</h4><ul>${g[k].map(row).join("")}</ul>`).join("") : ""}
      ${g && !total ? `<p class="ext">Bu alanda filtrede açık olan türlerden duyulan gemi yok. Alıcı bu limanı kapsamıyor olabilir; çevreyi büyütmeyi deneyin.</p>` : ""}
      ${d?.cut ? `<p class="ext">Alan çok kalabalık: listede yalnız en son duyulan gemiler var. Çevreyi küçültürseniz liste tam olur.</p>` : ""}
      ${total ? `<p class="ext">${kindsOn().length ? "Filtrede açık olan gemi türleri gösteriliyor. " : ""}Durum bilgisini gemiler kendisi gönderir; duran gemilerin sinyali 7 güne kadar eski olabilir.</p>` : ""}`;
  }
  const render = () => { renderMap(); drawPorts(); renderList(); renderDetail(); };

  // Centre a ship in the part of the map the detail box leaves free
  function focus(s) {
    const zoom = Math.max(map.getZoom(), 9), { left } = covered(), right = wide() ? 364 : 0;
    const c = map.project([s.lat, s.lon], zoom).add([(right - left) / 2, 0]);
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
    const lls = [...list.map((s) => states.get(s.mmsi)), ...portList.map((p) => ports.get(p.id))].filter((s) => s?.lat != null).map((s) => [s.lat, s.lon]);
    const { left, right } = covered();
    if (lls.length) map.fitBounds(lls, { paddingTopLeft: [left + 50, 70], paddingBottomRight: [right + 90, 70], maxZoom: lls.length > 1 ? 10 : 9, animate: false });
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
      $("statusText").textContent = `Canlı, ${new Date().toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" })}`;
    } catch (err) {
      $("status").className = "status error";
      $("statusText").textContent = `Veri alınamadı: ${err.message}`;
    } finally { busy = false; }
    try {
      const mine = [...new Set([port, ...portList.map((p) => p.id)])].filter(Boolean);
      for (const id of mine.sort((a, b) => (portShips.get(a)?.at || 0) - (portShips.get(b)?.at || 0))) { await loadPort(id); render(); }
    } catch (err) { render(); if (!(err instanceof Busy)) console.warn(err); }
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
  let mode = "ship";                 // what the search box looks for: "ship" or "port"
  let limit = PAGE, results = [], portHits = [], hidden = 0, searchNo = 0, searchAll = false;   // hidden: found, but left out by the filter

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
      const sub = [s.flag ? country(s.flag) : null, hasMmsi(mmsi) ? `MMSI ${mmsi}` : null, s.imo ? `IMO ${s.imo}` : null].filter(Boolean).join(" · ");
      const pos = s.ts ? `<span class="r-pos${now - s.ts > 86400 ? " old" : ""}">${s.near ? `${esc(s.near)}, ` : ""}${ago(s.ts)}</span>` : `<span class="r-pos old">Konumu görmek için dokunun</span>`;
      const act = s.tracked ? `<button class="btn on" data-untrack="${mmsi}" title="Listeden çıkar">✓ Listede</button>` : `<button class="btn primary" data-track="${mmsi}">+ Ekle</button>`;
      return `<li class="result"><button class="r-info" data-show="${mmsi}"><span class="r-name">${esc(s.name || `MMSI ${mmsi}`)}</span><span class="r-sub">${kindTag(s, [kindOf(s), sub].filter(Boolean).join(" · "))}</span>${pos}</button>${act}</li>`;
    }).join("");
    html = portHits.slice(0, limit).map((id) => {
      const p = ports.get(id);
      return `<li class="result"><button class="r-info" data-port="${id}"><span class="r-name">${esc(p.name)}</span><span class="r-sub"><span class="mini">${ANCHOR}</span>${esc(p.cc ? country(p.cc) : "Liman")}</span></button>${
        isFollowed(id) ? `<button class="btn on" data-unfollow="${id}" title="Takipten çıkar">✓ Takipte</button>` : `<button class="btn primary" data-follow="${id}">+ Takip et</button>`}</li>`;
    }).join("") + html;
    if (Math.max(results.length, portHits.length) > limit) html += `<li class="result"><button class="btn more" data-more>Daha fazla göster</button></li>`;
    if (hidden) html += `<li class="result"><button class="btn more" data-all>Filtrede kapalı türlerden ${num(hidden)} gemi daha var: göster</button></li>`;
    $("results").innerHTML = html;
  }

  // With only bulk carriers switched on and nothing typed, the list follows the map
  function showNear() {
    if (mode !== "ship" || kindsOn().join() !== "bulk" || norm($("searchInput").value)) return;
    results = bulkInView();
    renderResults();
    $("searchMsg").textContent = results.length ? `Haritada ${num(results.length)} dökme yük gemisi görünüyor. Yakınlaştırınca daha çoğu çıkar.`
      : "Haritanın bu bölümünde dökme yük gemisi görünmüyor. Haritayı kaydırın ya da ad yazın.";
  }

  async function runSearch() {
    const q = norm($("searchInput").value), no = ++searchNo, msg = $("searchMsg");
    limit = PAGE; results = []; hidden = 0; portHits = [];
    if (q.length < 2) { renderResults(); msg.textContent = q ? "En az 2 karakter yazın." : ""; showNear(); return; }
    const inPorts = searchPorts($("searchInput").value);
    if (mode === "port") {
      portHits = inPorts; renderResults();
      msg.textContent = portHits.length ? `${num(portHits.length)} liman bulundu. Oradaki gemiler için limana dokunun.` : "Bu adda liman bulunamadı. Gemi arıyorsanız üstten Gemi'yi seçin.";
      return;
    }
    msg.textContent = "Aranıyor…";
    let live = [], failed = "", waiting = 2;
    const show = (files) => {              // each source is shown as soon as it answers
      if (no !== searchNo) return;         // user kept typing
      waiting--;
      const liveImos = new Set(live.map((m) => ship(m).imo).filter(Boolean));     // same ship under an old MMSI
      const found = [...new Set([...live, ...(files || dirLoaded ? searchFiles(q).filter((m) => !liveImos.has(ship(m).imo)) : [])])];
      // a full MMSI or IMO number names one ship: shown whatever its type
      const asked = /^\d{7}(\d\d)?$/.test(q) ? (m) => m === q || String(ship(m).imo) === q : () => false;
      results = found.filter((m) => asked(m) || searchAll || inLists(ship(m)));
      hidden = found.length - results.length;
      if (/^\d{9}$/.test(q) && !results.includes(q)) results.push(q);
      renderResults();
      msg.textContent = waiting ? (results.length ? `${num(results.length)} gemi bulundu, arama sürüyor…` : "Aranıyor…")
        : failed ? `Canlı arama yapılamadı (${failed}); kayıtlı adlar gösteriliyor.`
        : results.length ? `${num(results.length)} gemi listelendi. Haritada görmek için gemiye dokunun.`
        : hidden ? "Filtrede açık olan türlerde bulunamadı."
        : inPorts.length ? "Bu adda gemi bulunamadı, ama liman var. Üstten Liman'ı seçin."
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
  $("searchInput").addEventListener("input", () => { searchAll = false; clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 400); });
  document.addEventListener("click", (ev) => {
    const on = (attr) => ev.target.closest(`[data-${attr}]`)?.dataset[attr];
    if (on("track")) { if (hasMmsi(on("track"))) track(on("track")); else selectListed(on("track"), false, true); }
    else if (on("untrack")) untrack(on("untrack"));
    else if (on("csv")) download([on("csv")], `${nameOf(ship(on("csv")))}_konumlar`);
    else if (on("all") != null) { searchAll = true; runSearch(); }
    else if (on("more") != null) { limit += 100; renderResults(); }
    else if (on("follow")) follow(on("follow"));
    else if (on("unfollow")) unfollow(on("unfollow"));
    else if (on("port")) {
      openPort(on("port"), !ev.target.closest("#detail"));
      if (matchMedia("(max-width: 760px)").matches) window.scrollTo({ top: 0, behavior: "smooth" });
    }
    else if (on("show")) {
      if (!ev.target.closest("#detail")) port = null;
      select(on("show"), true);
      $("detail").scrollTop = 0;
      if (matchMedia("(max-width: 760px)").matches) window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });
  document.querySelector(".search-mode").addEventListener("click", (ev) => {
    const next = ev.target.closest("[data-mode]")?.dataset.mode;
    if (!next) return;
    mode = next; searchAll = false;
    for (const b of document.querySelectorAll("[data-mode]")) b.setAttribute("aria-pressed", b.dataset.mode === mode);
    $("searchInput").placeholder = mode === "port" ? "Liman adı" : "Gemi adı, MMSI ya da IMO";
    $("searchInput").setAttribute("aria-label", mode === "port" ? "Liman ara" : "Gemi ara");
    clearTimeout(searchTimer); runSearch(); $("searchInput").focus();
  });
  $("searchInput").addEventListener("keydown", (ev) => {      // Enter: first result on the map
    if (ev.key !== "Enter") return;
    if (portHits.length) openPort(portHits[0], true);
    else if (results.length) { port = null; select(results[0], true); }
  });
  $("undoBtn").addEventListener("click", () => { $("toast").hidden = true; undo?.(); undo = null; });
  $("searchInput").addEventListener("focus", loadDirectory, { once: true });   // ready by the time the name is typed
  const openMenu = (on) => { $("filterMenu").hidden = !on; $("filterBtn").setAttribute("aria-expanded", on); };
  $("filterBtn").addEventListener("click", () => openMenu($("filterMenu").hidden));
  $("filterMenu").addEventListener("change", (ev) => setShown([ev.target.value], ev.target.checked));
  $("filterMenu").addEventListener("click", (ev) => {
    const kinds = ev.target.closest("[data-kinds]")?.dataset.kinds;
    if (kinds) setShown(Object.keys(KINDS), kinds === "all");
  });
  map.on("click", () => openMenu(false));
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && !$("filterMenu").hidden) { openMenu(false); $("filterBtn").focus(); } });
  $("shareBtn").addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(listLink()); $("shareMsg").textContent = "Bağlantı kopyalandı. Öbür cihazda açınca bu gemiler ve limanlar oradaki listeye eklenir."; }
    catch { prompt("Bu bağlantıyı öbür cihazda açın:", listLink()); }
  });
  $("range").addEventListener("change", () => { refresh(); if (selected && hasMmsi(selected) && !isTracked(selected)) loadTrack(selected).then(render, () => {}); });
  $("fitBtn").addEventListener("click", fitAll);
  $("downloadAll").addEventListener("click", () => download(list.map((s) => s.mmsi), "gemi-konumlari"));
  $("detailClose").addEventListener("click", () => { selected = port = null; render(); });
  $("detailBody").addEventListener("change", (ev) => {        // the area of the open port
    if (ev.target.id !== "portKm") return;
    viewKm = Number(ev.target.value);
    portList = portList.map((p) => (p.id === port ? { ...p, km: viewKm } : p));
    saveList(); fitPort(); openPort(port, false);
  });

  drawFilter(); applyFilter();
  loadBulk().then(() => { render(); repaint(); showNear(); });
  new ResizeObserver(() => map.invalidateSize({ animate: false })).observe($("map"));
  Promise.all([loadList(), portsReady]).then(() => { busy = false; render(); refresh(); });
  setInterval(() => { if (!document.hidden) { refresh(); loadEvents(); drawFlows(); if (map.hasLayer(allShips)) allShips.redraw(); } }, REFRESH_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
})();
