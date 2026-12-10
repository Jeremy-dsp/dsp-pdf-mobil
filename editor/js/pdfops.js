// dsp PDF-Editor Web: PDF-Operationen mit pdf-lib (MIT).
// Gleiche Ablage wie die Desktop-Version (Gruppen, Glätten, Massstab, Füllung), damit Dateien austauschbar sind.
const { PDFDocument, PDFName, PDFString, PDFHexString, PDFNumber, PDFArray, PDFDict, PDFRef,
  PDFRawStream, PDFStream, StandardFonts, degrees, rgb, decodePDFRawStream } = PDFLib;

export const N = (k) => PDFName.of(k);
export const RED = [0.894, 0, 0.169];
const n3 = (v) => (Math.round(v * 1000) / 1000).toString();
export const PT_MM = 25.4 / 72;
export const UNITS = { mm: 1, cm: 10, m: 1000, km: 1e6 };

// ------------------------------------------------------------ Grundlagen
export function pdfDate(d = new Date()) {
  const z = (v) => String(v).padStart(2, "0");
  const off = -d.getTimezoneOffset(), sg = off >= 0 ? "+" : "-";
  return `D:${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}${sg}${z(Math.floor(Math.abs(off) / 60))}'${z(Math.abs(off) % 60)}'`;
}
export function winAnsiHex(s) {
  const map = { "€": 0x80, "’": 0x92, "‘": 0x91, "“": 0x93, "”": 0x94, "–": 0x96, "—": 0x97, "²": 0xb2 };
  let h = "";
  for (const ch of s) {
    let c = map[ch] ?? ch.charCodeAt(0);
    if (c > 255) c = 63;
    h += c.toString(16).padStart(2, "0");
  }
  return `<${h}>`;
}
const num = (o) => (o instanceof PDFNumber ? o.asNumber() : Number(o?.toString?.() ?? 0));
export function nums(doc, o) {
  o = o instanceof PDFRef ? doc.context.lookup(o) : o;
  if (!(o instanceof PDFArray)) return [];
  return o.asArray().map((v) => num(v instanceof PDFRef ? doc.context.lookup(v) : v));
}
export function text(doc, o) {
  o = o instanceof PDFRef ? doc.context.lookup(o) : o;
  if (o instanceof PDFString || o instanceof PDFHexString) return o.decodeText();
  return "";
}
const nameOf = (o) => (o instanceof PDFName ? o.asString() : "");
export const refKey = (r) => (r instanceof PDFRef ? `${r.objectNumber} ${r.generationNumber}` : "");
function toPdf(ctx, v) {
  if (v instanceof PDFLib.PDFObject) return v;
  if (typeof v === "string") return N(v);
  return ctx.obj(v);
}
function streamBytes(doc, s) {
  s = s instanceof PDFRef ? doc.context.lookup(s) : s;
  if (s instanceof PDFRawStream) return decodePDFRawStream(s).decode();
  if (s instanceof PDFStream) return s.getContents();
  return new Uint8Array();
}
const latin1 = (b) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return s; };

// ------------------------------------------------------------ Anmerkungen lesen
const SKIP = new Set(["/Link", "/Popup", "/Widget"]);
const LABELS = { "/Text": "Notiz", "/FreeText": "Textfeld", "/Line": "Linie", "/Square": "Rechteck", "/Circle": "Ellipse",
  "/Polygon": "Polygon", "/PolyLine": "Polylinie", "/Highlight": "Hervorhebung", "/Underline": "Unterstreichung",
  "/StrikeOut": "Durchstreichung", "/Squiggly": "Wellenlinie", "/Stamp": "Stempel", "/Ink": "Freihand",
  "/Caret": "Einfügemarke", "/FileAttachment": "Dateianhang" };
const SPECIAL = { "/PolygonCloud": "Wolke", "/LineDimension": "Distanz", "/PolygonDimension": "Fläche", "/PolyLineDimension": "Umfang" };
export const subtype = (d) => nameOf(d.get(N("Subtype")));
export const intent = (d) => nameOf(d.get(N("IT")));
export function label(d) {
  const it = intent(d);
  if (SPECIAL[it]) return SPECIAL[it];
  if (subtype(d) === "/Arrow") return "Pfeil";
  if (subtype(d) === "/Line" && d.get(N("LE"))) {
    const le = d.lookup(N("LE"));
    if (le instanceof PDFArray && le.asArray().some((x) => nameOf(x).includes("Arrow"))) return "Pfeil";
  }
  return LABELS[subtype(d)] || subtype(d).slice(1);
}

/** Alle bearbeitbaren Anmerkungen einer Seite: [{ref, d}] */
export function annots(doc, pi) {
  const page = doc.getPage(pi);
  const arr = page.node.lookupMaybe(N("Annots"), PDFArray);
  if (!arr) return [];
  const out = [];
  for (const r of arr.asArray()) {
    const d = r instanceof PDFRef ? doc.context.lookup(r) : r;
    if (!(d instanceof PDFDict) || SKIP.has(subtype(d))) continue;
    if (num(d.get(N("F"))) & 2) continue;
    out.push({ ref: r instanceof PDFRef ? r : null, d });
  }
  return out;
}
export function ensureRefs(doc, pi) {
  const page = doc.getPage(pi);
  const arr = page.node.lookupMaybe(N("Annots"), PDFArray);
  if (!arr) return;
  arr.asArray().forEach((v, i) => { if (!(v instanceof PDFRef)) arr.set(i, doc.context.register(v)); });
}
export const rectOf = (doc, d) => { const r = nums(doc, d.get(N("Rect"))); return [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])]; };
export function contents(doc, d) { return text(doc, d.get(N("Contents"))); }
export function author(doc, d) { return text(doc, d.get(N("T"))); }
export const isOwn = (doc, d) => text(doc, d.get(N("NM"))).startsWith("dsp-");

