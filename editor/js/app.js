// dsp PDF-Editor Web – läuft im Browser, ohne Installation.
// pdf.js (Apache-2.0) zeigt die Seiten an, pdf-lib (MIT) bearbeitet das PDF. Die Datei bleibt auf dem Computer.
import * as pdfjsLib from "../vendor/pdf.min.mjs";
import * as P from "./pdfops.js";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdf.worker.min.mjs", import.meta.url).href;
const { PDFDocument } = PDFLib;
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const viewer = $("#viewer"), pagesEl = $("#pages");
const NS = "http://www.w3.org/2000/svg";
const DPR = () => Math.min(window.devicePixelRatio || 1, 2);

// ================================================================ Zustand
const PALETTE = ["#e4002b", "#f28000", "#ffd900", "#17703a", "#1f4fbf", "#73339a", "#111111", "#686868",
  "#bfbfbf", "#ffffff", "#ffcccc", "#ffe6bf", "#fff7b3", "#cceecc", "#ccdeff", "#e6d5f0"];
const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
const rgb2hex = (c) => "#" + c.map((v) => Math.round(v * 255).toString(16).padStart(2, "0")).join("");
const S = {
  doc: null, bytes: null, name: "", handle: null, pdf: null, pages: [], zoom: 1, tool: "select",
  sel: [], undo: [], redo: [], dirty: false, cur: 0, thumbSel: new Set(),
  style: { color: "#e4002b", width: 1.5, opacity: 1, fill: null, fillOpacity: 0.5 },
  scale: { ratio: 100, unit: "m", decimals: 2 },
  author: localStorage.getItem("dsp-author") || "",
  stamp: "GEPRÜFT", hits: [], hit: -1, texts: new Map(),
};

// ================================================================ Hilfen
function msg(t) { $("#msg").textContent = t; }
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
function icons(root = document) { $$("[data-ic]", root).forEach((b) => b.style.setProperty("--m", `url(icons/${b.dataset.ic}.svg)`)); }
function download(bytes, name, type = "application/pdf") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
function pickFile(accept = ".pdf,application/pdf") {
  return new Promise((res) => {
    const f = $("#file2");
    f.accept = accept;
    f.value = "";
    f.onchange = () => res(f.files[0] || null);
    f.click();
  });
}

// Tooltips mit Titel, Erklärung und Tastenkürzel
let tipTimer;
document.addEventListener("mouseover", (e) => {
  const t = e.target.closest("[data-tip]");
  clearTimeout(tipTimer);
  if (!t) { $("#tip").hidden = true; return; }
  tipTimer = setTimeout(() => {
    const [title, desc, key] = t.dataset.tip.split("|");
    const tip = $("#tip");
    tip.innerHTML = `<b>${esc(title)}</b>${desc ? esc(desc) : ""}${key ? ` <kbd>(${esc(key)})</kbd>` : ""}`;
    tip.hidden = false;
    const r = t.getBoundingClientRect();
    tip.style.left = Math.min(r.left, innerWidth - tip.offsetWidth - 8) + "px";
    tip.style.top = r.bottom + 6 + "px";
  }, 350);
});
document.addEventListener("mousedown", () => { clearTimeout(tipTimer); $("#tip").hidden = true; });

// Dialog
function dialog(title, html, onOk, okText = "OK") {
  return new Promise((resolve) => {
    $("#mTitle").textContent = title;
    $("#mBody").innerHTML = html;
    $("#mOk").textContent = okText;
    $("#modal").hidden = false;
    icons($("#mBody"));
    const close = (v) => { $("#modal").hidden = true; resolve(v); };
    $("#mCancel").onclick = () => close(null);
    $("#mOk").onclick = async () => { const r = onOk ? await onOk($("#mBody")) : true; if (r !== false) close(r ?? true); };
    const first = $("#mBody").querySelector("input:not([type=file]):not([type=checkbox]),textarea,select");
    if (first) setTimeout(() => first.focus(), 30);
  });
}
const ask = (title, label, value = "", multi = false) => dialog(title,
  `<div class="form" style="grid-template-columns:1fr"><label>${esc(label)}</label>${multi ? `<textarea id="v" rows="5" style="width:100%">${esc(value)}</textarea>` : `<input id="v" value="${esc(value)}" style="width:100%">`}</div>`,
  (b) => $("#v", b).value);

// Menü
function menu(x, y, items) {
  const m = $("#menu");
  m.innerHTML = "";
  for (const it of items) {
    if (it === "-") { m.insertAdjacentHTML("beforeend", '<div class="sep"></div>'); continue; }
    if (it.html) { const d = document.createElement("div"); d.innerHTML = it.html; it.bind?.(d); m.appendChild(d); continue; }
    const d = document.createElement("div");
    d.className = "mi"; d.textContent = it.label;
    d.onclick = () => { m.hidden = true; it.run(); };
    m.appendChild(d);
  }
  m.hidden = false;
  m.style.left = Math.min(x, innerWidth - m.offsetWidth - 6) + "px";
  m.style.top = Math.min(y, innerHeight - m.offsetHeight - 6) + "px";
}
document.addEventListener("mousedown", (e) => { if (!e.target.closest("#menu")) $("#menu").hidden = true; });
function swatchMenu(btn, allowNone, onPick) {
  const r = btn.getBoundingClientRect();
  menu(r.left, r.bottom + 4, [{
    html: `<div class="sw">${allowNone ? '<i class="none" data-c="" title="Keine Füllung" style="background:linear-gradient(to top right,#fff 45%,#e4002b 45%,#e4002b 55%,#fff 55%)"></i>' : ""}${PALETTE.map((c) => `<i data-c="${c}" style="background:${c}" title="${c}"></i>`).join("")}</div>`,
    bind: (d) => d.querySelectorAll("i").forEach((i) => (i.onclick = () => { $("#menu").hidden = true; onPick(i.dataset.c || null); })),
  }, "-", { label: "Weitere Farben …", run: () => { const inp = document.createElement("input"); inp.type = "color"; inp.oninput = () => onPick(inp.value); inp.click(); } }]);
}

// ================================================================ Symbolleiste
const T = {}; // Buttons nach id
function btn(id, ic, tip, run, opt = {}) { return { id, ic, tip, run, ...opt }; }
const tool = (id, ic, tip) => btn("t-" + id, ic, tip, () => setTool(id), { tool: id });
const RIBBON = {
  Start: [
    [btn("open", "folder-open", "Öffnen|PDF-Datei öffnen|Ctrl+O", () => openDialog()),
      btn("save", "save", "Speichern|Änderungen in die Datei speichern|Ctrl+S", () => save(false), { doc: true }),
      btn("saveas", "save-all", "Speichern unter …|Unter neuem Namen speichern|Ctrl+Shift+S", () => save(true), { doc: true }),
      btn("print", "printer", "Drucken …|Dokument drucken|Ctrl+P", () => printDoc(), { doc: true })],
    [btn("undo", "undo-2", "Rückgängig||Ctrl+Z", () => undo(), { doc: true }), btn("redo", "redo-2", "Wiederholen||Ctrl+Y", () => redo(), { doc: true })],
    [btn("zout", "zoom-out", "Verkleinern||Ctrl+−", () => setZoom(S.zoom / 1.2), { doc: true }), { zoom: true },
      btn("zin", "zoom-in", "Vergrössern||Ctrl++", () => setZoom(S.zoom * 1.2), { doc: true }),
      btn("fitw", "move-horizontal", "Seitenbreite|Seite auf Fensterbreite zoomen", () => fit("w"), { doc: true }),
      btn("fitp", "maximize", "Ganze Seite|Ganze Seite anzeigen", () => fit("p"), { doc: true })],
    [tool("select", "mouse-pointer-2", "Auswählen|Anmerkungen anklicken, verschieben, mit Rahmen mehrere wählen|V"),
      tool("hand", "move-horizontal", "Verschieben|Ansicht mit der Maus verschieben|Leertaste"),
      tool("textselect", "text-cursor-input", "Text auswählen|Rahmen über Text ziehen, der Text wird kopiert")],
    [btn("search", "search", "Suchen|Text im Dokument suchen|Ctrl+F", () => showSearch(), { doc: true }),
      tool("addtext", "type", "Text hinzufügen|Klicken, wo neuer Text ins PDF geschrieben wird")],
    [btn("pleft", "panel-left", "Seitenleiste|Seiten, Lesezeichen und Layer ein-/ausblenden|F4", () => toggle("#left")),
      btn("pright", "panel-right", "Anmerkungsliste|Liste der Anmerkungen ein-/ausblenden|F6", () => toggle("#right"))],
  ],
  Kommentieren: [
    [tool("select", "mouse-pointer-2", "Auswählen|Anmerkungen anklicken, verschieben, mit Rahmen mehrere wählen|V")],
    [tool("highlight", "highlighter", "Hervorheben|Rahmen über Text ziehen|H"), tool("underline", "underline", "Unterstreichen|Rahmen über Text ziehen"),
      tool("strikeout", "strikethrough", "Durchstreichen|Rahmen über Text ziehen"), tool("squiggly", "squiggly", "Wellenlinie|Rahmen über Text ziehen")],
    [tool("rect", "square", "Rechteck|Rechteck aufziehen|R"), tool("ellipse", "circle", "Ellipse|Ellipse oder Kreis aufziehen|E"),
      tool("cloud", "revcloud", "Wolke|Revisionswolke aufziehen|W"),
      tool("polygon", "pentagon", "Polygon|Klicks setzen Ecken, Doppelklick, Enter oder Klick auf den ersten Punkt schliesst|G"),
      tool("line", "minus", "Linie|Linie ziehen, Shift rastet auf 15°|L"), tool("arrow", "move-up-right", "Pfeil|Pfeil ziehen|A"),
      tool("ink", "pen-tool", "Freihand|Mit gedrückter Maus zeichnen|P")],
    [tool("textbox", "type", "Textfeld|Klicken und Text eingeben|T"), tool("note", "sticky-note", "Notiz|Klicken und Kommentar eingeben|N"),
      btn("stampmenu", "stamp", "Stempel|Stempel wählen und auf die Seite klicken", (b) => stampMenu(b), { cls: "menu", tool: "stamp" })],
    [{ lbl: "palette", tip: "Linienfarbe|Farbe für neue und ausgewählte Anmerkungen" }, { swatch: "color" },
      { num: "opacity", min: 0, max: 100, step: 10, unit: "%", tip: "Deckkraft der Linie" },
      { lbl: "minus", tip: "Linienbreite" }, { num: "width", min: 0.25, max: 20, step: 0.5, unit: "pt", tip: "Linienbreite in Punkt" }],
    [{ lbl: "droplet", tip: "Füllung|Füllfarbe für Rechteck, Ellipse, Wolke und Polygon" }, { swatch: "fill" },
      { num: "fillOpacity", min: 0, max: 100, step: 10, unit: "%", tip: "Deckkraft der Füllung (unabhängig von der Linie)" }],
  ],
  Anmerkungen: [
    [tool("select", "mouse-pointer-2", "Auswählen|Anmerkungen anklicken, verschieben, mit Rahmen mehrere wählen|V")],
    [btn("group", "group", "Gruppieren|Ausgewählte Anmerkungen zu einer Gruppe verbinden|Ctrl+G", () => doGroup(), { sel: 2 }),
      btn("ungroup", "ungroup", "Gruppierung aufheben||Ctrl+Shift+G", () => doUngroup(), { sel: 1 }),
      btn("delete", "trash", "Löschen|Ausgewählte Anmerkungen löschen|Entf", () => deleteSel(), { sel: 1 })],
    [btn("flatsel", "flatten", "Auswahl glätten|Ausgewählte Anmerkungen fest in die Seite einbrennen (rückgängig machbar)", () => flattenSel(), { sel: 1 }),
      btn("flatall", "flatten-all", "Alle glätten|Alle Anmerkungen im Dokument einbrennen", () => flattenAll(), { doc: true }),
      btn("unflat", "unflatten", "Glättung aufheben|Eingebrannte Anmerkungen wieder bearbeitbar machen", () => unflattenAll(), { doc: true })],
    [btn("csv", "sheet", "Kommentarliste exportieren …|Alle Anmerkungen als Tabelle (CSV für Excel)", () => download(P.commentsCSV(S.doc), base() + "_Kommentare.csv", "text/csv"), { doc: true })],
  ],
  Messen: [
    [tool("select", "mouse-pointer-2", "Auswählen|Anmerkungen anklicken, verschieben|V")],
    [{ lbl: "ruler", tip: "Massstab|Liste wählen oder eigenen Massstab eingeben, z. B. 1:75" }, { scale: true },
      btn("calib", "calibrate", "Massstab kalibrieren|Linie mit bekannter Länge ziehen, Länge eingeben, Massstab wird berechnet", () => setTool("calibrate"), { tool: "calibrate" })],
    [tool("distance", "distance", "Distanz|Strecke ziehen, Shift rastet auf 15°|D"),
      tool("perimeter", "perimeter", "Umfang|Punkte klicken, Doppelklick oder Enter beendet"),
      tool("area", "area", "Fläche|Punkte klicken, Doppelklick, Enter oder Klick auf den ersten Punkt schliesst")],
  ],
  Seiten: [
    [btn("ins", "file-plus-corner", "Seiten aus PDF einfügen …|Seiten aus einer anderen PDF-Datei einfügen", () => insertFromPdf(), { doc: true }),
      btn("blank", "file-plus", "Leere Seite einfügen|Nach der aktuellen Seite", () => insertBlank(), { doc: true })],
    [btn("pdel", "trash", "Seiten löschen|Markierte Seiten (links mit Ctrl wählen) oder aktuelle Seite", () => deletePages(), { doc: true }),
      btn("rotl", "rotate-ccw", "Links drehen|Markierte oder aktuelle Seite um 90° drehen", () => rotate(-90), { doc: true }),
      btn("rotr", "rotate-cw", "Rechts drehen|Markierte oder aktuelle Seite um 90° drehen", () => rotate(90), { doc: true })],
    [btn("extract", "file-output", "Seiten extrahieren …|Gewählte Seiten als neue PDF speichern", () => extract(), { doc: true }),
      btn("img", "image-down", "Als Bilder exportieren …|Seiten als PNG speichern", () => exportImages(), { doc: true })],
  ],
  Dokument: [
    [btn("compare", "git-compare", "PDF vergleichen …|Zwei PDFs vergleichen, eine Vergleichsdatei mit allen Unterschieden wird erzeugt", () => compareDialog())],
    [btn("hf", "panel-top", "Kopf-/Fusszeile, Seitenzahlen …|Text oben/unten auf allen Seiten, z. B. Seite {seite} von {seiten}", () => headerFooter(), { doc: true }),
      btn("wm", "droplet", "Wasserzeichen …|Text schräg über alle Seiten", () => watermarkDialog(), { doc: true })],
    [btn("props", "info", "Eigenschaften …|Titel, Autor, Seitenzahl", () => properties(), { doc: true })],
  ],
  Signieren: [
    [btn("did", "id-card", "Digitale ID …|Name, Unterschrift und Code für den Signaturstempel festlegen", () => digitalIdDialog()),
      tool("sign", "signature", "Signaturstempel setzen|Rahmen aufziehen, wo der Stempel hin soll")],
  ],
};

