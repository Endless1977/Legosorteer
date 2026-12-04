/* Legosorteer - interface */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const nl = n => Number(n || 0).toLocaleString("nl-NL");
const euro = n => n ? Number(n).toLocaleString("nl-NL", {style: "currency", currency: "EUR"}) : "—";
const LEEG_IMG = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 60 40"><rect x="5" y="12" width="50" height="24" rx="3" fill="#9fb3c8"/><rect x="12" y="6" width="12" height="8" rx="2" fill="#9fb3c8"/><rect x="36" y="6" width="12" height="8" rx="2" fill="#9fb3c8"/></svg>');
const img = u => esc(u || LEEG_IMG);
// setfoto: officiële foto heeft voorrang; ontbreekt die, dan eigen foto; anders een lege steen
window.EIGEN = {};
const HTML = !!window.LOKAAL;   // HTML-versie: alles draait in de browser
const fotoBron = (sn, v = "") => HTML ? window.fotoUrl(sn) : `/foto/${encodeURIComponent(sn)}${v ? `?v=${v}` : ""}`;
const setImg = (url, sn, extra = "") =>
  `<img src="${esc(url || fotoBron(sn))}" data-set="${esc(sn)}" ${extra} alt="">`;

const FAMILIES = {
  "Rood": "#e3262b", "Geel": "#ffd21f", "Blauw": "#1e6fff", "Groen": "#1fbf4a", "Oranje": "#ff7a1a",
  "Grijs / Wit": "#d4dbe3", "Zwart": "#3a4250", "Bruin / Beige": "#b58450", "Paars / Roze": "#c04ad8", "Transparant": "#7fe8ff", "Overig": "#7b8794"
};

let STATUS = {}, KLEUREN = [], THEMAS = [];
let zoekPagina = 0, laatsteBouw = [];

async function api(url, opts = {}) {
  if (opts.json !== undefined) {
    opts.method = opts.method || "POST";
    opts.headers = {"Content-Type": "application/json"};
    opts.body = JSON.stringify(opts.json);
  }
  let r;
  try { r = await fetch(url, opts); }
  catch { throw new Error("Geen verbinding met Legosorteer. Staat het zwarte venster (start.bat) nog open?"); }
  let d;
  try { d = await r.json(); } catch { d = {}; }
  if (!r.ok) throw new Error(d.fout || `Fout ${r.status}`);
  return d;
}
function toast(t, fout = false) {
  const el = $("#toast");
  el.textContent = t; el.classList.toggle("fout", fout); el.classList.remove("verborgen");
  clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.add("verborgen"), fout ? 6000 : 3000);
}
const fout = e => toast(e.message || String(e), true);
window.toast = toast;

/* ---------------------------------------------------------- navigatie */
function gaNaar(tab, sub) {
  $$(".tabs button").forEach(b => b.classList.toggle("actief", b.dataset.tab === tab));
  $$(".tab").forEach(t => t.classList.toggle("zichtbaar", t.id === "tab-" + tab));
  if (sub) toonSub(sub);
  if (tab === "dashboard") laadDashboard();
  if (tab === "inventaris") { laadMijnSets(); laadBakken(); }
  if (tab === "instellingen") { laadInstellingen(); toonDbStatus(); laadNetwerk(); }
  if (tab === "builder" && window.Builder) window.Builder.laad();
  window.scrollTo(0, 0);
}
function toonSub(sub) {
  $$(".subtabs button").forEach(b => b.classList.toggle("actief", b.dataset.sub === sub));
  $$(".sub").forEach(s => s.classList.toggle("verborgen", s.id !== "sub-" + sub));
}
window.gaNaar = gaNaar;
$$(".tabs button").forEach(b => b.onclick = () => gaNaar(b.dataset.tab));
document.addEventListener("click", e => {
  const g = e.target.closest("[data-ga]");
  if (g) gaNaar(g.dataset.ga, g.dataset.sub);
});
$$(".subtabs button").forEach(b => b.onclick = () => toonSub(b.dataset.sub));

/* ---------------------------------------------------------- start */
async function start() {
  STATUS = await api("/api/status");
  $("#melding-db").classList.toggle("verborgen", STATUS.catalogus);
  $("#ms-geen-db").classList.toggle("verborgen", STATUS.catalogus);
  if (STATUS.catalogus) {
    [KLEUREN, THEMAS] = await Promise.all([api("/api/kleuren"), api("/api/themas")]);
    vulKleuren($("#bk-kleur"), KLEUREN);
    const opties = THEMAS.filter(t => t.sets > 0 || THEMAS.some(k => k.parent_id === t.id))
      .map(t => `<option value="${t.id}">${esc(t.pad)}</option>`).join("");
    $("#z-thema").insertAdjacentHTML("beforeend", opties);
    $("#b-thema").insertAdjacentHTML("beforeend", opties);
    $("#bk-fam").insertAdjacentHTML("beforeend", Object.keys(FAMILIES).map(f => `<option>${f}</option>`).join(""));
  }
  if (location.hash === "#builder") gaNaar("builder"); else laadDashboard();
}

function vulKleuren(sel, lijst, eerste = "Kleur…") {
  sel.innerHTML = `<option value="">${eerste}</option>` + lijst.map(k =>
    `<option value="${k.id}" style="background:#${k.rgb};color:${helder(k.rgb) ? "#000" : "#fff"}">${esc(k.name)}${k.n ? ` (${k.n} sets)` : ""}</option>`).join("");
}
function helder(rgb) {
  const n = parseInt(rgb || "888888", 16);
  return ((n >> 16) * 299 + ((n >> 8) & 255) * 587 + (n & 255) * 114) / 1000 > 140;
}

