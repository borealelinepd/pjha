/* Safety app form engine: draws a form from a list of sections, saves it on the phone as you go, signs, makes the
   PDF and sends it to the Boreal API (repo boreal-api, src/apps/safety.js). Used by hazard.html and safestart.html.
   The PJHA (index.html) has its own copy of these parts and doesn't use this file.

   SafetyForm({
     key, title, short, submit (API url), test (true = test copy), sections: [{ id, t, hint, f: [field] }],
     jobRows: [[label, id]], sub: () => [..] (PDF/header line), subject(), filename(), record(), unitEmail()
   })
   Field: { id, l (label), t: date|time|text|email|tel|textarea|radio|checks|name|photos|att, req, o (options),
            row, def, list, hint, ph, clear (emptied by "Start next form"), me (fill with the signed-in name) } */
window.SafetyForm = function (cfg) {
"use strict";
const $ = (i) => document.getElementById(i);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const S = cfg.sections, all = S.flatMap((s) => s.f), frm = $("frm");
const KEY = cfg.key, PHOTO_KEY = cfg.key + "-photos", HKEY = cfg.key + "-history", HMAX = 15, MAX_PHOTOS = 6;
let atts = [], photos = [], autoEmail = "", lastDay = "";

/* ---------- draw the form ---------- */
function opt(f, o, type) { return `<label class="ck"><input type="${type}" name="${f.id}" value="${esc(o)}"><span>${esc(o)}</span></label>`; }
function nameIn(id) { return `<div class="two"><input type="text" name="${id}_first" placeholder="First" autocomplete="off" list="dlNames"><input type="text" name="${id}_last" placeholder="Last" autocomplete="off"></div>`; }
function body(f) {
  const id = f.id;
  switch (f.t) {
    case "textarea": return `<textarea name="${id}" id="${id}"${f.ph ? ` placeholder="${esc(f.ph)}"` : ""}></textarea>`;
    case "name": return nameIn(id);
    case "att": return `<div id="attList"></div><button type="button" class="add" id="addAtt">+ Add signature</button>`;
    case "photos": return `<div class="photos" id="photoList"></div><label class="add" id="addPhoto">+ Add photo<input type="file" accept="image/*" multiple id="photoIn"></label>`;
    case "checks": case "radio": {
      const ty = f.t == "radio" ? "radio" : "checkbox";
      return `<div class="opts${f.row ? " row" : ""}">${f.o.map((o) => opt(f, o, ty)).join("")}</div>`;
    }
    default: return `<input type="${f.t}" name="${id}" id="${id}"${f.t == "text" || f.t == "tel" ? ' autocomplete="off"' : ""}${f.ph ? ` placeholder="${esc(f.ph)}"` : ""}${f.list ? ` list="${f.list}"` : ""}>`;
  }
}
function fld(f) {
  const lab = f.l ? `<span class="lab">${esc(f.l)}${f.req ? '<b class="rq">*</b>' : ""}</span>` : "";
  return `<div class="f" data-id="${f.id}" data-t="${f.t}"${f.req ? ' data-req="1"' : ""}>${lab}${f.hint ? `<p class="hint">${esc(f.hint)}</p>` : ""}${body(f)}</div>`;
}
frm.innerHTML = S.map((s, i) => `<section id="${s.id}"><h2><i>${i + 1}</i>${esc(s.t)}</h2>${s.hint ? `<p class="hint">${esc(s.hint)}</p>` : ""}${s.f.map(fld).join("")}</section>`).join("");
if ($("nav")) $("nav").innerHTML = S.map((s, i) => `<a href="#${s.id}">${i + 1}. ${esc(s.nav || s.t.split(" ")[0])}</a>`).join("");
const q = (n) => frm.querySelector(`[name="${n}"]`);
const vals = (n) => [...frm.querySelectorAll(`[name="${n}"]`)].filter((e) => (e.type != "checkbox" && e.type != "radio") || e.checked).map((e) => e.value).filter((v) => v !== "");

/* ---------- workers' signatures (same signing screen as the PJHA) ---------- */
function chip(d) {
  return d && d.sig
    ? `<span><b>${esc(d.first + " " + d.last)}</b><small>Tap to change</small></span><span class="im"><img alt="Signature of ${esc(d.first + " " + d.last)}" src="${d.sig}"></span>`
    : `<span><b>${esc(d.first + " " + d.last)}</b><small>Tap to sign</small></span><span class="im">Sign</span>`;
}
function paint() {
  const L = $("attList");
  if (L) L.innerHTML = atts.map((a, i) => `<div class="card"><button type="button" class="signer${a.sig ? " has" : ""}" data-att="${i}">${chip(a)}</button><button type="button" class="rm" data-rm="${i}" aria-label="Remove ${esc(a.first)}">Remove</button></div>`).join("");
  const P = $("photoList");
  if (P) {
    P.innerHTML = photos.map((p, i) => `<figure><img alt="Photo ${i + 1}" src="${p.data}"><button type="button" data-rmp="${i}">Remove</button></figure>`).join("");
    $("addPhoto").hidden = photos.length >= MAX_PHOTOS;
  }
}
const dpr = Math.max(1, window.devicePixelRatio || 1);
const M = $("sm"), cv = M.querySelector("canvas"), cx = cv.getContext("2d"), smF = $("smF"), smL = $("smL"), smE = $("smE"), smE1 = $("smE1"), st1 = $("st1"), st2 = $("st2");
let cur = null, on = false, lx = 0, ly = 0, dirty = false, prev = null, wakeLock = null;
function pen() { cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.lineWidth = 2.6; cx.lineCap = "round"; cx.lineJoin = "round"; cx.strokeStyle = "#111"; cx.fillStyle = "#111"; }
function loadPrev() { cx.clearRect(0, 0, cv.width, cv.height); if (!prev) return; const im = new Image(); im.onload = () => { if (dirty) return; const r = cv.getBoundingClientRect(), s = Math.min(r.width * .85 / im.width, r.height * .6 / im.height, 1.6); cx.drawImage(im, (r.width - im.width * s) / 2, r.height * .74 - im.height * s, im.width * s, im.height * s); }; im.src = prev; }
function fit() {
  const r = cv.getBoundingClientRect(); if (!r.width) return;
  if (!dirty) { cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); pen(); loadPrev(); return; }
  let tmp = null; if (cv.width > 1) { tmp = document.createElement("canvas"); tmp.width = cv.width; tmp.height = cv.height; tmp.getContext("2d").drawImage(cv, 0, 0); }
  cv.width = Math.round(r.width * dpr); cv.height = Math.round(r.height * dpr); if (tmp) { const s = Math.min(cv.width / tmp.width, cv.height / tmp.height, 1); cx.drawImage(tmp, 0, 0, tmp.width * s, tmp.height * s); } pen();
}
new ResizeObserver(() => { if (!M.hidden && !st2.hidden) fit(); }).observe(cv);
function step(n) { st1.hidden = n != 1; st2.hidden = n != 2; }
async function awake(want) {
  try {
    if (want && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request("screen"); wakeLock.addEventListener("release", () => { wakeLock = null; }); if (M.hidden) awake(false); }
    else if (!want && wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
  } catch (_) {}
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState == "visible" && !M.hidden) awake(true); });
function openSign(i) {
  cur = i; const d = atts[i];
  $("smT").textContent = `${cfg.signerWord || "Worker"} ${i + 1}`;
  smF.value = d ? d.first : ""; smL.value = d ? d.last : ""; smE.textContent = ""; smE1.textContent = "";
  prev = d ? d.sig : null; dirty = false;
  M.hidden = false; document.body.classList.add("lock"); step(1); awake(true);
  if (!d) smF.focus({ preventScroll: true });
}
function toPad() {
  const first = smF.value.trim(), last = smL.value.trim();
  if (!first || !last) { smE1.textContent = "Enter first and last name."; (first ? smL : smF).focus(); return; }
  if (document.activeElement) document.activeElement.blur();
  $("smWho").textContent = first + " " + last; smE.textContent = ""; step(2); cv.width = 1; fit();
}
function closeSign() { M.hidden = true; document.body.classList.remove("lock"); cur = null; awake(false); }
$("smGo").addEventListener("click", toPad);
[smF, smL].forEach((i) => i.addEventListener("input", () => (smE1.textContent = "")));
smF.addEventListener("keydown", (e) => { if (e.key == "Enter") { e.preventDefault(); smL.focus(); } });
smL.addEventListener("keydown", (e) => { if (e.key == "Enter") { e.preventDefault(); toPad(); } });
$("smBack").addEventListener("click", () => { step(1); smE1.textContent = ""; });
const pt = (e) => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
cv.addEventListener("pointerdown", (e) => { on = true; dirty = true; try { cv.setPointerCapture(e.pointerId); } catch (_) {} [lx, ly] = pt(e); cx.beginPath(); cx.arc(lx, ly, 1.2, 0, 7); cx.fill(); e.preventDefault(); });
cv.addEventListener("pointermove", (e) => { if (!on) return; const [x, y] = pt(e); cx.beginPath(); cx.moveTo(lx, ly); cx.lineTo(x, y); cx.stroke(); lx = x; ly = y; e.preventDefault(); });
["pointerup", "pointercancel"].forEach((n) => cv.addEventListener(n, () => (on = false)));
function exportSig() {
  const w = cv.width, h = cv.height, px = cx.getImageData(0, 0, w, h).data; let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null; const p = 8 * dpr; x0 = Math.max(0, x0 - p); y0 = Math.max(0, y0 - p); x1 = Math.min(w, x1 + p); y1 = Math.min(h, y1 + p);
  const cw = x1 - x0, ch = y1 - y0, s = Math.min(1, 500 / cw, 200 / ch), o = document.createElement("canvas"); o.width = Math.max(1, Math.round(cw * s)); o.height = Math.max(1, Math.round(ch * s));
  o.getContext("2d").drawImage(cv, x0, y0, cw, ch, 0, 0, o.width, o.height); return o.toDataURL("image/png");
}
$("smC").addEventListener("click", () => { prev = null; dirty = false; cx.save(); cx.setTransform(1, 0, 0, 1, 0, 0); cx.clearRect(0, 0, cv.width, cv.height); cx.restore(); });
$("smX").addEventListener("click", closeSign);
document.addEventListener("keydown", (e) => { if (e.key == "Escape" && !M.hidden) closeSign(); });
$("smS").addEventListener("click", () => {
  const first = smF.value.trim(), last = smL.value.trim();
  if (!first || !last) { step(1); smE1.textContent = "Enter first and last name."; return; }
  const sig = exportSig(); if (!sig) { smE.textContent = "Please sign in the box."; return; }
  atts[cur] = { first, last, sig }; frm.querySelector('.f[data-t="att"]').classList.remove("bad");
  closeSign(); paint(); save();
});