function buildTabs() {
  const tabs = $("#tabs");
  Object.keys(RIBBON).forEach((name, k) => {
    const b = document.createElement("button");
    b.textContent = name;
    b.onclick = () => showTab(name);
    if (!k) b.className = "on";
    tabs.appendChild(b);
  });
  showTab("Start");
}
function showTab(name) {
  $$("#tabs button").forEach((b) => b.classList.toggle("on", b.textContent === name));
  const rb = $("#ribbon");
  rb.innerHTML = "";
  for (const group of RIBBON[name]) {
    const g = document.createElement("div");
    g.className = "grp";
    for (const it of group) g.appendChild(control(it));
    rb.appendChild(g);
  }
  icons(rb);
  updateUI();
}
function control(it) {
  if (it.zoom) {
    const s = document.createElement("select");
    s.id = "zoomSel"; s.dataset.tip = "Zoom";
    for (const z of [25, 50, 75, 100, 125, 150, 200, 300, 400]) s.add(new Option(z + " %", z / 100));
    s.onchange = () => setZoom(+s.value);
    return s;
  }
  if (it.lbl) { const d = document.createElement("div"); d.className = "lbl"; d.dataset.tip = it.tip; d.style.setProperty("--m", `url(icons/${it.lbl}.svg)`); return d; }
  if (it.swatch) {
    const b = document.createElement("button");
    b.className = "swatch"; b.id = "sw-" + it.swatch;
    b.dataset.tip = it.swatch === "color" ? "Linienfarbe|Klicken, um eine Farbe zu wählen" : "Füllfarbe|Klicken, um eine Füllfarbe oder «Keine Füllung» zu wählen";
    b.innerHTML = "<i></i>";
    b.onclick = () => swatchMenu(b, it.swatch === "fill", (c) => { S.style[it.swatch] = c; showStyle(); applyStyle({ [it.swatch]: c }); });
    return b;
  }
  if (it.num) {
    const wrap = document.createElement("span");
    const i = document.createElement("input");
    i.type = "number"; i.min = it.min; i.max = it.max; i.step = it.step; i.id = "n-" + it.num; i.dataset.tip = it.tip;
    i.onchange = () => {
      let v = +i.value;
      if (it.unit === "%") v /= 100;
      S.style[it.num] = v;
      applyStyle({ [it.num]: v });
    };
    wrap.append(i, Object.assign(document.createElement("span"), { className: "unit", textContent: it.unit }));
    return wrap;
  }
  if (it.scale) {
    const wrap = document.createElement("span");
    wrap.innerHTML = `<input id="scaleIn" list="scaleList" style="width:90px" data-tip="Massstab|Liste wählen oder eingeben, z. B. 1:75">
      <datalist id="scaleList">${[1, 2, 5, 10, 20, 25, 50, 100, 200, 500, 1000, 2000, 10000].map((n) => `<option value="1:${n}">`).join("")}</datalist>
      <select id="unitSel" data-tip="Einheit">${Object.keys(P.UNITS).map((u) => `<option>${u}</option>`).join("")}</select>
      <input id="decIn" type="number" min="0" max="4" style="width:50px" data-tip="Nachkommastellen">`;
    const si = $("#scaleIn", wrap), us = $("#unitSel", wrap), di = $("#decIn", wrap);
    si.onchange = () => { const r = P.parseScale(si.value); if (!r) { msg("Massstab nicht erkannt, z. B. 1:50"); showScale(); return; } setScale({ ...S.scale, ratio: r }); };
    us.onchange = () => setScale({ ...S.scale, unit: us.value });
    di.onchange = () => { S.scale.decimals = Math.max(0, Math.min(4, +di.value)); showScale(); };
    return wrap;
  }
  const b = document.createElement("button");
  b.className = "ic" + (it.cls ? " " + it.cls : "");
  b.dataset.ic = it.ic; b.dataset.tip = it.tip; b.id = "b-" + it.id;
  if (it.tool) b.dataset.tool = it.tool;
  if (it.doc) b.dataset.doc = 1;
  if (it.sel) b.dataset.sel = it.sel;
  b.onclick = () => it.run(b);
  return b;
}
function showStyle() {
  const c = $("#sw-color i"), f = $("#sw-fill i");
  if (c) c.style.background = S.style.color;
  if (f) { f.className = S.style.fill ? "" : "none"; f.style.background = S.style.fill || ""; }
  const set = (id, v) => { const e = $("#n-" + id); if (e) e.value = v; };
  set("opacity", Math.round(S.style.opacity * 100)); set("fillOpacity", Math.round(S.style.fillOpacity * 100)); set("width", S.style.width);
}
function showScale() {
  if (!$("#scaleIn")) return;
  $("#scaleIn").value = P.fmtScale(S.scale.ratio);
  $("#unitSel").value = S.scale.unit;
  $("#decIn").value = S.scale.decimals;
}
function updateUI() {
  const has = !!S.doc;
  $$("#ribbon [data-doc]").forEach((b) => (b.disabled = !has));
  $$("#ribbon [data-tool]").forEach((b) => { b.classList.toggle("on", b.dataset.tool === S.tool); if (!b.dataset.doc && b.id !== "b-did") b.disabled = !has; });
  $$("#ribbon [data-sel]").forEach((b) => (b.disabled = !has || S.sel.length < +b.dataset.sel));
  if ($("#b-undo")) { $("#b-undo").disabled = !S.undo.length; $("#b-redo").disabled = !S.redo.length; }
  if ($("#zoomSel")) {
    const z = $("#zoomSel"), v = Math.round(S.zoom * 100);
    if (![...z.options].some((o) => Math.round(o.value * 100) === v)) z.add(new Option(v + " %", S.zoom));
    z.value = [...z.options].find((o) => Math.round(o.value * 100) === v).value;
  }
  showStyle(); showScale();
  $("#fname").textContent = S.doc ? (S.dirty ? "● " : "") + S.name : "Kein Dokument";
  $("#zoomInfo").textContent = S.doc ? Math.round(S.zoom * 100) + " %" : "";
  $("#pageInfo").textContent = S.doc ? `Seite ${S.cur + 1} von ${S.pages.length}` : "";
  document.title = S.doc ? `${S.name} – dsp PDF-Editor` : "dsp PDF-Editor";
}
const toggle = (sel) => { $(sel).hidden = !$(sel).hidden; };