export function styleOf(doc, d) {
  const bs = d.lookup(N("BS"));
  let w = 1;
  if (bs instanceof PDFDict && bs.get(N("W"))) w = num(bs.lookup(N("W")));
  else if (d.get(N("Border"))) w = nums(doc, d.get(N("Border")))[2] ?? 1;
  const c = nums(doc, d.get(N("C")));
  const ic = nums(doc, d.get(N("IC")));
  const op = d.get(N("CA")) ? num(d.lookup(N("CA"))) : 1;
  const rgbOf = (v) => (v.length === 3 ? v : v.length === 1 ? [v[0], v[0], v[0]] : v.length === 4 ? [(1 - v[0]) * (1 - v[3]), (1 - v[1]) * (1 - v[3]), (1 - v[2]) * (1 - v[3])] : null);
  return { color: rgbOf(c) || RED, width: w, opacity: op, fill: ic.length ? rgbOf(ic) : null,
    fillOpacity: d.get(N("DSPFillOpacity")) ? num(d.lookup(N("DSPFillOpacity"))) : op };
}
const CLOSED = new Set(["/Square", "/Circle", "/Polygon"]);
export const isClosed = (d) => CLOSED.has(subtype(d)) && intent(d) !== "/PolygonDimension";
export const isMeasure = (d) => ["/LineDimension", "/PolygonDimension", "/PolyLineDimension"].includes(intent(d));

// ------------------------------------------------------------ Gruppen (PDF: /IRT + /RT /Group)
const isMember = (d) => nameOf(d.get(N("RT"))) === "/Group" && d.get(N("IRT")) instanceof PDFRef;
export function groupRoot(doc, ref) {
  let r = ref; const seen = new Set();
  while (r && !seen.has(refKey(r))) {
    seen.add(refKey(r));
    const d = doc.context.lookup(r);
    if (!(d instanceof PDFDict) || !isMember(d)) break;
    r = d.get(N("IRT"));
  }
  return r;
}
export function groupOf(doc, pi, ref) {
  const root = refKey(groupRoot(doc, ref));
  return annots(doc, pi).filter((a) => a.ref && refKey(groupRoot(doc, a.ref)) === root).map((a) => a.ref);
}
export function group(doc, pi, refs) {
  if (refs.length < 2) return;
  const roots = [];
  for (const r of refs) { const g = groupRoot(doc, r); if (!roots.some((x) => refKey(x) === refKey(g))) roots.push(g); }
  const main = roots[0];
  const all = new Set();
  for (const r of roots) for (const m of groupOf(doc, pi, r)) all.add(m);
  for (const r of all) {
    if (refKey(r) === refKey(main)) continue;
    const d = doc.context.lookup(r);
    d.set(N("IRT"), main); d.set(N("RT"), N("Group"));
  }
}
export function ungroup(doc, pi, refs) {
  for (const r of refs) for (const m of groupOf(doc, pi, r)) {
    const d = doc.context.lookup(m);
    if (isMember(d)) { d.delete(N("IRT")); d.delete(N("RT")); }
  }
}

// ------------------------------------------------------------ Verschieben, Löschen
function shiftKey(doc, d, key, dx, dy) {
  const v = nums(doc, d.get(N(key)));
  if (!v.length) return;
  d.set(N(key), doc.context.obj(v.map((x, i) => x + (i % 2 ? dy : dx))));
}
export function move(doc, d, dx, dy) {
  for (const k of ["Rect", "QuadPoints", "Vertices", "L", "CL"]) shiftKey(doc, d, k, dx, dy);
  const ink = d.lookup(N("InkList"));
  if (ink instanceof PDFArray) d.set(N("InkList"), doc.context.obj(ink.asArray().map((s) => nums(doc, s).map((x, i) => x + (i % 2 ? dy : dx)))));
  const p = d.lookup(N("Popup"));
  if (p instanceof PDFDict) shiftKey(doc, p, "Rect", dx, dy);
}
export function remove(doc, pi, refs) {
  const page = doc.getPage(pi);
  const arr = page.node.lookupMaybe(N("Annots"), PDFArray);
  if (!arr) return;
  const kill = new Set(refs.map(refKey));
  for (const r of refs) {
    const d = doc.context.lookup(r);
    const p = d && d.get(N("Popup"));
    if (p instanceof PDFRef) kill.add(refKey(p));
  }
  for (let i = arr.size() - 1; i >= 0; i--) if (kill.has(refKey(arr.get(i)))) arr.remove(i);
  // Mitglieder einer gelöschten Hauptanmerkung lösen
  for (const a of annots(doc, pi)) {
    const irt = a.d.get(N("IRT"));
    if (irt instanceof PDFRef && kill.has(refKey(irt))) { a.d.delete(N("IRT")); a.d.delete(N("RT")); }
  }
}

// ------------------------------------------------------------ Erstellen
let counter = 0;
function base(doc, sub, rect, color, who) {
  return doc.context.obj({
    Type: "Annot", Subtype: sub, Rect: rect, F: 4, C: color,
    T: PDFHexString.fromText(who || ""), M: PDFString.of(pdfDate()), CreationDate: PDFString.of(pdfDate()),
    NM: PDFString.of(`dsp-w${Date.now()}-${counter++}`),
  });
}
function append(doc, pi, d) {
  const page = doc.getPage(pi);
  d.set(N("P"), page.ref);
  const ref = doc.context.register(d);
  let arr = page.node.lookupMaybe(N("Annots"), PDFArray);
  if (!arr) { arr = doc.context.obj([]); page.node.set(N("Annots"), arr); }
  arr.push(ref);
  return ref;
}
const set = (doc, d, k, v) => d.set(N(k), toPdf(doc.context, v));

export function addShape(doc, pi, kind, data, st, who) {
  // kind: rect, ellipse, cloud, polygon, line, arrow, ink
  const c = st.color;
  let d;
  if (kind === "rect" || kind === "ellipse") {
    d = base(doc, kind === "rect" ? "Square" : "Circle", data, c, who);
  } else if (kind === "cloud") {
    const [x0, y0, x1, y1] = data, pad = 6;
    d = base(doc, "Polygon", data, c, who);
    set(doc, d, "Vertices", [x0 + pad, y0 + pad, x1 - pad, y0 + pad, x1 - pad, y1 - pad, x0 + pad, y1 - pad]);
    set(doc, d, "IT", "PolygonCloud");
    set(doc, d, "BE", { S: "C", I: 1 });
  } else if (kind === "polygon") {
    const xs = data.map((p) => p[0]), ys = data.map((p) => p[1]);
    d = base(doc, "Polygon", [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], c, who);
    set(doc, d, "Vertices", data.flat());
  } else if (kind === "line" || kind === "arrow") {
    const [a, b] = data;
    d = base(doc, "Line", [a[0], a[1], b[0], b[1]], c, who);
    set(doc, d, "L", [a[0], a[1], b[0], b[1]]);
    if (kind === "arrow") set(doc, d, "LE", ["None", "ClosedArrow"]);
  } else if (kind === "ink") {
    const xs = data.map((p) => p[0]), ys = data.map((p) => p[1]);
    d = base(doc, "Ink", [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], c, who);
    set(doc, d, "InkList", [data.flat()]);
  }
  set(doc, d, "BS", { W: st.width, S: "S" });
  if (st.opacity < 1) set(doc, d, "CA", st.opacity);
  if (["rect", "ellipse", "cloud", "polygon"].includes(kind) && st.fill) {
    set(doc, d, "IC", st.fill);
    set(doc, d, "DSPFillOpacity", st.fillOpacity);
  }
  const ref = append(doc, pi, d);
  rebuildAP(doc, d);
  return ref;
}