/* ---------------------------------------------------------- dashboard */
async function laadDashboard() {
  let d;
  try { d = await api("/api/dashboard"); } catch (e) { return fout(e); }
  $("#s-stenen").textContent = nl(d.stenen);
  $("#s-sets").textContent = nl(d.sets);
  $("#s-waarde").textContent = d.waarde ? euro(d.waarde) : "—";
  $("#s-waarde").title = d.winkelwaarde ? `Winkelwaarde: ${euro(d.winkelwaarde)}` : "";
  const pct = d.match ? d.match.procent : 0;
  $("#ring-pct").textContent = Math.round(pct) + "%";
  $("#ring-voor").style.strokeDashoffset = 314 - 314 * pct / 100;
  $("#ring-label").textContent = d.match ? d.match.name : "Beste match";
  $("#ring-label").title = d.match ? `${d.match.set_num} – ${d.match.aantal} bouwbare sets` : "Nog niet gematcht";
  const max = Math.max(1, ...d.kleuren.map(k => k.n));
  $("#kleur-balken").innerHTML = d.kleuren.length ? d.kleuren.map(k => `
    <div class="kb" title="${esc(k.name)}"><div class="mini" style="background:#${k.rgb};color:#${k.rgb}"></div>
      <div class="lijn"><i style="width:${100 * k.n / max}%;background:#${k.rgb};color:#${k.rgb};${helder(k.rgb) ? "" : "outline:1px solid #8fb0d066"}"></i></div><span>${nl(k.n)}</span></div>`).join("")
    : `<p class="hint">Nog geen stenen in je bakken.</p>`;
  const vast = ["Rood", "Geel", "Blauw", "Groen", "Oranje", "Grijs / Wit"];
  const fams = [...vast, ...Object.keys(d.families).filter(f => !vast.includes(f))];
  $("#bakken").innerHTML = fams.map(f => {
    const n = d.families[f] || 0, tot = Math.max(1, ...Object.values(d.families));
    const h = n ? 22 + 58 * Math.sqrt(n / tot) : 4;
    return `<div class="bak" style="--k:${FAMILIES[f] || "#888"}" data-fam="${esc(f)}" title="${nl(n)} stenen">
      <div class="stapel" style="height:${h}%"></div><span class="aantal">${nl(n)}</span><span class="naam">${esc(f)}</span></div>`;
  }).join("");
  $$("#bakken .bak").forEach(b => b.onclick = () => { gaNaar("inventaris", "bakken"); $("#bk-fam").value = b.dataset.fam; tekenBakken(); });
  const a = d.acties[0];
  $("#laatste").innerHTML = a ? `
    <div class="foto">${a.img ? `<img src="${img(a.img)}" alt="">` : `<div class="leeg-steen" style="width:90px;height:54px;margin:0"></div>`}</div>
    <div><b>${esc(a.titel)}</b><small>${esc(a.detail)}</small><small>${new Date(a.tijd * 1000).toLocaleTimeString("nl-NL")}</small>
    <div class="oud">${d.acties.slice(1, 4).map(x => `<span>› ${esc(x.titel)}</span>`).join("")}</div></div>`
    : `<p class="hint">Nog geen acties.</p>`;
}

$("#d-min").oninput = e => $("#d-min-label").textContent = e.target.value + "%";
$("#start-match").onclick = () => {
  $("#b-modus").value = $("#d-modus").value;
  $("#b-varianten").checked = $("#d-varianten").checked;
  $("#b-fig").checked = $("#d-fig").checked;
  $("#b-pakket").checked = $("#d-pakket").checked;
  $("#b-min").value = $("#d-min").value; $("#b-min-label").textContent = $("#d-min").value + "%";
  gaNaar("bouwen"); startMatch();
};