// ================================================================ Öffnen, Laden, Anzeigen
function openDialog() { $("#file").value = ""; $("#file").click(); }
$("#file").onchange = async (e) => { const f = e.target.files[0]; if (f) openFile(f); };
$("#openBig").onclick = async () => {
  if (window.showOpenFilePicker) {
    try {
      const [h] = await showOpenFilePicker({ types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }] });
      return openFile(await h.getFile(), h);
    } catch (_) { return; }
  }
  openDialog();
};
async function openFile(f, handle = null) {
  if (S.dirty && !confirm("Ungespeicherte Änderungen verwerfen?")) return;
  await load(new Uint8Array(await f.arrayBuffer()), f.name, handle);
}
async function load(bytes, name, handle = null) {
  try {
    msg("Öffne …");
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    if (doc.isEncrypted) {
      alert("Dieses PDF ist verschlüsselt (Passwortschutz). Die Web-Version kann es nur anzeigen, wenn es ohne Passwort geöffnet werden kann.");
    }
    S.doc = doc; S.name = name; S.handle = handle; S.undo = []; S.redo = []; S.dirty = false; S.sel = []; S.cur = 0; S.thumbSel.clear();
    doc.getPages().forEach((_, i) => P.ensureRefs(doc, i));
    const sc = doc.getPageCount() ? P.readScale(doc, 0) : null;
    if (sc) S.scale = { ...S.scale, ...sc };
    $("#empty").hidden = true;
    await refresh(null, true);
    fit("w");
    msg(`${S.pages.length} Seiten geöffnet`);
  } catch (e) {
    console.error(e);
    alert("Die Datei konnte nicht geöffnet werden: " + e.message);
  }
}
async function refresh(changed = null, relayout = false) {
  S.bytes = await S.doc.save({ useObjectStreams: false, updateFieldAppearances: false });
  const old = S.pdf;
  S.pdf = await pdfjsLib.getDocument({ data: S.bytes.slice(), isEvalSupported: false }).promise;
  if (old) old.destroy();
  S.texts.clear();
  let sizeChanged = false;
  if (!relayout && S.pdf.numPages === S.pages.length) {
    for (let i = 0; i < S.pages.length; i++) {
      const p = S.pages[i];
      p.proxy = await S.pdf.getPage(i + 1);
      const vp = p.proxy.getViewport({ scale: 1 });
      if (Math.abs(vp.width - p.w) > 0.5 || Math.abs(vp.height - p.h) > 0.5) sizeChanged = true;
      if (!changed || changed.has(i)) { p.stale = true; p.thumbStale = true; }
    }
  }
  if (relayout || sizeChanged || S.pdf.numPages !== S.pages.length) {
    const top = viewer.scrollTop;
    await layout();
    viewer.scrollTop = top;
  } else {
    S.pages.forEach((p) => { if (p.stale && p.visible) render(p); });
    renderThumbs();
  }
  S.sel = S.sel.filter((s) => s.pi < S.pages.length && S.doc.context.lookup(s.ref));
  drawAll(); buildAnnList(); buildOutline(); buildLayers(); updateUI();
}
async function layout() {
  pagesEl.innerHTML = "";
  S.pages = [];
  io.disconnect();
  for (let i = 0; i < S.pdf.numPages; i++) {
    const proxy = await S.pdf.getPage(i + 1);
    const vp = proxy.getViewport({ scale: 1 });
    const div = document.createElement("div");
    div.className = "page";
    const canvas = document.createElement("canvas");
    const svg = document.createElementNS(NS, "svg");
    div.append(canvas, svg);
    pagesEl.appendChild(div);
    const p = { i, proxy, w: vp.width, h: vp.height, div, canvas, svg, stale: true, thumbStale: true, visible: false };
    S.pages.push(p);
    sizePage(p);
    bindPage(p);
    io.observe(div);
  }
  buildThumbs();
}
function sizePage(p) { p.div.style.width = p.w * S.zoom + "px"; p.div.style.height = p.h * S.zoom + "px"; p.svg.setAttribute("viewBox", `0 0 ${p.w * S.zoom} ${p.h * S.zoom}`); }
const io = new IntersectionObserver((ents) => {
  for (const e of ents) {
    const p = S.pages.find((q) => q.div === e.target);
    if (!p) continue;
    p.visible = e.isIntersecting;
    if (p.visible && (p.stale || p.zoomed !== S.zoom)) render(p);
  }
}, { root: viewer, rootMargin: "400px" });
async function render(p) {
  if (p.task) { p.task.cancel(); p.task = null; }
  const vp = p.proxy.getViewport({ scale: S.zoom * DPR() });
  const c = document.createElement("canvas");
  c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
  p.stale = false; p.zoomed = S.zoom;
  const task = p.proxy.render({ canvasContext: c.getContext("2d"), viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE });
  p.task = task;
  try {
    await task.promise;
    c.className = ""; p.div.replaceChild(c, p.canvas); p.canvas = c;
  } catch (e) { if (e?.name !== "RenderingCancelledException") console.error(e); }
  if (p.task === task) p.task = null;
}
function setZoom(z, anchor) {
  if (!S.doc) return;
  z = Math.max(0.1, Math.min(8, z));
  const fx = (viewer.scrollLeft + viewer.clientWidth / 2) / pagesEl.scrollWidth, fy = (viewer.scrollTop + (anchor ?? viewer.clientHeight / 2)) / pagesEl.scrollHeight;
  S.zoom = z;
  S.pages.forEach((p) => { sizePage(p); p.stale = true; if (p.visible) render(p); });
  viewer.scrollLeft = fx * pagesEl.scrollWidth - viewer.clientWidth / 2;
  viewer.scrollTop = fy * pagesEl.scrollHeight - (anchor ?? viewer.clientHeight / 2);
  drawAll(); updateUI();
}
function fit(mode) {
  const p = S.pages[S.cur] || S.pages[0];
  if (!p) return;
  const zw = (viewer.clientWidth - 50) / p.w, zh = (viewer.clientHeight - 40) / p.h;
  setZoom(mode === "w" ? zw : Math.min(zw, zh));
  scrollToPage(S.cur);
}
function scrollToPage(i, y = null) {
  const p = S.pages[i];
  if (!p) return;
  viewer.scrollTop = p.div.offsetTop - 12 + (y ?? 0);
}
viewer.addEventListener("scroll", () => {
  const mid = viewer.scrollTop + viewer.clientHeight / 3;
  let cur = 0;
  for (const p of S.pages) if (p.div.offsetTop <= mid) cur = p.i;
  if (cur !== S.cur) { S.cur = cur; markThumb(); updateUI(); }
});
viewer.addEventListener("wheel", (e) => {
  if (!e.ctrlKey || !S.doc) return;
  e.preventDefault();
  setZoom(S.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientY - viewer.getBoundingClientRect().top);
}, { passive: false });

// Ziehen & Ablegen
viewer.addEventListener("dragover", (e) => { if ([...e.dataTransfer.types].includes("Files")) { e.preventDefault(); viewer.classList.add("drag"); } });
viewer.addEventListener("dragleave", () => viewer.classList.remove("drag"));
viewer.addEventListener("drop", (e) => {
  viewer.classList.remove("drag");
  const f = [...e.dataTransfer.files].find((x) => /\.pdf$/i.test(x.name) || x.type === "application/pdf");
  if (!f) return;
  e.preventDefault();
  openFile(f);
});
if ("launchQueue" in window) {
  launchQueue.setConsumer(async (lp) => { if (lp.files?.length) { const h = lp.files[0]; openFile(await h.getFile(), h); } });
}

// ================================================================ Seitenleiste
function buildThumbs() {
  const box = $("#thumbs");
  box.innerHTML = "";
  for (const p of S.pages) {
    const d = document.createElement("div");
    d.className = "thumb"; d.draggable = true;
    const c = document.createElement("canvas");
    const k = Math.min(120 / p.w, 160 / p.h);
    c.width = Math.max(1, p.w * k); c.height = Math.max(1, p.h * k);
    d.append(c, Object.assign(document.createElement("span"), { textContent: p.i + 1 }));
    d.onclick = (e) => {
      if (e.ctrlKey || e.metaKey) { S.thumbSel.has(p.i) ? S.thumbSel.delete(p.i) : S.thumbSel.add(p.i); }
      else if (e.shiftKey) { const a = Math.min(S.cur, p.i), b = Math.max(S.cur, p.i); for (let i = a; i <= b; i++) S.thumbSel.add(i); }
      else { S.thumbSel.clear(); scrollToPage(p.i); S.cur = p.i; }
      markThumb(); updateUI();
    };
    d.ondragstart = (e) => { e.dataTransfer.setData("text/x-page", p.i); };
    d.ondragover = (e) => { if ([...e.dataTransfer.types].includes("text/x-page")) { e.preventDefault(); d.classList.add("drop"); } };
    d.ondragleave = () => d.classList.remove("drop");
    d.ondrop = (e) => {
      d.classList.remove("drop");
      const from = +e.dataTransfer.getData("text/x-page");
      if (Number.isNaN(from) || from === p.i) return;
      e.preventDefault();
      edit(() => P.movePage(S.doc, from, p.i), null, true).then(() => msg(`Seite ${from + 1} verschoben`));
    };
    p.thumb = c; p.thumbDiv = d;
    box.appendChild(d);
  }
  markThumb();
  renderThumbs();
}
let thumbBusy = false;
async function renderThumbs() {
  if (thumbBusy) return;
  thumbBusy = true;
  try {
    for (const p of S.pages) {
      if (!p.thumbStale || !p.thumb) continue;
      p.thumbStale = false;
      const vp = p.proxy.getViewport({ scale: p.thumb.width / p.w });
      const ctx = p.thumb.getContext("2d");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, p.thumb.width, p.thumb.height);
      try { await p.proxy.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE }).promise; } catch (_) { /* neu geladen */ }
    }
  } finally { thumbBusy = false; }
  if (S.pages.some((p) => p.thumbStale)) renderThumbs();
}
function markThumb() {
  for (const p of S.pages) { p.thumbDiv?.classList.toggle("cur", p.i === S.cur); p.thumbDiv?.classList.toggle("sel", S.thumbSel.has(p.i)); }
}
$$(".ltabs button").forEach((b) => (b.onclick = () => {
  $$(".ltabs button").forEach((x) => x.classList.toggle("on", x === b));
  $$(".lpane").forEach((x) => (x.hidden = x.id !== b.dataset.l));
}));
async function buildOutline() {
  const box = $("#outline");
  box.innerHTML = "";
  const ol = S.pdf ? await S.pdf.getOutline() : null;
  if (!ol || !ol.length) { box.innerHTML = '<p class="mute">Keine Lesezeichen</p>'; return; }
  const add = (items, depth) => {
    for (const it of items) {
      const d = document.createElement("div");
      d.className = "oitem"; d.style.paddingLeft = 6 + depth * 14 + "px"; d.textContent = it.title;
      d.onclick = async () => {
        try {
          const dest = typeof it.dest === "string" ? await S.pdf.getDestination(it.dest) : it.dest;
          if (!dest) return;
          const idx = typeof dest[0] === "object" ? await S.pdf.getPageIndex(dest[0]) : dest[0];
          scrollToPage(idx);
        } catch (_) { /* ohne Ziel */ }
      };
      box.appendChild(d);
      if (it.items?.length) add(it.items, depth + 1);
    }
  };
  add(ol, 0);
}
function buildLayers() {
  const box = $("#layers");
  const ls = S.doc ? P.layers(S.doc) : [];
  if (!ls.length) { box.innerHTML = '<p class="mute">Dieses PDF hat keine Layer.</p>'; return; }
  box.innerHTML = "";
  for (const l of ls) {
    const d = document.createElement("label");
    d.className = "layer";
    d.innerHTML = `<input type="checkbox" ${l.on ? "checked" : ""}> ${esc(l.name)}`;
    d.querySelector("input").onchange = (e) => edit(() => P.setLayer(S.doc, l.ref, e.target.checked));
    box.appendChild(d);
  }
}

// ================================================================ Bearbeiten, Rückgängig
let busy = false;
async function edit(fn, changed = null, relayout = false) {
  if (!S.doc || busy) return;
  busy = true;
  const before = S.bytes;
  try {
    const r = await fn();
    S.undo.push(before); if (S.undo.length > 60) S.undo.shift();
    S.redo = []; S.dirty = true;
    await refresh(changed, relayout);
    return r;
  } catch (e) {
    console.error(e);
    alert(e.message || String(e));
    S.doc = await PDFDocument.load(before, { ignoreEncryption: true, updateMetadata: false });
    await refresh(null, true);
  } finally { busy = false; }
}
async function restore(bytes) {
  S.doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  S.sel = []; S.dirty = true;
  const sc = P.readScale(S.doc, 0); if (sc) S.scale = { ...S.scale, ...sc };
  await refresh(null);
}
async function undo() { if (!S.undo.length || busy) return; S.redo.push(S.bytes); await restore(S.undo.pop()); msg("Rückgängig"); }
async function redo() { if (!S.redo.length || busy) return; S.undo.push(S.bytes); await restore(S.redo.pop()); msg("Wiederholt"); }

// ================================================================ Koordinaten
const vpOf = (p) => p.proxy.getViewport({ scale: S.zoom });
function evPt(p, e) { const r = p.svg.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; }
const toPdf = (p, q) => vpOf(p).convertToPdfPoint(q[0], q[1]);
const toVp = (p, q) => vpOf(p).convertToViewportPoint(q[0], q[1]);
function rectVp(p, r) {
  const a = toVp(p, [r[0], r[1]]), b = toVp(p, [r[2], r[3]]);
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
}
function snap(a, b, e) {
  if (!e.shiftKey) return b;
  const ang = Math.round(Math.atan2(b[1] - a[1], b[0] - a[0]) / (Math.PI / 12)) * (Math.PI / 12), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  return [a[0] + Math.cos(ang) * len, a[1] + Math.sin(ang) * len];
}
function el(tag, attrs, parent) { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); parent?.appendChild(e); return e; }

