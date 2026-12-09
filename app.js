// dsp PDF-Editor mobil: ansehen, messen, kommentieren.
// pdf.js (Apache-2.0) zeigt die Seiten an, pdf-lib (MIT) schreibt die Anmerkungen ins PDF.
// Anmerkungen und Massstab werden gleich gespeichert wie in der Desktop-Version.
import * as pdfjsLib from "./vendor/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc = "./vendor/pdf.worker.min.mjs";
const { PDFDocument, PDFName, PDFString, PDFHexString, PDFNumber } = PDFLib;

// ------------------------------------------------------------ Zustand
const PT_MM = 25.4 / 72;
const UNITS = { mm: 1, cm: 10, m: 1000, km: 1e6 };
const PRESETS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 10000];
const COLORS = [["Rot", "#e4002b"], ["Blau", "#1f4fbf"], ["Grün", "#17703a"], ["Schwarz", "#111111"], ["Orange", "#f28000"]];
const TOOL_NAMES = { hand: "Verschieben und Auswählen", rect: "Rechteck", ellipse: "Ellipse", cloud: "Wolke",
  line: "Linie", arrow: "Pfeil", ink: "Freihand", note: "Kommentar", distance: "Distanz messen", area: "Fläche messen",
  calibrate: "Kalibrieren: Linie mit bekannter Länge ziehen" };

const S = {
  bytes: null, name: "", pdf: null, pages: [], scale: 1, tool: "hand",
  color: 0, width: 1.5, items: [], selected: null,
  ratio: Number(localStorage.getItem("ratio") || 100), unit: localStorage.getItem("unit") || "m", decimals: 2,
  author: localStorage.getItem("author") || "",
};

const $ = (s) => document.querySelector(s);
const viewer = $("#viewer"), pagesEl = $("#pages");

// Symbole über CSS-Maske einfärben
document.querySelectorAll("[data-ic]").forEach((b) => b.style.setProperty("--m", `url(icons/${b.dataset.ic}.svg)`));

// ------------------------------------------------------------ Hilfen
function toast(t, ms = 1800) {
  const el = $("#toast");
  el.textContent = t;
  el.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.remove("show"), ms);
}
const fmtNum = (v, d) => v.toLocaleString("de-CH", { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/’/g, "'");
const fmtScale = (n) => "1:" + (Math.abs(n - Math.round(n)) < 1e-6 ? Math.round(n) : n.toFixed(2).replace(/\.?0+$/, ""));
const factor = () => (PT_MM * S.ratio) / UNITS[S.unit];
const fmtLen = (pt) => `${fmtNum(pt * factor(), S.decimals)} ${S.unit}`;
const fmtArea = (pt2) => `${fmtNum(pt2 * factor() ** 2, S.decimals)} ${S.unit}²`;
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const polyLen = (p) => p.slice(1).reduce((s, q, i) => s + dist(p[i], q), 0);
const polyArea = (p) => Math.abs(p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q[0] * r[1] - r[0] * q[1]; }, 0)) / 2;
const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const color = () => COLORS[S.color][1];

function parseScale(t) {
  const m = t.replace(/\s/g, "").replace(",", ".").match(/^(?:([\d.]+):)?([\d.]+)$/);
  if (!m) return null;
  const a = m[1] ? parseFloat(m[1]) : 1, b = parseFloat(m[2]);
  return a > 0 && b > 0 ? b / a : null;
}
function updateScaleLabel() { $("#scaleLbl").textContent = fmtScale(S.ratio); }
updateScaleLabel();

// Bottom-Sheet als einfacher Dialog
function sheet(title, html, onOk) {
  $("#sheetTitle").textContent = title;
  $("#sheetBody").innerHTML = html;
  $("#sheet").hidden = false;
  const close = () => { $("#sheet").hidden = true; };
  $("#sheetCancel").onclick = close;
  $("#sheetOk").onclick = () => { if (onOk() !== false) close(); };
  const first = $("#sheetBody").querySelector("input,textarea,select");
  if (first) setTimeout(() => first.focus(), 50);
}

// ------------------------------------------------------------ Öffnen
$("#btnOpen").onclick = $("#btnOpen2").onclick = () => $("#file").click();
$("#file").onchange = async (e) => {
  const f = e.target.files[0];
  if (f) await openBytes(new Uint8Array(await f.arrayBuffer()), f.name);
  e.target.value = "";
};
if ("launchQueue" in window) {
  window.launchQueue.setConsumer(async (p) => {
    if (p.files && p.files.length) {
      const f = await p.files[0].getFile();
      openBytes(new Uint8Array(await f.arrayBuffer()), f.name);
    }
  });
}

// Android-App (Capacitor): «Öffnen mit» / «Teilen» an die App
const NATIVE = window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()
  ? window.Capacitor.Plugins.DspFiles : null;
if (NATIVE) {
  NATIVE.addListener("incoming", async (d) => {
    try {
      const r = await fetch(d.url);
      openBytes(new Uint8Array(await r.arrayBuffer()), d.name || "Dokument.pdf");
    } catch (e) { toast("PDF konnte nicht geöffnet werden"); }
  });
}
function toB64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