/* ---------- photos: made smaller on the phone (longest side 1280 px, JPEG) before they're kept or sent ---------- */
function shrink(file) {
  return new Promise((ok) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      const s = Math.min(1, 1280 / Math.max(im.naturalWidth, im.naturalHeight)), c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(im.naturalWidth * s)); c.height = Math.max(1, Math.round(im.naturalHeight * s));
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); ok({ data: c.toDataURL("image/jpeg", .72), w: c.width, h: c.height });
    };
    im.onerror = () => { URL.revokeObjectURL(url); ok(null); };
    im.src = url;
  });
}
function savePhotos() {
  try { localStorage.setItem(PHOTO_KEY, JSON.stringify(photos)); return true; } catch (_) { return false; }
}
if ($("photoIn")) $("photoIn").addEventListener("change", async (e) => {
  const files = [...e.target.files]; e.target.value = "";
  let bad = 0;
  for (const f of files) {
    if (photos.length >= MAX_PHOTOS) break;
    const p = await shrink(f); if (!p) { bad++; continue; }
    p.name = `photo-${photos.length + 1}.jpg`; photos.push(p);
  }
  paint();
  const kept = savePhotos();
  status.textContent = bad ? "One of those files isn’t a photo this phone can read" : files.length > photos.length && photos.length >= MAX_PHOTOS ? `Up to ${MAX_PHOTOS} photos` : kept ? "Photo added" : "Photo added – it isn’t saved on this phone, so send before closing";
});