// ================================================================ Auswahl und Overlay
const dictOf = (ref) => S.doc.context.lookup(ref);
function hitTest(p, q) {
  const pt = toPdf(p, q), tol = 4 / S.zoom;
  const list = P.annots(S.doc, p.i);
  for (let k = list.length - 1; k >= 0; k--) {
    const a = list[k];
    if (!a.ref) continue;
    const r = P.rectOf(S.doc, a.d);
    if (pt[0] >= r[0] - tol && pt[0] <= r[2] + tol && pt[1] >= r[1] - tol && pt[1] <= r[3] + tol) return a.ref;
  }
  return null;
}
const isSel = (ref) => S.sel.some((s) => P.refKey(s.ref) === P.refKey(ref));
function select(list, add = false) {
  if (!add) S.sel = [];
  for (const s of list) {
    for (const ref of P.groupOf(S.doc, s.pi, s.ref)) if (!isSel(ref)) S.sel.push({ pi: s.pi, ref });
  }
  if (S.sel.length === 1) {
    const st = P.styleOf(S.doc, dictOf(S.sel[0].ref));
    Object.assign(S.style, { color: rgb2hex(st.color), width: +st.width.toFixed(2), opacity: st.opacity });
    if (P.isClosed(dictOf(S.sel[0].ref))) Object.assign(S.style, { fill: st.fill ? rgb2hex(st.fill) : null, fillOpacity: st.fillOpacity });
  }
  if (S.sel.length) msg(`${S.sel.length} Anmerkung${S.sel.length > 1 ? "en" : ""} ausgewählt`);
  drawAll(); buildAnnList(); updateUI();
}
function drawAll() { S.pages.forEach(draw); }
function draw(p) {
  const svg = p.svg;
  [...svg.querySelectorAll(".ov")].forEach((n) => n.remove());
  const g = el("g", { class: "ov" }, svg);
  for (const h of S.hits) {
    if (h.pi !== p.i) continue;
    const r = rectVp(p, h.rect);
    el("rect", { x: r[0] - 1, y: r[1] - 1, width: r[2] - r[0] + 2, height: r[3] - r[1] + 2, fill: S.hits[S.hit] === h ? "rgba(228,0,43,.35)" : "rgba(255,200,0,.4)" }, g);
  }
  const mine = S.sel.filter((s) => s.pi === p.i);
  if (!mine.length) return;
  let all = null;
  for (const s of mine) {
    const d = dictOf(s.ref);
    if (!d) continue;
    const r = rectVp(p, P.rectOf(S.doc, d));
    el("rect", { x: r[0] - 2, y: r[1] - 2, width: r[2] - r[0] + 4, height: r[3] - r[1] + 4, fill: "rgba(228,0,43,.06)", stroke: "#e4002b", "stroke-width": 1.2, "stroke-dasharray": "4 3" }, g);
    all = all ? [Math.min(all[0], r[0]), Math.min(all[1], r[1]), Math.max(all[2], r[2]), Math.max(all[3], r[3])] : r;
  }
  if (mine.length > 1 && all) el("rect", { x: all[0] - 6, y: all[1] - 6, width: all[2] - all[0] + 12, height: all[3] - all[1] + 12, fill: "none", stroke: "#111", "stroke-width": 1, "stroke-dasharray": "2 3" }, g);
}
function buildAnnList() {
  const box = $("#annlist");
  box.innerHTML = "";
  if (!S.doc) return;
  let n = 0;
  S.pages.forEach((p) => {
    const list = P.annots(S.doc, p.i).filter((a) => a.ref);
    if (!list.length) return;
    const roots = new Map();
    for (const a of list) {
      const root = P.refKey(P.groupRoot(S.doc, a.ref));
      if (!roots.has(root)) roots.set(root, []);
      roots.get(root).push(a);
    }
    for (const members of roots.values()) {
      const grouped = members.length > 1;
      if (grouped) box.insertAdjacentHTML("beforeend", `<div class="ghead">Gruppe (${members.length}) · Seite ${p.i + 1}</div>`);
      members.forEach((a) => {
        n++;
        const st = P.styleOf(S.doc, a.d);
        const d = document.createElement("div");
        d.className = "ann" + (isSel(a.ref) ? " sel" : "") + (grouped ? " member" : "");
        const txt = P.contents(S.doc, a.d), who = P.author(S.doc, a.d);
        d.innerHTML = `<span class="c" style="background:${rgb2hex(st.color)}"></span><span class="t">${esc(P.label(a.d))}</span><span class="p">S. ${p.i + 1}</span>` +
          (txt || who ? `<span class="s">${esc(who ? who + (txt ? ": " : "") : "")}${esc(txt)}</span>` : "");
        d.onclick = (e) => {
          select([{ pi: p.i, ref: a.ref }], e.ctrlKey || e.metaKey);
          const r = rectVp(p, P.rectOf(S.doc, a.d));
          if (r[1] + p.div.offsetTop < viewer.scrollTop || r[3] + p.div.offsetTop > viewer.scrollTop + viewer.clientHeight) scrollToPage(p.i, r[1] - 80);
        };
        d.ondblclick = () => editText(p.i, a.ref);
        box.appendChild(d);
      });
    }
  });
  $("#annCount").textContent = n ? `(${n})` : "";
}

// ================================================================ Werkzeuge
function setTool(t) {
  S.tool = t;
  cancelTemp();
  const tips = { select: "Anmerkung anklicken oder Rahmen ziehen. Shift/Ctrl ergänzt die Auswahl.", hand: "Ansicht mit gedrückter Maus verschieben.",
    polygon: "Ecken anklicken. Doppelklick, Enter oder Klick auf den ersten Punkt schliesst.", area: "Punkte anklicken. Doppelklick, Enter oder Klick auf den ersten Punkt schliesst.",
    perimeter: "Punkte anklicken. Doppelklick oder Enter beendet.", calibrate: "Linie über eine bekannte Länge ziehen.",
    stamp: `Stempel «${S.stamp}»: auf die Seite klicken.`, sign: "Rahmen für den Signaturstempel aufziehen.", textselect: "Rahmen über Text ziehen, der Text wird kopiert." };
  msg(tips[t] || "Auf der Seite zeichnen. Esc bricht ab.");
  S.pages.forEach((p) => (p.svg.style.cursor = t === "hand" ? "grab" : t === "select" ? "default" : "crosshair"));
  updateUI();
}
function stampMenu(b) {
  const r = b.getBoundingClientRect();
  menu(r.left, r.bottom + 4, [...Object.keys(P.STAMPS).map((l) => ({ label: l, run: () => { S.stamp = l; setTool("stamp"); } })), "-",
    { label: "Eigener Text …", run: async () => { const t = await ask("Stempel", "Text des Stempels"); if (t) { S.stamp = t.toUpperCase(); setTool("stamp"); } } }]);
}
let cur = null; // laufende Aktion
function cancelTemp() { if (cur?.g) cur.g.remove(); cur = null; }
function styleRGB() {
  return { color: hex2rgb(S.style.color), width: S.style.width, opacity: S.style.opacity, fill: S.style.fill ? hex2rgb(S.style.fill) : null, fillOpacity: S.style.fillOpacity };
}
function needAuthor() {
  if (S.author) return Promise.resolve(S.author);
  return ask("Name", "Dein Name für Kommentare und Stempel (wird gespeichert)").then((v) => {
    if (v) { S.author = v.trim(); localStorage.setItem("dsp-author", S.author); }
    return S.author || "";
  });
}
const RECT_TOOLS = new Set(["rect", "ellipse", "cloud", "sign", "highlight", "underline", "strikeout", "squiggly", "textselect"]);
const LINE_TOOLS = new Set(["line", "arrow", "distance", "calibrate"]);
const POLY_TOOLS = new Set(["polygon", "area", "perimeter"]);
const CLICK_TOOLS = new Set(["textbox", "note", "stamp", "addtext"]);

