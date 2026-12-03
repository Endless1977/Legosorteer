/* Legosorteer - Builder: handleidingen lezen als echt papier, stappen afvinken. */
import * as pdfjsLib from "./vendor/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL("./vendor/pdf.worker.min.mjs", import.meta.url).href;

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const melding = (t, f = false) => window.toast ? window.toast(t, f) : console.log(t);

async function api(url, opts = {}) {
  if (opts.json !== undefined) {
    opts.method = opts.method || "POST";
    opts.headers = {"Content-Type": "application/json"};
    opts.body = JSON.stringify(opts.json);
  }
  const r = await fetch(url, opts);
  let d = {};
  try { d = await r.json(); } catch { /* leeg */ }
  if (!r.ok) throw new Error(d.fout || `Fout ${r.status}`);
  return d;
}

const B = {
  set: null, data: null, boekje: 0, doc: null, pagina: 1, n: 0,
  view: {x: 0, y: 0, s: 1, r: 0},
  base: 1, vpW: 0, vpH: 0, W: 0, H: 0,
  tool: "hand", taak: null, gerenderd: 0, renderTimer: null, bewaarTimer: null,
  docs: new Map(),
};
const bureau = $("#bureau"), papier = $("#papier"), canvas = $("#pdf-canvas"), vinklaag = $("#vinklaag");