if (new URLSearchParams(location.search).has("geteilt") && "caches" in window) {
  (async () => {
    const c = await caches.open("dsp-share");
    const r = await c.match("shared.pdf");
    history.replaceState(null, "", location.pathname);
    if (!r) return;
    const name = decodeURIComponent(r.headers.get("X-Name") || "Dokument.pdf");
    const bytes = new Uint8Array(await r.arrayBuffer());
    await c.delete("shared.pdf");
    openBytes(bytes, name);
  })();
}

async function openBytes(bytes, name) {
  if (S.items.length && !confirm("Nicht gespeicherte Anmerkungen verwerfen?")) return;
  S.bytes = bytes;
  S.name = name;
  S.items = [];
  S.selected = null;
  $("#fname").textContent = name;
  $("#empty").hidden = true;
  $("#btnSave").disabled = false;
  await readScaleFromPdf(bytes);
  S.pdf = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
  await buildPages(true);
}

async function readScaleFromPdf(bytes) {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    const vp = doc.getPage(0).node.lookup(PDFName.of("VP"));
    if (!vp) return;
    const m = vp.lookup(0).lookup(PDFName.of("Measure"));
    const own = m.lookup(PDFName.of("DSPRatio"));
    const x = m.lookup(PDFName.of("X")).lookup(0);
    let unit = x.lookup(PDFName.of("U")).decodeText();
    if (!(unit in UNITS)) unit = "m";
    const ratio = own ? own.asNumber() : Number(((x.lookup(PDFName.of("C")).asNumber() * UNITS[unit]) / PT_MM).toPrecision(4));
    S.ratio = ratio;
    S.unit = unit;
    updateScaleLabel();
    toast(`Massstab aus PDF: ${fmtScale(ratio)}`);
  } catch (_) { /* kein Massstab gespeichert */ }
}

// ------------------------------------------------------------ Seiten anzeigen
async function buildPages(fit) {
  pagesEl.innerHTML = "";
  S.pages = [];
  const first = await S.pdf.getPage(1);
  if (fit) {
    const v = first.getViewport({ scale: 1 });
    S.scale = (viewer.clientWidth - 16) / v.width;
  }
  for (let i = 1; i <= S.pdf.numPages; i++) {
    const page = i === 1 ? first : await S.pdf.getPage(i);
    const div = document.createElement("div");
    div.className = "page";
    div.dataset.i = i - 1;
    const canvas = document.createElement("canvas");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    div.append(canvas, svg);
    pagesEl.append(div);
    const p = { page, div, canvas, svg, rendered: 0, task: null };
    S.pages.push(p);
    sizePage(p);
  }
  observe();
}

function sizePage(p) {
  p.vp = p.page.getViewport({ scale: S.scale });
  p.div.style.width = p.vp.width + "px";
  p.div.style.height = p.vp.height + "px";
  p.svg.setAttribute("viewBox", `0 0 ${p.vp.width} ${p.vp.height}`);
  drawItems(p);
}

let io;
function observe() {
  if (io) io.disconnect();
  io = new IntersectionObserver((es) => es.forEach((e) => {
    const p = S.pages[+e.target.dataset.i];
    p.visible = e.isIntersecting;
    if (e.isIntersecting) render(p);
  }), { root: viewer, rootMargin: "300px" });
  S.pages.forEach((p) => io.observe(p.div));
}

async function render(p) {
  if (p.rendered === S.scale) return;
  if (p.task) { p.task.cancel(); p.task = null; }
  let dpr = window.devicePixelRatio || 1;
  const max = 16e6;   // Grenze für Canvas-Grösse (iOS)
  if (p.vp.width * p.vp.height * dpr * dpr > max) dpr = Math.sqrt(max / (p.vp.width * p.vp.height));
  const c = document.createElement("canvas");
  c.width = Math.floor(p.vp.width * dpr);
  c.height = Math.floor(p.vp.height * dpr);
  const sc = S.scale;
  p.task = p.page.render({ canvasContext: c.getContext("2d"), viewport: p.vp, transform: [dpr, 0, 0, dpr, 0, 0],
    annotationMode: pdfjsLib.AnnotationMode.ENABLE });
  try { await p.task.promise; } catch (_) { return; }
  p.task = null;
  if (sc !== S.scale) return;
  p.canvas.replaceWith(c);
  p.canvas = c;
  p.rendered = sc;
}

function rerenderAll() {
  S.pages.forEach((p) => { sizePage(p); p.rendered = 0; if (p.visible) render(p); });
}