function bindPage(p) {
  const svg = p.svg;
  svg.addEventListener("pointerdown", (e) => down(p, e));
  svg.addEventListener("pointermove", (e) => moveEv(p, e));
  svg.addEventListener("pointerup", (e) => up(p, e));
  svg.addEventListener("dblclick", (e) => dbl(p, e));
  svg.addEventListener("contextmenu", (e) => ctxMenu(p, e));
}
function down(p, e) {
  if (e.button !== 0) return;
  viewer.focus({ preventScroll: true });
  const q = evPt(p, e);
  S.cur = p.i;
  const t = S.tool;
  if (t === "hand" || e.button === 1) { cur = { kind: "pan", x: e.clientX, y: e.clientY, sl: viewer.scrollLeft, st: viewer.scrollTop }; p.svg.setPointerCapture(e.pointerId); return; }
  if (t === "select") {
    const ref = hitTest(p, q);
    if (ref) {
      if (!isSel(ref)) select([{ pi: p.i, ref }], e.shiftKey || e.ctrlKey);
      cur = { kind: "move", p, start: q, last: q };
    } else {
      if (!e.shiftKey && !e.ctrlKey && S.sel.length) select([]);
      cur = { kind: "band", p, start: q, add: e.shiftKey || e.ctrlKey, g: el("rect", { fill: "rgba(31,79,191,.08)", stroke: "#1f4fbf", "stroke-dasharray": "3 3" }, p.svg) };
    }
    p.svg.setPointerCapture(e.pointerId);
    return;
  }
  const stroke = S.style.color;
  if (RECT_TOOLS.has(t)) {
    cur = { kind: "rect", p, start: q, g: el("rect", { fill: t === "sign" ? "rgba(228,0,43,.05)" : "none", stroke: ["highlight", "textselect"].includes(t) ? "#1f4fbf" : stroke, "stroke-width": 1.5, "stroke-dasharray": "5 3" }, p.svg) };
    p.svg.setPointerCapture(e.pointerId);
  } else if (LINE_TOOLS.has(t)) {
    cur = { kind: "line", p, start: q, end: q, g: el("line", { stroke: t === "calibrate" ? "#1f4fbf" : stroke, "stroke-width": 1.5, "stroke-dasharray": "5 3" }, p.svg) };
    p.svg.setPointerCapture(e.pointerId);
  } else if (t === "ink") {
    cur = { kind: "ink", p, pts: [q], g: el("polyline", { fill: "none", stroke, "stroke-width": S.style.width * S.zoom, "stroke-linecap": "round", "stroke-linejoin": "round" }, p.svg) };
    p.svg.setPointerCapture(e.pointerId);
  } else if (POLY_TOOLS.has(t)) {
    if (cur?.kind === "poly" && cur.p === p) {
      const first = cur.pts[0];
      if (t !== "perimeter" && cur.pts.length >= 3 && Math.hypot(q[0] - first[0], q[1] - first[1]) < 8) { finishPoly(); return; }
      cur.pts.push(snap(cur.pts.at(-1), q, e));
    } else {
      cancelTemp();
      const fill = t === "polygon" ? (S.style.fill ? S.style.fill : "none") : t === "area" ? "rgba(228,0,43,.12)" : "none";
      cur = { kind: "poly", p, pts: [q], g: el("polyline", { fill, "fill-opacity": t === "polygon" ? S.style.fillOpacity : 1, stroke, "stroke-width": 1.5 }, p.svg) };
    }
    polyPreview(q);
  } else if (CLICK_TOOLS.has(t)) {
    click(p, t, toPdf(p, q));
  }
}
function moveEv(p, e) {
  if (!cur) return;
  const q = evPt(cur.p || p, e);
  if (cur.kind === "pan") { viewer.scrollLeft = cur.sl - (e.clientX - cur.x); viewer.scrollTop = cur.st - (e.clientY - cur.y); return; }
  if (cur.kind === "move") {
    const dx = q[0] - cur.start[0], dy = q[1] - cur.start[1];
    cur.last = q;
    $$(".ov", cur.p.svg).forEach((g) => g.setAttribute("transform", `translate(${dx} ${dy})`));
    return;
  }
  if (cur.kind === "band" || cur.kind === "rect") {
    const [x0, y0] = cur.start;
    cur.end = q;
    Object.entries({ x: Math.min(x0, q[0]), y: Math.min(y0, q[1]), width: Math.abs(q[0] - x0), height: Math.abs(q[1] - y0) }).forEach(([k, v]) => cur.g.setAttribute(k, v));
    if (S.tool === "ellipse" && cur.kind === "rect") cur.g.setAttribute("rx", Math.abs(q[0] - x0) / 2), cur.g.setAttribute("ry", Math.abs(q[1] - y0) / 2);
    return;
  }
  if (cur.kind === "line") {
    cur.end = snap(cur.start, q, e);
    Object.entries({ x1: cur.start[0], y1: cur.start[1], x2: cur.end[0], y2: cur.end[1] }).forEach(([k, v]) => cur.g.setAttribute(k, v));
    if (S.tool === "distance" || S.tool === "calibrate") {
      const a = toPdf(cur.p, cur.start), b = toPdf(cur.p, cur.end);
      msg(S.tool === "distance" ? `Länge ${P.fmtLen(S.scale, Math.hypot(b[0] - a[0], b[1] - a[1]))}` : `${(Math.hypot(b[0] - a[0], b[1] - a[1]) * P.PT_MM).toFixed(1)} mm auf dem Papier`);
    }
    return;
  }
  if (cur.kind === "ink") { cur.pts.push(q); cur.g.setAttribute("points", cur.pts.map((v) => v.join(",")).join(" ")); return; }
  if (cur.kind === "poly") polyPreview(snap(cur.pts.at(-1), q, e));
}
function polyPreview(q) {
  const pts = [...cur.pts, q];
  const closed = S.tool !== "perimeter";
  cur.g.setAttribute("points", (closed && pts.length > 2 ? [...pts, pts[0]] : pts).map((v) => v.join(",")).join(" "));
  const pdf = pts.map((v) => toPdf(cur.p, v));
  if (S.tool === "area" && pdf.length > 2) msg(`Fläche ${P.fmtArea(S.scale, P.polyArea(pdf))}   Umfang ${P.fmtLen(S.scale, P.polyLen(pdf, true))}   (Doppelklick oder Enter beendet)`);
  else if (S.tool === "perimeter") msg(`Länge ${P.fmtLen(S.scale, P.polyLen(pdf))}   (Doppelklick oder Enter beendet)`);
  else msg(`${pts.length} Ecken   (Doppelklick, Enter oder Klick auf den ersten Punkt schliesst)`);
}
async function up(p, e) {
  if (!cur || cur.kind === "poly") return;
  const c = cur;
  const q = evPt(c.p || p, e);
  if (c.kind === "pan") { cur = null; return; }
  if (c.kind === "move") {
    cur = null;
    const a = toPdf(c.p, c.start), b = toPdf(c.p, c.last), dx = b[0] - a[0], dy = b[1] - a[1];
    if (Math.hypot(dx, dy) < 0.5) { draw(c.p); return; }
    const pages = new Set(S.sel.map((s) => s.pi));
    await edit(() => { for (const s of S.sel) P.move(S.doc, dictOf(s.ref), dx, dy); }, pages);
    return;
  }
  cancelTemp();
  if (c.kind === "band") {
    const a = toPdf(c.p, c.start), b = toPdf(c.p, q);
    const r = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    if (r[2] - r[0] < 1 && r[3] - r[1] < 1) return;
    const hits = P.annots(S.doc, c.p.i).filter((x) => x.ref).filter((x) => { const k = P.rectOf(S.doc, x.d); return k[0] < r[2] && k[2] > r[0] && k[1] < r[3] && k[3] > r[1]; });
    select(hits.map((x) => ({ pi: c.p.i, ref: x.ref })), c.add);
    return;
  }
  const t = S.tool, pi = c.p.i, who = () => needAuthor();
  if (c.kind === "rect") {
    const a = toPdf(c.p, c.start), b = toPdf(c.p, q);
    const r = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
    if (r[2] - r[0] < 3 || r[3] - r[1] < 3) return;
    if (["highlight", "underline", "strikeout", "squiggly", "textselect"].includes(t)) return textTool(c.p, t, r);
    if (t === "sign") return signAt(pi, r);
    const name = await who();
    const ref = await edit(() => P.addShape(S.doc, pi, t, r, styleRGB(), name), new Set([pi]));
    if (ref) select([{ pi, ref }]);
    return;
  }
  if (c.kind === "line") {
    const a = toPdf(c.p, c.start), b = toPdf(c.p, c.end || q);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 2) return;
    if (t === "calibrate") return calibrateDialog(len);
    const name = await who();
    if (t === "distance") return edit(() => P.addDistance(S.doc, pi, a, b, S.scale, hex2rgb(S.style.color), name), new Set([pi]));
    const ref = await edit(() => P.addShape(S.doc, pi, t, [a, b], styleRGB(), name), new Set([pi]));
    if (ref) select([{ pi, ref }]);
    return;
  }
  if (c.kind === "ink") {
    if (c.pts.length < 2) return;
    const name = await who();
    await edit(() => P.addShape(S.doc, pi, "ink", c.pts.map((v) => toPdf(c.p, v)), styleRGB(), name), new Set([pi]));
  }
}
async function finishPoly() {
  const c = cur;
  if (!c || c.kind !== "poly") return;
  cancelTemp();
  const pts = [];
  for (const v of c.pts) if (!pts.length || Math.hypot(v[0] - pts.at(-1)[0], v[1] - pts.at(-1)[1]) > 2) pts.push(v);
  const t = S.tool, need = t === "perimeter" ? 2 : 3;
  if (pts.length < need) { msg("Zu wenige Punkte"); return; }
  const pdf = pts.map((v) => toPdf(c.p, v)), pi = c.p.i, name = await needAuthor();
  if (t === "polygon") {
    const ref = await edit(() => P.addShape(S.doc, pi, "polygon", pdf, styleRGB(), name), new Set([pi]));
    if (ref) select([{ pi, ref }]);
  } else await edit(() => P.addPolyMeasure(S.doc, pi, pdf, S.scale, t === "area", hex2rgb(S.style.color), name), new Set([pi]));
}
function dbl(p, e) {
  if (cur?.kind === "poly") { finishPoly(); return; }
  if (S.tool !== "select") return;
  const ref = hitTest(p, evPt(p, e));
  if (ref) editText(p.i, ref);
}
async function click(p, t, pt) {
  const pi = p.i;
  if (t === "textbox") {
    const txt = await ask("Textfeld", "Text", "", true);
    if (!txt) return;
    const name = await needAuthor();
    const ref = await edit(() => P.addTextbox(S.doc, pi, pt[0], pt[1], txt, hex2rgb(S.style.color), 10, name), new Set([pi]));
    if (ref) select([{ pi, ref }]);
  } else if (t === "note") {
    const txt = await ask("Notiz", "Kommentar", "", true);
    if (txt == null) return;
    const name = await needAuthor();
    await edit(() => P.addNote(S.doc, pi, pt[0], pt[1], txt, name), new Set([pi]));
  } else if (t === "stamp") {
    const name = await needAuthor();
    await edit(() => P.addTextStamp(S.doc, pi, pt[0], pt[1], S.stamp, name), new Set([pi]));
  } else if (t === "addtext") {
    const r = await dialog("Text hinzufügen", `<div class="form">
      <label>Text</label><textarea id="tx" rows="4" style="width:100%"></textarea>
      <label>Schrift</label><select id="tf"><option value="Helvetica">Helvetica</option><option value="HelveticaBold">Helvetica fett</option><option value="TimesRoman">Times</option><option value="Courier">Courier</option></select>
      <label>Grösse</label><span><input id="ts" type="number" value="10" min="4" max="200" style="width:70px"> pt</span>
      <label>Farbe</label><input id="tc" type="color" value="#111111"></div>
      <p class="mute">Der Text wird fest in die Seite geschrieben.</p>`,
    (b) => ({ t: $("#tx", b).value, f: $("#tf", b).value, s: +$("#ts", b).value, c: $("#tc", b).value }));
    if (!r || !r.t.trim()) return;
    await edit(() => P.addPageText(S.doc, pi, pt[0], pt[1], r.t, r.s, hex2rgb(r.c), r.f), new Set([pi]));
  }
}
async function editText(pi, ref) {
  const d = dictOf(ref);
  if (P.isMeasure(d)) { msg("Messungen zeigen ihren Wert selbst an."); return; }
  const t = await ask(P.label(d), "Text", P.contents(S.doc, d), true);
  if (t == null) return;
  await edit(() => P.setText(S.doc, d, t), new Set([pi]));
}
function ctxMenu(p, e) {
  e.preventDefault();
  if (!S.doc) return;
  const ref = hitTest(p, evPt(p, e));
  if (ref && !isSel(ref)) select([{ pi: p.i, ref }]);
  if (!S.sel.length) return;
  menu(e.clientX, e.clientY, [
    { label: "Text bearbeiten …", run: () => editText(S.sel[0].pi, S.sel[0].ref) },
    { label: "Gruppieren", run: doGroup }, { label: "Gruppierung aufheben", run: doUngroup }, "-",
    { label: "Glätten (einbrennen)", run: flattenSel }, "-", { label: "Löschen", run: deleteSel },
  ]);
}

// Textwerkzeuge (Markieren, Kopieren)
async function textItems(p) {
  if (S.texts.has(p.i)) return S.texts.get(p.i);
  const tc = await p.proxy.getTextContent();
  const items = tc.items.filter((it) => it.str && it.str.trim()).map((it) => {
    const [a, b, , d, x, y] = it.transform;
    const h = Math.hypot(b, d) || it.height || 10;
    const horiz = Math.abs(b) < 1e-3;
    return { str: it.str, eol: it.hasEOL, x, y: y - h * 0.22, w: it.width, h: h * 1.15, horiz, a };
  });
  S.texts.set(p.i, items);
  return items;
}
async function textTool(p, t, r) {
  const items = (await textItems(p)).filter((it) => it.horiz && it.x < r[2] && it.x + it.w > r[0] && it.y < r[3] && it.y + it.h > r[1]);
  if (!items.length) { msg("Kein Text im Rahmen gefunden (Scans enthalten oft keinen Text)."); return; }
  const rects = [], words = [];
  for (const it of items) {
    const n = it.str.length, cw = it.w / Math.max(1, n);
    const a = Math.max(0, Math.floor((r[0] - it.x) / cw)), b = Math.min(n, Math.ceil((r[2] - it.x) / cw));
    if (b <= a) continue;
    rects.push([it.x + a * cw, it.y, it.x + b * cw, it.y + it.h]);
    words.push(it.str.slice(a, b) + (it.eol ? "\n" : " "));
  }
  const txt = words.join("").replace(/ +\n/g, "\n").trim();
  if (t === "textselect") {
    try { await navigator.clipboard.writeText(txt); msg(`${txt.length} Zeichen kopiert`); } catch (_) { await ask("Text", "Markierter Text (Ctrl+C zum Kopieren)", txt, true); }
    return;
  }
  const kind = { highlight: "Highlight", underline: "Underline", strikeout: "StrikeOut", squiggly: "Squiggly" }[t];
  const color = kind === "Highlight" && S.style.color === "#e4002b" ? [1, 0.85, 0] : hex2rgb(S.style.color);
  const name = await needAuthor();
  await edit(() => P.addMarkup(S.doc, p.i, kind, rects, txt, color, S.style.opacity, name), new Set([p.i]));
}