/* ------------------------------------------------------------ setlijst */
async function laadSets() {
  const el = $("#b-setlijst");
  let sets;
  try { sets = await api("/api/builder/sets"); } catch (e) { el.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
  el.innerHTML = sets.length ? sets.map(s => {
    const v = s.voortgang;
    return `<div class="b-set ${B.set === s.set_num ? "actief" : ""}" data-set="${esc(s.set_num)}">
      <img src="${esc(s.img_url || (window.LOKAAL ? window.fotoUrl(s.set_num) : `/foto/${encodeURIComponent(s.set_num)}`))}" data-set="${esc(s.set_num)}" alt="" loading="lazy">
      <div><b>${esc(s.name)}</b><small>${esc(s.set_num)} · ${s.boekjes ? `${s.boekjes} boekje${s.boekjes > 1 ? "s" : ""}` : "nog geen handleiding"}</small>
      ${v && v.totaal ? `<small>${v.procent}% gebouwd (${v.klaar}/${v.totaal} pag.)</small><div class="vg-balk"><i style="width:${v.procent}%"></i></div>` : ""}</div></div>`;
  }).join("") : `<p class="hint">Nog geen sets. Voeg ze toe onder Inventaris › Mijn sets.</p>`;
  $$(".b-set", el).forEach(k => k.onclick = () => open(k.dataset.set));
}

/* ------------------------------------------------------------ handleidingen downloaden */
let hlTimer = null;
$("#hl-alles") && ($("#hl-alles").onclick = async () => {
  try { await api("/api/handleidingen/alles", {json: {}}); volgDownloads(); } catch (e) { melding(e.message, true); }
});
async function volgDownloads() {
  clearInterval(hlTimer);
  const toon = async () => {
    const st = await api("/api/handleidingen/status").catch(() => null);
    if (!st) return;
    const el = $("#hl-status");
    if (st.bezig) {
      el.textContent = `Downloaden ${st.klaar}/${st.totaal}${st.huidig ? ` – ${st.huidig}` : ""}…`;
    } else {
      clearInterval(hlTimer);
      el.textContent = st.laatst ? `Klaar: ${st.totaal - st.fouten.length} van ${st.totaal} sets binnengehaald.` +
        (st.fouten.length ? `\nNiet gelukt:\n${st.fouten.join("\n")}` : "") : "";
      laadSets();
      if (B.set) open(B.set, true);
    }
  };
  await toon();
  hlTimer = setInterval(toon, 1500);
}

/* ------------------------------------------------------------ PDF toevoegen (knop of slepen) */
async function voegPdfsToe(bestanden) {
  if (!B.set) return melding("Kies eerst links een set", true);
  const pdfs = [...bestanden].filter(f => /\.pdf$/i.test(f.name) || f.type === "application/pdf");
  if (!pdfs.length) return melding("Alleen PDF-bestanden", true);
  for (const f of pdfs) {
    const fd = new FormData(); fd.append("bestand", f, f.name);
    try { await api(`/api/builder/${encodeURIComponent(B.set)}/upload`, {method: "POST", body: fd}); }
    catch (x) { return melding(x.message, true); }
  }
  melding(`${pdfs.length} handleiding${pdfs.length > 1 ? "en" : ""} toegevoegd`);
  laadSets(); open(B.set, true);
}
$("#b-pdf").onchange = e => { voegPdfsToe(e.target.files); e.target.value = ""; };
bureau.addEventListener("dragover", e => { e.preventDefault(); bureau.classList.add("sleep-erin"); });
bureau.addEventListener("dragleave", () => bureau.classList.remove("sleep-erin"));
bureau.addEventListener("drop", e => { e.preventDefault(); bureau.classList.remove("sleep-erin"); voegPdfsToe(e.dataTransfer.files); });

/* ------------------------------------------------------------ set openen */
async function open(setNum, stil = false) {
  if (window.gaNaar && !$("#tab-builder").classList.contains("zichtbaar")) window.gaNaar("builder");
  B.set = setNum;
  $$(".b-set").forEach(k => k.classList.toggle("actief", k.dataset.set === setNum));
  let d;
  try { d = await api("/api/builder/" + encodeURIComponent(setNum)); } catch (e) { return melding(e.message, true); }
  B.data = d;
  $("#b-titel").textContent = d.set ? `${d.set.name} (${d.set.set_num})` : setNum;
  toonVoortgang(d.voortgang);
  if (!d.boekjes.length) return toonGeenHandleiding(setNum);
  $("#b-boekje").innerHTML = d.boekjes.map((b, i) => `<option value="${i}">${esc(b.titel)}${b.paginas ? ` · ${b.paginas} p.` : ""}</option>`).join("");
  let idx = 0, pag = 1, beeld = null;
  const pos = d.positie;
  if (pos) {
    const i = d.boekjes.findIndex(b => b.bestand === pos.boekje);
    if (i >= 0) { idx = i; pag = pos.pagina || 1; try { beeld = JSON.parse(pos.beeld || "null"); } catch { beeld = null; } }
  }
  await laadBoekje(idx, pag, beeld);
  if (pos && !stil && (pag > 1 || idx > 0)) melding(`Verder waar je was: ${d.boekjes[idx].titel}, pagina ${pag}`);
}

function toonGeenHandleiding(setNum) {
  B.doc = null; papier.classList.add("verborgen");
  $("#b-boekje").innerHTML = ""; $("#b-van").textContent = "/ 0"; $("#b-strip").innerHTML = "";
  const leeg = $("#b-leeg");
  leeg.classList.remove("verborgen");
  const nr = setNum.replace(/-1$/, "");
  leeg.innerHTML = `<div class="leeg-steen"></div><p>Voor deze set is nog geen handleiding opgeslagen.<br><small>Sleep een PDF hierheen, of:</small></p>
    <div class="formrij">${window.LOKAAL ? "" : `<button class="knop" id="b-zoek-hl">⇩ Handleiding zoeken &amp; downloaden</button>`}
    <label class="knop donker">⇪ Eigen PDF toevoegen<input type="file" id="b-upload" accept="application/pdf" hidden></label>
    <a class="knop donker" target="_blank" href="https://www.lego.com/nl-nl/service/building-instructions/${esc(nr)}">LEGO.com ↗</a></div>
    <p class="hint" id="b-zoek-status"></p>`;
  $("#b-zoek-hl") && ($("#b-zoek-hl").onclick = async () => {
    $("#b-zoek-status").textContent = "Zoeken en downloaden…";
    try {
      const e = await api(`/api/set/${encodeURIComponent(setNum)}/extern`, {json: {pdfs: true}});
      if (e.pdfs_lokaal && e.pdfs_lokaal.length) { laadSets(); open(setNum); }
      else $("#b-zoek-status").textContent = "Niet gevonden. " + Object.entries(e.fouten || {}).map(([k, v]) => `${k}: ${v}`).join(" · ");
    } catch (x) { $("#b-zoek-status").textContent = x.message; }
  });
  $("#b-upload").onchange = async ev => {
    const f = ev.target.files[0]; if (!f) return;
    const fd = new FormData(); fd.append("bestand", f);
    try { await api(`/api/builder/${encodeURIComponent(setNum)}/upload`, {method: "POST", body: fd}); laadSets(); open(setNum); }
    catch (x) { melding(x.message, true); }
  };
}

function werkSetlijstBij(set, v) {
  const k = $(`.b-set[data-set="${CSS.escape(set)}"]`);
  if (!k || !v || !v.totaal) return;
  const tekst = `${v.procent}% gebouwd (${v.klaar}/${v.totaal} pag.)`;
  const smalls = $$("small", k);
  if (smalls[1]) smalls[1].textContent = tekst;
  else $("div", k).insertAdjacentHTML("beforeend", `<small>${tekst}</small><div class="vg-balk"><i></i></div>`);
  const balk = $(".vg-balk i", k); if (balk) balk.style.width = v.procent + "%";
}
function toonVoortgang(v) {
  $("#b-voortgang").textContent = v && v.totaal ? `Gebouwd: ${v.procent}% · ${v.klaar} van ${v.totaal} pagina's klaar` : "";
}

/* ------------------------------------------------------------ boekje / pagina */
async function laadBoekje(idx, pagina = 1, beeld = null) {
  const b = B.data.boekjes[idx];
  B.boekje = idx;
  $("#b-boekje").value = idx;
  $("#b-laden").classList.remove("verborgen");
  try {
    let doc = B.docs.get(b.url);
    if (!doc) { doc = await pdfjsLib.getDocument({url: b.url}).promise; B.docs.set(b.url, doc); }
    B.doc = doc; B.n = doc.numPages;
  } catch (e) {
    $("#b-laden").classList.add("verborgen");
    return melding("PDF kon niet geopend worden: " + e.message, true);
  }
  $("#b-leeg").classList.add("verborgen");
  papier.classList.remove("verborgen");
  $("#b-van").textContent = `/ ${B.n}`;
  $("#b-pagina").max = B.n;
  await toonPagina(Math.min(Math.max(1, pagina), B.n), beeld);
}

function boekjeNaam() { return B.data.boekjes[B.boekje].bestand; }
function paginaData(p = B.pagina) {
  const bk = (B.data.paginas[boekjeNaam()] ||= {});
  return (bk[String(p)] ||= {klaar: false, vinkjes: []});
}

async function toonPagina(p, beeld = null) {
  if (!B.doc) return;
  B.pagina = p;
  $("#b-pagina").value = p;
  const page = await B.doc.getPage(p);
  const vp = page.getViewport({scale: 1});
  const nieuwFormaat = Math.abs(vp.width - B.vpW) > 1 || Math.abs(vp.height - B.vpH) > 1;
  B.vpW = vp.width; B.vpH = vp.height;
  if (nieuwFormaat || !B.W) berekenBasis();
  if (beeld && beeld.s) B.view = {x: +beeld.x || 0, y: +beeld.y || 0, s: +beeld.s || 1, r: +beeld.r || 0};
  pasToe();
  B.gerenderd = 0;
  await render(page);
  tekenVinkjes();
  tekenStrip();
  bewaarPositie();
}

function berekenBasis() {
  const r = bureau.getBoundingClientRect();
  if (!B.vpW || !r.width) return;
  B.base = Math.min((r.width * 0.94) / B.vpW, (r.height * 0.94) / B.vpH);
  B.W = B.vpW * B.base; B.H = B.vpH * B.base;
  papier.style.width = B.W + "px";
  papier.style.height = B.H + "px";
  papier.style.fontSize = (B.W / 40) + "px";
}

async function render(page) {
  if (!B.doc) return;
  page = page || await B.doc.getPage(B.pagina);
  const dpr = window.devicePixelRatio || 1;
  const schaal = Math.min(B.base * B.view.s * dpr, 6000 / Math.max(B.vpW, B.vpH));
  if (B.gerenderd && Math.abs(schaal / B.gerenderd - 1) < 0.12) return;   // scherp genoeg
  if (B.taak) { try { B.taak.cancel(); } catch { /* */ } }
  const vp = page.getViewport({scale: schaal});
  const doek = document.createElement("canvas");
  doek.width = Math.floor(vp.width); doek.height = Math.floor(vp.height);
  const ctx = doek.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, doek.width, doek.height);
  $("#b-laden").classList.remove("verborgen");
  B.taak = page.render({canvasContext: ctx, viewport: vp});
  try {
    await B.taak.promise;
    canvas.width = doek.width; canvas.height = doek.height;
    canvas.getContext("2d").drawImage(doek, 0, 0);
    B.gerenderd = schaal;
  } catch (e) {
    if (e && e.name !== "RenderingCancelledException") console.warn(e);
  } finally {
    B.taak = null;
    $("#b-laden").classList.add("verborgen");
  }
}
function planRender() { clearTimeout(B.renderTimer); B.renderTimer = setTimeout(() => render(), 160); }