// ------------------------------------------------------------ Zoom (zwei Finger)
let pinch = null;
viewer.addEventListener("touchstart", (e) => {
  if (e.touches.length === 2 && S.pdf) {
    const [a, b] = e.touches;
    const r = viewer.getBoundingClientRect();
    const cx = (a.clientX + b.clientX) / 2 - r.left, cy = (a.clientY + b.clientY) / 2 - r.top;
    pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), cx, cy, k: 1,
      sx: viewer.scrollLeft, sy: viewer.scrollTop, mx: cx, my: cy };
    cancelDraw();
    e.preventDefault();
  }
}, { passive: false });
viewer.addEventListener("touchmove", (e) => {
  if (!pinch || e.touches.length !== 2) return;
  const [a, b] = e.touches;
  const r = viewer.getBoundingClientRect();
  pinch.k = Math.max(0.2, Math.min(8, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) / pinch.d));
  pinch.mx = (a.clientX + b.clientX) / 2 - r.left;
  pinch.my = (a.clientY + b.clientY) / 2 - r.top;
  const ox = pinch.sx + pinch.cx, oy = pinch.sy + pinch.cy;
  pagesEl.style.transformOrigin = `${ox}px ${oy}px`;
  pagesEl.style.transform = `translate(${pinch.mx - pinch.cx}px, ${pinch.my - pinch.cy}px) scale(${pinch.k})`;
  e.preventDefault();
}, { passive: false });
viewer.addEventListener("touchend", (e) => {
  if (!pinch || e.touches.length > 0) return;
  const { k, cx, cy, sx, sy, mx, my } = pinch;
  pinch = null;
  pagesEl.style.transform = "";
  const old = S.scale;
  S.scale = Math.max(0.05, Math.min(20, old * k));
  const f = S.scale / old;
  rerenderAll();
  viewer.scrollLeft = (sx + cx) * f - mx;
  viewer.scrollTop = (sy + cy) * f - my;
});
// Desktop-Browser: Ctrl + Mausrad
viewer.addEventListener("wheel", (e) => {
  if (!e.ctrlKey || !S.pdf) return;
  e.preventDefault();
  const r = viewer.getBoundingClientRect();
  const cx = e.clientX - r.left, cy = e.clientY - r.top;
  const f = e.deltaY < 0 ? 1.15 : 1 / 1.15;
  const sx = viewer.scrollLeft, sy = viewer.scrollTop;
  S.scale *= f;
  rerenderAll();
  viewer.scrollLeft = (sx + cx) * f - cx;
  viewer.scrollTop = (sy + cy) * f - cy;
}, { passive: false });

// ------------------------------------------------------------ Werkzeuge
document.querySelectorAll(".tool").forEach((b) => b.onclick = () => setTool(b.dataset.tool));
function setTool(t) {
  S.tool = t;
  cancelDraw();
  document.querySelectorAll(".tool").forEach((b) => b.classList.toggle("on", b.dataset.tool === t));
  viewer.classList.toggle("draw", t !== "hand");
  toast(TOOL_NAMES[t]);
  if (t !== "hand") select(null);
}
// Lange drücken zeigt, was ein Knopf macht
document.querySelectorAll("nav button, header button").forEach((b) => {
  let t;
  b.addEventListener("touchstart", () => { t = setTimeout(() => toast(b.title, 2200), 450); }, { passive: true });
  b.addEventListener("touchend", () => clearTimeout(t));
});

$("#btnColor").onclick = () => {
  S.color = (S.color + 1) % COLORS.length;
  $("#colorDot").style.background = color();
  toast(`Farbe: ${COLORS[S.color][0]}`);
  if (S.selected) { S.selected.color = color(); drawItems(pageOf(S.selected)); }
};
$("#btnUndo").onclick = () => {
  const it = S.items.pop();
  if (!it) return toast("Nichts rückgängig zu machen");
  if (S.selected === it) select(null);
  drawItems(pageOf(it));
};
$("#btnDel").onclick = () => {
  if (!S.selected) return;
  const it = S.selected;
  S.items = S.items.filter((x) => x !== it);
  select(null);
  drawItems(pageOf(it));
};
$("#btnScale").onclick = scaleSheet;

function scaleSheet() {
  const chips = PRESETS.map((n) => `<button data-r="${n}" class="${n === S.ratio ? "on" : ""}">1:${n}</button>`).join("");
  sheet("Massstab", `
    <div class="chips" id="chips">${chips}</div>
    <div class="row"><label>Eigener Massstab</label><input id="sc" value="${fmtScale(S.ratio)}" inputmode="decimal" style="width:130px">
      <select id="un">${Object.keys(UNITS).map((u) => `<option ${u === S.unit ? "selected" : ""}>${u}</option>`).join("")}</select></div>
    <div class="row"><button id="cal">Kalibrieren …</button><label>Linie mit bekannter Länge im Plan ziehen</label></div>`, () => {
    const r = parseScale($("#sc").value);
    if (!r) { toast("Massstab bitte als 1:50 eingeben"); return false; }
    S.ratio = r; S.unit = $("#un").value; saveScale();
  });
  $("#chips").onclick = (e) => {
    const r = e.target.dataset.r;
    if (!r) return;
    $("#sc").value = "1:" + r;
    document.querySelectorAll("#chips button").forEach((b) => b.classList.toggle("on", b === e.target));
  };
  $("#cal").onclick = () => { $("#sheet").hidden = true; setTool("calibrate"); };
}
function saveScale() {
  localStorage.setItem("ratio", S.ratio);
  localStorage.setItem("unit", S.unit);
  updateScaleLabel();
  S.items.filter((i) => i.type === "distance" || i.type === "area").forEach((i) => { i.ratio = S.ratio; i.unit = S.unit; });
  S.pages.forEach(drawItems);
  S.scaleChanged = true;
  toast(`Massstab ${fmtScale(S.ratio)}, Einheit ${S.unit}`);
}