// ================================================================ Stil, Gruppen, Glätten, Löschen
async function applyStyle(change) {
  if (!S.sel.length) return;
  const st = {};
  if ("color" in change) st.color = hex2rgb(change.color);
  if ("width" in change) st.width = change.width;
  if ("opacity" in change) st.opacity = change.opacity;
  if ("fill" in change) st.fill = change.fill ? hex2rgb(change.fill) : null;
  if ("fillOpacity" in change) st.fillOpacity = change.fillOpacity;
  let failed = 0;
  await edit(() => { for (const s of S.sel) if (!P.setStyle(S.doc, dictOf(s.ref), st)) failed++; }, new Set(S.sel.map((s) => s.pi)));
  if (failed) msg(`${failed} Anmerkung(en) können hier nicht umgefärbt werden (z. B. Messungen, Stempel)`);
}
function selByPage() { const m = new Map(); for (const s of S.sel) { if (!m.has(s.pi)) m.set(s.pi, []); m.get(s.pi).push(s.ref); } return m; }
async function doGroup() {
  const m = selByPage();
  if (m.size > 1) { alert("Gruppieren geht nur mit Anmerkungen auf derselben Seite."); return; }
  const [[pi, refs]] = [...m];
  if (refs.length < 2) return;
  await edit(() => P.group(S.doc, pi, refs), new Set());
  msg(`${refs.length} Anmerkungen gruppiert`);
}
async function doUngroup() { await edit(() => { for (const [pi, refs] of selByPage()) P.ungroup(S.doc, pi, refs); }, new Set()); msg("Gruppierung aufgehoben"); }
async function deleteSel() {
  if (!S.sel.length) return;
  const m = selByPage(), n = S.sel.length;
  S.sel = [];
  await edit(() => { for (const [pi, refs] of m) P.remove(S.doc, pi, refs); }, new Set(m.keys()));
  msg(`${n} gelöscht`);
}
async function flattenSel() {
  const m = selByPage();
  S.sel = [];
  let n = 0;
  await edit(() => { for (const [pi, refs] of m) n += P.flatten(S.doc, pi, new Set(refs.map(P.refKey))); }, new Set(m.keys()));
  msg(`${n} Anmerkung(en) geglättet – «Glättung aufheben» macht sie wieder bearbeitbar`);
}
async function flattenAll() {
  S.sel = [];
  let n = 0;
  await edit(() => { S.pages.forEach((p) => (n += P.flatten(S.doc, p.i))); });
  msg(`${n} Anmerkung(en) geglättet`);
}
async function unflattenAll() {
  let n = 0;
  await edit(() => { S.pages.forEach((p) => { if (P.isFlattened(S.doc, p.i)) n += P.unflatten(S.doc, p.i); }); });
  msg(n ? `${n} Anmerkung(en) wieder bearbeitbar` : "Keine geglätteten Anmerkungen gefunden");
}

// ================================================================ Messen
async function setScale(sc) {
  S.scale = { ...S.scale, ...sc };
  localStorage.setItem("dsp-scale", JSON.stringify(S.scale));
  showScale();
  if (S.doc) await edit(() => P.writeScale(S.doc, S.scale), new Set());
  msg(`Massstab ${P.fmtScale(S.scale.ratio)}, Einheit ${S.scale.unit}`);
}
async function calibrateDialog(lenPt) {
  const r = await dialog("Massstab kalibrieren", `<p>Gezeichnete Linie: ${(lenPt * P.PT_MM).toFixed(2)} mm auf dem Papier.</p>
    <div class="form"><label>Tatsächliche Länge</label><span><input id="cl" type="number" step="any" style="width:110px">
    <select id="cu">${Object.keys(P.UNITS).map((u) => `<option ${u === S.scale.unit ? "selected" : ""}>${u}</option>`).join("")}</select></span></div>`,
  (b) => { const v = parseFloat($("#cl", b).value); if (!(v > 0)) return false; return { v, u: $("#cu", b).value }; });
  if (!r) return;
  const ratio = P.calibrate(lenPt, r.v, r.u);
  await setScale({ ratio, unit: r.u });
  msg(`Massstab kalibriert: ${P.fmtScale(ratio)}`);
  setTool("distance");
}

// ================================================================ Suche
function showSearch() { $("#searchbar").hidden = false; $("#q").focus(); $("#q").select(); }
$("#qClose").onclick = () => { $("#searchbar").hidden = true; S.hits = []; S.hit = -1; drawAll(); };
$("#q").onkeydown = (e) => { if (e.key === "Enter") (e.shiftKey ? step(-1) : runSearch()); if (e.key === "Escape") $("#qClose").click(); };
$("#qNext").onclick = () => step(1);
$("#qPrev").onclick = () => step(-1);
let lastQ = "";
async function runSearch() {
  const q = $("#q").value.trim().toLowerCase();
  if (!q) return;
  if (q === lastQ && S.hits.length) return step(1);
  lastQ = q; S.hits = []; S.hit = -1;
  for (const p of S.pages) {
    for (const it of await textItems(p)) {
      const s = it.str.toLowerCase();
      let k = s.indexOf(q);
      while (k >= 0) {
        const cw = it.w / Math.max(1, it.str.length);
        S.hits.push({ pi: p.i, rect: [it.x + k * cw, it.y, it.x + (k + q.length) * cw, it.y + it.h] });
        k = s.indexOf(q, k + q.length);
      }
    }
  }
  $("#qInfo").textContent = S.hits.length ? `${S.hits.length} Treffer` : "Nicht gefunden";
  step(1);
}
function step(d) {
  if (!S.hits.length) { drawAll(); return; }
  S.hit = (S.hit + d + S.hits.length) % S.hits.length;
  const h = S.hits[S.hit], p = S.pages[h.pi], r = rectVp(p, h.rect);
  scrollToPage(h.pi, r[1] - viewer.clientHeight / 3);
  viewer.scrollLeft = p.div.offsetLeft + r[0] - viewer.clientWidth / 2;
  $("#qInfo").textContent = `${S.hit + 1} von ${S.hits.length}`;
  drawAll();
}

// ================================================================ Speichern, Drucken
const base = () => S.name.replace(/\.pdf$/i, "");
async function save(as) {
  if (!S.doc) return;
  const bytes = await S.doc.save({ useObjectStreams: false });
  try {
    if (window.showSaveFilePicker) {
      let h = as ? null : S.handle;
      if (!h) h = await showSaveFilePicker({ suggestedName: S.name, types: [{ description: "PDF", accept: { "application/pdf": [".pdf"] } }] });
      else if ((await h.requestPermission?.({ mode: "readwrite" })) === "denied") throw new Error("Keine Schreibberechtigung");
      const w = await h.createWritable();
      await w.write(bytes); await w.close();
      S.handle = h; S.name = h.name;
    } else download(bytes, S.name);
    S.dirty = false; updateUI();
    msg(`Gespeichert: ${S.name}`);
  } catch (e) {
    if (e.name === "AbortError") return;
    console.error(e);
    download(bytes, S.name);
    S.dirty = false; updateUI();
    msg("Als Download gespeichert");
  }
}
function printDoc() {
  const url = URL.createObjectURL(new Blob([S.bytes], { type: "application/pdf" }));
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;width:0;height:0;border:0";
  f.src = url;
  f.onload = () => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch (_) { window.open(url); } };
  document.body.appendChild(f);
  setTimeout(() => { f.remove(); URL.revokeObjectURL(url); }, 120000);
}

// ================================================================ Seiten
const targetPages = () => (S.thumbSel.size ? [...S.thumbSel].sort((a, b) => a - b) : [S.cur]);
async function insertFromPdf() {
  const f = await pickFile();
  if (!f) return;
  const bytes = new Uint8Array(await f.arrayBuffer());
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const n = src.getPageCount();
  const r = await dialog("Seiten einfügen", `<p>${esc(f.name)}: ${n} Seiten</p><div class="form">
    <label>Seiten</label><input id="pr" value="1-${n}" placeholder="z. B. 1-3, 5">
    <label>Einfügen</label><select id="pw"><option value="after">nach Seite ${S.cur + 1}</option><option value="before">vor Seite ${S.cur + 1}</option><option value="end">am Ende</option><option value="start">am Anfang</option></select></div>`,
  (b) => { try { return { idx: P.parseRanges($("#pr", b).value, n), w: $("#pw", b).value }; } catch (e) { alert(e.message); return false; } });
  if (!r) return;
  const at = { after: S.cur + 1, before: S.cur, end: S.pages.length, start: 0 }[r.w];
  const k = await edit(() => P.insertPages(S.doc, bytes, at, r.idx), null, true);
  msg(`${k} Seite(n) eingefügt`);
}
async function insertBlank() {
  const p = S.pages[S.cur];
  await edit(() => { const pg = S.doc.getPage(S.cur); const { width, height } = pg.getSize(); S.doc.insertPage(S.cur + 1, [width, height]); }, null, true);
  msg("Leere Seite eingefügt");
}
async function deletePages() {
  const idx = targetPages();
  if (idx.length >= S.pages.length) { alert("Es muss mindestens eine Seite bleiben."); return; }
  if (!confirm(`${idx.length === 1 ? "Seite " + (idx[0] + 1) : idx.length + " Seiten"} löschen?`)) return;
  S.thumbSel.clear(); S.sel = [];
  await edit(() => P.deletePages(S.doc, idx), null, true);
}
async function rotate(by) { const idx = targetPages(); await edit(() => P.rotatePages(S.doc, idx, by), null, true); }
async function extract() {
  const r = await ask("Seiten extrahieren", "Seiten (z. B. 1-3, 5)", targetPages().map((i) => i + 1).join(", "));
  if (!r) return;
  try {
    const out = await P.extractPages(S.doc, P.parseRanges(r, S.pages.length));
    download(out, `${base()}_Seiten ${r.replace(/[^\d,-]/g, "")}.pdf`);
  } catch (e) { alert(e.message); }
}
async function exportImages() {
  const r = await dialog("Als Bilder exportieren", `<div class="form"><label>Seiten</label><input id="er" value="${targetPages().map((i) => i + 1).join(", ")}">
    <label>Auflösung</label><select id="ed"><option>96</option><option selected>150</option><option>300</option></select></div>`,
  (b) => ({ r: $("#er", b).value, dpi: +$("#ed", b).value }));
  if (!r) return;
  for (const i of P.parseRanges(r.r, S.pages.length)) {
    const c = await renderCanvas(S.pdf, i, r.dpi / 72);
    const blob = await new Promise((res) => c.toBlob(res, "image/png"));
    download(new Uint8Array(await blob.arrayBuffer()), `${base()}_S${i + 1}.png`, "image/png");
  }
}
async function renderCanvas(pdf, i, scale) {
  const pg = await pdf.getPage(i + 1);
  const vp = pg.getViewport({ scale });
  const c = document.createElement("canvas");
  c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  await pg.render({ canvasContext: ctx, viewport: vp, annotationMode: pdfjsLib.AnnotationMode.ENABLE }).promise;
  return c;
}

