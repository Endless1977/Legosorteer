/* Legosorteer - tabletscanner: steen scannen, kleur kiezen, in de bak. */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
const nl = n => Number(n || 0).toLocaleString("nl-NL");
const LEEG = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40"><rect x="5" y="12" width="50" height="24" rx="3" fill="#9fb3c8"/><rect x="12" y="6" width="12" height="8" rx="2" fill="#9fb3c8"/><rect x="36" y="6" width="12" height="8" rx="2" fill="#9fb3c8"/></svg>');
const img = u => esc(u || LEEG);

async function api(url, opts = {}) {
  if (opts.json !== undefined) {
    opts.method = opts.method || "POST";
    opts.headers = {"Content-Type": "application/json"};
    opts.body = JSON.stringify(opts.json);
  }
  let r;
  try { r = await fetch(url, opts); } catch { throw new Error("Geen verbinding met de pc. Staat Legosorteer aan en zit je op hetzelfde wifi?"); }
  let d = {};
  try { d = await r.json(); } catch { /* */ }
  if (!r.ok) throw new Error(d.fout || `Fout ${r.status}`);
  return d;
}
function toast(t, fout = false) {
  const el = $("#toast");
  el.textContent = t; el.classList.toggle("fout", fout); el.classList.remove("verborgen");
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add("verborgen"), fout ? 5000 : 2200);
}
const fout = e => toast(e.message || String(e), true);
const opslag = {
  get(k, s) { try { return localStorage.getItem(k) ?? s; } catch { return s; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* */ } },
};
document.addEventListener("error", e => {
  const t = e.target;
  if (t.tagName === "IMG" && !t.dataset.fb) { t.dataset.fb = 1; t.src = LEEG; }
}, true);

/* ---------------------------------------------------------- navigatie */
function toonTab(id) {
  $$(".m-nav button").forEach(b => b.classList.toggle("actief", b.dataset.m === id));
  $$(".m-tab").forEach(t => t.classList.toggle("zichtbaar", t.id === id));
  if (id === "m-scan") startCamera(); else stopCamera();
}
$$(".m-nav button").forEach(b => b.onclick = () => toonTab(b.dataset.m));

/* ---------------------------------------------------------- camera */
let stroom = null, camKant = opslag.get("camKant", "environment");
async function startCamera() {
  const tekst = $("#m-cam-tekst");
  if (stroom) return;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    $("#m-cam-leeg").classList.remove("verborgen");
    tekst.innerHTML = "Live camera kan alleen via de <b>https</b>-koppeling.<br>Tik op 🖼 om een foto te maken met de camera-app.";
    $("#m-sluiter").onclick = () => $("#m-bestand").click();
    $("#m-wissel").classList.add("verborgen");
    return;
  }
  try {
    stroom = await navigator.mediaDevices.getUserMedia({video: {facingMode: {ideal: camKant}, width: {ideal: 1920}, height: {ideal: 1080}}, audio: false});
    const v = $("#m-video");
    v.srcObject = stroom; await v.play();
    $("#m-cam-leeg").classList.add("verborgen");
    $("#m-foto").classList.add("verborgen");
    $("#m-sluiter").onclick = vanCamera;
  } catch (e) {
    stroom = null;
    $("#m-cam-leeg").classList.remove("verborgen");
    tekst.innerHTML = `Camera niet beschikbaar (${esc(e.message)}).<br>Tik op 🖼 om een foto te maken.`;
    $("#m-sluiter").onclick = () => $("#m-bestand").click();
  }
}
function stopCamera() {
  if (stroom) { stroom.getTracks().forEach(t => t.stop()); stroom = null; }
}
$("#m-wissel").onclick = () => {
  camKant = camKant === "environment" ? "user" : "environment";
  opslag.set("camKant", camKant);
  stopCamera(); startCamera();
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopCamera();
  else if ($("#m-scan").classList.contains("zichtbaar")) startCamera();
});