export function setStyle(doc, d, st) {
  if (st.color) set(doc, d, "C", st.color);
  if (st.width != null) set(doc, d, "BS", { W: st.width, S: "S" });
  if (st.opacity != null) set(doc, d, "CA", st.opacity);
  if (st.fill !== undefined && isClosed(d)) {
    if (st.fill) set(doc, d, "IC", st.fill); else d.delete(N("IC"));
  }
  if (st.fillOpacity != null && isClosed(d)) set(doc, d, "DSPFillOpacity", st.fillOpacity);
  d.set(N("M"), PDFString.of(pdfDate()));
  return rebuildAP(doc, d);
}

function gs(doc, CA, ca, extra = {}) {
  return { ExtGState: { GS0: { Type: "ExtGState", CA, ca, ...extra } } };
}
function setAP(doc, d, ops, bbox, res) {
  const s = doc.context.flateStream(ops, { Type: "XObject", Subtype: "Form", BBox: bbox, Resources: res || {} });
  d.set(N("AP"), doc.context.obj({ N: doc.context.register(s) }));
}
const fillOps = (st, path) => (st.fill ? `${st.fill.map(n3).join(" ")} rg ${path} f ` : "");
function cloudPath(x0, y0, x1, y1) {
  const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  let ops = "", first = true;
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % 4], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(len / 14));
    const ux = (b[0] - a[0]) / n, uy = (b[1] - a[1]) / n, ul = Math.hypot(ux, uy) || 1, nx = uy / ul, ny = -ux / ul;
    for (let j = 0; j < n; j++) {
      const sx = a[0] + ux * j, sy = a[1] + uy * j, ex = sx + ux, ey = sy + uy, bl = ul * 0.5 * 0.5523 * 1.6;
      if (first) { ops += `${n3(sx)} ${n3(sy)} m `; first = false; }
      ops += `${n3(sx + nx * bl)} ${n3(sy + ny * bl)} ${n3(ex + nx * bl)} ${n3(ey + ny * bl)} ${n3(ex)} ${n3(ey)} c `;
    }
  });
  return ops + "h";
}