frm.addEventListener("click", (e) => {
  const a = e.target.closest("[data-att]"), r = e.target.closest("[data-rm]"), rp = e.target.closest("[data-rmp]");
  if (a) openSign(+a.dataset.att);
  else if (e.target.closest("#addAtt")) openSign(atts.length);
  else if (rp) { photos.splice(+rp.dataset.rmp, 1); photos.forEach((p, i) => (p.name = `photo-${i + 1}.jpg`)); paint(); savePhotos(); }
  else if (r) { if (r.dataset.arm) { atts.splice(+r.dataset.rm, 1); paint(); save(); } else { r.dataset.arm = 1; r.textContent = "Confirm"; setTimeout(() => { if (r.isConnected) { delete r.dataset.arm; r.textContent = "Remove"; } }, 3000); } }
});

/* ---------- saved on this phone as you go ---------- */
const status = $("status"); let t;
function today() { const d = new Date(), z = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; }
function now() { const d = new Date(), z = (n) => String(n).padStart(2, "0"); return `${z(d.getHours())}:${z(d.getMinutes())}`; }
function snapshot() {
  const st = {};
  frm.querySelectorAll("[name]").forEach((e) => { if (e.type == "file") return; if (e.type == "checkbox" || e.type == "radio") { st[e.name] = st[e.name] || []; if (e.checked) st[e.name].push(e.value); } else st[e.name] = e.value; });
  return { st, atts, autoEmail, day: today() };
}
function save() { clearTimeout(t); t = setTimeout(() => { lastDay = today(); try { localStorage.setItem(KEY, JSON.stringify(snapshot())); status.textContent = "Saved on this device " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); } catch (_) { status.textContent = "Can’t save on this device – finish before closing"; } }, 300); }
function restore(d) {
  atts = d.atts || []; autoEmail = d.autoEmail || "";
  for (const [n, v] of Object.entries(d.st || {})) frm.querySelectorAll(`[name="${n}"]`).forEach((e) => { if (e.type == "checkbox" || e.type == "radio") e.checked = Array.isArray(v) && v.includes(e.value); else if (!Array.isArray(v)) e.value = v; });
}
function setNow() { if (q("date")) q("date").value = today(); if (q("time")) q("time").value = now(); }
function defaults() { setNow(); all.forEach((f) => { if (f.def) frm.querySelector(`[name="${f.id}"]`).value = f.def; }); }
/* Next form: answers stay except the ones marked clear (e.g. the hazard and its photos); signatures go. */
function nextForm() {
  atts.forEach((a) => (a.sig = ""));
  all.filter((f) => f.clear).forEach((f) => {
    if (f.t == "photos") { photos = []; savePhotos(); return; }
    frm.querySelectorAll(`[name="${f.id}"]`).forEach((e) => { if (e.type == "checkbox" || e.type == "radio") e.checked = false; else e.value = ""; });
  });
  setNow();
}
let saved = null; try { saved = JSON.parse(localStorage.getItem(KEY)); } catch (_) {}
try { const p = JSON.parse(localStorage.getItem(PHOTO_KEY)); if (Array.isArray(p)) photos = p.slice(0, MAX_PHOTOS); } catch (_) {}
if (saved) { restore(saved); if (saved.day !== today()) { atts.forEach((a) => (a.sig = "")); setNow(); status.textContent = "Ready for today – signatures cleared"; } else status.textContent = "Draft restored"; } else defaults();
lastDay = today();
document.addEventListener("visibilitychange", () => { if (document.visibilityState == "visible" && lastDay !== today()) { atts.forEach((a) => (a.sig = "")); setNow(); paint(); save(); status.textContent = "New day – date updated, signatures cleared"; } });
const topB = $("top");
if (topB) { window.addEventListener("scroll", () => { topB.hidden = window.scrollY < 600; }, { passive: true }); topB.addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" })); }
paint();

frm.addEventListener("input", (e) => {
  if (/_first$/.test(e.target.name || "")) splitPick(e.target, frm.querySelector(`[name="${e.target.name.replace(/_first$/, "_last")}"]`));
  if (e.target.name == "unit" && q("unitEmail")) { const m = e.target.value.match(/\d+/), em = q("unitEmail"); if (em.value === "" || em.value === autoEmail) { autoEmail = m ? `borealpd${m[0]}@bonnettsenergy.com` : ""; em.value = autoEmail; } }
  e.target.closest(".f")?.classList.remove("bad"); save();
});
frm.addEventListener("change", save);

/* ---------- pick lists: employees and units (Boreal API, kept on the phone), and earlier answers ---------- */
const PEOPLE_URL = "https://api.borealpd.com/pjha/people", PKEY = "pjha-people";
let people = { names: [], units: [] }, hist = {};
try { hist = JSON.parse(localStorage.getItem(HKEY)) || {}; } catch (_) {}
const ops = (a) => [...new Map(a.filter(Boolean).map((v) => [v.toLowerCase(), v])).values()].map((v) => `<option value="${esc(v)}"></option>`).join("");
const histBoxes = () => [...frm.querySelectorAll("input[type=text],input[type=email],input[type=tel]")].filter((e) => !/_(first|last)$/.test(e.name) && e.name != "unit");
function fillLists(p) { people = p; $("dlNames").innerHTML = ops([...(hist.__names || []), ...p.names]); $("dlUnits").innerHTML = ops([...(hist.__units || []), ...p.units]); }
function histLists() { let h = ""; histBoxes().forEach((e) => { const id = "h_" + e.name; e.setAttribute("list", id); h += `<datalist id="${id}">${ops(hist[e.name] || [])}</datalist>`; }); $("dlHist").innerHTML = h; fillLists(people); }
function remember() {
  const add = (k, v) => { v = String(v || "").trim().replace(/\s+/g, " "); if (!v || v.length > 200) return; hist[k] = [v, ...(hist[k] || []).filter((x) => x.toLowerCase() != v.toLowerCase())].slice(0, HMAX); };
  histBoxes().forEach((e) => add(e.name, e.value));
  if (q("unit")) add("__units", q("unit").value);
  all.filter((f) => f.t == "name").forEach((f) => add("__names", `${q(f.id + "_first").value} ${q(f.id + "_last").value}`));
  atts.forEach((d) => add("__names", d.first + " " + d.last));
  try { localStorage.setItem(HKEY, JSON.stringify(hist)); } catch (_) {}
  histLists();
}
try { const c = JSON.parse(localStorage.getItem(PKEY)); if (c && Array.isArray(c.names)) fillLists({ names: c.names, units: c.units || [] }); } catch (_) {}
fetch(PEOPLE_URL, { credentials: "include" }).then((r) => r.json()).then((j) => { if (j && j.ok && Array.isArray(j.names)) { const p = { names: j.names, units: Array.isArray(j.units) ? j.units : [] }; fillLists(p); try { localStorage.setItem(PKEY, JSON.stringify(p)); } catch (_) {} } }).catch(() => {});
function splitPick(f, l) { if (!f || !l) return; const v = f.value.trim().replace(/\s+/g, " ").toLowerCase(); if (!v.includes(" ")) return; const hit = people.names.find((n) => n.toLowerCase() == v); if (!hit) return; const i = hit.indexOf(" "); f.value = hit.slice(0, i); l.value = hit.slice(i + 1); }
smF.addEventListener("input", () => splitPick(smF, smL)); histLists();
/* The signed-in person's name goes in an empty name box marked me (e.g. Employee Name). */
addEventListener("borealsignin", (e) => {
  const u = e.detail, w = $("who"); if (w) { w.hidden = !u; if (u) { w.innerHTML = ""; w.append("Signed in as ", Object.assign(document.createElement("b"), { textContent: u.name || u.email })); } }
  if (!u || !u.name) return;
  all.filter((f) => f.me && f.t == "name").forEach((f) => { const a = q(f.id + "_first"), b = q(f.id + "_last"); if (a.value || b.value) return; const i = u.name.trim().indexOf(" "); a.value = i > 0 ? u.name.trim().slice(0, i) : u.name.trim(); b.value = i > 0 ? u.name.trim().slice(i + 1) : ""; save(); });
});
if (window.BorealSignin && BorealSignin.user) dispatchEvent(new CustomEvent("borealsignin", { detail: BorealSignin.user }));

/* ---------- check before sending ---------- */
function filled(el) {
  const t = el.dataset.t, id = el.dataset.id;
  if (t == "name") return vals(id + "_first").length && vals(id + "_last").length;
  if (t == "att") return atts.length > 0 && atts.every((a) => a.sig);
  if (t == "photos") return photos.length > 0;
  return vals(id).length > 0;
}
function validate() {
  let first = null; frm.querySelectorAll(".err").forEach((e) => e.remove());
  frm.querySelectorAll(".f[data-req]").forEach((el) => {
    const ok = filled(el); el.classList.toggle("bad", !ok);
    if (!ok) { el.insertAdjacentHTML("beforeend", `<div class="err">${el.dataset.t == "att" ? (atts.length ? "Everyone added needs to sign – or remove anyone who isn’t here" : "Add at least one signature") : "This field is required"}</div>`); first = first || el; }
  });
  frm.querySelectorAll("input[type=email]").forEach((e) => { if (e.value && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e.value)) { const el = e.closest(".f"); el.classList.add("bad"); el.insertAdjacentHTML("beforeend", '<div class="err">Check this email address</div>'); first = first || el; } });
  return first;
}