let laatsteBeeld = null;   // canvas van de laatste scan, voor de kleurschatting
function vanCamera() {
  const v = $("#m-video");
  if (!v.videoWidth) return;
  const c = document.createElement("canvas");
  // alleen het kader in het midden (20% marge links/rechts, 14% boven/onder)
  const w = v.videoWidth, h = v.videoHeight;
  c.width = Math.round(w * 0.6); c.height = Math.round(h * 0.72);
  c.getContext("2d").drawImage(v, w * 0.2, h * 0.14, c.width, c.height, 0, 0, c.width, c.height);
  herken(c);
}
$("#m-bestand").onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  const u = URL.createObjectURL(f);
  const beeld = new Image();
  beeld.onload = () => {
    const max = 1600, sch = Math.min(1, max / Math.max(beeld.width, beeld.height));
    const c = document.createElement("canvas");
    c.width = Math.round(beeld.width * sch); c.height = Math.round(beeld.height * sch);
    c.getContext("2d").drawImage(beeld, 0, 0, c.width, c.height);
    $("#m-foto").src = u; $("#m-foto").classList.remove("verborgen");
    $("#m-cam-leeg").classList.add("verborgen");
    herken(c);
  };
  beeld.src = u;
  e.target.value = "";
};

async function herken(canvas) {
  laatsteBeeld = canvas;
  const s = $("#m-sluiter");
  s.classList.add("bezig");
  if (navigator.vibrate) navigator.vibrate(30);
  $("#m-resultaat").innerHTML = `<div class="laden">Herkennen…</div>`;
  try {
    const res = await api("/api/herken", {json: {beeld: canvas.toDataURL("image/jpeg", 0.88)}});
    toonKandidaten(res);
  } catch (e) {
    $("#m-resultaat").innerHTML = `<p class="hint">${esc(e.message)}</p>`;
  } finally { s.classList.remove("bezig"); }
}

function toonKandidaten(res) {
  const el = $("#m-resultaat");
  if (!res.length) { el.innerHTML = `<p class="hint">Niets herkend. Leg de steen los op een effen ondergrond, in het kader, met goed licht.</p>`; return; }
  el.innerHTML = `<div class="m-kaarten">${res.map((r, i) => `<div class="m-kandidaat" data-i="${i}">
      <img src="${img(r.img)}" alt=""><b>${esc(r.part_num)}</b><small>${esc(r.name)}</small><small>${r.score}%${r.bekend ? "" : " · onbekend"}</small></div>`).join("")}</div>
    <div id="m-scan-detail"></div>`;
  $$(".m-kandidaat", el).forEach(k => k.onclick = () => {
    $$(".m-kandidaat", el).forEach(x => x.classList.remove("gekozen")); k.classList.add("gekozen");
    const r = res[k.dataset.i];
    toonDetail($("#m-scan-detail"), {part_num: r.part_num, name: r.name, img: r.img}, schatKleur(r.vak));
  });
  // beste kandidaat meteen openen
  $(".m-kandidaat", el).click();
}

/* ---------------------------------------------------------- kleur schatten */
function schatKleur(vak) {
  const c = laatsteBeeld;
  if (!c) return null;
  const [l, b, r, o] = vak && vak.length === 4 ? vak : [0.3, 0.3, 0.7, 0.7];
  // binnenste deel van het gevonden vak: daar zit de steen zelf
  const x0 = Math.round((l + (r - l) * 0.25) * c.width), x1 = Math.round((l + (r - l) * 0.75) * c.width);
  const y0 = Math.round((b + (o - b) * 0.25) * c.height), y1 = Math.round((b + (o - b) * 0.75) * c.height);
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
  const data = c.getContext("2d").getImageData(x0, y0, w, h).data;
  const rs = [], gs = [], bs = [];
  for (let i = 0; i < data.length; i += 16) { rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]); }
  const med = a => { a.sort((p, q) => p - q); return a[Math.floor(a.length / 2)] || 0; };
  return [med(rs), med(gs), med(bs)];
}
function dichtsteKleur(rgb, kleuren) {
  if (!rgb || !kleuren.length) return null;
  const lin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const lab = ([r, g, b]) => {   // CIE-Lab, zodat 'lijkt op' klopt met wat je ziet
    const R = lin(r), G = lin(g), B = lin(b);
    let x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, y = R * 0.2126 + G * 0.7152 + B * 0.0722, z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
    const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    x = f(x); y = f(y); z = f(z);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  };
  const doel = lab(rgb);
  let beste = null, afst = 1e9;
  const max = Math.max(...kleuren.map(k => k.n || 1));
  for (const k of kleuren) {
    const h = parseInt(k.rgb || "888888", 16);
    const l = lab([h >> 16, (h >> 8) & 255, h & 255]);
    // kleine voorkeur voor kleuren waarin het onderdeel vaak voorkomt
    const d = Math.hypot(doel[0] - l[0], doel[1] - l[1], doel[2] - l[2]) - 6 * Math.log1p((k.n || 1) / max * 10);
    if (d < afst) { afst = d; beste = k; }
  }
  return beste;
}