// ------------------------------------------------------------ Zeichnen
let cur = null;
const pageOf = (it) => S.pages[it.page];
function pdfPt(p, e) {
  const r = p.div.getBoundingClientRect();
  return p.vp.convertToPdfPoint(e.clientX - r.left, e.clientY - r.top);
}
const vpPt = (p, q) => p.vp.convertToViewportPoint(q[0], q[1]);
function pageFromEvent(e) {
  const el = document.elementFromPoint(e.clientX, e.clientY);
  const div = el && el.closest(".page");
  return div ? S.pages[+div.dataset.i] : null;
}
function cancelDraw() {
  if (cur) { const p = S.pages[cur.page]; cur = null; if (p) drawItems(p); }
  $("#measure").hidden = true;
}

viewer.addEventListener("pointerdown", (e) => {
  if (pinch || !S.pdf || e.button > 0) return;
  if (e.pointerType === "touch" && !e.isPrimary) return;
  const p = pageFromEvent(e);
  if (!p) return;
  const q = pdfPt(p, e);
  if (S.tool === "hand") return hitSelect(p, e);
  if (S.tool === "note") return addNote(p, q);
  if (S.tool === "area") {
    if (!cur || cur.page !== +p.div.dataset.i) cur = { type: "area", page: +p.div.dataset.i, pts: [q], color: color() };
    cur.pts.push(q);
    tapTime(e, () => finishArea());
    drawItems(p);
    return;
  }
  cur = { type: S.tool, page: +p.div.dataset.i, pts: [q, q], color: color(), width: S.width };
  viewer.setPointerCapture(e.pointerId);
  e.preventDefault();
});
viewer.addEventListener("pointermove", (e) => {
  if (!cur || pinch) return;
  const p = S.pages[cur.page];
  const q = pdfPt(p, e);
  if (cur.type === "ink") cur.pts.push(q);
  else cur.pts[cur.pts.length - 1] = q;
  if (cur.type === "distance" || cur.type === "calibrate") showMeasure(fmtLen(dist(cur.pts[0], q)));
  if (cur.type === "area" && cur.pts.length > 2) showMeasure(fmtArea(polyArea(cur.pts)));
  drawItems(p);
});
viewer.addEventListener("pointerup", () => {
  if (!cur || cur.type === "area") return;
  const it = cur;
  cur = null;
  $("#measure").hidden = true;
  const p = S.pages[it.page];
  const [a, b] = [it.pts[0], it.pts[it.pts.length - 1]];
  if (it.type !== "ink" && dist(a, b) < 3) { drawItems(p); return; }
  if (it.type === "calibrate") return calibrate(dist(a, b), p);
  if (it.type === "distance") { it.ratio = S.ratio; it.unit = S.unit; }
  S.items.push(it);
  drawItems(p);
});
let lastTap = 0;
function tapTime(e, dbl) { const t = Date.now(); if (t - lastTap < 350) dbl(); lastTap = t; }
function finishArea() {
  const it = cur;
  cur = null;
  $("#measure").hidden = true;
  // letzter Punkt doppelt (Doppeltipp) entfernen
  const pts = it.pts.filter((q, i, a) => i === 0 || dist(q, a[i - 1]) > 2);
  if (pts.length < 3) return toast("Mindestens drei Punkte tippen");
  it.pts = pts;
  it.ratio = S.ratio; it.unit = S.unit;
  S.items.push(it);
  drawItems(S.pages[it.page]);
  toast(`Fläche ${fmtArea(polyArea(pts))}`, 3000);
}
function showMeasure(t) { $("#measureVal").textContent = t; $("#measure").hidden = false; }

function calibrate(lenPt, p) {
  drawItems(p);
  sheet("Massstab kalibrieren", `<div class="row"><label>Wirkliche Länge der Linie</label></div>
    <div class="row"><input id="len" inputmode="decimal" value="1" style="width:130px">
    <select id="un">${Object.keys(UNITS).map((u) => `<option ${u === S.unit ? "selected" : ""}>${u}</option>`).join("")}</select></div>`, () => {
    const v = parseFloat($("#len").value.replace(",", "."));
    if (!(v > 0)) { toast("Bitte eine Länge eingeben"); return false; }
    S.unit = $("#un").value;
    S.ratio = (v * UNITS[S.unit]) / (lenPt * PT_MM);
    saveScale();
    setTool("distance");
  });
}