/* ------------------------------------------------------------ transformatie */
function pasToe() {
  const {x, y, s, r} = B.view;
  papier.style.transform = `translate(-50%,-50%) translate(${x}px,${y}px) rotate(${r}deg) scale(${s})`;
  $("#b-zoom").textContent = Math.round(s * 100) + "%";
  papier.classList.toggle("klaar", !!(B.doc && paginaData().klaar));
}
function middelpunt() {
  const r = bureau.getBoundingClientRect();
  return {cx: r.left + r.width / 2, cy: r.top + r.height / 2};
}
function zoomRond(f, px, py) {
  const {cx, cy} = middelpunt();
  const s2 = Math.min(16, Math.max(0.15, B.view.s * f));
  f = s2 / B.view.s;
  const qx = px - cx, qy = py - cy;
  B.view.x = qx - f * (qx - B.view.x);
  B.view.y = qy - f * (qy - B.view.y);
  B.view.s = s2;
  pasToe(); planRender(); bewaarPositie();
}
function draaiRond(graden, px, py) {
  const {cx, cy} = middelpunt();
  const a = graden * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
  const qx = px - cx, qy = py - cy, dx = qx - B.view.x, dy = qy - B.view.y;
  B.view.x = qx - (c * dx - sn * dy);
  B.view.y = qy - (sn * dx + c * dy);
  B.view.r = ((B.view.r + graden) % 360 + 360) % 360;
  pasToe(); bewaarPositie();
}
function schuif(dx, dy) { B.view.x += dx; B.view.y += dy; pasToe(); bewaarPositie(); }
function passend() { berekenBasis(); B.view = {x: 0, y: 0, s: 1, r: 0}; pasToe(); planRender(); bewaarPositie(); }