/* ---------- answers ---------- */
const fmtD = (s) => { if (!s) return ""; const [y, m, d] = s.split("-"); return `${d}/${m}/${y}`; };
function fv(f) {
  if (f.t == "name") return `${vals(f.id + "_first")} ${vals(f.id + "_last")}`.trim();
  if (f.t == "att" || f.t == "photos") return null;
  const v = vals(f.id);
  return f.t == "checks" ? v : v.join(", ");
}
function gv(id) { const f = all.find((f) => f.id == id); if (!f) return ""; const v = fv(f); return f.t == "date" ? fmtD(v) : Array.isArray(v) ? v.join("; ") : v || ""; }
const label = (f) => (f.pl || f.l || f.id).replace(/[:\s]+$/, "");
function text() {
  const L = [];
  S.forEach((s, i) => {
    L.push("", `${i + 1}. ${s.t.toUpperCase()}`);
    s.f.forEach((f) => {
      if (f.t == "att") { atts.forEach((a, n) => L.push(`${cfg.signerWord || "Worker"} ${n + 1}: ${a.first} ${a.last}${a.sig ? " (signed)" : " (not signed)"}`)); return; }
      if (f.t == "photos") { if (photos.length) L.push(`Photos: ${photos.length} (in the PDF)`); return; }
      const v = gv(f.id); if (v) L.push(`${label(f)}: ${v}`);
    });
    if (s.always && L[L.length - 1] === `${i + 1}. ${s.t.toUpperCase()}`) L.push("Nothing ticked");
  });
  return cfg.title.toUpperCase() + L.join("\n");
}
const api = { gv, vals, fv: (id) => fv(all.find((f) => f.id == id)), atts: () => atts, photos: () => photos, fmtD };