/** Darstellung neu erzeugen (wie rebuild_ap in der Desktop-Version). false = nicht möglich. */
export function rebuildAP(doc, d) {
  const st = subtype(d), it = intent(d), s = styleOf(doc, d);
  if (isMeasure(d)) return false;
  const C = s.color.map(n3).join(" "), w = s.width, op = s.opacity;
  const fop = CLOSED.has(st) ? s.fillOpacity : op;
  const res = gs(doc, op, fop);
  const head = `/GS0 gs ${C} RG ${n3(w)} w 1 J 1 j `;
  if (st === "/Square" || st === "/Circle") {
    const [x0, y0, x1, y1] = rectOf(doc, d), hw = w / 2;
    let path;
    if (st === "/Square") path = `${n3(x0 + hw)} ${n3(y0 + hw)} ${n3(x1 - x0 - w)} ${n3(y1 - y0 - w)} re`;
    else {
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2 - hw, ry = (y1 - y0) / 2 - hw, k = 0.5523;
      path = `${n3(cx + rx)} ${n3(cy)} m ${n3(cx + rx)} ${n3(cy + k * ry)} ${n3(cx + k * rx)} ${n3(cy + ry)} ${n3(cx)} ${n3(cy + ry)} c ` +
        `${n3(cx - k * rx)} ${n3(cy + ry)} ${n3(cx - rx)} ${n3(cy + k * ry)} ${n3(cx - rx)} ${n3(cy)} c ` +
        `${n3(cx - rx)} ${n3(cy - k * ry)} ${n3(cx - k * rx)} ${n3(cy - ry)} ${n3(cx)} ${n3(cy - ry)} c ` +
        `${n3(cx + k * rx)} ${n3(cy - ry)} ${n3(cx + rx)} ${n3(cy - k * ry)} ${n3(cx + rx)} ${n3(cy)} c h`;
    }
    setAP(doc, d, head + fillOps(s, path) + path + " S", [x0, y0, x1, y1], res);
    return true;
  }
  if (st === "/Line") {
    const [x0, y0, x1, y1] = nums(doc, d.get(N("L")));
    let ops = head + `${n3(x0)} ${n3(y0)} m ${n3(x1)} ${n3(y1)} l S `;
    const leArr = d.lookup(N("LE"));
    const le = leArr instanceof PDFArray ? leArr.asArray().map(nameOf) : [];
    const size = Math.max(9, w * 5);
    for (const [sx, sy, ex, ey, kind] of [[x0, y0, x1, y1, le[1] || ""], [x1, y1, x0, y0, le[0] || ""]]) {
      if (!kind.includes("Arrow")) continue;
      const ang = Math.atan2(ey - sy, ex - sx);
      const pa = [ex - size * Math.cos(ang - 0.49), ey - size * Math.sin(ang - 0.49)];
      const pb = [ex - size * Math.cos(ang + 0.49), ey - size * Math.sin(ang + 0.49)];
      const tri = `${n3(pa[0])} ${n3(pa[1])} m ${n3(ex)} ${n3(ey)} l ${n3(pb[0])} ${n3(pb[1])} l `;
      ops += kind === "/ClosedArrow" ? `${C} rg ${tri}h B ` : `${tri}S `;
    }
    const pad = size + w;
    const bb = [Math.min(x0, x1) - pad, Math.min(y0, y1) - pad, Math.max(x0, x1) + pad, Math.max(y0, y1) + pad];
    set(doc, d, "Rect", bb);
    setAP(doc, d, ops, bb, res);
    return true;
  }
  if (st === "/Ink") {
    const ink = d.lookup(N("InkList"));
    if (!(ink instanceof PDFArray)) return false;
    let ops = head; const xs = [], ys = [];
    for (const sArr of ink.asArray()) {
      const v = nums(doc, sArr);
      if (v.length < 2) continue;
      for (let i = 0; i < v.length; i += 2) { xs.push(v[i]); ys.push(v[i + 1]); }
      ops += `${n3(v[0])} ${n3(v[1])} m `;
      for (let i = 2; i < v.length; i += 2) ops += `${n3(v[i])} ${n3(v[i + 1])} l `;
      ops += "S ";
    }
    if (!xs.length) return false;
    const bb = [Math.min(...xs) - w, Math.min(...ys) - w, Math.max(...xs) + w, Math.max(...ys) + w];
    set(doc, d, "Rect", bb);
    setAP(doc, d, ops, bb, res);
    return true;
  }
  if (it === "/PolygonCloud") {
    if (!isOwn(doc, d)) return false;
    const [x0, y0, x1, y1] = rectOf(doc, d), pad = 6;
    const path = cloudPath(x0 + pad, y0 + pad, x1 - pad, y1 - pad);
    setAP(doc, d, head + fillOps(s, path) + path + " S", [x0, y0, x1, y1], res);
    return true;
  }
  if (st === "/Polygon" || st === "/PolyLine") {
    const v = nums(doc, d.get(N("Vertices")));
    if (v.length < 4) return false;
    let path = `${n3(v[0])} ${n3(v[1])} m `;
    for (let i = 2; i < v.length; i += 2) path += `${n3(v[i])} ${n3(v[i + 1])} l `;
    const ops = st === "/Polygon" ? head + fillOps(s, path + "h") + path + "h S" : head + path + "S";
    const xs = v.filter((_, i) => i % 2 === 0), ys = v.filter((_, i) => i % 2 === 1);
    const bb = [Math.min(...xs) - w, Math.min(...ys) - w, Math.max(...xs) + w, Math.max(...ys) + w];
    set(doc, d, "Rect", bb);
    setAP(doc, d, ops, bb, res);
    return true;
  }
  if (["/Highlight", "/Underline", "/StrikeOut", "/Squiggly"].includes(st)) {
    const q = nums(doc, d.get(N("QuadPoints")));
    let ops = "/GS0 gs ";
    for (let k = 0; k + 7 < q.length; k += 8) {
      const xs = [q[k], q[k + 2], q[k + 4], q[k + 6]], ys = [q[k + 1], q[k + 3], q[k + 5], q[k + 7]];
      const lx = Math.min(...xs), rx = Math.max(...xs), by = Math.min(...ys), ty = Math.max(...ys), h = ty - by;
      if (st === "/Highlight") ops += `${C} rg ${n3(lx)} ${n3(by)} ${n3(rx - lx)} ${n3(h)} re f `;
      else if (st === "/Underline") ops += `${C} RG ${n3(Math.max(0.5, h * 0.07))} w ${n3(lx)} ${n3(by + h * 0.08)} m ${n3(rx)} ${n3(by + h * 0.08)} l S `;
      else if (st === "/StrikeOut") ops += `${C} RG ${n3(Math.max(0.5, h * 0.07))} w ${n3(lx)} ${n3(by + h * 0.45)} m ${n3(rx)} ${n3(by + h * 0.45)} l S `;
      else {
        const y = by + h * 0.06, step = Math.max(1.5, h * 0.12);
        let pts = [], x = lx, up = true;
        while (x <= rx) { pts.push(`${n3(x)} ${n3(y + (up ? step : 0))}`); x += step; up = !up; }
        ops += `${C} RG 0.6 w ${pts[0]} m ` + pts.slice(1).map((p) => p + " l").join(" ") + " S ";
      }
    }
    const xs = q.filter((_, i) => i % 2 === 0), ys = q.filter((_, i) => i % 2 === 1);
    const bb = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    set(doc, d, "Rect", bb);
    const r = st === "/Highlight" ? gs(doc, 1, op, { BM: "Multiply" }) : res;
    setAP(doc, d, ops, bb, r);
    return true;
  }
  if (st === "/FreeText" && isOwn(doc, d)) { freeTextAP(doc, d); return true; }
  return false;
}

// Textmarkierung
export function addMarkup(doc, pi, kind, rects, txt, color, opacity, who) {
  const q = [];
  for (const [l, b, r, t] of rects) q.push(l, t, r, t, l, b, r, b);
  const xs = q.filter((_, i) => i % 2 === 0), ys = q.filter((_, i) => i % 2 === 1);
  const d = base(doc, kind, [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], color, who);
  set(doc, d, "QuadPoints", q);
  if (txt) d.set(N("Contents"), PDFHexString.fromText(txt));
  if (opacity < 1) set(doc, d, "CA", opacity);
  const ref = append(doc, pi, d);
  rebuildAP(doc, d);
  return ref;
}

// Textfeld
const helvDict = (doc, bold) => doc.context.obj({ Type: "Font", Subtype: "Type1", BaseFont: bold ? "Helvetica-Bold" : "Helvetica", Encoding: "WinAnsiEncoding" });
export function textboxSize(t, size = 10) {
  const lines = t.split("\n");
  return [Math.max(40, Math.max(...lines.map((l) => l.length)) * size * 0.55 + 8), lines.length * size * 1.2 + 6];
}
function freeTextAP(doc, d) {
  const [x0, y0, x1, y1] = rectOf(doc, d), w = x1 - x0, h = y1 - y0;
  const s = styleOf(doc, d), C = s.color.map(n3).join(" ");
  const m = text(doc, d.get(N("DA"))).match(/\/Helv ([\d.]+) Tf/);
  const size = m ? parseFloat(m[1]) : 10, lead = size * 1.2;
  const lines = contents(doc, d).split("\n");
  let ops = `${C} RG 1 w 0.5 0.5 ${n3(w - 1)} ${n3(h - 1)} re S BT /Helv ${size} Tf ${C} rg ${n3(lead)} TL 3 ${n3(h - size - 2)} Td `;
  lines.forEach((ln, i) => { ops += (i ? "T* " : "") + winAnsiHex(ln) + " Tj "; });
  ops += "ET";
  const st = doc.context.flateStream(ops, { Type: "XObject", Subtype: "Form", BBox: [0, 0, w, h], Resources: { Font: { Helv: helvDict(doc) } } });
  d.set(N("AP"), doc.context.obj({ N: doc.context.register(st) }));
}
export function addTextbox(doc, pi, x, yTop, t, color, size, who) {
  const [w, h] = textboxSize(t, size);
  const d = base(doc, "FreeText", [x, yTop - h, x + w, yTop], color, who);
  d.set(N("Contents"), PDFHexString.fromText(t));
  d.set(N("DA"), PDFString.of(`/Helv ${size} Tf ${color.map(n3).join(" ")} rg`));
  const ref = append(doc, pi, d);
  freeTextAP(doc, d);
  return ref;
}
export function setText(doc, d, t) {
  d.set(N("Contents"), PDFHexString.fromText(t));
  d.set(N("M"), PDFString.of(pdfDate()));
  if (subtype(d) === "/FreeText" && isOwn(doc, d)) {
    const [x0, , x1, y1] = rectOf(doc, d);
    const m = text(doc, d.get(N("DA"))).match(/\/Helv ([\d.]+) Tf/);
    const [w, h] = textboxSize(t, m ? parseFloat(m[1]) : 10);
    set(doc, d, "Rect", [x0, y1 - h, x0 + Math.max(w, x1 - x0), y1]);
    freeTextAP(doc, d);
  }
}