// ================================================================ Dokument
async function headerFooter() {
  const pos = [["o-l", "Oben links"], ["o-m", "Oben Mitte"], ["o-r", "Oben rechts"], ["u-l", "Unten links"], ["u-m", "Unten Mitte"], ["u-r", "Unten rechts"]];
  const r = await dialog("Kopf-/Fusszeile", `<div class="form">${pos.map(([k, l]) => `<label>${l}</label><input id="h-${k}" style="width:280px" ${k === "u-r" ? 'value="Seite {seite} von {seiten}"' : ""}>`).join("")}
    <label>Grösse</label><span><input id="h-size" type="number" value="9" style="width:60px"> pt</span></div>
    <p class="mute">Platzhalter: {seite} {seiten} {datum} {zeit} {datei}</p>`,
  (b) => ({ texts: Object.fromEntries(pos.map(([k]) => [k, $("#h-" + k, b).value])), size: +$("#h-size", b).value }));
  if (!r) return;
  await edit(() => P.headerFooter(S.doc, { ...r, file: S.name }));
}
async function watermarkDialog() {
  const r = await dialog("Wasserzeichen", `<div class="form"><label>Text</label><input id="w-t" value="ENTWURF">
    <label>Farbe</label><input id="w-c" type="color" value="#e4002b"><label>Deckkraft</label><span><input id="w-o" type="number" value="20" style="width:60px"> %</span>
    <label>Schräg</label><input id="w-d" type="checkbox" checked></div>`,
  (b) => ({ t: $("#w-t", b).value, c: $("#w-c", b).value, o: +$("#w-o", b).value / 100, d: $("#w-d", b).checked }));
  if (!r || !r.t) return;
  await edit(() => P.watermark(S.doc, r.t, { color: hex2rgb(r.c), opacity: r.o, diagonal: r.d }));
}
async function properties() {
  const d = S.doc;
  const r = await dialog("Eigenschaften", `<div class="form"><label>Datei</label><span>${esc(S.name)}</span>
    <label>Seiten</label><span>${d.getPageCount()}</span><label>Grösse</label><span>${(S.bytes.length / 1024).toFixed(0)} KB</span>
    <label>Titel</label><input id="p-t" value="${esc(d.getTitle() || "")}" style="width:300px"><label>Autor</label><input id="p-a" value="${esc(d.getAuthor() || "")}" style="width:300px">
    <label>Betreff</label><input id="p-s" value="${esc(d.getSubject() || "")}" style="width:300px"><label>Erstellt mit</label><span>${esc(d.getProducer() || d.getCreator() || "")}</span></div>`,
  (b) => ({ t: $("#p-t", b).value, a: $("#p-a", b).value, s: $("#p-s", b).value }));
  if (!r) return;
  await edit(() => { d.setTitle(r.t); d.setAuthor(r.a); d.setSubject(r.s); }, new Set());
}

// ================================================================ Vergleichen
async function compareDialog() {
  const r = await dialog("PDF vergleichen", `<p>Erzeugt eine neue PDF: graue Teile sind gleich, <b style="color:#e4002b">rot</b> = nur in der alten Version, <b style="color:#17703a">grün</b> = nur in der neuen. Änderungen sind blau umrahmt.</p>
    <div class="form"><label>Alte Version</label><input type="file" id="c-a" accept=".pdf">
    <label>Neue Version</label><span>${S.doc ? `<label><input type="checkbox" id="c-cur" checked> aktuelles Dokument (${esc(S.name)})</label><br>` : ""}<input type="file" id="c-b" accept=".pdf"></span>
    <label>Genauigkeit</label><select id="c-d"><option value="100">schnell</option><option value="150" selected>normal</option><option value="200">genau</option></select></div>`,
  (b) => {
    const a = $("#c-a", b).files[0], useCur = $("#c-cur", b)?.checked, bf = $("#c-b", b).files[0];
    if (!a || (!useCur && !bf)) { alert("Bitte beide Versionen wählen."); return false; }
    return { a, b: useCur ? null : bf, dpi: +$("#c-d", b).value };
  }, "Vergleichen");
  if (!r) return;
  try {
    msg("Vergleiche …");
    const A = new Uint8Array(await r.a.arrayBuffer());
    const B = r.b ? new Uint8Array(await r.b.arrayBuffer()) : S.bytes.slice();
    const nameB = r.b ? r.b.name : S.name;
    const out = await compare(A, B, r.a.name, nameB, r.dpi);
    if (S.dirty && !confirm("Die Vergleichsdatei wird geöffnet. Ungespeicherte Änderungen am aktuellen Dokument verwerfen?")) { download(out, "Vergleich.pdf"); return; }
    S.dirty = false;
    await load(out, `Vergleich ${r.a.name.replace(/\.pdf$/i, "")} - ${nameB.replace(/\.pdf$/i, "")}.pdf`);
    S.dirty = true; updateUI();
    msg("Vergleich erstellt – mit «Speichern unter» ablegen");
  } catch (e) { console.error(e); alert("Vergleich fehlgeschlagen: " + e.message); }
}
async function pageLines(pdf, i) {
  const tc = await (await pdf.getPage(i + 1)).getTextContent();
  const lines = []; let cur = "";
  for (const it of tc.items) { cur += it.str; if (it.hasEOL) { if (cur.trim()) lines.push(cur.trim()); cur = ""; } }
  if (cur.trim()) lines.push(cur.trim());
  return lines;
}
function diffLines(a, b) {
  if (a.length * b.length > 4e6) return { removed: a.filter((x) => !b.includes(x)), added: b.filter((x) => !a.includes(x)) };
  const m = a.length, n = b.length, L = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const removed = [], added = [];
  let i = 0, j = 0;
  while (i < m && j < n) { if (a[i] === b[j]) { i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) removed.push(a[i++]); else added.push(b[j++]); }
  while (i < m) removed.push(a[i++]);
  while (j < n) added.push(b[j++]);
  return { removed, added };
}
async function compare(bytesA, bytesB, nameA, nameB, dpi) {
  const pa = await pdfjsLib.getDocument({ data: bytesA }).promise, pb = await pdfjsLib.getDocument({ data: bytesB }).promise;
  const out = await PDFDocument.create();
  const font = await out.embedFont(PDFLib.StandardFonts.Helvetica), bold = await out.embedFont(PDFLib.StandardFonts.HelveticaBold);
  const n = Math.max(pa.numPages, pb.numPages), sc = dpi / 72, results = [];
  const pageRefs = [];
  for (let i = 0; i < n; i++) {
    msg(`Vergleiche Seite ${i + 1} von ${n} …`);
    const ca = i < pa.numPages ? await renderCanvas(pa, i, sc) : null, cb = i < pb.numPages ? await renderCanvas(pb, i, sc) : null;
    const W = Math.max(ca?.width || 0, cb?.width || 0), H = Math.max(ca?.height || 0, cb?.height || 0);
    const grab = (c) => { if (!c) return null; const x = document.createElement("canvas"); x.width = W; x.height = H; const g = x.getContext("2d", { willReadFrequently: true }); g.fillStyle = "#fff"; g.fillRect(0, 0, W, H); g.drawImage(c, 0, 0); return g.getImageData(0, 0, W, H).data; };
    const A = grab(ca), B = grab(cb);
    const oc = document.createElement("canvas"); oc.width = W; oc.height = H;
    const og = oc.getContext("2d"), img = og.createImageData(W, H), o = img.data;
    const cell = 12, gw = Math.ceil(W / cell), gh = Math.ceil(H / cell), grid = new Uint16Array(gw * gh);
    let removed = 0, added = 0;
    for (let k = 0, px = 0; k < o.length; k += 4, px++) {
      const la = A ? 0.3 * A[k] + 0.59 * A[k + 1] + 0.11 * A[k + 2] : 255, lb = B ? 0.3 * B[k] + 0.59 * B[k + 1] + 0.11 * B[k + 2] : 255;
      const ia = la < 200, ib = lb < 200;
      let r = 255, g = 255, bl = 255;
      if (ia && ib) { const v = 150 + Math.min(la, lb) * 0.35; r = g = bl = v; }
      else if (ia && Math.abs(la - lb) > 60) { r = 228; g = 0; bl = 43; removed++; grid[Math.floor(px % W / cell) + Math.floor(px / W / cell) * gw]++; }
      else if (ib && Math.abs(la - lb) > 60) { r = 23; g = 140; bl = 58; added++; grid[Math.floor(px % W / cell) + Math.floor(px / W / cell) * gw]++; }
      else if (ia || ib) { const v = 150 + Math.min(la, lb) * 0.35; r = g = bl = v; }
      o[k] = r; o[k + 1] = g; o[k + 2] = bl; o[k + 3] = 255;
    }
    og.putImageData(img, 0, 0);
    // Änderungsbereiche: zusammenhängende Zellen
    const seen = new Uint8Array(gw * gh), regions = [];
    for (let c0 = 0; c0 < gw * gh; c0++) {
      if (grid[c0] < 4 || seen[c0]) continue;
      let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; const st = [c0]; seen[c0] = 1;
      while (st.length) {
        const c = st.pop(), cx = c % gw, cy = Math.floor(c / gw);
        x0 = Math.min(x0, cx); y0 = Math.min(y0, cy); x1 = Math.max(x1, cx); y1 = Math.max(y1, cy);
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
          const nx = cx + dx, ny = cy + dy, nc = nx + ny * gw;
          if (nx >= 0 && ny >= 0 && nx < gw && ny < gh && !seen[nc] && grid[nc] >= 4) { seen[nc] = 1; st.push(nc); }
        }
      }
      regions.push([x0 * cell, y0 * cell, (x1 + 1) * cell, (y1 + 1) * cell]);
    }
    const status = !A ? "neu" : !B ? "entfernt" : regions.length ? "geändert" : "gleich";
    const la = A ? await pageLines(pa, i) : [], lb = B ? await pageLines(pb, i) : [];
    results.push({ i, status, regions: regions.length, text: diffLines(la, lb) });
    const blob = await new Promise((res) => oc.toBlob(res, "image/jpeg", 0.85));
    const jpg = await out.embedJpg(new Uint8Array(await blob.arrayBuffer()));
    const pw = W / sc, ph = H / sc;
    const page = out.addPage([pw, ph]);
    page.drawImage(jpg, { x: 0, y: 0, width: pw, height: ph });
    pageRefs.push(page);
    regions.forEach((r, k) => {
      const rect = [r[0] / sc - 3, ph - r[3] / sc - 3, r[2] / sc + 3, ph - r[1] / sc + 3];
      P.addShape(out, out.getPageCount() - 1, "rect", rect, { color: [0.12, 0.31, 0.75], width: 1.5, opacity: 1, fill: null }, "Vergleich");
      const d = P.annots(out, out.getPageCount() - 1).at(-1).d;
      d.set(P.N("Contents"), PDFLib.PDFHexString.fromText(`Änderung ${k + 1} auf Seite ${i + 1}`));
    });
  }
  // Übersicht als erste Seite
  const sp = out.insertPage(0, [595, 842]);
  let y = 800;
  const line = (t, size = 10, f = font, color = PDFLib.rgb(0.07, 0.07, 0.07), x = 50) => {
    if (y < 50) return false;
    const s = t.replace(/[^\x20-\x7e\xa0-\xff]/g, "?");
    sp.drawText(s.length > 95 ? s.slice(0, 94) + "…".replace("…", "...") : s, { x, y, size, font: f, color }); y -= size * 1.45; return true;
  };
  sp.drawRectangle({ x: 0, y: 836, width: 595, height: 6, color: PDFLib.rgb(0.894, 0, 0.169) });
  line("PDF-Vergleich", 18, bold); y -= 4;
  line(`Alt: ${nameA}`); line(`Neu: ${nameB}`);
  const now = new Date(); line(`Erstellt: ${now.toLocaleDateString("de-CH")} ${now.toLocaleTimeString("de-CH").slice(0, 5)}`); y -= 6;
  line("Grau = gleich, Rot = nur alt, Grün = nur neu, blaue Rahmen = Änderungen", 9, font, PDFLib.rgb(0.4, 0.4, 0.4)); y -= 8;
  line("Seiten", 12, bold);
  for (const r of results) line(`Seite ${r.i + 1}: ${r.status}${r.regions ? ` (${r.regions} Bereich${r.regions > 1 ? "e" : ""})` : ""}`, 10, font, r.status === "gleich" ? PDFLib.rgb(0.4, 0.4, 0.4) : PDFLib.rgb(0.07, 0.07, 0.07));
  y -= 8; line("Textänderungen", 12, bold);
  let any = false;
  for (const r of results) {
    if (!r.text.removed.length && !r.text.added.length) continue;
    any = true;
    if (!line(`Seite ${r.i + 1}`, 10, bold)) break;
    for (const t of r.text.removed) if (!line("- " + t, 9, font, PDFLib.rgb(0.894, 0, 0.169), 60)) break;
    for (const t of r.text.added) if (!line("+ " + t, 9, font, PDFLib.rgb(0.09, 0.55, 0.23), 60)) break;
  }
  if (!any) line("Keine Textänderungen gefunden (Zeichnungen ohne Text werden nur grafisch verglichen).", 9, font, PDFLib.rgb(0.4, 0.4, 0.4));
  pa.destroy(); pb.destroy();
  return out.save({ useObjectStreams: false });
}