/* ---------- PDF (same writer as the PJHA, one column) ---------- */
const FW_H = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,350,556,350,222,556,333,1000,556,556,333,1000,667,333,1000,350,611,350,350,222,222,333,333,350,556,1000,333,1000,500,333,944,350,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
const FW_B = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,350,556,350,278,556,500,1000,556,556,333,1000,667,333,1000,350,611,350,350,278,278,500,500,350,556,1000,333,1000,556,333,944,350,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];
const CP = { 0x20AC: 128, 0x201A: 130, 0x0192: 131, 0x201E: 132, 0x2026: 133, 0x2020: 134, 0x2021: 135, 0x02C6: 136, 0x2030: 137, 0x0160: 138, 0x2039: 139, 0x0152: 140, 0x017D: 142, 0x2018: 145, 0x2019: 146, 0x201C: 147, 0x201D: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151, 0x02DC: 152, 0x2122: 153, 0x0161: 154, 0x203A: 155, 0x0153: 156, 0x017E: 158, 0x0178: 159 };
function enc(s) { let o = ""; for (const ch of String(s)) { const u = ch.codePointAt(0); o += String.fromCharCode(u < 128 || (u >= 160 && u < 256) ? u : CP[u] || (u == 0x2212 ? 45 : u == 0x2265 ? 62 : u == 0x2264 ? 60 : 63)); } return o; }
function tw(s, b, sz) { const tb = b ? FW_B : FW_H, e = enc(s); let w = 0; for (let i = 0; i < e.length; i++) w += tb[e.charCodeAt(i)] || 556; return w * sz / 1000; }
function pstr(e) { return "(" + e.replace(/[\\()]/g, "\\$&").replace(/\r/g, "").replace(/[\x80-\xff]/g, (c) => "\\" + c.charCodeAt(0).toString(8).padStart(3, "0")) + ")"; }
const PW = 612, PH = 792, MX = 36, MT = 30, MB = 42, WW = PW - 2 * MX, CHH = PH - MT - MB;
const C_OR = [1, .42, .1], C_ORT = [.76, .31, .05], C_INK = [0, 0, 0], C_GR = [.33, .33, .33], C_LN = [.73, .73, .73];
const FS = 9, LH = 11.8;
function wrap(runs, maxW, sz) {
  const lines = [[]]; let x = 0;
  const nl = () => { const L = lines[lines.length - 1]; while (L.length && /^\s+$/.test(L[L.length - 1].t)) L.pop(); lines.push([]); x = 0; };
  for (const r of runs) {
    for (let p of String(r.t).replace(/\r/g, "").split(/(\n| +)/)) {
      if (!p) continue; if (p == "\n") { nl(); continue; }
      if (/^ +$/.test(p)) { if (x > 0) { lines[lines.length - 1].push({ t: " ", b: r.b, x }); x += tw(" ", r.b, sz); } continue; }
      let pw = tw(p, r.b, sz);
      if (x + pw > maxW && x > 0) nl();
      while (pw > maxW) { let k = p.length; while (k > 1 && tw(p.slice(0, k), r.b, sz) > maxW) k--; lines[lines.length - 1].push({ t: p.slice(0, k), b: r.b, x }); nl(); p = p.slice(k); pw = tw(p, r.b, sz); }
      lines[lines.length - 1].push({ t: p, b: r.b, x }); x += pw;
    }
  }
  const L = lines[lines.length - 1]; while (L.length && /^\s+$/.test(L[L.length - 1].t)) L.pop();
  return lines;
}
function Ops() { this.s = ""; }
Ops.prototype = {
  col(c, stroke) { this.s += c.map((v) => +v.toFixed(3)).join(" ") + (stroke ? " RG\n" : " rg\n"); return this; },
  text(tx, x, y, sz, b, c) { this.col(c || C_INK); this.s += `BT /${b ? "F2" : "F1"} ${sz} Tf 1 0 0 1 ${x.toFixed(2)} ${(PH - y).toFixed(2)} Tm ${pstr(enc(tx))} Tj ET\n`; return this; },
  lines(L, x, y, sz, lh, c) { L.forEach((ln, i) => ln.forEach((w) => { if (w.t != " ") this.text(w.t, x + w.x, y + sz * .8 + i * lh, sz, w.b, c); })); return this; },
  line(x1, y1, x2, y2, c, lw) { this.col(c, 1); this.s += `${lw} w ${x1.toFixed(2)} ${(PH - y1).toFixed(2)} m ${x2.toFixed(2)} ${(PH - y2).toFixed(2)} l S\n`; return this; },
  rect(x, y, w, h, c, lw) { this.col(c, 1); this.s += `${lw} w ${x.toFixed(2)} ${(PH - y - h).toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S\n`; return this; },
  check(x, y) { this.col(C_ORT, 1); const Y = (v) => (PH - v).toFixed(2); this.s += `1.2 w 1 J 1 j ${(x + .5).toFixed(2)} ${Y(y - 3)} m ${(x + 2.8).toFixed(2)} ${Y(y - .6)} l ${(x + 7).toFixed(2)} ${Y(y - 6.6)} l S 0 J 0 j\n`; return this; },
  img(name, x, y, w, h) { this.s += `q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} ${x.toFixed(2)} ${(PH - y - h).toFixed(2)} cm /${name} Do Q\n`; return this; },
};
function toJpeg(src) {
  return new Promise((ok) => {
    if (!src) return ok(null);
    const im = new Image();
    im.onload = () => { const c = document.createElement("canvas"); c.width = im.naturalWidth || 1; c.height = im.naturalHeight || 1; const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0); ok({ w: c.width, h: c.height, data: atob(c.toDataURL("image/jpeg", .92).split(",")[1]) }); };
    im.onerror = () => ok(null); im.src = src;
  });
}
const bText = (runs, o = {}) => (w) => { const sz = o.sz || FS, lh = o.lh || LH, L = wrap(runs, w, sz); return { h: L.length * lh, draw: (op, x, y) => op.lines(L, x, y, sz, lh, o.c) }; };
function bItem(f) {
  const v = fv(f); if (v == null || (Array.isArray(v) && !v.length) || v === "") return null;
  const val = f.t == "date" ? fmtD(v) : v, lab = label(f);
  if (!Array.isArray(val)) return f.t == "textarea" ? stack([bText([{ t: lab, b: 1 }]), bText([{ t: val, b: 0 }])]) : bText([{ t: lab + ": ", b: 1 }, { t: val, b: 0 }]);
  return (w) => {
    const H = wrap([{ t: lab, b: 1 }], w, FS), rows = val.map((tx) => wrap([{ t: tx, b: 0 }], w - 12, FS));
    const h = H.length * LH + 1.5 + rows.reduce((a, r) => a + r.length * LH + 1, 0);
    return { h, draw: (o, x, y) => { o.lines(H, x, y, FS, LH); let yy = y + H.length * LH + 1.5; rows.forEach((r) => { o.check(x, yy + FS * .8); o.lines(r, x + 12, yy, FS, LH); yy += r.length * LH + 1; }); } };
  };
}
const bHead = (tx) => (w) => { const L = wrap([{ t: tx, b: 1 }], w, 11); const h = L.length * 13.5 + 6; return { h, draw: (o, x, y) => { o.lines(L, x, y, 11, 13.5); o.line(x, y + h - 3, x + w, y + h - 3, C_OR, 1.5); } }; };
function stack(parts) { parts = parts.filter(Boolean); return (w) => { const m = parts.map((p) => p(w)); return { h: m.reduce((a, b) => a + b.h, 0), draw: (o, x, y) => { let yy = y; m.forEach((b) => { b.draw(o, x, yy); yy += b.h; }); } }; }; }
const gap = (h) => () => ({ h, draw() {} });
function bSigs(list, per, imgs) {
  return (w) => {
    const g = 8, bw = (w - g * (per - 1)) / per, bh = 52;
    return { h: bh, draw: (o, x, y) => list.forEach((s, i) => {
      const bx = x + i * (bw + g); o.rect(bx, y, bw, bh, C_LN, .6); const im = s.d && s.d.sig && imgs[s.key];
      if (im) { const ih = 26, iw = Math.min(bw - 10, ih * im.w / im.h), ihh = iw * im.h / im.w; o.img(s.key, bx + (bw - iw) / 2, y + 3 + (ih - ihh) / 2, iw, ihh); }
      o.line(bx + 5, y + 31, bx + bw - 5, y + 31, [.55, .55, .55], .5);
      let tn = s.d ? s.d.first + " " + s.d.last : ""; while (tn && tw(tn, 0, 8.5) > bw - 10) tn = tn.slice(0, -1); if (tn) o.text(tn, bx + 5, y + 40.5, 8.5, 0);
      let rl = s.role + (s.d && s.d.sig ? "" : " - not signed"); while (rl && tw(rl, 0, 7) > bw - 10) rl = rl.slice(0, -1); o.text(rl, bx + 5, y + 48.5, 7, 0, C_GR);
    }) };
  };
}
function bPhotos(list, imgs) {
  return (w) => {
    const g = 10, bw = (w - g) / 2, bh = 190;
    return { h: bh, draw: (o, x, y) => list.forEach((p, i) => {
      const im = imgs[p.key]; if (!im) return; const s = Math.min(bw / im.w, bh / im.h), iw = im.w * s, ih = im.h * s, bx = x + i * (bw + g);
      o.img(p.key, bx + (bw - iw) / 2, y + (bh - ih) / 2, iw, ih); o.rect(bx + (bw - iw) / 2, y + (bh - ih) / 2, iw, ih, C_LN, .5);
    }) };
  };
}
function bJob() {
  return (w) => {
    const rows = []; for (let i = 0; i < cfg.jobRows.length; i += 4) rows.push(cfg.jobRows.slice(i, i + 4));
    const cw = w / 4, cells = rows.map((r) => r.map(([l, id]) => ({ l, L: wrap([{ t: typeof id == "function" ? id(api) : gv(id), b: 0 }], cw - 9, 8.5) })));
    const rh = cells.map((r) => Math.max(...r.map((c) => c.L.length || 1)) * LH + 13);
    return { h: rh.reduce((a, b) => a + b, 0), draw: (o, x, y) => { let yy = y; cells.forEach((r, ri) => { for (let i = 0; i < 4; i++) { o.rect(x + i * cw, yy, cw, rh[ri], C_LN, .6); const c = r[i]; if (c) { o.text(c.l, x + i * cw + 4.5, yy + 8.5, 6.5, 1, C_GR); o.lines(c.L, x + i * cw + 4.5, yy + 11, 8.5, LH); } } yy += rh[ri]; }); } };
  };
}
function bTop(logo) {
  return (w) => {
    const lw = 70, lh2 = logo ? lw * logo.h / logo.w : 0, tx = lw + 12, T = wrap([{ t: cfg.title, b: 1 }], w - tx, 16), sub = cfg.sub(api).filter(Boolean).join("  ·  ");
    const th = T.length * 18 + (sub ? 12 : 0), h = Math.max(lh2, th) + 8;
    return { h: h + 4, draw: (o, x, y) => { if (logo) o.img("Logo", x, y + (h - 8 - lh2) / 2, lw, lh2); const ty = y + (h - 8 - th) / 2; o.lines(T, x + tx, ty, 16, 18); if (sub) o.text(sub, x + tx, ty + T.length * 18 + 8, 8.5, 0, C_GR); o.line(x, y + h, x + w, y + h, C_OR, 2.2); } };
  };
}
function pdfBlocks(imgs) {
  const B = [bTop(imgs.Logo), bJob()];
  S.forEach((s) => {
    if (s.inJob) return;
    const items = [];
    s.f.forEach((f) => {
      if (f.inJob) return;
      if (f.t == "att") { for (let i = 0; i < atts.length; i += 4) items.push(bSigs(atts.slice(i, i + 4).map((a, n) => ({ key: "SigA" + (i + n), d: a, role: `${cfg.signerWord || "Worker"} ${i + n + 1}` })), 4, imgs)); return; }
      if (f.t == "photos") { const ps = photos.map((p, i) => ({ key: "Ph" + i })); for (let i = 0; i < ps.length; i += 2) items.push(i ? bPhotos(ps.slice(i, i + 2), imgs) : stack([bText([{ t: `Photos (${ps.length})`, b: 1 }]), gap(3), bPhotos(ps.slice(0, 2), imgs)])); return; }
      const it = bItem(f); if (it) items.push(it);
    });
    if (!items.length && !s.always) return;
    if (!items.length) items.push(bText([{ t: "Nothing ticked", b: 0 }], { c: C_GR }));
    B.push(stack([gap(4), bHead(s.pt || s.t), items[0]]));
    items.slice(1).forEach((it) => B.push(it));
  });
  return B;
}
async function makePdf() {
  const imgs = {};
  const logo = await toJpeg(document.querySelector(".logo").src); if (logo) imgs.Logo = logo;
  for (const [i, a] of atts.entries()) { const j = await toJpeg(a.sig); if (j) imgs["SigA" + i] = j; }
  for (const [i, p] of photos.entries()) { const b = p.data.split(",")[1]; if (b) imgs["Ph" + i] = { w: p.w, h: p.h, data: atob(b) }; }
  const GAPB = 5, B = pdfBlocks(imgs).map((m) => { const r = m(WW); return { r, ht: r.h + GAPB }; });
  const pages = [[]]; let y = 0;
  B.forEach((b) => { if (y + b.ht > CHH && y > 0) { pages.push([]); y = 0; } pages[pages.length - 1].push({ b, y }); y += b.ht; });
  const n = pages.length, foot = cfg.short + cfg.sub(api).filter(Boolean).map((s) => "  ·  " + s).join("");
  const streams = pages.map((p, i) => {
    const o = new Ops(); p.forEach((it) => it.b.r.draw(o, MX, MT + it.y));
    o.line(MX, PH - 30, PW - MX, PH - 30, [.86, .86, .86], .5); o.text(foot, MX, PH - 21, 6.5, 0, C_GR); const pg = `Page ${i + 1} of ${n}`; o.text(pg, PW - MX - tw(pg, 0, 6.5), PH - 21, 6.5, 0, C_GR); return o.s;
  });
  const objs = [], add = (s) => { objs.push(s); return objs.length; };
  const cat = add(""), pagesId = add("");
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"), f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const xo = Object.entries(imgs).map(([k, im]) => `/${k} ${add(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>\nstream\n${im.data}\nendstream`)} 0 R`).join(" ");
  const res = `<< /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> /XObject << ${xo} >> >>`;
  const kids = streams.map((s) => { const c = add(`<< /Length ${s.length} >>\nstream\n${s}endstream`); return add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources ${res} /Contents ${c} 0 R >>`); });
  objs[cat - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`; objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => k + " 0 R").join(" ")}] /Count ${kids.length} >>`;
  const info = add(`<< /Title ${pstr(enc(cfg.short + " " + cfg.sub(api).filter(Boolean).join(" - ")))} /Producer (Boreal Safety app) >>`);
  let out = "%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"; const off = [];
  objs.forEach((s, i) => { off.push(out.length); out += `${i + 1} 0 obj\n${s}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.map((o) => String(o).padStart(10, "0") + " 00000 n \n").join("") + `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return { bin: out, b64: btoa(out), pages: n };
}

/* ---------- send ---------- */
const done = $("done"), msg = $("msg"), busy = $("busy"), sb = $("submit");
let lastPdf = null, sentSnap = null, resendArm = false;
function setBusy(tx, s) { busy.hidden = !tx; busy.innerHTML = tx ? `<div>${esc(tx)}<small>${esc(s || "")}</small></div>` : ""; }
const fname = () => (cfg.filename(api) + ".pdf");
sb.addEventListener("click", async () => {
  const bad = validate();
  if (bad) { done.hidden = true; bad.scrollIntoView({ behavior: "smooth", block: "center" }); status.textContent = "Some required fields are missing"; return; }
  const snap = JSON.stringify([snapshot(), photos.length]);
  if (snap === sentSnap && !resendArm) { resendArm = true; sb.textContent = "Already sent – tap to send again"; setTimeout(() => { resendArm = false; sb.textContent = "Submit"; }, 4000); return; }
  resendArm = false; sb.textContent = "Submit"; sb.disabled = true;
  const T = $("doneT");
  try {
    setBusy("Creating PDF…", "Keep this screen open");
    lastPdf = await makePdf();
    setBusy("Sending…", photos.length ? "Photos take a little longer – keep this screen open" : "Keep this screen open");
    const body = { filename: fname(), subject: cfg.subject(api), body: text(), pdf: lastPdf.b64, unitEmail: cfg.unitEmail(api), record: cfg.record(api),
      photos: photos.map((p) => ({ name: p.name, base64: p.data.split(",")[1] })) };
    const r = await fetch(cfg.submit, { method: "POST", credentials: "include", body: JSON.stringify(body) });
    if (r.status === 401) { if (window.BorealSignin) window.BorealSignin.check(true); throw new Error("Please sign in to the Boreal apps first"); }
    let j = {}; try { j = await r.json(); } catch (_) { throw new Error("The email service didn’t answer properly"); }
    if (!j.ok) throw new Error(j.error || "The email service refused it");
    sentSnap = snap; remember(); T.textContent = "Form submitted";
    msg.textContent = "Emailed as a PDF to " + (j.sentTo || []).join(", ") + "." + (j.test ? " Test copy: the unit and PD Safety copies were skipped" + ((j.skipped || []).length ? " (" + j.skipped.join(", ") + ")" : "") + "." : "");
    status.textContent = "Submitted " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch (e) {
    T.textContent = "Not sent"; msg.textContent = (e && e.message ? e.message : "Something went wrong") + ". Your form is saved on this device – tap Submit to try again." + (lastPdf ? " You can also download the PDF below." : "");
  } finally { setBusy(""); sb.disabled = false; $("dl").hidden = !lastPdf; done.hidden = false; done.scrollIntoView({ behavior: "smooth" }); }
});
$("dl").addEventListener("click", () => { try { if (!lastPdf) return; const u8 = Uint8Array.from(lastPdf.bin, (c) => c.charCodeAt(0)), url = URL.createObjectURL(new Blob([u8], { type: "application/pdf" })), a = document.createElement("a"); a.href = url; a.download = fname(); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 4000); } catch (_) { msg.textContent = "Download is blocked here – it works on the live site."; } });
function tidy(m) { frm.querySelectorAll(".bad").forEach((e) => e.classList.remove("bad")); frm.querySelectorAll(".err").forEach((e) => e.remove()); paint(); save(); done.hidden = true; status.textContent = m; window.scrollTo({ top: 0 }); }
$("new").addEventListener("click", () => { nextForm(); tidy(cfg.nextMsg || "Next form ready – answers kept, signatures cleared"); });
const cb = $("clear"); let arm = false;
cb.addEventListener("click", () => {
  if (!arm) { arm = true; cb.textContent = "Tap again to clear"; cb.style.borderColor = "var(--bad)"; setTimeout(() => { arm = false; cb.textContent = "Clear form"; cb.style.borderColor = ""; }, 4000); return; }
  arm = false; cb.textContent = "Clear form"; cb.style.borderColor = "";
  try { localStorage.removeItem(KEY); localStorage.removeItem(PHOTO_KEY); } catch (_) {}
  frm.reset(); atts = []; photos = []; autoEmail = ""; defaults(); tidy("Form cleared");
});
return { makePdf, text, api };
};