/* ---------------------------------------------------------- onderdeel toevoegen */
async function toonDetail(el, part, geschatRgb = null) {
  el.innerHTML = `<div class="laden">Kleuren laden…</div>`;
  let kleuren = [];
  try { kleuren = await api(`/api/onderdelen/${encodeURIComponent(part.part_num)}/kleuren`); } catch { /* */ }
  if (!kleuren.length) { try { kleuren = (await api("/api/kleuren")).map(k => ({...k, n: 0})); } catch { /* */ } }
  const geschat = geschatRgb ? dichtsteKleur(geschatRgb, kleuren) : null;
  if (geschat) kleuren = [geschat, ...kleuren.filter(k => k !== geschat)];   // geschatte kleur vooraan
  let kleurId = geschat ? geschat.id : (part.color_id ?? (kleuren[0] && kleuren[0].id));
  const vast = kleuren.find(k => k.id === kleurId);
  if (vast && kleuren.indexOf(vast) >= 23) kleuren = [vast, ...kleuren.filter(k => k !== vast)];
  let toonAlles = kleuren.length <= 24;
  const teken = () => {
    const lijst = toonAlles ? kleuren : kleuren.slice(0, 24);
    const gekozen = kleuren.find(k => k.id === kleurId);
    el.innerHTML = `<div class="m-detail">
      <div class="m-detail-kop"><img src="${img(part.img)}" alt="" id="m-d-img"><div><b>${esc(part.part_num)}</b><small>${esc(part.name || "")}</small>
        <small class="m-kleurnaam">${gekozen ? `Kleur: <b>${esc(gekozen.name)}</b>${geschat && geschat.id === kleurId ? " (geschat)" : ""}` : "Kies een kleur"}</small></div></div>
      <div class="m-kleuren">${lijst.map(k => `<button class="m-kleur ${k.id === kleurId ? "gekozen" : ""}" data-id="${k.id}" title="${esc(k.name)}${k.n ? ` · ${k.n} sets` : ""}"
          style="background:#${k.rgb}${k.is_trans ? ";opacity:.7" : ""}">${geschat && geschat.id === k.id ? `<span class="geschat">geschat</span>` : ""}</button>`).join("")}
        ${!toonAlles ? `<button class="knop donker klein m-meer" id="m-meer">Meer kleuren (${kleuren.length - 24})</button>` : ""}</div>
      <div class="m-aantal"><button id="m-min">−</button><input type="number" id="m-q" value="1" min="1" inputmode="numeric"><button id="m-plus">+</button>
        <input class="m-bak" id="m-bak" placeholder="Bak (optioneel)" value="${esc(opslag.get("bak", ""))}"></div>
      <button class="knop m-toevoegen" id="m-in-bak">＋ In de bak</button></div>`;
    $$(".m-kleur", el).forEach(k => k.onclick = () => { kleurId = +k.dataset.id; teken(); });
    $("#m-meer") && ($("#m-meer").onclick = () => { toonAlles = true; teken(); });
    $("#m-min").onclick = () => { $("#m-q").value = Math.max(1, +$("#m-q").value - 1); };
    $("#m-plus").onclick = () => { $("#m-q").value = +$("#m-q").value + 1; };
    $("#m-in-bak").onclick = async () => {
      if (kleurId === undefined || kleurId === null) return toast("Kies eerst een kleur", true);
      const aantal = Math.max(1, +$("#m-q").value || 1), bak = $("#m-bak").value.trim();
      opslag.set("bak", bak);
      try {
        const r = await api("/api/bakken", {json: {part_num: part.part_num, color_id: kleurId, aantal, bak}});
        if (navigator.vibrate) navigator.vibrate([20, 40, 20]);
        toast(`✓ ${aantal}× ${r.kleur} ${r.part_num} – nu ${nl(r.totaal)} in de bak`);
        netToegevoegd({...r, aantal});
        el.innerHTML = "";
        if (el.id === "m-scan-detail") { $("#m-resultaat").innerHTML = ""; $("#m-foto").classList.add("verborgen"); }
      } catch (e) { fout(e); }
    };
  };
  teken();
}