function addNote(p, q) {
  sheet("Kommentar", `<textarea id="nt" placeholder="Kommentar …"></textarea>`, () => {
    const t = $("#nt").value.trim();
    if (!t) return;
    askAuthor(() => {
      S.items.push({ type: "note", page: +p.div.dataset.i, pts: [q], text: t, color: color() });
      drawItems(p);
    });
  });
}
function askAuthor(then) {
  if (S.author) return then();
  setTimeout(() => sheet("Dein Name", `<input id="au" placeholder="Vorname Nachname" autocomplete="name">`, () => {
    S.author = $("#au").value.trim();
    localStorage.setItem("author", S.author);
    then();
  }), 50);
}

// Auswahl (nur neue, noch nicht gespeicherte Anmerkungen)
function bbox(it) {
  const xs = it.pts.map((q) => q[0]), ys = it.pts.map((q) => q[1]);
  if (it.type === "note") return [xs[0], ys[0] - 20, xs[0] + 20, ys[0]];
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}
function hitSelect(p, e) {
  const q = pdfPt(p, e);
  const tol = 12 / S.scale;
  const hit = [...S.items].reverse().find((it) => {
    if (it.page !== +p.div.dataset.i) return false;
    const [x0, y0, x1, y1] = bbox(it);
    return q[0] >= x0 - tol && q[0] <= x1 + tol && q[1] >= y0 - tol && q[1] <= y1 + tol;
  });
  select(hit || null);
  if (hit && hit.type === "note") toast(hit.text, 3000);
}
function select(it) {
  const old = S.selected;
  S.selected = it;
  $("#btnDel").disabled = !it;
  if (old) drawItems(pageOf(old));
  if (it) drawItems(pageOf(it));
}