// Notiz
export function addNote(doc, pi, x, y, t, who) {
  const s = 20, c = [1, 0.85, 0];
  const d = base(doc, "Text", [x, y - s, x + s, y], c, who);
  d.set(N("Contents"), PDFHexString.fromText(t));
  set(doc, d, "Name", "Comment");
  set(doc, d, "F", 28);
  const ops = "0.25 0.25 0.25 RG 0.8 w 1 0.85 0 rg 1 4 18 15 re B 4 4 m 4 0.5 l 8 4 l f 0.7 w 4 14 m 15 14 l S 4 11 m 15 11 l S 4 8 m 12 8 l S";
  const st = doc.context.flateStream(ops, { Type: "XObject", Subtype: "Form", BBox: [0, 0, s, s] });
  d.set(N("AP"), doc.context.obj({ N: doc.context.register(st) }));
  return append(doc, pi, d);
}

// Stempel
export const STAMPS = { "GEPRÜFT": [0.09, 0.44, 0.23], "FREIGEGEBEN": [0.09, 0.44, 0.23], "GENEHMIGT": [0.09, 0.44, 0.23],
  "ENTWURF": [0.12, 0.31, 0.75], "ZUR INFORMATION": [0.12, 0.31, 0.75], "UNGÜLTIG": RED, "NICHT GENEHMIGT": RED, "VERTRAULICH": RED };
export function addTextStamp(doc, pi, x, y, lbl, who) {
  const color = STAMPS[lbl] || RED, c = color.map(n3).join(" "), size = 18;
  const now = new Date(), z = (v) => String(v).padStart(2, "0");
  const sub = `${who}, ${z(now.getDate())}.${z(now.getMonth() + 1)}.${now.getFullYear()} ${z(now.getHours())}:${z(now.getMinutes())}`;
  const w = Math.max(lbl.length * size * 0.68, sub.length * size * 0.3) + 20, h = size * 1.6 + size * 0.65;
  const ops = `${c} RG 2.2 w 1.5 1.5 ${n3(w - 3)} ${n3(h - 3)} re S BT /HB ${size} Tf ${c} rg 10 ${n3(h - size * 1.25)} Td ${winAnsiHex(lbl)} Tj ET ` +
    `BT /H ${size * 0.5} Tf ${c} rg 10 ${n3(size * 0.45)} Td ${winAnsiHex(sub)} Tj ET`;
  const d = base(doc, "Stamp", [x, y - h, x + w, y], color, who);
  set(doc, d, "Name", lbl.replace(/[^A-Za-zÄÖÜäöü]/g, ""));
  d.set(N("Contents"), PDFHexString.fromText(lbl));
  const st = doc.context.flateStream(ops, { Type: "XObject", Subtype: "Form", BBox: [0, 0, w, h], Resources: { Font: { HB: helvDict(doc, true), H: helvDict(doc) } } });
  d.set(N("AP"), doc.context.obj({ N: doc.context.register(st) }));
  return append(doc, pi, d);
}
/** Bild-Stempel (z. B. Signaturstempel) aus PNG-Bytes. */
export async function addImageStamp(doc, pi, rect, png, lbl, who) {
  const img = await doc.embedPng(png);
  const [x0, y0, x1, y1] = rect, w = x1 - x0, h = y1 - y0;
  const st = doc.context.flateStream(`q ${n3(w)} 0 0 ${n3(h)} 0 0 cm /Im0 Do Q`, { Type: "XObject", Subtype: "Form", BBox: [0, 0, w, h], Resources: { XObject: { Im0: img.ref } } });
  const d = base(doc, "Stamp", rect, RED, who);
  d.set(N("Contents"), PDFHexString.fromText(lbl));
  set(doc, d, "Name", "DSPSignatur");
  d.set(N("AP"), doc.context.obj({ N: doc.context.register(st) }));
  return append(doc, pi, d);
}

// ------------------------------------------------------------ Messen
export const fmtNum = (v, dd) => v.toLocaleString("de-CH", { minimumFractionDigits: dd, maximumFractionDigits: dd }).replace(/’/g, "'");
export const fmtScale = (n) => "1:" + (Math.abs(n - Math.round(n)) < 1e-6 ? Math.round(n) : n.toFixed(2).replace(/\.?0+$/, ""));
export function parseScale(t) {
  const m = String(t).replace(/\s/g, "").replace(",", ".").match(/^(?:([\d.]+):)?([\d.]+)$/);
  if (!m) return null;
  const a = m[1] ? parseFloat(m[1]) : 1, b = parseFloat(m[2]);
  return a > 0 && b > 0 ? b / a : null;
}
export const factor = (sc) => (PT_MM * sc.ratio) / UNITS[sc.unit];
export const fmtLen = (sc, pt) => `${fmtNum(pt * factor(sc), sc.decimals)} ${sc.unit}`;
export const fmtArea = (sc, pt2) => `${fmtNum(pt2 * factor(sc) ** 2, sc.decimals)} ${sc.unit}²`;
export const polyLen = (p, closed) => { let s = 0; for (let i = 1; i < p.length; i++) s += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (closed && p.length > 2) s += Math.hypot(p[0][0] - p.at(-1)[0], p[0][1] - p.at(-1)[1]); return s; };
export const polyArea = (p) => Math.abs(p.reduce((s, q, i) => { const r = p[(i + 1) % p.length]; return s + q[0] * r[1] - r[0] * q[1]; }, 0)) / 2;
export function calibrate(lenPt, real, unit) { return (real * UNITS[unit]) / (lenPt * PT_MM); }