/** schermpunt -> positie op het papier (0..1) */
function naarPapier(px, py) {
  const {cx, cy} = middelpunt();
  const a = -B.view.r * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
  const qx = px - cx - B.view.x, qy = py - cy - B.view.y;
  const ux = (c * qx - sn * qy) / B.view.s, uy = (sn * qx + c * qy) / B.view.s;
  return {nx: ux / B.W + 0.5, ny: uy / B.H + 0.5};
}

/* ------------------------------------------------------------ vinkjes */
function tekenVinkjes() {
  const d = paginaData();
  const maat = Math.max(18, B.W * 0.045);
  vinklaag.innerHTML = d.vinkjes.map(([x, y], i) =>
    `<div class="vinkje" data-i="${i}" title="Klik (in vinkmodus) om weg te halen" style="left:${x * 100}%;top:${y * 100}%;width:${maat}px;height:${maat}px;font-size:${maat * 0.62}px">✓</div>`).join("");
  papier.classList.toggle("klaar", d.klaar);
  const k = $("#b-klaar");
  k.textContent = d.klaar ? "☑ Pagina klaar" : "☐ Pagina klaar";
  k.classList.toggle("donker", !d.klaar);
}
function zetVinkje(px, py) {
  const {nx, ny} = naarPapier(px, py);
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return;
  paginaData().vinkjes.push([+nx.toFixed(4), +ny.toFixed(4)]);
  tekenVinkjes(); bewaarPagina(); tekenStrip();
}
function haalVinkjeWeg(i) {
  paginaData().vinkjes.splice(i, 1);
  tekenVinkjes(); bewaarPagina(); tekenStrip();
}
function zetKlaar(klaar) {
  paginaData().klaar = klaar;
  tekenVinkjes(); bewaarPagina(); tekenStrip(); pasToe();
}
let paginaTimer = null;
function bewaarPagina() {
  const set = B.set, boekje = boekjeNaam(), pagina = B.pagina, d = paginaData();
  clearTimeout(paginaTimer);
  paginaTimer = setTimeout(async () => {
    try {
      const r = await api(`/api/builder/${encodeURIComponent(set)}/pagina`, {json: {boekje, pagina, klaar: d.klaar, vinkjes: d.vinkjes}});
      toonVoortgang(r.voortgang);
      werkSetlijstBij(set, r.voortgang);
    } catch (e) { melding("Opslaan mislukt: " + e.message, true); }
  }, 250);
}
function bewaarPositie() {
  if (!B.doc) return;
  clearTimeout(B.bewaarTimer);
  const set = B.set, boekje = boekjeNaam(), pagina = B.pagina, beeld = {...B.view};
  B.bewaarTimer = setTimeout(() => api(`/api/builder/${encodeURIComponent(set)}/positie`, {json: {boekje, pagina, beeld}}).catch(() => {}), 800);
}