// ------------------------------------------------------------ Darstellung (SVG über der Seite)
const NS = "http://www.w3.org/2000/svg";
function el(tag, attrs, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  parent.append(n);
  return n;
}
function cloudPath(p, x0, y0, x1, y1) {
  // Wolke als Bögen entlang des Rechtecks (Bildschirmkoordinaten)
  const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  let d = "";
  const step = Math.max(10, 14 * S.scale);
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.round(len / step));
    for (let k = 0; k < n; k++) {
      const sx = a[0] + ((b[0] - a[0]) * k) / n, sy = a[1] + ((b[1] - a[1]) * k) / n;
      const ex = a[0] + ((b[0] - a[0]) * (k + 1)) / n, ey = a[1] + ((b[1] - a[1]) * (k + 1)) / n;
      if (!d) d = `M${sx},${sy}`;
      const r = Math.hypot(ex - sx, ey - sy) / 2;
      d += ` A${r},${r} 0 0 1 ${ex},${ey}`;
    }
  });
  return d + "Z";
}
function drawItems(p) {
  if (!p) return;
  const g = p.svg;
  g.innerHTML = "";
  const idx = +p.div.dataset.i;
  const list = S.items.filter((i) => i.page === idx);
  if (cur && cur.page === idx) list.push(cur);
  for (const it of list) {
    const w = Math.max(1, (it.width || 1.5) * S.scale);
    const sel = it === S.selected ? " sel" : "";
    const st = { stroke: it.color, "stroke-width": w, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round", class: sel };
    const P = it.pts.map((q) => vpPt(p, q));
    const [a, b] = [P[0], P[P.length - 1]];
    const x0 = Math.min(a[0], b[0]), y0 = Math.min(a[1], b[1]), x1 = Math.max(a[0], b[0]), y1 = Math.max(a[1], b[1]);
    switch (it.type) {
      case "rect": el("rect", { ...st, x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, g); break;
      case "ellipse": el("ellipse", { ...st, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, rx: (x1 - x0) / 2, ry: (y1 - y0) / 2 }, g); break;
      case "cloud": el("path", { ...st, d: cloudPath(p, x0, y0, x1, y1) }, g); break;
      case "line": case "arrow": case "calibrate": case "distance": {
        el("line", { ...st, x1: a[0], y1: a[1], x2: b[0], y2: b[1], "stroke-dasharray": it.type === "calibrate" ? "6 4" : "" }, g);
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        if (it.type === "arrow") {
          const s = Math.max(9, 5 * (it.width || 1.5)) * S.scale;
          const pa = [b[0] - s * Math.cos(ang - 0.49), b[1] - s * Math.sin(ang - 0.49)];
          const pb = [b[0] - s * Math.cos(ang + 0.49), b[1] - s * Math.sin(ang + 0.49)];
          el("path", { ...st, fill: it.color, d: `M${pa}L${b}L${pb}Z` }, g);
        }
        if (it.type === "distance") {
          const t = 5 * S.scale, nx = -Math.sin(ang) * t, ny = Math.cos(ang) * t;
          el("path", { ...st, d: `M${a[0] - nx},${a[1] - ny}L${a[0] + nx},${a[1] + ny}M${b[0] - nx},${b[1] - ny}L${b[0] + nx},${b[1] + ny}` }, g);
          label(g, fmtLenFor(it, dist(it.pts[0], it.pts[1])), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 4 * S.scale, it.color, ang);
        }
        break;
      }
      case "ink": el("polyline", { ...st, points: P.map((q) => q.join(",")).join(" ") }, g); break;
      case "area": {
        el("polygon", { ...st, fill: it.color, "fill-opacity": 0.15, points: P.map((q) => q.join(",")).join(" ") }, g);
        if (it !== cur && P.length > 2) {
          const cx = P.reduce((s, q) => s + q[0], 0) / P.length, cy = P.reduce((s, q) => s + q[1], 0) / P.length;
          label(g, fmtAreaFor(it, polyArea(it.pts)), cx, cy, it.color, 0);
        }
        P.forEach((q) => el("circle", { cx: q[0], cy: q[1], r: 3, fill: it.color }, g));
        break;
      }
      case "note": {
        const s = 20 * S.scale;
        el("rect", { x: a[0], y: a[1], width: s, height: s * 0.8, rx: 2, fill: "#ffd900", stroke: "#444", "stroke-width": 1, class: sel }, g);
        el("path", { d: `M${a[0] + s * 0.2},${a[1] + s * 0.3}h${s * 0.6}M${a[0] + s * 0.2},${a[1] + s * 0.5}h${s * 0.45}`, stroke: "#444", "stroke-width": 1 }, g);
        break;
      }
    }
  }
}
function fmtLenFor(it, pt) { return `${fmtNum(pt * (PT_MM * (it.ratio || S.ratio)) / UNITS[it.unit || S.unit], S.decimals)} ${it.unit || S.unit}`; }
function fmtAreaFor(it, pt2) { const f = (PT_MM * (it.ratio || S.ratio)) / UNITS[it.unit || S.unit]; return `${fmtNum(pt2 * f * f, S.decimals)} ${it.unit || S.unit}²`; }
function label(g, text, x, y, col, ang) {
  if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
  const fs = 9 * S.scale;
  const t = el("text", { x, y, "font-size": fs, "font-family": "Helvetica, Arial, sans-serif", fill: col, "text-anchor": "middle",
    transform: `rotate(${(ang * 180) / Math.PI} ${x} ${y})`, "paint-order": "stroke", stroke: "#fff", "stroke-width": fs * 0.35 }, g);
  t.textContent = text;
}

// ------------------------------------------------------------ Speichern (pdf-lib)
const n3 = (v) => (Math.round(v * 1000) / 1000).toString();
function winAnsiHex(s) {
  const map = { "€": 0x80, "’": 0x92, "‘": 0x91, "“": 0x93, "”": 0x94, "–": 0x96, "—": 0x97 };
  let h = "";
  for (const ch of s) {
    let c = map[ch] ?? ch.charCodeAt(0);
    if (c > 255) c = 63;
    h += c.toString(16).padStart(2, "0");
  }
  return `<${h}>`;
}
function pdfDate() {
  const d = new Date(), z = (v) => String(v).padStart(2, "0");
  const off = -d.getTimezoneOffset(), sg = off >= 0 ? "+" : "-";
  return `D:${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}${sg}${z(Math.floor(Math.abs(off) / 60))}'${z(Math.abs(off) % 60)}'`;
}

$("#btnSave").onclick = () => askAuthor(save);

async function save() {
  try {
    toast("Speichere …", 5000);
    const doc = await PDFDocument.load(S.bytes, { ignoreEncryption: true, updateMetadata: false });
    const ctx = doc.context;
    const helv = ctx.obj({ Type: "Font", Subtype: "Type1", BaseFont: "Helvetica", Encoding: "WinAnsiEncoding" });
    const helvRef = ctx.register(helv);
    const pages = doc.getPages();
    const measureDict = (it) => ctx.obj({
      Type: "Measure", Subtype: "RL", R: PDFString.of(fmtScale(it.ratio)),
      X: [ctx.obj({ Type: "NumberFormat", U: PDFString.of(it.unit), C: (PT_MM * it.ratio) / UNITS[it.unit], D: 100, RT: PDFString.of("'") })],
      D: [ctx.obj({ Type: "NumberFormat", U: PDFString.of(it.unit), C: 1, D: 100 })],
      A: [ctx.obj({ Type: "NumberFormat", U: PDFString.of(it.unit + "²"), C: 1, D: 100 })],
      DSPRatio: it.ratio,
    });
    let k = 0;
    for (const it of S.items) {
      const page = pages[it.page];
      const [r, g, b] = hex2rgb(it.color);
      const C = `${n3(r)} ${n3(g)} ${n3(b)}`;
      const w = it.width || 1.5;
      const head = `${C} RG ${w} w 1 J 1 j `;
      let [x0, y0, x1, y1] = bbox(it);
      let ops = "", extra = {}, sub = "Square", pad = w;
      const P = it.pts;
      switch (it.type) {
        case "rect":
          ops = head + `${n3(x0 + w / 2)} ${n3(y0 + w / 2)} ${n3(x1 - x0 - w)} ${n3(y1 - y0 - w)} re S`;
          extra = { BS: { W: w, S: "S" } }; pad = 0; break;
        case "ellipse": {
          sub = "Circle"; pad = 0;
          const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0 - w) / 2, ry = (y1 - y0 - w) / 2, q = 0.5523;
          ops = head + `${n3(cx + rx)} ${n3(cy)} m ${n3(cx + rx)} ${n3(cy + q * ry)} ${n3(cx + q * rx)} ${n3(cy + ry)} ${n3(cx)} ${n3(cy + ry)} c ` +
            `${n3(cx - q * rx)} ${n3(cy + ry)} ${n3(cx - rx)} ${n3(cy + q * ry)} ${n3(cx - rx)} ${n3(cy)} c ` +
            `${n3(cx - rx)} ${n3(cy - q * ry)} ${n3(cx - q * rx)} ${n3(cy - ry)} ${n3(cx)} ${n3(cy - ry)} c ` +
            `${n3(cx + q * rx)} ${n3(cy - ry)} ${n3(cx + rx)} ${n3(cy - q * ry)} ${n3(cx + rx)} ${n3(cy)} c h S`;
          extra = { BS: { W: w, S: "S" } }; break;
        }
        case "cloud": {
          sub = "Polygon"; pad = 0;
          const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
          ops = head;
          let first = true;
          pts.forEach((a, i) => {
            const bq = pts[(i + 1) % 4], len = dist(a, bq), n = Math.max(1, Math.round(len / 14));
            const ux = (bq[0] - a[0]) / n, uy = (bq[1] - a[1]) / n, ul = Math.hypot(ux, uy), nx = uy / ul, ny = -ux / ul;
            for (let j = 0; j < n; j++) {
              const sx = a[0] + ux * j, sy = a[1] + uy * j, ex = sx + ux, ey = sy + uy, bl = ul * 0.5 * 0.5523 * 1.6;
              if (first) { ops += `${n3(sx)} ${n3(sy)} m `; first = false; }
              ops += `${n3(sx + nx * bl)} ${n3(sy + ny * bl)} ${n3(ex + nx * bl)} ${n3(ey + ny * bl)} ${n3(ex)} ${n3(ey)} c `;
            }
          });
          ops += "h S";
          pad = 8;
          extra = { IT: "PolygonCloud", BE: { S: "C", I: 1 }, Vertices: [x0, y0, x1, y0, x1, y1, x0, y1], BS: { W: w, S: "S" } };
          break;
        }
        case "line": case "arrow": case "distance": {
          sub = "Line";
          const [a, bq] = [P[0], P[P.length - 1]];
          ops = head + `${n3(a[0])} ${n3(a[1])} m ${n3(bq[0])} ${n3(bq[1])} l S `;
          const ang = Math.atan2(bq[1] - a[1], bq[0] - a[0]);
          extra = { L: [a[0], a[1], bq[0], bq[1]], BS: { W: w, S: "S" } };
          if (it.type === "arrow") {
            const s = Math.max(9, w * 5);
            const pa = [bq[0] - s * Math.cos(ang - 0.49), bq[1] - s * Math.sin(ang - 0.49)];
            const pb = [bq[0] - s * Math.cos(ang + 0.49), bq[1] - s * Math.sin(ang + 0.49)];
            ops += `${C} rg ${n3(pa[0])} ${n3(pa[1])} m ${n3(bq[0])} ${n3(bq[1])} l ${n3(pb[0])} ${n3(pb[1])} l h B`;
            extra.LE = ["None", "ClosedArrow"]; pad = s + w;
          }
          if (it.type === "distance") {
            const t = 5, nx = -Math.sin(ang) * t, ny = Math.cos(ang) * t;
            ops += `${n3(a[0] - nx)} ${n3(a[1] - ny)} m ${n3(a[0] + nx)} ${n3(a[1] + ny)} l S ${n3(bq[0] - nx)} ${n3(bq[1] - ny)} m ${n3(bq[0] + nx)} ${n3(bq[1] + ny)} l S `;
            const text = fmtLenFor(it, dist(a, bq));
            ops += textOps(text, (a[0] + bq[0]) / 2 - Math.sin(ang) * 3, (a[1] + bq[1]) / 2 + Math.cos(ang) * 3, ang, C);
            extra = { ...extra, IT: "LineDimension", Cap: true, Measure: measureDict(it), Contents: PDFHexString.fromText(text) };
            pad = text.length * 9 * 0.6 + 10;
          }
          break;
        }
        case "ink":
          sub = "Ink";
          ops = head + `${n3(P[0][0])} ${n3(P[0][1])} m ` + P.slice(1).map((q) => `${n3(q[0])} ${n3(q[1])} l`).join(" ") + " S";
          extra = { InkList: [P.flat()], BS: { W: w, S: "S" } };
          break;
        case "area": {
          sub = "Polygon";
          const path = `${n3(P[0][0])} ${n3(P[0][1])} m ` + P.slice(1).map((q) => `${n3(q[0])} ${n3(q[1])} l`).join(" ") + " h";
          const text = fmtAreaFor(it, polyArea(P));
          const cx = P.reduce((s, q) => s + q[0], 0) / P.length, cy = P.reduce((s, q) => s + q[1], 0) / P.length;
          ops = `q /GS0 gs ${C} rg ${path} f Q ` + head + path + " S " + textOps(text, cx, cy, 0, C);
          extra = { IT: "PolygonDimension", Vertices: P.flat(), Measure: measureDict(it), Contents: PDFHexString.fromText(text) };
          pad = text.length * 9 * 0.6 + 10;
          break;
        }
        case "note": {
          sub = "Text";
          const x = P[0][0], y = P[0][1];
          x0 = x; y0 = y - 20; x1 = x + 20; y1 = y; pad = 0;
          ops = "0.25 0.25 0.25 RG 0.8 w 1 0.85 0 rg 1 4 18 15 re B 4 4 m 4 0.5 l 8 4 l f 0.7 w 4 14 m 15 14 l S 4 11 m 15 11 l S 4 8 m 12 8 l S";
          extra = { Contents: PDFHexString.fromText(it.text), Name: "Comment", F: 28 };
          break;
        }
      }
      const rect = it.type === "note" ? [x0, y0, x1, y1] : [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
      const bboxAP = it.type === "note" ? [0, 0, 20, 20] : rect;
      const res = { Font: { Helv: helvRef } };
      if (it.type === "area") res.ExtGState = { GS0: { Type: "ExtGState", ca: 0.15 } };
      const ap = ctx.flateStream(ops, { Type: "XObject", Subtype: "Form", BBox: bboxAP, Resources: res });
      const annot = ctx.obj({
        Type: "Annot", Subtype: sub, Rect: rect, F: 4, C: [r, g, b],
        T: PDFHexString.fromText(S.author), M: PDFString.of(pdfDate()), CreationDate: PDFString.of(pdfDate()),
        NM: PDFString.of(`dsp-m-${Date.now()}-${k++}`), P: page.ref, AP: { N: ctx.register(ap) },
      });
      for (const [key, v] of Object.entries(extra)) annot.set(PDFName.of(key), toPdf(ctx, v));
      page.node.addAnnot(ctx.register(annot));
    }
    if (S.scaleChanged) {
      for (const page of pages) {
        const box = page.getCropBox();
        page.node.set(PDFName.of("VP"), ctx.obj([ctx.obj({ Type: "Viewport", BBox: [box.x, box.y, box.x + box.width, box.y + box.height],
          Name: PDFString.of(fmtScale(S.ratio)), Measure: measureDict({ ratio: S.ratio, unit: S.unit }) })]));
      }
    }
    const out = await doc.save({ useObjectStreams: false });
    const name = S.name.replace(/\.pdf$/i, "") + ".pdf";
    const file = new File([out], name, { type: "application/pdf" });
    S.items = [];
    S.scaleChanged = false;
    if (NATIVE) {
      const data = toB64(out);
      sheet("Speichern", `<label class="row"><input type="radio" name="how" value="saveAs" checked> Speichern unter …</label>
        <label class="row"><input type="radio" name="how" value="share"> Teilen (Mail, Teams …)</label>`, () => {
        const how = $("#sheetBody").querySelector("input[name=how]:checked").value;
        NATIVE[how]({ data, name }).then(() => { if (how === "saveAs") toast("Gespeichert"); }).catch(() => {});
      });
    } else if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: name }); } catch (_) { /* abgebrochen */ }
    } else {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(file);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
    // gespeicherte Version weiter anzeigen
    const keep = S.scale, top = viewer.scrollTop, left = viewer.scrollLeft;
    S.bytes = out;
    S.pdf = await pdfjsLib.getDocument({ data: out.slice() }).promise;
    await buildPages(false);
    S.scale = keep;
    rerenderAll();
    viewer.scrollTop = top; viewer.scrollLeft = left;
    toast("Gespeichert");
  } catch (err) {
    console.error(err);
    alert("Speichern fehlgeschlagen: " + err.message);
  }
}
function toPdf(ctx, v) {
  if (v instanceof PDFLib.PDFObject) return v;
  if (typeof v === "string") return PDFName.of(v);
  return ctx.obj(v);
}
function textOps(text, x, y, ang, C) {
  if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
  const size = 9, w = text.length * size * 0.52, ca = Math.cos(ang), sa = Math.sin(ang);
  const tx = x - ca * w / 2, ty = y - sa * w / 2;
  return `q ${n3(ca)} ${n3(sa)} ${n3(-sa)} ${n3(ca)} ${n3(tx)} ${n3(ty)} cm 1 1 1 rg -2 -2 ${n3(w + 4)} ${size + 3} re f ` +
    `BT /Helv ${size} Tf ${C} rg 0 0 Td ${winAnsiHex(text)} Tj ET Q `;
}

// Offline-Betrieb
if ("serviceWorker" in navigator && location.protocol === "https:" && !NATIVE) navigator.serviceWorker.register("sw.js");
window.addEventListener("beforeunload", (e) => { if (S.items.length) { e.preventDefault(); e.returnValue = ""; } });