function measureDict(doc, sc) {
  const ctx = doc.context;
  return ctx.obj({
    Type: "Measure", Subtype: "RL", R: PDFString.of(fmtScale(sc.ratio)),
    X: [ctx.obj({ Type: "NumberFormat", U: PDFString.of(sc.unit), C: factor(sc), D: 100, RT: PDFString.of("'") })],
    D: [ctx.obj({ Type: "NumberFormat", U: PDFString.of(sc.unit), C: 1, D: 100 })],
    A: [ctx.obj({ Type: "NumberFormat", U: PDFString.of(sc.unit + "²"), C: 1, D: 100 })],
    DSPRatio: sc.ratio,
  });
}
export function readScale(doc, pi) {
  const vp = doc.getPage(pi).node.lookupMaybe(N("VP"), PDFArray);
  if (!vp || !vp.size()) return null;
  const v = vp.lookup(0);
  const m = v instanceof PDFDict ? v.lookup(N("Measure")) : null;
  if (!(m instanceof PDFDict)) return null;
  const x = m.lookup(N("X"));
  const nf = x instanceof PDFArray ? x.lookup(0) : null;
  const unit = nf instanceof PDFDict ? text(doc, nf.get(N("U"))) || "m" : "m";
  let ratio = m.get(N("DSPRatio")) ? num(m.lookup(N("DSPRatio"))) : null;
  if (!ratio && nf instanceof PDFDict && UNITS[unit]) ratio = (num(nf.lookup(N("C"))) * UNITS[unit]) / PT_MM;
  return ratio ? { ratio, unit: UNITS[unit] ? unit : "m" } : null;
}
export function writeScale(doc, sc) {
  for (const page of doc.getPages()) {
    const b = page.getCropBox();
    page.node.set(N("VP"), doc.context.obj([doc.context.obj({ Type: "Viewport", BBox: [b.x, b.y, b.x + b.width, b.y + b.height], Name: PDFString.of(fmtScale(sc.ratio)), Measure: measureDict(doc, sc) })]));
  }
}
function textOps(t, x, y, ang, C) {
  if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
  const size = 9, w = t.length * size * 0.52, ca = Math.cos(ang), sa = Math.sin(ang);
  const tx = x - ca * w / 2, ty = y - sa * w / 2;
  return `q ${n3(ca)} ${n3(sa)} ${n3(-sa)} ${n3(ca)} ${n3(tx)} ${n3(ty)} cm 1 1 1 rg -2 -2 ${n3(w + 4)} ${size + 3} re f BT /Helv ${size} Tf ${C} rg 0 0 Td ${winAnsiHex(t)} Tj ET Q `;
}
export function addDistance(doc, pi, a, b, sc, color, who) {
  const C = color.map(n3).join(" "), w = 1;
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), t = 5, nx = -Math.sin(ang) * t, ny = Math.cos(ang) * t;
  const label = fmtLen(sc, Math.hypot(b[0] - a[0], b[1] - a[1]));
  let ops = `${C} RG ${w} w 1 J 1 j ${n3(a[0])} ${n3(a[1])} m ${n3(b[0])} ${n3(b[1])} l S ` +
    `${n3(a[0] - nx)} ${n3(a[1] - ny)} m ${n3(a[0] + nx)} ${n3(a[1] + ny)} l S ${n3(b[0] - nx)} ${n3(b[1] - ny)} m ${n3(b[0] + nx)} ${n3(b[1] + ny)} l S `;
  ops += textOps(label, (a[0] + b[0]) / 2 - Math.sin(ang) * 3, (a[1] + b[1]) / 2 + Math.cos(ang) * 3, ang, C);
  const pad = label.length * 9 * 0.6 + 10;
  const rect = [Math.min(a[0], b[0]) - pad, Math.min(a[1], b[1]) - pad, Math.max(a[0], b[0]) + pad, Math.max(a[1], b[1]) + pad];
  const d = base(doc, "Line", rect, color, who);
  set(doc, d, "L", [a[0], a[1], b[0], b[1]]);
  set(doc, d, "BS", { W: w, S: "S" });
  set(doc, d, "IT", "LineDimension");
  d.set(N("Cap"), PDFLib.PDFBool.True);
  d.set(N("Measure"), measureDict(doc, sc));
  d.set(N("Contents"), PDFHexString.fromText(label));
  const st = doc.context.flateStream(ops, { Type: "XObject", Subtype: "Form", BBox: rect, Resources: { Font: { Helv: helvDict(doc) } } });
  d.set(N("AP"), doc.context.obj({ N: doc.context.register(st) }));
  return append(doc, pi, d);
}
export function addPolyMeasure(doc, pi, P, sc, area, color, who) {
  const C = color.map(n3).join(" ");
  let path = `${n3(P[0][0])} ${n3(P[0][1])} m ` + P.slice(1).map((q) => `${n3(q[0])} ${n3(q[1])} l`).join(" ");
  if (area) path += " h";
  const label = area ? fmtArea(sc, polyArea(P)) : fmtLen(sc, polyLen(P));
  const cx = P.reduce((s, q) => s + q[0], 0) / P.length, cy = P.reduce((s, q) => s + q[1], 0) / P.length;
  const lx = area ? cx : (P[0][0] + P[1][0]) / 2, ly = area ? cy : (P[0][1] + P[1][1]) / 2 + 6;
  let ops = (area ? `q /GS0 gs ${C} rg ${path} f Q ` : "") + `${C} RG 1 w 1 J 1 j ${path} S ` + textOps(label, lx, ly, 0, C);
  const xs = P.map((q) => q[0]), ys = P.map((q) => q[1]), pad = label.length * 9 * 0.6 + 10;
  const rect = [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad];
  const d = base(doc, area ? "Polygon" : "PolyLine", rect, color, who);
  set(doc, d, "Vertices", P.flat());
  set(doc, d, "IT", area ? "PolygonDimension" : "PolyLineDimension");
  set(doc, d, "BS", { W: 1, S: "S" });
  d.set(N("Measure"), measureDict(doc, sc));
  d.set(N("Contents"), PDFHexString.fromText(label));
  const res = { Font: { Helv: helvDict(doc) } };
  if (area) res.ExtGState = { GS0: { Type: "ExtGState", ca: 0.15 } };
  const st = doc.context.flateStream(ops, { Type: "XObject", Subtype: "Form", BBox: rect, Resources: res });
  d.set(N("AP"), doc.context.obj({ N: doc.context.register(st) }));
  return append(doc, pi, d);
}