/* ------------------------------------------------------------ paginastrip */
function tekenStrip() {
  if (!B.doc) return;
  const bk = B.data.paginas[boekjeNaam()] || {};
  let html = "";
  for (let p = 1; p <= B.n; p++) {
    const d = bk[String(p)];
    html += `<button data-p="${p}" class="${d && d.klaar ? "klaar" : ""} ${d && d.vinkjes && d.vinkjes.length ? "vinkjes" : ""} ${p === B.pagina ? "nu" : ""}">${p}</button>`;
  }
  const strip = $("#b-strip");
  strip.innerHTML = html;
  $$("button", strip).forEach(b => b.onclick = () => toonPagina(+b.dataset.p));
  const nu = $("button.nu", strip);
  if (nu) nu.scrollIntoView({block: "nearest", inline: "center"});
  const klaar = Object.values(bk).filter(x => x.klaar).length;
  const opt = $(`#b-boekje option[value="${B.boekje}"]`);
  if (opt) opt.textContent = `${B.data.boekjes[B.boekje].titel} · ${klaar}/${B.n} klaar`;
}

async function volgende() {
  if (!B.doc) return;
  if (B.pagina < B.n) return toonPagina(B.pagina + 1);
  if (B.boekje < B.data.boekjes.length - 1) { await laadBoekje(B.boekje + 1, 1, {...B.view}); melding("Volgend boekje"); }
  else melding("Laatste pagina van de laatste handleiding 🎉");
}
async function vorige() {
  if (!B.doc) return;
  if (B.pagina > 1) return toonPagina(B.pagina - 1);
  if (B.boekje > 0) {
    const vorig = B.data.boekjes[B.boekje - 1];
    await laadBoekje(B.boekje - 1, vorig.paginas || 9999, {...B.view});
  }
}