const NET = [];
function netToegevoegd(r) {
  NET.unshift(r);
  NET.length = Math.min(NET.length, 15);
  tekenNet();
}
function tekenNet() {
  $("#m-net").innerHTML = NET.length ? NET.map((r, i) => `<div class="m-rij"><img src="${img(r.img)}" alt="">
      <div><b>${r.aantal}× ${esc(r.kleur)} ${esc(r.naam)}</b><small>${esc(r.part_num)} · totaal ${nl(r.totaal)}</small></div>
      <button class="knop rood klein" data-i="${i}">↶ Ongedaan</button></div>`).join("")
    : `<p class="hint">Nog niets gescand in deze sessie.</p>`;
  $$("#m-net button").forEach(b => b.onclick = async () => {
    const r = NET[b.dataset.i];
    try {
      await api(`/api/bakken/${r.id}`, {method: "PUT", json: {aantal: r.totaal - r.aantal}});
      NET.splice(+b.dataset.i, 1); tekenNet(); toast("Ongedaan gemaakt");
    } catch (e) { fout(e); }
  });
}

/* ---------------------------------------------------------- stenen zoeken */
let pTimer;
$("#m-part-q").oninput = e => {
  clearTimeout(pTimer);
  const q = e.target.value.trim();
  $("#m-part-detail").innerHTML = "";
  if (q.length < 2) { $("#m-part-res").innerHTML = ""; return; }
  pTimer = setTimeout(async () => {
    const res = await api("/api/onderdelen/zoek?q=" + encodeURIComponent(q)).catch(() => []);
    $("#m-part-res").innerHTML = res.map((r, i) => `<div class="m-rij" data-i="${i}"><img src="${img(r.img)}" alt="">
      <div><b>${esc(r.part_num)}${r.element_id ? ` · ${esc(r.kleur)}` : ""}</b><small>${esc(r.name)}</small></div></div>`).join("")
      || `<p class="hint">Niets gevonden.</p>`;
    $$("#m-part-res .m-rij").forEach(el => el.onclick = () => {
      $("#m-part-res").innerHTML = "";
      toonDetail($("#m-part-detail"), res[el.dataset.i]);
    });
  }, 250);
};

/* ---------------------------------------------------------- sets */
let sTimer;
$("#m-set-q").oninput = e => {
  clearTimeout(sTimer);
  const q = e.target.value.trim();
  if (q.length < 2) { $("#m-set-res").innerHTML = ""; return; }
  sTimer = setTimeout(async () => {
    let d;
    try { d = await api("/api/sets/zoek?per_pagina=25&q=" + encodeURIComponent(q)); } catch (x) { return fout(x); }
    $("#m-set-res").innerHTML = (d.los ? `<p class="hint">Geen set met álle woorden – dit lijkt erop:</p>` : "") +
      (d.sets.map(s => `<div class="m-rij"><img src="${img(s.img_url)}" data-set="${esc(s.set_num)}" alt="">
        <div><b>${esc(s.name)}</b><small>${esc(s.set_num)} · ${s.year || ""} · ${nl(s.num_parts)} stenen</small></div>
        ${s.bezit ? `<span class="badge eigen">In bezit</span>` : `<button class="knop klein" data-set="${esc(s.set_num)}">＋ Mijn sets</button>`}</div>`).join("")
        || `<p class="hint">Niets gevonden.</p>`);
    $$("#m-set-res button[data-set]").forEach(b => b.onclick = async () => {
      try {
        const r = await api("/api/mijnsets", {json: {set_num: b.dataset.set}});
        if (r.toegevoegd.length) { b.outerHTML = `<span class="badge eigen">In bezit</span>`; toast("Toegevoegd – handleiding wordt opgehaald"); }
      } catch (x) { fout(x); }
    });
  }, 300);
};

/* ---------------------------------------------------------- bouwen */
$("#m-match").onclick = async () => {
  const el = $("#m-match-res");
  el.innerHTML = `<div class="laden">Vergelijken…</div>`;
  try {
    const d = await api("/api/bouwen", {json: {min_procent: 80}});
    el.innerHTML = d.resultaten.slice(0, 30).map(r => `<div class="m-rij"><img src="${img(r.img_url)}" alt="">
      <div><b>${esc(r.name)}</b><small>${esc(r.set_num)} · ${r.procent}% · ${r.ontbreekt ? `${nl(r.ontbreekt)} ontbreken` : "compleet!"}</small>
      <div class="vg-balk"><i style="width:${r.procent}%"></i></div></div></div>`).join("")
      || `<p class="hint">${d.bak_totaal ? "Nog geen sets boven 80%." : "Je bakken zijn nog leeg – begin met scannen!"}</p>`;
  } catch (e) { el.innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
};

tekenNet();
startCamera();