/* ---------------------------------------------------------- camera / herkennen */
let stroom = null;
$("#cam-aan").onclick = async () => {
  if (stroom) { stroom.getTracks().forEach(t => t.stop()); stroom = null; camStatus(false); return; }
  try {
    stroom = await navigator.mediaDevices.getUserMedia({video: {width: {ideal: 1920}, height: {ideal: 1080}}});
    const v = $("#cam"); v.srcObject = stroom; await v.play();
    $("#cam-foto").classList.add("verborgen");
    camStatus(true);
    const s = stroom.getVideoTracks()[0].getSettings();
    $("#cam-res").textContent = `${s.width}x${s.height}`;
  } catch (e) { fout(new Error("Camera niet beschikbaar: " + e.message)); }
};
function camStatus(aan) {
  $(".cam-status").classList.toggle("online", aan);
  $("#cam-tekst").textContent = aan ? "Online" : "Uit";
  $("#cam-aan").textContent = aan ? "◼ Camera uit" : "◉ Camera aan";
  $("#cam-herken").disabled = !aan;
  $("#cam-leeg").classList.toggle("verborgen", aan);
  if (!aan) $("#cam-res").textContent = "—";
}
$("#cam-herken").onclick = () => {
  const v = $("#cam"), c = document.createElement("canvas");
  // alleen het kader in het midden gebruiken
  const w = v.videoWidth, h = v.videoHeight;
  c.width = w * 0.5; c.height = h * 0.68;
  c.getContext("2d").drawImage(v, w * 0.25, h * 0.16, c.width, c.height, 0, 0, c.width, c.height);
  herken(c.toDataURL("image/jpeg", 0.9));
};
$("#cam-upload").onchange = e => {
  const f = e.target.files[0]; if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    const el = $("#cam-foto"); el.src = r.result; el.classList.remove("verborgen");
    $("#cam-leeg").classList.add("verborgen");
    herken(r.result);
  };
  r.readAsDataURL(f); e.target.value = "";
};
async function herken(dataUrl) {
  const lijst = $("#herken-lijst");
  lijst.classList.remove("verborgen");
  lijst.innerHTML = `<div class="laden">Herkennen…</div>`;
  try {
    const res = await api("/api/herken", {json: {beeld: dataUrl}});
    if (!res.length) { lijst.innerHTML = `<p class="hint">Niets herkend. Probeer een andere hoek of meer licht.</p>`; return; }
    lijst.innerHTML = `<b>Herkend</b>` + res.map((r, i) => `
      <div class="hk" data-i="${i}"><img src="${img(r.img)}" alt=""><div><b>${esc(r.part_num)}</b> <small>${esc(r.name)}</small><small>${r.score}% zeker${r.bekend ? "" : " · niet in database"}</small></div></div>`).join("")
      + `<div class="hk-form verborgen" id="hk-form"><select id="hk-kleur"></select>
         <div class="formrij"><input type="number" id="hk-aantal" value="1" min="1" class="smal"><button class="knop" id="hk-ok">＋ In bak</button></div>
         <button class="knop donker klein" id="hk-sluit">Sluiten</button></div>`;
    $$(".hk", lijst).forEach(el => el.onclick = async () => {
      $$(".hk", lijst).forEach(x => x.classList.remove("gekozen")); el.classList.add("gekozen");
      const r = res[el.dataset.i];
      const k = await api(`/api/onderdelen/${encodeURIComponent(r.part_num)}/kleuren`).catch(() => []);
      vulKleuren($("#hk-kleur"), k.length ? k : KLEUREN);
      $("#hk-form").classList.remove("verborgen");
      $("#hk-ok").onclick = async () => {
        try {
          await api("/api/bakken", {json: {part_num: r.part_num, color_id: $("#hk-kleur").value, aantal: $("#hk-aantal").value}});
          toast(`${r.part_num} toegevoegd`); laadDashboard();
        } catch (e) { fout(e); }
      };
      $("#hk-sluit").onclick = () => lijst.classList.add("verborgen");
    });
  } catch (e) { lijst.innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
}

/* ---------------------------------------------------------- mijn sets */
const isNummerLijst = t => /^[\s,;]*([0-9][0-9a-z]*(-\d+)?[\s,;]*)+$/i.test(t);

async function voegSetsToe(nummers) {
  try {
    const r = await api("/api/mijnsets", {json: {set_num: nummers, aantal: $("#ms-aantal").value, staat: $("#ms-staat").value}});
    if (r.toegevoegd.length) toast(`Toegevoegd: ${r.toegevoegd.join(", ")} – documentatie wordt opgezocht…`);
    if (r.onbekend.length) {
      // onbekend nummer: laat zien wat er wél op lijkt
      toast(`Setnummer ${r.onbekend.join(", ")} niet gevonden – kijk in de lijst of zoek op naam.`, true);
      $("#ms-nummer").value = r.onbekend.map(x => x.replace(/-1$/, "")).join(" ");
      return zoekSuggesties(true);
    }
    $("#ms-nummer").value = "";
    sluitSetAc();
    laadMijnSets();
    setTimeout(laadMijnSets, 6000);
  } catch (e) { fout(e); }
}

let setAcTimer, setAcRes = [], setAcIdx = -1, setAcVraag = 0;
function sluitSetAc() { $("#ms-ac").classList.add("verborgen"); setAcIdx = -1; }
async function zoekSuggesties(nu = false) {
  const q = $("#ms-nummer").value.trim();
  clearTimeout(setAcTimer);
  if (q.length < 2) return sluitSetAc();
  const doe = async () => {
    const mijn = ++setAcVraag;
    const lijst = $("#ms-ac");
    lijst.classList.remove("verborgen");
    if (!setAcRes.length) lijst.innerHTML = `<div class="laden">Zoeken…</div>`;
    let d;
    try { d = await api("/api/sets/zoek?per_pagina=15&q=" + encodeURIComponent(q)); }
    catch (e) { lijst.innerHTML = `<div class="ac-kop">${esc(e.message)}</div>`; return; }
    if (mijn !== setAcVraag) return;   // er is intussen verder getypt
    setAcRes = d.sets; setAcIdx = -1;
    if (!d.sets.length) {
      lijst.innerHTML = `<div class="ac-kop">Niets gevonden voor "<b>${esc(q)}</b>". Probeer andere of minder woorden, of de Engelse naam (bijv. <i>castle</i>, <i>pirate ship</i>).</div>`;
      return;
    }
    lijst.innerHTML = (d.los ? `<div class="ac-kop">Geen set met álle woorden – dit lijkt er het meest op:</div>`
                             : `<div class="ac-kop">${nl(d.totaal)} sets gevonden – klik op de juiste om toe te voegen</div>`)
      + d.sets.map((x, i) => `<div class="sac" data-i="${i}">${setImg(x.img_url, x.set_num, 'loading="lazy"')}
          <div><b>${esc(x.name)}</b>${x.bezit ? ` <span class="badge eigen">In bezit</span>` : ""}
          <small>${esc(x.set_num)} · ${x.year || ""} · ${esc(x.thema || "")} · ${nl(x.num_parts)} stenen</small></div>
          <span class="plus">＋ Toevoegen</span></div>`).join("")
      + `<div class="ac-voet"><span>↑↓ kiezen · Enter toevoegen · Esc sluiten</span>
          <button class="knop donker klein" id="ms-alles">Alle ${nl(d.totaal)} resultaten in Zoeken ›</button></div>`;
    $$(".sac", lijst).forEach(el => {
      el.onmousedown = e => e.preventDefault();          // focus in het veld houden
      el.onclick = () => voegSetsToe(setAcRes[el.dataset.i].set_num);
    });
    $("#ms-alles").onmousedown = e => e.preventDefault();
    $("#ms-alles").onclick = () => { $("#z-q").value = q; sluitSetAc(); gaNaar("zoeken"); zoek(); };
  };
  if (nu) doe(); else setAcTimer = setTimeout(doe, 250);
}
function markeerSetAc(stap) {
  const items = $$("#ms-ac .sac");
  if (!items.length) return;
  setAcIdx = (setAcIdx + stap + items.length) % items.length;
  items.forEach((el, i) => el.classList.toggle("actief", i === setAcIdx));
  items[setAcIdx].scrollIntoView({block: "nearest"});
}

$("#ms-nummer").addEventListener("input", () => {
  const q = $("#ms-nummer").value.trim();
  // bij een kaal nummer ook meteen laten zien welke set het is
  zoekSuggesties();
  if (!q) setAcRes = [];
});
$("#ms-nummer").addEventListener("keydown", e => {
  const open = !$("#ms-ac").classList.contains("verborgen");
  if (e.key === "ArrowDown") { e.preventDefault(); if (!open) zoekSuggesties(true); else markeerSetAc(1); }
  else if (e.key === "ArrowUp") { e.preventDefault(); markeerSetAc(-1); }
  else if (e.key === "Escape") { sluitSetAc(); }
  else if (e.key === "Enter") { e.preventDefault(); $("#ms-toevoegen").click(); }
});
$("#ms-nummer").addEventListener("blur", () => setTimeout(sluitSetAc, 150));
$("#ms-nummer").addEventListener("focus", () => { if ($("#ms-nummer").value.trim().length >= 2) zoekSuggesties(true); });

$("#ms-toevoegen").onclick = () => {
  const t = $("#ms-nummer").value.trim();
  if (!t) { $("#ms-nummer").focus(); return toast("Typ een setnummer of trefwoorden, bijv. 6080 of kasteel", true); }
  if (!STATUS.catalogus) return toast("Nog geen database geladen – ga naar Instellingen › Database.", true);
  const open = !$("#ms-ac").classList.contains("verborgen");
  if (open && setAcIdx >= 0 && setAcRes[setAcIdx]) return voegSetsToe(setAcRes[setAcIdx].set_num);
  if (isNummerLijst(t)) return voegSetsToe(t);
  $("#ms-nummer").focus();
  zoekSuggesties(true);    // trefwoorden: eerst laten kiezen
};

async function laadMijnSets() {
  const el = $("#mijnsets");
  try {
    const sets = await api("/api/mijnsets");
    el.innerHTML = sets.length ? sets.map(s => {
      const z = s.zeldzaamheid;
      return `<div class="kaart" data-set="${esc(s.set_num)}">
        <div class="beeld foto-plek" data-set="${esc(s.set_num)}">${setImg(s.img_url, s.set_num, 'loading="lazy"')}</div>
        <div class="tekst"><b>${esc(s.name)}</b><small>${esc(s.set_num)} · ${s.year || ""} · ${nl(s.num_parts)} stenen</small>
        <small>${esc(s.thema || "")} · ${s.aantal}× · ${esc(s.staat)}</small>
        <div>${z ? `<span class="badge ${z.label.split(" ")[0]}">${z.label}</span>` : `<span class="badge">zoeken…</span>`}
          <span class="badge">📘 ${s.instructies || 0}</span>${s.pdfs_lokaal ? `<span class="badge">💾 ${s.pdfs_lokaal}</span>` : ""}</div>
        <small>Winkel: ${euro(s.winkelprijs)} · Markt: ${s.waarde_gebruikt || s.waarde_nieuw ? `${euro(s.waarde_gebruikt)} gebr. / ${euro(s.waarde_nieuw)} nieuw` : "—"}</small>
        ${s.voortgang && s.voortgang.totaal ? `<small>🛠 Gebouwd: ${s.voortgang.procent}%</small><div class="vg-balk"><i style="width:${s.voortgang.procent}%"></i></div>` : ""}
        <div><button class="knop klein ${s.pdfs_lokaal ? "" : "donker"} naar-builder" data-set="${esc(s.set_num)}">▤ ${s.pdfs_lokaal ? "Bouwen" : "Handleiding"}</button></div></div></div>`;
    }).join("") : `<p class="hint">Nog geen sets. Voeg hierboven je setnummers toe.</p>`;
    $$(".kaart", el).forEach(k => k.onclick = () => toonSet(k.dataset.set));
    $$(".naar-builder", el).forEach(b => b.onclick = e => { e.stopPropagation(); window.Builder && window.Builder.open(b.dataset.set); });
  } catch (e) { el.innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
}

/* ---------------------------------------------------------- bakken */
let BAKKEN = [], gekozenPart = null;
async function laadBakken() {
  try { BAKKEN = await api("/api/bakken"); tekenBakken(); } catch (e) { /* geen db */ }
}
function tekenBakken() {
  const f = $("#bk-filter").value.toLowerCase(), fam = $("#bk-fam").value;
  const rijen = BAKKEN.filter(r => (!fam || r.familie === fam) &&
    (!f || `${r.part_num} ${r.name} ${r.kleur} ${r.bak}`.toLowerCase().includes(f)));
  $("#bk-teller").textContent = `${nl(rijen.reduce((a, r) => a + r.aantal, 0))} stenen · ${rijen.length} regels`;
  $("#bk-tabel tbody").innerHTML = rijen.slice(0, 1500).map(r => `
    <tr data-id="${r.id}"><td><img src="${img(r.img)}" loading="lazy" alt=""></td><td>${esc(r.part_num)}</td><td>${esc(r.name)}</td>
    <td><span class="swatch" style="background:#${r.rgb}"></span>${esc(r.kleur)}</td>
    <td><input value="${esc(r.bak)}" class="bk-bakveld" style="width:110px"></td>
    <td><input type="number" value="${r.aantal}" min="0" class="bk-aantal"></td>
    <td><button class="knop rood klein bk-weg">✕</button></td></tr>`).join("");
  $$("#bk-tabel tr[data-id]").forEach(tr => {
    const id = tr.dataset.id;
    $(".bk-aantal", tr).onchange = e => api(`/api/bakken/${id}`, {method: "PUT", json: {aantal: e.target.value}}).then(laadBakken).catch(fout);
    $(".bk-bakveld", tr).onchange = e => api(`/api/bakken/${id}`, {method: "PUT", json: {bak: e.target.value}}).catch(fout);
    $(".bk-weg", tr).onclick = () => api(`/api/bakken/${id}`, {method: "DELETE"}).then(laadBakken).catch(fout);
  });
}
$("#bk-filter").oninput = tekenBakken;
$("#bk-fam").onchange = tekenBakken;

let acTimer;
$("#bk-part").oninput = e => {
  clearTimeout(acTimer);
  gekozenPart = null;
  const q = e.target.value.trim();
  if (q.length < 2) return $("#bk-ac").classList.add("verborgen");
  acTimer = setTimeout(async () => {
    const res = await api("/api/onderdelen/zoek?q=" + encodeURIComponent(q)).catch(() => []);
    const lijst = $("#bk-ac");
    lijst.innerHTML = res.map((r, i) => `<div class="ac" data-i="${i}"><img src="${img(r.img)}" alt="">
      <div><b>${esc(r.part_num)}</b>${r.element_id ? ` <span class="badge">element ${esc(r.element_id)} · ${esc(r.kleur)}</span>` : ""}<br><small>${esc(r.name)}</small></div></div>`).join("");
    lijst.classList.toggle("verborgen", !res.length);
    $$(".ac", lijst).forEach(a => a.onclick = () => kiesPart(res[a.dataset.i]));
  }, 220);
};
async function kiesPart(r) {
  gekozenPart = r;
  $("#bk-part").value = r.part_num;
  $("#bk-ac").classList.add("verborgen");
  const k = await api(`/api/onderdelen/${encodeURIComponent(r.part_num)}/kleuren`).catch(() => []);
  const rest = KLEUREN.filter(x => !k.some(y => y.id === x.id));
  vulKleuren($("#bk-kleur"), [...k, ...rest]);
  if (r.color_id !== null && r.color_id !== undefined) $("#bk-kleur").value = r.color_id;
  $("#bk-voorbeeld").innerHTML = `<img src="${img(r.img)}" alt=""><div><b>${esc(r.part_num)}</b> ${esc(r.name)}<br>
    <small>${k.length ? `Kwam voor in ${k.length} kleuren; meest gebruikte staan bovenaan.` : ""}</small></div>`;
}
$("#bk-toevoegen").onclick = async () => {
  const part = $("#bk-part").value.trim(); if (!part) return;
  try {
    const r = await api("/api/bakken", {json: {part_num: part, color_id: $("#bk-kleur").value, aantal: $("#bk-aantal").value, bak: $("#bk-bak").value}});
    toast(`${$("#bk-aantal").value}× ${r.part_num} in de bak`);
    $("#bk-aantal").value = 1; $("#bk-part").focus(); $("#bk-part").select();
    laadBakken();
  } catch (e) { fout(e); }
};
$("#bk-part").addEventListener("keydown", e => { if (e.key === "Enter") $("#bk-toevoegen").click(); });
$("#bk-import").onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const fd = new FormData(); fd.append("bestand", f);
  try {
    const r = await api("/api/bakken/import", {method: "POST", body: fd});
    toast(`${r.regels} regels geïmporteerd${r.aantal_overgeslagen ? `, ${r.aantal_overgeslagen} overgeslagen` : ""}`);
    laadBakken();
  } catch (x) { fout(x); }
  e.target.value = "";
};
$("#bk-uitset").onclick = async () => {
  const sn = prompt("Welke set heb je uit elkaar gehaald? (setnummer)"); if (!sn) return;
  const vermist = prompt("Hoeveel procent van de stenen is naar schatting kwijt? (0 = alles aanwezig)", "0");
  try {
    const r = await api("/api/bakken/uit_set", {json: {set_num: sn, vermist_procent: vermist || 0}});
    toast(`${nl(r.stenen)} stenen naar de bakken`); laadBakken();
  } catch (e) { fout(e); }
};
$("#bk-leeg").onclick = async () => {
  if (!confirm("Alle stenen uit alle bakken verwijderen? Dit kan niet ongedaan worden.")) return;
  await api("/api/bakken/leeg", {json: {}}).catch(fout); laadBakken();
};

/* ---------------------------------------------------------- zoeken */
async function zoek(meer = false) {
  zoekPagina = meer ? zoekPagina + 1 : 0;
  const p = new URLSearchParams({q: $("#z-q").value, thema: $("#z-thema").value, jaar_van: $("#z-van").value,
    jaar_tot: $("#z-tot").value, min_stuks: $("#z-min").value, max_stuks: $("#z-max").value, pagina: zoekPagina});
  const el = $("#z-resultaten");
  if (!meer) el.innerHTML = `<div class="laden">Zoeken…</div>`;
  try {
    const d = await api("/api/sets/zoek?" + p);
    $("#z-teller").textContent = d.los ? `Geen set met álle woorden – ${nl(d.totaal)} sets met een deel ervan` : `${nl(d.totaal)} sets gevonden`;
    const html = d.sets.map(setKaart).join("");
    if (meer) el.insertAdjacentHTML("beforeend", html); else el.innerHTML = html || `<p class="hint">Niets gevonden.</p>`;
    $("#z-meer").classList.toggle("verborgen", (zoekPagina + 1) * 60 >= d.totaal);
    $$(".kaart", el).forEach(k => k.onclick = () => toonSet(k.dataset.set));
    $$(".snel", el).forEach(b => b.onclick = async e => {
      e.stopPropagation();
      const r = await api("/api/mijnsets", {json: {set_num: b.dataset.set}}).catch(fout);
      if (r && r.toegevoegd.length) { toast(`Toegevoegd aan mijn sets: ${b.dataset.set}`); b.replaceWith(Object.assign(document.createElement("span"), {className: "badge eigen snel", textContent: "In bezit"})); }
    });
  } catch (e) { el.innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
}
function setKaart(s) {
  return `<div class="kaart" data-set="${esc(s.set_num)}">${s.bezit ? "" : `<button class="knop klein snel" data-set="${esc(s.set_num)}" title="Aan mijn sets toevoegen">＋ Mijn sets</button>`}<div class="beeld foto-plek" data-set="${esc(s.set_num)}">${setImg(s.img_url, s.set_num, 'loading="lazy"')}</div>
    <div class="tekst"><b>${esc(s.name)}</b><small>${esc(s.set_num)} · ${s.year || ""} · ${nl(s.num_parts)} stenen</small>
    <small>${esc(s.thema || "")}</small>${s.bezit ? `<div><span class="badge eigen">In bezit</span></div>` : ""}</div></div>`;
}
$("#z-zoek").onclick = () => zoek();
$("#z-meer").onclick = () => zoek(true);
["#z-q", "#z-van", "#z-tot", "#z-min", "#z-max"].forEach(s => $(s).addEventListener("keydown", e => { if (e.key === "Enter") zoek(); }));
$("#z-thema").onchange = () => zoek();

/* ---------------------------------------------------------- bouwen */
const bouwOpties = () => ({
  kleur_negeren: $("#b-modus").value === "negeer", varianten: $("#b-varianten").checked, met_fig: $("#b-fig").checked
});
$("#b-min").oninput = e => $("#b-min-label").textContent = e.target.value + "%";
$("#b-start").onclick = () => startMatch();
async function startMatch() {
  const el = $("#b-resultaten");
  el.innerHTML = `<div class="paneel laden">Alle sets vergelijken met je bakken…</div>`;
  $("#b-plan-paneel").classList.add("verborgen");
  try {
    const d = await api("/api/bouwen", {json: {...bouwOpties(), min_procent: $("#b-min").value, min_stuks: $("#b-minstuks").value,
      thema: $("#b-thema").value, alleen_eigen: $("#b-eigen").checked, verberg_pakketten: $("#b-pakket").checked}});
    laatsteBouw = d.resultaten;
    $("#b-plan").disabled = !d.resultaten.length;
    $("#b-info").textContent = d.bak_totaal
      ? `${nl(d.bak_totaal)} stenen vergeleken met ${nl(d.kandidaten)} sets in ${d.duur}s – ${d.resultaten.length} sets voldoen.`
      : "Je bakken zijn nog leeg. Voeg eerst stenen toe onder Inventaris › Mijn bakken.";
    el.innerHTML = d.resultaten.map(r => `
      <div class="paneel bouw" data-set="${esc(r.set_num)}">
        ${setImg(r.img_url, r.set_num, 'loading="lazy"')}
        <div><b>${esc(r.name)}</b> ${r.eigen ? `<span class="badge eigen">Mijn set</span>` : ""}<br>
          <small class="hint">${esc(r.set_num)} · ${r.year} · ${esc(r.thema || "")} · ${nl(r.totaal)} stenen · verklaart ${r.bak_gebruik}% van je bakken</small></div>
        <div><span class="pct">${r.procent}%</span> ${r.ontbreekt ? `<span class="mist">– ${nl(r.ontbreekt)} ontbreken</span>` : `<span class="compleet">compleet!</span>`}
          <div class="vg-balk"><i style="width:${r.procent}%"></i></div></div>
        <button class="knop donker klein">Ontbrekend ›</button>
      </div>`).join("") || (d.bak_totaal ? `<p class="hint">Geen sets boven ${$("#b-min").value}%. Verlaag het minimum of zet 'Kleur negeren' aan.</p>` : "");
    $$(".bouw", el).forEach(k => k.onclick = () => toonOntbrekend(k.dataset.set));
  } catch (e) { el.innerHTML = `<p class="hint">${esc(e.message)}</p>`; }
}
$("#b-plan").onclick = async () => {
  const p = $("#b-plan-paneel");
  p.classList.remove("verborgen"); p.innerHTML = `<div class="laden">Combinatie berekenen…</div>`;
  try {
    const d = await api("/api/bouwen/plan", {json: {...bouwOpties(), sets: laatsteBouw.map(r => r.set_num), min_procent: $("#b-min").value}});
    p.innerHTML = `<h2>⧉ Bouwplan – deze sets kun je tegelijk bouwen</h2>
      <p class="hint">Elke steen wordt maar één keer gebruikt. ${nl(d.over)} stenen blijven over.</p>
      <div class="plan-rij">${d.plan.map(s => `<div class="kaart" data-set="${esc(s.set_num)}"><div class="beeld">${setImg(s.img_url, s.set_num)}</div>
        <div class="tekst"><b>${esc(s.name)}</b><small>${esc(s.set_num)} · ${s.procent}% · ${nl(s.ontbreekt)} ontbreken</small></div></div>`).join("") || "<p>Niets past tegelijk.</p>"}</div>`;
    $$(".kaart", p).forEach(k => k.onclick = () => toonOntbrekend(k.dataset.set));
  } catch (e) { p.innerHTML = esc(e.message); }
};

async function toonOntbrekend(sn) {
  openModal(`<div class="laden">Onderdelen vergelijken…</div>`);
  const o = bouwOpties(), q = new URLSearchParams(o);
  try {
    const [info, rijen] = await Promise.all([api("/api/set/" + encodeURIComponent(sn)), api(`/api/bouwen/${encodeURIComponent(sn)}/ontbrekend?` + q)]);
    const mist = rijen.filter(r => r.mist > 0), totaal = rijen.reduce((a, r) => a + r.nodig, 0);
    const heb = rijen.reduce((a, r) => a + r.heb, 0);
    $("#modal-inhoud").innerHTML = `
      <h2>${esc(info.name)} <small class="hint">${esc(sn)}</small></h2>
      <p><b>${nl(heb)}</b> van <b>${nl(totaal)}</b> stenen aanwezig (${(100 * heb / Math.max(1, totaal)).toFixed(1)}%) –
        <span class="mist" style="color:var(--oranje)">${nl(totaal - heb)} ontbreken</span> in ${mist.length} soorten.</p>
      <div class="formrij">
        <a class="knop" href="/api/bouwen/${encodeURIComponent(sn)}/export?formaat=bricklink&${q}">⇩ BrickLink wanted list (XML)</a>
        <a class="knop donker" href="/api/bouwen/${encodeURIComponent(sn)}/export?formaat=csv&${q}">⇩ Rebrickable CSV</a>
        <button class="knop donker" id="naar-set">Set-details & bouwplannen ›</button>
      </div>
      <h3>Ontbrekend</h3>
      <div class="onderdelen">${mist.map(r => onderdeel(r, `<span class="nee">mist ${r.mist}</span> / ${r.nodig}`, "mist")).join("") || "<p>Niets – je kunt hem helemaal bouwen!</p>"}</div>
      <h3>Aanwezig</h3>
      <div class="onderdelen">${rijen.filter(r => r.mist === 0).map(r => onderdeel(r, `<span class="ok">✓ ${r.nodig}</span>`)).join("")}</div>`;
    $("#naar-set").onclick = () => toonSet(sn);
  } catch (e) { $("#modal-inhoud").innerHTML = esc(e.message); }
}
function onderdeel(r, onder, klasse = "") {
  return `<div class="od ${klasse}" title="${esc(r.part_num)} – ${esc(r.name)} (${esc(r.kleur)})">
    <img src="${img(r.img)}" loading="lazy" alt=""><div><span class="swatch" style="background:#${r.rgb}"></span>${esc(r.part_num)}</div><div>${onder}</div></div>`;
}

/* ---------------------------------------------------------- set-detail */
function openModal(html) { $("#modal-inhoud").innerHTML = html; $("#modal").classList.remove("verborgen"); }
$("#modal-sluit").onclick = () => $("#modal").classList.add("verborgen");
$("#modal").onclick = e => { if (e.target.id === "modal") $("#modal").classList.add("verborgen"); };
document.addEventListener("keydown", e => { if (e.key === "Escape") $("#modal").classList.add("verborgen"); });

async function toonSet(sn) {
  openModal(`<div class="laden">Set laden…</div>`);
  let s;
  try { s = await api("/api/set/" + encodeURIComponent(sn)); } catch (e) { return $("#modal-inhoud").innerHTML = esc(e.message); }
  const uniekeDelen = s.onderdelen.filter(o => o.in_sets === 1 && !o.van_fig).length;
  $("#modal-inhoud").innerHTML = `
    <div class="detail-kop">
      <div class="groot-beeld foto-plek" data-set="${esc(s.set_num)}">${setImg(s.img_url, s.set_num)}</div>
      <div>
        <h2>${esc(s.name)}</h2>
        <div class="feiten">
          <span>Setnummer</span><b>${esc(s.set_num)}</b>
          <span>Thema</span><b>${esc(s.thema_pad)}</b>
          <span>Jaar</span><b>${s.year}</b>
          <span>Stenen</span><b>${nl(s.num_parts)} · ${s.lokaal.soorten} soorten · ${s.lokaal.minifigs} minifiguren</b>
          <span>Uniek</span><b>${s.lokaal.uniek} ${s.lokaal.uniek === 1 ? "onderdeel zit" : "onderdelen zitten"} in geen enkele andere set · ${s.lokaal.zeldzaam} in hooguit 5 sets</b>
          ${s.bezit ? `<span>In bezit</span><b>${s.bezit.aantal}× · ${esc(s.bezit.staat)}</b>` : ""}
        </div>
        <div class="formrij">
          ${s.bezit ? "" : `<button class="knop" id="ds-bezit">＋ Mijn sets</button>`}
          ${s.pdfs_lokaal && s.pdfs_lokaal.length ? `<button class="knop" id="ds-builder">▤ Open in Builder</button>` : ""}
          <button class="knop donker" id="ds-vergelijk">⚒ Vergelijk met mijn bakken</button>
          ${window.EIGEN[s.set_num] ? `<button class="knop donker klein" id="ds-foto-weg" title="Je eigen foto wordt alleen getoond zolang er geen officiële foto is">✕ Eigen foto verwijderen</button>` : ""}
          <button class="knop donker" id="ds-uitelkaar">⇲ Uit elkaar → bakken</button>
          ${s.bezit ? `<button class="knop rood klein" id="ds-weg">Uit mijn sets</button>` : ""}
        </div>
        <div class="formrij">${Object.entries(s.links).map(([n, u]) => `<a href="${esc(u)}" target="_blank" class="badge">${esc(n)} ↗</a>`).join("")}</div>
      </div>
    </div>
    <div class="blokken" id="ds-extern">${externHtml(s.extern, s)}</div>
    <div id="ds-alt"></div>
    <h3>Onderdelen (${s.onderdelen.length} soorten${uniekeDelen ? `, <span style="color:var(--geel)">${uniekeDelen} uniek</span>` : ""})</h3>
    <div class="onderdelen">${s.onderdelen.map(o => onderdeel(o, `${o.quantity}× ${o.van_fig ? "· fig" : ""}`, o.in_sets === 1 && !o.van_fig ? "uniek" : "")).join("")}</div>`;
  koppelExtern(s);
  $("#ds-bezit") && ($("#ds-bezit").onclick = async () => {
    await api("/api/mijnsets", {json: {set_num: s.set_num}}).catch(fout); toast("Toegevoegd aan mijn sets"); setTimeout(() => toonSet(s.set_num), 2500);
  });
  $("#ds-weg") && ($("#ds-weg").onclick = async () => {
    if (!confirm("Set uit je collectie halen?")) return;
    await api("/api/mijnsets/" + encodeURIComponent(s.set_num), {method: "DELETE"}).catch(fout); toonSet(s.set_num); laadMijnSets();
  });
  $("#ds-vergelijk").onclick = () => toonOntbrekend(s.set_num);
  $("#ds-foto-weg") && ($("#ds-foto-weg").onclick = async () => {
    await api(`/api/set/${encodeURIComponent(s.set_num)}/foto`, {method: "DELETE"}).catch(fout);
    delete window.EIGEN[s.set_num]; toast("Eigen foto verwijderd"); toonSet(s.set_num); laadMijnSets();
  });
  $("#ds-builder") && ($("#ds-builder").onclick = () => { $("#modal").classList.add("verborgen"); window.Builder && window.Builder.open(s.set_num); });
  $("#ds-uitelkaar").onclick = async () => {
    const vermist = prompt(`${s.name} uit elkaar halen: alle stenen gaan naar je bakken.\nHoeveel procent is naar schatting kwijt?`, "0");
    if (vermist === null) return;
    const r = await api("/api/bakken/uit_set", {json: {set_num: s.set_num, vermist_procent: vermist}}).catch(fout);
    if (r) toast(`${nl(r.stenen)} stenen naar de bakken`);
  };
  if (!s.extern && (STATUS.bronnen || {}).lego) haalExtern(s, false);
}

function externHtml(e, s) {
  const pdfs = s.pdfs_lokaal || [];
  if (!e) return `<div class="blok"><h3>📘 Bouwplannen</h3><p class="hint">Nog niet opgehaald.</p>
    <button class="knop klein" id="ds-ophalen">Ophalen</button></div>
    <div class="blok"><h3>💶 Waarde</h3>
      <div class="prijs">
        <span>Winkelprijs</span><b>${e.winkelprijs ? euro(e.winkelprijs) : "—"}${bs && bs.adviesprijs && bs.adviesprijs.valuta !== "EUR" ? ` <small class="hint">(${bs.adviesprijs.valuta} ${bs.adviesprijs.bedrag})</small>` : ""}</b>
        ${bl ? `${rij("Nieuw (verkocht)", bl.nieuw_verkocht)}${rij("Gebruikt (verkocht)", bl.gebruikt_verkocht)}
        <span>Nu te koop</span><b>${nl((bl.nieuw_aanbod || {}).partijen)} nieuw · ${nl((bl.gebruikt_aanbod || {}).partijen)} gebruikt
          ${(bl.gebruikt_aanbod || bl.nieuw_aanbod) ? `<small class="hint">vanaf ${euro(Math.min(...[bl.nieuw_aanbod, bl.gebruikt_aanbod].filter(Boolean).map(x => x.min || 1e9)))}</small>` : ""}</b>` : ""}
      </div>
      ${bl ? `<small class="hint">${esc(bl.bron || "BrickLink")}, laatste 6 maanden, omgerekend naar euro</small>`
           : `<p class="hint">Geen marktwaarde opgehaald – zie de BrickLink-prijsgids hierboven.</p>`}
      ${!e.winkelprijs ? `<p class="hint">${bs ? "Brickset kent geen winkelprijs voor deze set." : "Winkelprijs: vul onder Instellingen een gratis Brickset-sleutel in."}</p>` : ""}
      ${bs ? `<p class="hint">${bs.eigenaren ? nl(bs.eigenaren) + " eigenaren op Brickset · " : ""}${bs.beschikbaarheid || ""}</p>` : ""}
    </div>
    <div class="blok"><h3>💎 Zeldzaamheid</h3>
      ${z ? `<p><span class="badge ${z.label.split(" ")[0]}" style="font-size:16px">${z.label}</span> <b>${z.score}/100</b></p>
        <ul>${z.redenen.map(r => `<li>${esc(r)}</li>`).join("") || "<li>Gangbare set</li>"}</ul>` : ""}
      ${Object.keys(e.fouten || {}).length ? `<p class="hint">Niet bereikbaar: ${Object.entries(e.fouten).map(([k, v]) => `${esc(k)} (${esc(v).slice(0, 80)})`).join(", ")}</p>` : ""}
    </div>`;
}
function koppelExtern(s) {
  $("#ds-ophalen") && ($("#ds-ophalen").onclick = () => haalExtern(s, false));
  $("#ds-pdf") && ($("#ds-pdf").onclick = () => haalExtern(s, true));
  const e = s.extern;
  $("#ds-alt").innerHTML = e && e.alternatieven && e.alternatieven.length ? `<h3>Alternatieve bouwwerken met deze set (${e.alternatieven.length})</h3>
    <div class="alt-grid">${e.alternatieven.map(a => `<a href="${esc(a.url)}" target="_blank"><img src="${img(a.img_url)}" loading="lazy" alt="">
    <small>${esc(a.name)} · ${nl(a.num_parts)} st. · ${esc(a.ontwerper || "")}</small></a>`).join("")}</div>` : "";
}
async function haalExtern(s, pdfs) {
  $("#ds-extern").innerHTML = `<div class="blok laden">${pdfs ? "PDF's downloaden…" : "Bouwplannen, waarde en zeldzaamheid ophalen…"}</div>`;
  try {
    const e = await api(`/api/set/${encodeURIComponent(s.set_num)}/extern`, {json: {pdfs}});
    s.extern = e; s.pdfs_lokaal = e.pdfs_lokaal;
    $("#ds-extern").innerHTML = externHtml(e, s);
    koppelExtern(s);
  } catch (x) { $("#ds-extern").innerHTML = `<div class="blok">${esc(x.message)}</div>`; }
}

/* ---------------------------------------------------------- instellingen */
async function laadInstellingen() {
  const d = await api("/api/instellingen");
  const f = $("#inst-form");
  for (const [k, v] of Object.entries(d)) {
    const el = f.elements[k]; if (!el) continue;
    if (el.type === "checkbox") el.checked = !!v; else el.value = v;
  }
}
$("#inst-form").onsubmit = async e => {
  e.preventDefault();
  const f = e.target, d = {};
  [...f.elements].forEach(el => { if (el.name) d[el.name] = el.type === "checkbox" ? el.checked : el.value; });
  try { await api("/api/instellingen", {json: d}); STATUS = await api("/api/status"); toast("Instellingen opgeslagen"); } catch (x) { fout(x); }
};
function toonHtmlTablet() {
  const url = new URL("scan.html", location.href.split("#")[0]).href;
  let qr = "";
  try { const q = qrcode(0, "M"); q.addData(url); q.make(); qr = q.createSvgTag({cellSize: 6, margin: 2, scalable: true}); } catch { /* */ }
  $("#nw-html").innerHTML = `<div class="qr-rij"><div class="qr-kaart"><h3>Scanner op de tablet</h3><div class="qr">${qr}</div>
    <code>${esc(url)}</code><p class="hint">Tip: kies in Chrome <b>⋮ › Toevoegen aan startscherm</b>.</p></div></div>`;
}
async function laadNetwerk(post) {
  if (HTML) return toonHtmlTablet();
  let d;
  try { d = await api("/api/netwerk", post ? {json: post} : {}); } catch (e) { $("#nw-info").textContent = e.message; return; }
  $("#nw-aan").checked = d.aan;
  $("#nw-herstart").classList.toggle("verborgen", !d.herstart_nodig);
  if (!d.actief) {
    $("#nw-info").innerHTML = d.aan ? "" : `<p class="hint">Staat uit: Legosorteer is nu alleen op deze pc te gebruiken.</p>`;
    return;
  }
  const kaart = (titel, uitleg, qr, url) => url ? `<div class="qr-kaart"><h3>${titel}</h3><div class="qr">${qr}</div>
      <p class="hint">${uitleg}</p><code>${esc(url)}</code></div>` : "";
  $("#nw-info").innerHTML = `<p>Deze pc is bereikbaar op <b>${d.ips.map(esc).join(", ") || "?"}</b>. Scan een code met de camera van je tablet:</p>
    <div class="qr-rij">
      ${kaart("① Live camera (aanbevolen)", "Eerste keer geeft Chrome een waarschuwing over het certificaat: tik op <b>Geavanceerd › Doorgaan naar …</b>. Dat is je eigen pc. Daarna werkt de live camera.", d.qr_https, d.https_url)}
      ${kaart("② Zonder waarschuwing", "Geen live beeld, wel de knop <b>Foto maken</b> met de camera-app van de tablet.", d.qr_http, d.http_url)}
    </div>
    <p class="hint">Tip: kies in Chrome <b>⋮ › Toevoegen aan startscherm</b>, dan staat de scanner als app op je tablet.</p>
    <div class="formrij"><button class="knop donker klein" id="nw-sleutel">⟳ Nieuwe sleutel (ontkoppelt alle tablets)</button></div>`;
  $("#nw-sleutel").onclick = () => confirm("Alle gekoppelde apparaten moeten daarna opnieuw de QR-code scannen. Doorgaan?") && laadNetwerk({nieuwe_sleutel: true});
}
$("#nw-aan") && ($("#nw-aan").onchange = e => laadNetwerk({aan: e.target.checked}));

$("#ui-export").onclick = async () => {
  const href = `/api/uitwisseling?fotos=${$("#ui-fotos").checked ? 1 : 0}`;
  if (HTML) {   // de HTML-laag vangt /api-links op en maakt er een download van
    const a = Object.assign(document.createElement("a"), {href}); document.body.appendChild(a); a.click(); a.remove();
  } else location.href = href;
};
$("#ui-import").onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  const modus = $("#ui-modus").value;
  if (modus === "vervangen" && !confirm("Al je huidige sets, bakken en bouwvoortgang worden vervangen door die uit het bestand. Doorgaan?")) { e.target.value = ""; return; }
  const fd = new FormData(); fd.append("bestand", f); fd.append("modus", modus);
  try {
    const r = await api("/api/uitwisseling", {method: "POST", body: fd});
    toast(`Geïmporteerd: ${r.sets} sets, ${r.bakken} bakregels, ${r.paginas} bouwpagina's${r.fotos ? `, ${r.fotos} foto's` : ""}`);
    await laadFotos();
  } catch (x) { fout(x); }
  e.target.value = "";
};

$("#afsluiten") && ($("#afsluiten").onclick = async () => {
  if (!confirm("Legosorteer afsluiten? Je kunt het programma later gewoon weer starten.")) return;
  try { await api("/api/afsluiten", {json: {}}); } catch { /* */ }
  document.body.innerHTML = `<div style="display:grid;place-items:center;height:100vh;color:#8fb0d0;font-size:20px">Legosorteer is afgesloten. Je kunt dit tabblad sluiten.</div>`;
});

async function toonDbStatus() {
  STATUS = await api("/api/status");
  $("#db-status").textContent = STATUS.catalogus
    ? `✓ ${nl(STATUS.sets)} sets en ${nl(STATUS.onderdelen)} onderdelen geladen (${STATUS.catalogus_datum || "?"})`
    : "Nog geen database geladen.";
  const v = STATUS.import;
  $("#db-voortgang").classList.toggle("verborgen", !v.bezig && !v.fout);
  $("#db-vg-balk").style.width = v.procent + "%";
  $("#db-vg-tekst").textContent = v.fout ? "Fout: " + v.fout : `${v.stap} (${v.procent}%)`;
  return v;
}
async function volgImport() {
  $("#db-voortgang").classList.remove("verborgen");
  const t = setInterval(async () => {
    const v = await toonDbStatus();
    if (!v.bezig) {
      clearInterval(t);
      if (v.fout) toast("Import mislukt: " + v.fout, true);
      else { toast("Database klaar!"); location.reload(); }
    }
  }, 1000);
}
$("#db-bestand").onchange = async e => {
  const files = [...e.target.files]; if (!files.length) return;
  try {
    const losse = files.filter(f => /\.csv(\.gz)?$/i.test(f.name));
    const archief = files.find(f => !/\.csv(\.gz)?$/i.test(f.name));
    for (const f of losse) {
      const fd = new FormData(); fd.append("bestand", f);
      $("#db-vg-tekst").textContent = "Uploaden " + f.name;
      await api("/api/db/archief", {method: "POST", body: fd});
    }
    if (archief) {
      const fd = new FormData(); fd.append("bestand", archief);
      $("#db-voortgang").classList.remove("verborgen"); $("#db-vg-tekst").textContent = "Uploaden…";
      await api("/api/db/archief", {method: "POST", body: fd});
    } else {
      await api("/api/db/importeer", {json: {}});
    }
    volgImport();
  } catch (x) { fout(x); }
  e.target.value = "";
};
$("#db-map-knop") && ($("#db-map-knop").onclick = async () => {
  try { await api("/api/db/importeer", {json: {map: $("#db-map").value}}); volgImport(); } catch (x) { fout(x); }
});
$("#db-online") && ($("#db-online").onclick = async () => {
  try { await api("/api/db/importeer", {json: {online: true}}); volgImport(); } catch (x) { fout(x); }
});

// kapotte of onbereikbare afbeeldingen: setfoto -> eigen foto -> lege steen
function markeerFoto(el, soort) {
  const plek = el.closest(".foto-plek");
  if (!plek) return;
  plek.classList.toggle("geen-foto", soort === "geen");
  plek.classList.toggle("eigen-foto", soort === "eigen");
}
document.addEventListener("error", e => {
  const t = e.target;
  if (t.tagName !== "IMG") return;
  const sn = t.dataset.set;
  if (sn && window.EIGEN[sn] && !t.dataset.eigen) {
    t.dataset.eigen = 1;
    t.src = fotoBron(sn, window.EIGEN[sn]);
    markeerFoto(t, "eigen");
    return;
  }
  if (t.src !== LEEG_IMG && !t.dataset.fb) {
    t.dataset.fb = 1; t.src = LEEG_IMG;
    if (sn) markeerFoto(t, "geen");
  }
}, true);

// klik op een set zonder officiële foto: eigen foto kiezen
document.addEventListener("click", e => {
  const plek = e.target.closest && e.target.closest(".foto-plek.geen-foto, .foto-plek.eigen-foto");
  if (!plek) return;
  e.stopPropagation(); e.preventDefault();
  kiesFoto(plek.dataset.set);
}, true);
function kiesFoto(sn) {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "image/*";
  inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    const fd = new FormData(); fd.append("bestand", f);
    try {
      const r = await api(`/api/set/${encodeURIComponent(sn)}/foto`, {method: "POST", body: fd});
      window.EIGEN[sn] = r.versie;
      $$(`img[data-set="${CSS.escape(sn)}"]`).forEach(im => {
        if (im.dataset.fb || im.dataset.eigen) {
          delete im.dataset.fb; im.dataset.eigen = 1;
          im.src = fotoBron(sn, r.versie);
          markeerFoto(im, "eigen");
        }
      });
      toast("Eigen foto opgeslagen. Komt er later een officiële foto, dan krijgt die voorrang.");
    } catch (x) { fout(x); }
  };
  inp.click();
}
async function laadFotos() { try { window.EIGEN = await api("/api/fotos"); } catch { window.EIGEN = {}; } }

laadFotos().finally(() => start().catch(fout));