// ------------------------------------------------------------ Glätten / Glättung aufheben
const KEY_ANNOTS = "DSPFlatAnnots", KEY_STREAMS = "DSPFlatStreams", KEY_XOBJ = "DSPFlatXObjects";
function normalAP(doc, d) {
  const ap = d.lookup(N("AP"));
  if (!(ap instanceof PDFDict)) return null;
  const n = ap.get(N("N"));
  const nObj = n instanceof PDFRef ? doc.context.lookup(n) : n;
  if (nObj instanceof PDFStream) return n;
  if (nObj instanceof PDFDict) {
    const as = d.get(N("AS"));
    if (as instanceof PDFName && nObj.get(as)) return nObj.get(as);
  }
  return null;
}
function matMul(a, b) { return [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]]; }
function placement(doc, apRef, rect) {
  const ap = doc.context.lookup(apRef);
  const bbox = nums(doc, ap.dict.get(N("BBox")));
  const m = ap.dict.get(N("Matrix")) ? nums(doc, ap.dict.get(N("Matrix"))) : [1, 0, 0, 1, 0, 0];
  const pts = [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[2], bbox[3]], [bbox[0], bbox[3]]].map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const bx0 = Math.min(...xs), by0 = Math.min(...ys), bw = Math.max(...xs) - bx0 || 1, bh = Math.max(...ys) - by0 || 1;
  const sx = (rect[2] - rect[0]) / bw, sy = (rect[3] - rect[1]) / bh;
  const A = [sx, 0, 0, sy, rect[0] - bx0 * sx, rect[1] - by0 * sy];
  return matMul(m, A);
}
export const isFlattened = (doc, pi) => !!doc.getPage(pi).node.get(N(KEY_ANNOTS));
/** Brennt Anmerkungen ein. onlyKeys: Set von refKey (optional). */
export function flatten(doc, pi, onlyKeys) {
  const page = doc.getPage(pi), node = page.node, ctx = doc.context;
  const arr = node.lookupMaybe(N("Annots"), PDFArray);
  if (!arr || !arr.size()) return 0;
  const keep = [], burn = [];
  for (const r of arr.asArray()) {
    const d = r instanceof PDFRef ? ctx.lookup(r) : r;
    if (!(d instanceof PDFDict)) { keep.push(r); continue; }
    const fl = num(d.get(N("F")));
    if (SKIP.has(subtype(d)) || fl & (2 | 32) || (onlyKeys && !onlyKeys.has(refKey(r)))) { keep.push(r); continue; }
    const ap = normalAP(doc, d);
    if (!ap || !d.get(N("Rect"))) { keep.push(r); continue; }
    burn.push([r, d, ap]);
  }
  if (!burn.length) return 0;
  const popups = new Set(burn.map(([, d]) => d.get(N("Popup"))).filter((p) => p instanceof PDFRef).map(refKey));
  const keep2 = keep.filter((r) => !popups.has(refKey(r)));
  let res = node.lookupMaybe(N("Resources"), PDFDict);
  if (!res) { res = ctx.obj({}); node.set(N("Resources"), res); }
  let xo = res.lookupMaybe(N("XObject"), PDFDict);
  if (!xo) { xo = ctx.obj({}); res.set(N("XObject"), xo); }
  const existing = new Set(xo.keys().map((k) => k.asString()));
  let c = 0, parts = "/DSPFlat BMC\n";
  const names = [];
  for (const [r, d, ap] of burn) {
    while (existing.has(`/DSPFlat${c}`)) c++;
    const nm = `DSPFlat${c}`; existing.add("/" + nm); c++;
    let apRef = ap instanceof PDFRef ? ap : ctx.register(ap);
    const apObj = ctx.lookup(apRef);
    if (!apObj.dict.get(N("BBox"))) continue;
    xo.set(N(nm), apRef);
    names.push(N(nm));
    const m = placement(doc, apRef, rectOf(doc, d));
    parts += `q\n${m.map(n3).join(" ")} cm\n/${nm} Do\nQ\n`;
  }
  parts += "EMC\n";
  const pre = ctx.register(ctx.flateStream("q\n")), post = ctx.register(ctx.flateStream("Q\n" + parts));
  const cur = node.get(N("Contents"));
  const curObj = cur instanceof PDFRef ? ctx.lookup(cur) : cur;
  const list = curObj instanceof PDFArray ? curObj.asArray() : cur ? [cur] : [];
  node.set(N("Contents"), ctx.obj([pre, ...list, post]));
  const old = (k) => { const a = node.lookupMaybe(N(k), PDFArray); return a ? a.asArray() : []; };
  node.set(N(KEY_ANNOTS), ctx.obj([...old(KEY_ANNOTS), ...burn.map(([r]) => r), ...[...popups].map((k) => { const [o, g] = k.split(" ").map(Number); return PDFRef.of(o, g); })]));
  node.set(N(KEY_STREAMS), ctx.obj([...old(KEY_STREAMS), pre, post]));
  node.set(N(KEY_XOBJ), ctx.obj([...old(KEY_XOBJ), ...names]));
  node.set(N("Annots"), ctx.obj(keep2));
  return burn.length;
}
export function unflatten(doc, pi) {
  const node = doc.getPage(pi).node, ctx = doc.context;
  const saved = node.lookupMaybe(N(KEY_ANNOTS), PDFArray);
  if (!saved) return 0;
  const tracked = new Set((node.lookupMaybe(N(KEY_STREAMS), PDFArray)?.asArray() || []).map(refKey));
  const cur = node.get(N("Contents"));
  const curObj = cur instanceof PDFRef ? ctx.lookup(cur) : cur;
  const list = curObj instanceof PDFArray ? curObj.asArray() : cur ? [cur] : [];
  const curKeys = new Set(list.map(refKey));
  if (tracked.size && [...tracked].every((k) => curKeys.has(k))) {
    node.set(N("Contents"), ctx.obj(list.filter((r) => !tracked.has(refKey(r)))));
  } else {
    // Inhalt wurde von einem anderen Programm umgebaut: markierte Blöcke entfernen
    let all = list.map((r) => latin1(streamBytes(doc, r))).join("\n");
    const before = all;
    all = all.replace(/\/DSPFlat\s+BMC[\s\S]*?EMC/g, "");
    if (all === before) throw new Error(`Seite ${pi + 1}: eingebrannte Anmerkungen nicht mehr auffindbar`);
    node.set(N("Contents"), ctx.register(ctx.flateStream(all)));
  }
  const xo = node.lookupMaybe(N("Resources"), PDFDict)?.lookupMaybe(N("XObject"), PDFDict);
  if (xo) for (const n of node.lookupMaybe(N(KEY_XOBJ), PDFArray)?.asArray() || []) xo.delete(n);
  let arr = node.lookupMaybe(N("Annots"), PDFArray);
  if (!arr) { arr = ctx.obj([]); node.set(N("Annots"), arr); }
  for (const r of saved.asArray()) arr.push(r);
  for (const k of [KEY_ANNOTS, KEY_STREAMS, KEY_XOBJ]) node.delete(N(k));
  return saved.size();
}