// ================================================================ Signieren (Signaturstempel wie in XChange)
function getId() { try { return JSON.parse(localStorage.getItem("dsp-id") || "null"); } catch (_) { return null; } }
async function digitalIdDialog() {
  const id = getId() || { name: S.author || "", org: "dsp Ingenieure + Planer AG", reason: "Ich bin der Verfasser dieses Dokuments", place: "", sig: "" };
  const r = await dialog("Digitale ID", `<div class="form">
    <label>Name</label><input id="i-n" value="${esc(id.name)}" style="width:300px">
    <label>Firma</label><input id="i-o" value="${esc(id.org)}" style="width:300px">
    <label>Grund</label><select id="i-r" style="width:300px">${["Ich bin der Verfasser dieses Dokuments", "Ich habe das Dokument geprüft", "Ich genehmige dieses Dokument", "Ich bestätige die Richtigkeit"].map((x) => `<option ${x === id.reason ? "selected" : ""}>${x}</option>`).join("")}</select>
    <label>Ort</label><input id="i-p" value="${esc(id.place)}" style="width:300px">
    <label>Unterschrift</label><span><canvas class="sigpad" id="i-s" width="420" height="130"></canvas><br><button id="i-clear" type="button">Löschen</button> <button id="i-img" type="button">Bild laden …</button></span></div>
    <p class="mute">Gespeichert nur in diesem Browser. ${id.code ? "Code: " + id.code : ""}</p>`,
  (b) => {
    const name = $("#i-n", b).value.trim();
    if (!name) { alert("Bitte Name eingeben."); return false; }
    return { name, org: $("#i-o", b).value, reason: $("#i-r", b).value, place: $("#i-p", b).value, sig: $("#i-s", b).dataset.empty === "1" ? "" : $("#i-s", b).toDataURL("image/png") };
  });
  // Unterschriftenfeld (nach dem Anzeigen gebunden)
  if (!r) return;
  r.code = id.code && id.name === r.name ? id.code : await makeCode(r.name);
  localStorage.setItem("dsp-id", JSON.stringify(r));
  if (!S.author) { S.author = r.name; localStorage.setItem("dsp-author", r.name); }
  msg(`Digitale ID gespeichert: ${r.name} (${r.code})`);
}
new MutationObserver(() => {
  const c = $("#i-s");
  if (!c || c.dataset.bound) return;
  c.dataset.bound = 1;
  const g = c.getContext("2d");
  g.lineWidth = 2.4; g.lineCap = g.lineJoin = "round"; g.strokeStyle = "#1a2a6c";
  const id = getId();
  c.dataset.empty = "1";
  if (id?.sig) { const im = new Image(); im.onload = () => { g.drawImage(im, 0, 0, c.width, c.height); c.dataset.empty = "0"; }; im.src = id.sig; }
  let drawing = false;
  c.onpointerdown = (e) => { drawing = true; c.setPointerCapture(e.pointerId); g.beginPath(); g.moveTo(e.offsetX, e.offsetY); c.dataset.empty = "0"; };
  c.onpointermove = (e) => { if (drawing) { g.lineTo(e.offsetX, e.offsetY); g.stroke(); } };
  c.onpointerup = () => (drawing = false);
  $("#i-clear").onclick = () => { g.clearRect(0, 0, c.width, c.height); c.dataset.empty = "1"; };
  $("#i-img").onclick = async () => {
    const f = await pickFile("image/*");
    if (!f) return;
    const im = new Image();
    im.onload = () => { g.clearRect(0, 0, c.width, c.height); const k = Math.min(c.width / im.width, c.height / im.height); g.drawImage(im, (c.width - im.width * k) / 2, (c.height - im.height * k) / 2, im.width * k, im.height * k); c.dataset.empty = "0"; };
    im.src = URL.createObjectURL(f);
  };
}).observe($("#mBody"), { childList: true });
async function makeCode(name) {
  const data = new TextEncoder().encode(name + Date.now() + Math.random());
  const h = [...new Uint8Array(await crypto.subtle.digest("SHA-1", data))].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  return h.match(/.{4}/g).join(" ");
}
const logoImg = new Image(); logoImg.src = "icons/dsp-logo.png";
function fingerprint(g, cx, cy, r, color) {
  g.save(); g.strokeStyle = color; g.lineWidth = r / 22; g.lineCap = "round";
  for (let k = 1; k <= 9; k++) {
    const rr = (r * k) / 9, gap = 0.5 + ((k * 37) % 7) / 10;
    g.beginPath(); g.ellipse(cx, cy + k * r * 0.012, rr * 0.78, rr, 0, Math.PI * (0.05 + gap * 0.1), Math.PI * (2 - gap * 0.12)); g.stroke();
  }
  g.restore();
}
async function stampPng(id, wPt, hPt) {
  const k = 4, W = Math.round(wPt * k), H = Math.round(hPt * k);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  const g = c.getContext("2d");
  await document.fonts.load(`${H / 9}px Archivo`);
  fingerprint(g, H * 0.5, H * 0.5, H * 0.42, "rgba(228,0,43,.22)");
  if (logoImg.complete && logoImg.naturalWidth) { const lh = H * 0.16, lw = (logoImg.naturalWidth / logoImg.naturalHeight) * lh; g.globalAlpha = 0.9; g.drawImage(logoImg, W - lw - H * 0.05, H - lh - H * 0.05, lw, lh); g.globalAlpha = 1; }
  if (id.sig) {
    const im = new Image();
    await new Promise((res) => { im.onload = res; im.onerror = res; im.src = id.sig; });
    const sh = H * 0.8, sw = Math.min(W * 0.45, (im.width / im.height) * sh);
    g.drawImage(im, H * 0.1, (H - sh) / 2, sw, sh * (sw / ((im.width / im.height) * sh)));
  }
  const now = new Date(), z = (v) => String(v).padStart(2, "0");
  const off = -now.getTimezoneOffset();
  const when = `${now.getFullYear()}.${z(now.getMonth() + 1)}.${z(now.getDate())} ${z(now.getHours())}:${z(now.getMinutes())}:${z(now.getSeconds())} ${off >= 0 ? "+" : "-"}${z(Math.floor(Math.abs(off) / 60))}'${z(Math.abs(off) % 60)}'`;
  const lines = [["Digital signiert von", 0.085, 400], [id.name, 0.13, 800], [`Datum: ${when}`, 0.085, 400], [`Grund: ${id.reason}`, 0.085, 400]];
  if (id.place) lines.push([`Ort: ${id.place}`, 0.085, 400]);
  lines.push([`ID: ${id.code}`, 0.085, 400]);
  const x = W * 0.5;
  let y = H * 0.16;
  g.fillStyle = "#111"; g.textBaseline = "top";
  for (const [t, s, wt] of lines) {
    let size = H * s;
    g.font = `${wt} ${size}px Archivo, sans-serif`;
    while (g.measureText(t).width > W - x - H * 0.04 && size > 6) { size -= 1; g.font = `${wt} ${size}px Archivo, sans-serif`; }
    g.fillText(t, x, y); y += size * 1.3;
  }
  const blob = await new Promise((res) => c.toBlob(res, "image/png"));
  return new Uint8Array(await blob.arrayBuffer());
}
async function signAt(pi, r) {
  let id = getId();
  if (!id) { await digitalIdDialog(); id = getId(); if (!id) return; }
  // Seitenverhältnis 2.6:1 beibehalten
  let w = r[2] - r[0], h = r[3] - r[1];
  if (w / h > 2.6) w = h * 2.6; else h = w / 2.6;
  const rect = [r[0], r[3] - h, r[0] + w, r[3]];
  const png = await stampPng(id, w, h);
  await edit(() => P.addImageStamp(S.doc, pi, rect, png, `Signiert von ${id.name} (${id.code})`, id.name), new Set([pi]));
  msg("Signaturstempel gesetzt");
}

// ================================================================ Tastatur
document.addEventListener("keydown", (e) => {
  if (!$("#modal").hidden) { if (e.key === "Escape") $("#mCancel").click(); if (e.key === "Enter" && e.target.tagName !== "TEXTAREA") $("#mOk").click(); return; }
  if (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;
  const k = e.key, c = e.ctrlKey || e.metaKey;
  const run = (f) => { e.preventDefault(); f(); };
  if (c && k.toLowerCase() === "o") return run(openDialog);
  if (!S.doc) return;
  if (c && k.toLowerCase() === "s") return run(() => save(e.shiftKey));
  if (c && k.toLowerCase() === "p") return run(printDoc);
  if (c && k.toLowerCase() === "z") return run(e.shiftKey ? redo : undo);
  if (c && k.toLowerCase() === "y") return run(redo);
  if (c && k.toLowerCase() === "f") return run(showSearch);
  if (c && k.toLowerCase() === "g") return run(e.shiftKey ? doUngroup : doGroup);
  if (c && (k === "+" || k === "=")) return run(() => setZoom(S.zoom * 1.2));
  if (c && k === "-") return run(() => setZoom(S.zoom / 1.2));
  if (c && k === "0") return run(() => fit("w"));
  if (k === "F3") return run(() => step(e.shiftKey ? -1 : 1));
  if (k === "F4") return run(() => toggle("#left"));
  if (k === "F6") return run(() => toggle("#right"));
  if (k === "Escape") { if (cur) cancelTemp(); else if (S.sel.length) select([]); else setTool("select"); return; }
  if (k === "Enter" && cur?.kind === "poly") return run(finishPoly);
  if ((k === "Delete" || k === "Backspace") && S.sel.length) return run(deleteSel);
  if (k.startsWith("Arrow") && S.sel.length) {
    const d = e.shiftKey ? 10 : 1, v = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, d], ArrowDown: [0, -d] }[k];
    return run(() => edit(() => { for (const s of S.sel) P.move(S.doc, dictOf(s.ref), v[0], v[1]); }, new Set(S.sel.map((s) => s.pi))));
  }
  if (c || e.altKey) return;
  const keys = { v: "select", h: "highlight", r: "rect", e: "ellipse", w: "cloud", g: "polygon", l: "line", a: "arrow", p: "ink", t: "textbox", n: "note", d: "distance" };
  if (keys[k.toLowerCase()]) return run(() => setTool(keys[k.toLowerCase()]));
  if (k === "PageDown") return run(() => scrollToPage(Math.min(S.pages.length - 1, S.cur + 1)));
  if (k === "PageUp") return run(() => scrollToPage(Math.max(0, S.cur - 1)));
});
window.addEventListener("beforeunload", (e) => { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });

// ================================================================ Start
try { const sc = JSON.parse(localStorage.getItem("dsp-scale") || "null"); if (sc) S.scale = { ...S.scale, ...sc }; } catch (_) { /* leer */ }
icons();
buildTabs();
setTool("select");
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
window.dspEditor = { S, load, P }; // für Tests