/* ------------------------------------------------------------ bediening */
function zetTool(t) {
  B.tool = t;
  $("#b-hand").classList.toggle("actief", t === "hand");
  $("#b-vink").classList.toggle("actief", t === "vink");
  bureau.classList.toggle("vinkmodus", t === "vink");
}
$("#b-hand").onclick = () => zetTool("hand");
$("#b-vink").onclick = () => zetTool("vink");
$("#b-vorige").onclick = vorige;
$("#b-volgende").onclick = volgende;
$("#b-pagina").onchange = e => { const p = +e.target.value; if (p >= 1 && p <= B.n) toonPagina(p); };
$("#b-boekje").onchange = e => laadBoekje(+e.target.value, 1, {...B.view});
const midden = () => { const r = bureau.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
$("#b-in").onclick = () => zoomRond(1.25, ...midden());
$("#b-uit").onclick = () => zoomRond(0.8, ...midden());
$("#b-l15").onclick = () => draaiRond(-15, ...midden());
$("#b-r15").onclick = () => draaiRond(15, ...midden());
$("#b-passend").onclick = passend;
$("#b-klaar").onclick = () => B.doc && zetKlaar(!paginaData().klaar);
$("#b-klaar-volgende").onclick = () => { if (!B.doc) return; zetKlaar(true); volgende(); };
$("#b-scherm").onclick = () => {
  const p = $("#bureau-paneel");
  if (document.fullscreenElement) document.exitFullscreen(); else p.requestFullscreen?.();
};

// muis / aanraking
const wijzers = new Map();
let sleep = null;   // {soort, startX, startY, laatsteX, laatsteY, bewogen, hoek}
let knijp = null;

bureau.addEventListener("contextmenu", e => e.preventDefault());
bureau.addEventListener("pointerdown", e => {
  if (!B.doc) return;
  bureau.setPointerCapture(e.pointerId);
  wijzers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  if (wijzers.size === 2) {
    const [a, b] = [...wijzers.values()];
    knijp = {d: Math.hypot(b.x - a.x, b.y - a.y), h: Math.atan2(b.y - a.y, b.x - a.x), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2};
    sleep = null;
    return;
  }
  const draaien = e.button === 2 || (e.button === 0 && e.shiftKey);
  const {cx, cy} = middelpunt();
  sleep = {soort: draaien ? "draai" : "schuif", startX: e.clientX, startY: e.clientY, laatsteX: e.clientX, laatsteY: e.clientY,
    bewogen: false, hoek: Math.atan2(e.clientY - (cy + B.view.y), e.clientX - (cx + B.view.x)), doel: e.target};
  if (!draaien) bureau.classList.add("slepen");
});
bureau.addEventListener("pointermove", e => {
  if (!wijzers.has(e.pointerId)) return;
  wijzers.set(e.pointerId, {x: e.clientX, y: e.clientY});
  if (knijp && wijzers.size >= 2) {
    const [a, b] = [...wijzers.values()];
    const d = Math.hypot(b.x - a.x, b.y - a.y), h = Math.atan2(b.y - a.y, b.x - a.x);
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    schuif(mx - knijp.mx, my - knijp.my);
    zoomRond(d / knijp.d, mx, my);
    draaiRond((h - knijp.h) * 180 / Math.PI, mx, my);
    knijp = {d, h, mx, my};
    return;
  }
  if (!sleep) return;
  if (Math.hypot(e.clientX - sleep.startX, e.clientY - sleep.startY) > 4) sleep.bewogen = true;
  if (sleep.soort === "schuif") {
    if (B.tool === "vink" && !sleep.bewogen) return;
    schuif(e.clientX - sleep.laatsteX, e.clientY - sleep.laatsteY);
  } else {
    const {cx, cy} = middelpunt();
    const px = cx + B.view.x, py = cy + B.view.y;
    const hoek = Math.atan2(e.clientY - py, e.clientX - px);
    draaiRond((hoek - sleep.hoek) * 180 / Math.PI, px, py);
    sleep.hoek = hoek;
  }
  sleep.laatsteX = e.clientX; sleep.laatsteY = e.clientY;
});
function loslaten(e) {
  wijzers.delete(e.pointerId);
  if (wijzers.size < 2) knijp = null;
  bureau.classList.remove("slepen");
  if (sleep && !sleep.bewogen && sleep.soort === "schuif" && B.tool === "vink" && e.type === "pointerup") {
    const v = sleep.doel && sleep.doel.closest && sleep.doel.closest(".vinkje");
    if (v) haalVinkjeWeg(+v.dataset.i); else zetVinkje(e.clientX, e.clientY);
  }
  if (wijzers.size === 0) sleep = null;
}
bureau.addEventListener("pointerup", loslaten);
bureau.addEventListener("pointercancel", loslaten);
bureau.addEventListener("dblclick", e => {
  if (!B.doc || B.tool === "vink") return;
  const v = e.target.closest && e.target.closest(".vinkje");
  if (v) haalVinkjeWeg(+v.dataset.i); else zetVinkje(e.clientX, e.clientY);
});
bureau.addEventListener("wheel", e => {
  if (!B.doc) return;
  e.preventDefault();
  if (e.shiftKey) {
    const d = e.deltaY || e.deltaX;
    draaiRond(d > 0 ? 5 : -5, e.clientX, e.clientY);
  } else {
    const d = e.deltaMode === 1 ? e.deltaY * 40 : e.deltaY;
    zoomRond(Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
  }
}, {passive: false});

document.addEventListener("keydown", e => {
  if (!$("#tab-builder").classList.contains("zichtbaar") || !B.doc) return;
  if (["INPUT", "SELECT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
  const k = e.key;
  if (k === "ArrowRight" || k === "PageDown") { e.preventDefault(); volgende(); }
  else if (k === "ArrowLeft" || k === "PageUp") { e.preventDefault(); vorige(); }
  else if (k === "+" || k === "=") zoomRond(1.2, ...midden());
  else if (k === "-" || k === "_") zoomRond(1 / 1.2, ...midden());
  else if (k === "r") draaiRond(15, ...midden());
  else if (k === "R") draaiRond(-15, ...midden());
  else if (k === "0") passend();
  else if (k === "v" || k === "V") zetTool(B.tool === "vink" ? "hand" : "vink");
  else if (k === "h" || k === "H") zetTool("hand");
  else if (k === " ") { e.preventDefault(); zetKlaar(true); volgende(); }
  else if (k === "f" || k === "F") $("#b-scherm").click();
});

new ResizeObserver(() => {
  if (!B.doc || !B.vpW) return;
  berekenBasis(); pasToe(); B.gerenderd = 0; planRender(); tekenVinkjes();
}).observe(bureau);

window.Builder = {
  laad() { laadSets(); fetch("/api/handleidingen/status").then(r => r.json()).then(st => { if (st.bezig) volgDownloads(); }).catch(() => {}); },
  open,
};
if ($("#tab-builder").classList.contains("zichtbaar")) window.Builder.laad();