// ------------------------------------------------------------ Seiten
export async function insertPages(doc, srcBytes, at, indices) {
  const src = await PDFDocument.load(srcBytes, { ignoreEncryption: true });
  const idx = indices || src.getPageIndices();
  const copied = await doc.copyPages(src, idx);
  copied.forEach((p, k) => doc.insertPage(at + k, p));
  return copied.length;
}
export function deletePages(doc, indices) { [...indices].sort((a, b) => b - a).forEach((i) => doc.removePage(i)); }
export function rotatePages(doc, indices, by) { for (const i of indices) { const p = doc.getPage(i); p.setRotation(degrees(((p.getRotation().angle + by) % 360 + 360) % 360)); } }
export async function extractPages(doc, indices) {
  const out = await PDFDocument.create();
  (await out.copyPages(doc, indices)).forEach((p) => out.addPage(p));
  return out.save();
}
export function movePage(doc, from, to) {
  if (from === to) return;
  const p = doc.getPage(from);
  doc.removePage(from);
  doc.insertPage(to, p);
}
export function parseRanges(t, n) {
  const out = [];
  for (const part of String(t).split(/[,;]/)) {
    const s = part.trim(); if (!s) continue;
    const m = s.match(/^(\d+)\s*-\s*(\d+)?$/);
    if (m) { const a = +m[1], b = m[2] ? +m[2] : n; for (let i = a; i <= b; i++) if (i >= 1 && i <= n) out.push(i - 1); }
    else if (/^\d+$/.test(s) && +s >= 1 && +s <= n) out.push(+s - 1);
    else throw new Error(`Ungültige Seitenangabe: ${s}`);
  }
  return out;
}

// ------------------------------------------------------------ Kopf-/Fusszeile, Wasserzeichen
export async function headerFooter(doc, opts) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages(), n = pages.length, now = new Date(), z = (v) => String(v).padStart(2, "0");
  const fill = (t, i) => t.replace(/\{seite\}/g, i + 1).replace(/\{seiten\}/g, n)
    .replace(/\{datum\}/g, `${z(now.getDate())}.${z(now.getMonth() + 1)}.${now.getFullYear()}`)
    .replace(/\{zeit\}/g, `${z(now.getHours())}:${z(now.getMinutes())}`).replace(/\{datei\}/g, opts.file || "");
  pages.forEach((p, i) => {
    const { width, height } = p.getSize();
    const size = opts.size || 9, m = opts.margin || 20;
    for (const [pos, t] of Object.entries(opts.texts)) {
      if (!t) continue;
      const s = fill(t, i), w = font.widthOfTextAtSize(s, size);
      const [v, h] = pos.split("-");
      const x = h === "l" ? m : h === "r" ? width - m - w : (width - w) / 2;
      const y = v === "o" ? height - m - size : m;
      p.drawText(s, { x, y, size, font, color: rgb(...(opts.color || [0, 0, 0])) });
    }
  });
}
export async function watermark(doc, t, opts = {}) {
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const p of doc.getPages()) {
    const { width, height } = p.getSize();
    const size = opts.size || Math.min(width, height) / Math.max(4, t.length * 0.6);
    const w = font.widthOfTextAtSize(t, size), ang = opts.diagonal === false ? 0 : Math.atan2(height, width);
    const cx = width / 2 - (Math.cos(ang) * w) / 2 + (Math.sin(ang) * size) / 3, cy = height / 2 - (Math.sin(ang) * w) / 2 - (Math.cos(ang) * size) / 3;
    p.drawText(t, { x: cx, y: cy, size, font, color: rgb(...(opts.color || RED)), opacity: opts.opacity ?? 0.2, rotate: degrees((ang * 180) / Math.PI) });
  }
}
export async function addPageText(doc, pi, x, y, t, size, color, fontName) {
  const font = await doc.embedFont(StandardFonts[fontName] || StandardFonts.Helvetica);
  const p = doc.getPage(pi);
  t.split("\n").forEach((ln, k) => p.drawText(ln, { x, y: y - size - k * size * 1.2, size, font, color: rgb(...color) }));
}

// ------------------------------------------------------------ Layer (Optional Content)
export function layers(doc) {
  const oc = doc.catalog.lookupMaybe(N("OCProperties"), PDFDict);
  if (!oc) return [];
  const ocgs = oc.lookupMaybe(N("OCGs"), PDFArray);
  const dd = oc.lookupMaybe(N("D"), PDFDict);
  const off = new Set((dd?.lookupMaybe(N("OFF"), PDFArray)?.asArray() || []).map(refKey));
  return (ocgs?.asArray() || []).map((r) => ({ ref: r, name: text(doc, doc.context.lookup(r).get(N("Name"))) || "Layer", on: !off.has(refKey(r)) }));
}
export function setLayer(doc, ref, on) {
  const oc = doc.catalog.lookupMaybe(N("OCProperties"), PDFDict);
  let dd = oc.lookupMaybe(N("D"), PDFDict);
  if (!dd) { dd = doc.context.obj({}); oc.set(N("D"), dd); }
  for (const key of ["ON", "OFF"]) {
    let a = dd.lookupMaybe(N(key), PDFArray);
    if (!a) { a = doc.context.obj([]); dd.set(N(key), a); }
    for (let i = a.size() - 1; i >= 0; i--) if (refKey(a.get(i)) === refKey(ref)) a.remove(i);
    if ((key === "ON") === on) a.push(ref);
  }
}

// ------------------------------------------------------------ Kommentarliste als CSV
export function commentsCSV(doc) {
  const rows = [["Seite", "Typ", "Autor", "Datum", "Text"]];
  doc.getPages().forEach((_, i) => {
    for (const a of annots(doc, i)) rows.push([i + 1, label(a.d), author(doc, a.d), text(doc, a.d.get(N("M"))).replace(/^D:(\d{4})(\d\d)(\d\d)(\d\d)(\d\d).*/, "$3.$2.$1 $4:$5"), contents(doc, a.d)]);
  });
  return "﻿" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\r\n");
}
