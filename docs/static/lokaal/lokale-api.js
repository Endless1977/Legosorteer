/* Legosorteer (HTML-versie) - de "server" in de browser.
 *
 * De interface (app.js, builder.js, scan.js) is dezelfde als in de pc-versie en praat met /api/...
 * Hier worden die verzoeken onderschept en in de browser zelf afgehandeld, met IndexedDB als opslag.
 */
(() => {
const G = window.LS_GEDEELD;
const VERSIE = G.VERSIE;
const CDN = "https://cdn.rebrickable.com/media/";
const K = 16384;
const sl = (p, c) => p * K + (c + 1);
const UA_HINT = "Deze bron staat het ophalen vanuit een webpagina niet toe";

/* ================================================================ IndexedDB */
let dbBelofte = null;
function idb() {
  return dbBelofte ||= new Promise((ok, nee) => {
    const r = indexedDB.open("legosorteer", 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const n of ["catalogus", "data", "bestanden"]) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n);
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => nee(r.error);
  });
}
async function lees(store, key) {
  const d = await idb();
  return new Promise((ok, nee) => {
    const r = d.transaction(store).objectStore(store).get(key);
    r.onsuccess = () => ok(r.result); r.onerror = () => nee(r.error);
  });
}
async function schrijf(store, key, waarde) {
  const d = await idb();
  return new Promise((ok, nee) => {
    const t = d.transaction(store, "readwrite");
    if (waarde === undefined) t.objectStore(store).delete(key); else t.objectStore(store).put(waarde, key);
    t.oncomplete = () => ok(); t.onerror = () => nee(t.error);
  });
}

/* ================================================================ eigen gegevens */
const STANDAARD = {brickset_key: "", rebrickable_key: "", auto_documentatie: true, lego_scrapen: false,
  auto_handleidingen: false, prijsgids: false};
const D = {mijn_sets: [], bakken: [], volgend_id: 1, bouw_paginas: {}, bouw_positie: {}, acties: [], cache: {},
  meta: {}, instellingen: {...STANDAARD}, pdfs: {}, fotos: {}};
let bewaarTimer = null;
function bewaar() {
  clearTimeout(bewaarTimer);
  bewaarTimer = setTimeout(() => schrijf("data", "eigen", JSON.parse(JSON.stringify(D))).catch(console.error), 200);
}
function actie(soort, titel, detail = "", img = "") {
  D.acties.unshift({id: Date.now(), tijd: Date.now() / 1000, soort, titel, detail, img});
  D.acties.length = Math.min(D.acties.length, 200);
  bewaar();
}

/* ================================================================ catalogus */
let CAT = null, X = null;
const voortgang = {bezig: false, stap: "", procent: 0, fout: null, klaar_op: null};

function indexeer(cat) {
  CAT = cat;
  const S = cat.sets;
  X = {
    part: new Map(cat.partNums.map((p, i) => [p, i])),
    set: new Map(S.num.map((s, i) => [s, i])),
    kleur: new Map(cat.colors.map(([id, name, rgb, tr]) => [id, {id, name, rgb, is_trans: tr}])),
    thema: new Map(cat.themes.map(([id, name, parent_id]) => [id, {id, name, parent_id}])),
    kinderen: new Map(),
    naamKlein: S.naam.map(n => (n || "").toLowerCase()),
  };
  for (const t of X.thema.values()) {
    if (t.parent_id == null) continue;
    if (!X.kinderen.has(t.parent_id)) X.kinderen.set(t.parent_id, []);
    X.kinderen.get(t.parent_id).push(t.id);
  }
  X.themaKlein = new Map([...X.thema.values()].map(t => [t.id, t.name.toLowerCase()]));
}
function lui(naam, maak) { return X[naam] ||= maak(); }
const imgMap = () => lui("img", () => { const m = new Map(); const {k, v} = CAT.img; for (let i = 0; i < k.length; i++) m.set(k[i], v[i]); return m; });
const imgPart = () => lui("imgPart", () => { const m = new Map(); const {k, v} = CAT.img; for (let i = 0; i < k.length; i++) { const p = Math.floor(k[i] / K); if (!m.has(p)) m.set(p, v[i]); } return m; });
const elementMap = () => lui("el", () => { const m = new Map(); const e = CAT.elements; for (let i = 0; i < e.id.length; i++) m.set(e.id[i], [e.p[i], e.c[i]]); return m; });
const blNaarPart = () => lui("blp", () => { const m = new Map(); const e = CAT.pmBL; for (let i = 0; i < e.id.length; i++) if (!m.has(e.id[i])) m.set(e.id[i], e.p[i]); return m; });
const partNaarBl = () => lui("pbl", () => { const m = new Map(); const e = CAT.pmBL; for (let i = 0; i < e.id.length; i++) if (!m.has(e.p[i])) m.set(e.p[i], e.id[i]); return m; });
const setNaarBl = () => lui("sbl", () => new Map(CAT.smBL.s.map((s, i) => [s, CAT.smBL.id[i]])));
const kleurNaarBl = () => lui("cbl", () => new Map(Array.from(CAT.cmBL.c, (c, i) => [c, CAT.cmBL.id[i]])));
const blNaarKleur = () => lui("blc", () => new Map(Array.from(CAT.cmBL.c, (c, i) => [CAT.cmBL.id[i], c])));
// in hoeveel sets komt een onderdeel/kleur voor (zonder minifiguren)
const pcSets = () => lui("pc", () => {
  const m = new Map(), {start, p, c, f} = CAT.inv;
  for (let s = 0; s < start.length - 1; s++)
    for (let i = start[s]; i < start[s + 1]; i++) if (!f[i]) { const k = sl(p[i], c[i]); m.set(k, (m.get(k) || 0) + 1); }
  return m;
});
const partKleuren = () => lui("pk", () => {
  const m = new Map();
  for (const [k, n] of pcSets()) { const p = Math.floor(k / K); if (!m.has(p)) m.set(p, []); m.get(p).push([k % K - 1, n]); }
  return m;
});

function partImg(p, c) {
  const u = (c != null && imgMap().get(sl(p, c))) || imgPart().get(p) || "";
  return u && !u.startsWith("http") ? CDN + u : u;
}
function setImg(s) { return CAT.sets.img[s] || `${CDN}sets/${CAT.sets.num[s]}.jpg`; }
const setNumNorm = s => { s = String(s || "").trim(); return s && !s.includes("-") ? s + "-1" : s; };

function themaPad(id) {
  const namen = [], gezien = new Set();
  while (id != null && !gezien.has(id)) {
    gezien.add(id);
    const t = X.thema.get(id); if (!t) break;
    namen.unshift(t.name); id = t.parent_id;
  }
  return namen.join(" › ");
}
function themaEnKinderen(id) {
  const uit = new Set([id]), rij = [id];
  while (rij.length) for (const k of X.kinderen.get(rij.pop()) || []) if (!uit.has(k)) { uit.add(k); rij.push(k); }
  return uit;
}
const pakketIds = () => lui("pakket", () => {
  const uit = new Set();
  for (const t of X.thema.values())
    if (G.PAKKET_THEMAS.some(w => t.name.toLowerCase().includes(w.toLowerCase()))) for (const k of themaEnKinderen(t.id)) uit.add(k);
  return uit;
});
const eigenSet = () => new Map(D.mijn_sets.map(m => [m.set_num, m]));

function setRij(s, eigen = eigenSet()) {
  const S = CAT.sets, t = X.thema.get(S.thema[s]), tp = t && t.parent_id != null ? X.thema.get(t.parent_id) : null;
  return {set_num: S.num[s], name: S.naam[s], year: S.jaar[s], theme_id: S.thema[s], num_parts: S.stuks[s],
    img_url: setImg(s), thema: t ? t.name : "", hoofdthema: tp ? tp.name : "", bezit: eigen.has(S.num[s]) ? 1 : null};
}

/* ================================================================ zoeken */
function varianten(woord) {
  const w = woord.toLowerCase().trim(), uit = new Set([w]);
  for (const v of G.SYNONIEMEN[w] || []) uit.add(v);
  if (w.endsWith("en") && w.length > 4) for (const v of G.SYNONIEMEN[w.slice(0, -2)] || []) uit.add(v);
  if (w.endsWith("s") && w.length > 3) uit.add(w.slice(0, -1));
  return [w, ...[...uit].filter(v => v && v !== w).sort()];
}
function zoekSets(a) {
  const q = (a.q || "").trim(), woorden = q.replace(/,/g, " ").split(/\s+/).filter(Boolean);
  const per = Math.max(1, Math.min(100, +a.per_pagina || 60)), pagina = +a.pagina || 0;
  const S = CAT.sets, n = S.num.length, eigen = eigenSet();
  const themaFilter = a.thema ? themaEnKinderen(+a.thema) : null;
  const num = v => (v === undefined || v === null || v === "") ? null : +v;
  const jv = num(a.jaar_van), jt = num(a.jaar_tot), mn = num(a.min_stuks), mx = num(a.max_stuks);
  const vars = woorden.map(varianten);
  const tekstVan = s => {
    const t = X.thema.get(S.thema[s]);
    const tn = t ? t.name.toLowerCase() : "", tp = t && t.parent_id != null ? (X.themaKlein.get(t.parent_id) || "") : "";
    return [X.naamKlein[s], S.num[s].toLowerCase(), `${tn} ${tp}`];
  };
  const zoek = los => {
    const uit = [];
    for (let s = 0; s < n; s++) {
      if (themaFilter && !themaFilter.has(S.thema[s])) continue;
      if (jv != null && S.jaar[s] < jv) continue;
      if (jt != null && S.jaar[s] > jt) continue;
      if (mn != null && S.stuks[s] < mn) continue;
      if (mx != null && S.stuks[s] > mx) continue;
      if (vars.length) {
        const [naam, nummer, thema] = tekstVan(s);
        const raak = vs => vs.some(v => naam.includes(v) || nummer.startsWith(v) || thema.includes(v));
        if (los ? !vars.some(raak) : !vars.every(raak)) continue;
      }
      uit.push(s);
      if (uit.length >= 5000 && vars.length) break;
    }
    return uit;
  };
  let los = false, gevonden = zoek(false);
  if (!gevonden.length && vars.length > 1) { los = true; gevonden = zoek(true); }
  if (!vars.length) {
    gevonden.sort((x, y) => S.jaar[y] - S.jaar[x] || (S.num[x] < S.num[y] ? -1 : 1));
    return {totaal: gevonden.length, sets: gevonden.slice(pagina * per, pagina * per + per).map(s => setRij(s, eigen)), los: false};
  }
  const pakket = pakketIds();
  const rijen = gevonden.map(s => {
    const [naam, nummer, thema] = tekstVan(s);
    let score = 0;
    for (const vs of vars) {
      if (/\d/.test(vs[0])) {
        if (vs.some(v => nummer === v || nummer === v + "-1")) score += 100;
        else if (vs.some(v => nummer.startsWith(v))) score += 40;
      }
      if (vs.some(v => ` ${naam} `.includes(` ${v} `))) score += 25;
      else if (vs.some(v => naam.includes(v))) score += 15;
      if (vs.some(v => thema.includes(v))) score += vs.some(v => naam.includes(v)) ? 8 : 18;
    }
    if (vars.every(vs => vs.some(v => naam.includes(v)))) score += 20;
    if (S.stuks[s]) score += Math.min(12, Math.sqrt(S.stuks[s]) / 3); else score -= 25;
    if (pakket.has(S.thema[s])) score -= 15;
    const basis = S.num[s].split("-")[0];
    if (/^\d+$/.test(basis) && basis.length >= 9) score -= 20;
    else if (!/\d/.test(basis)) score -= 10;
    if (S.num[s].endsWith("-1")) score += 3;
    if (eigen.has(S.num[s])) score += 5;
    return {s, score: Math.round(score * 10) / 10};
  });
  rijen.sort((x, y) => y.score - x.score || S.jaar[y.s] - S.jaar[x.s]);
  return {totaal: rijen.length, los,
    sets: rijen.slice(pagina * per, pagina * per + per).map(r => ({...setRij(r.s, eigen), score: r.score}))};
}

/* ================================================================ sets */
function setOnderdelen(s, metFig = true) {
  const {start, p, c, q, f} = CAT.inv, pc = pcSets(), uit = [];
  for (let i = start[s]; i < start[s + 1]; i++) {
    if (!metFig && f[i]) continue;
    const k = X.kleur.get(c[i]) || {};
    uit.push({part_num: CAT.partNums[p[i]], color_id: c[i], quantity: q[i], van_fig: f[i], img: partImg(p[i], c[i]),
      name: CAT.partNames[p[i]], kleur: k.name || "", rgb: k.rgb || "888888", in_sets: pc.get(sl(p[i], c[i])) || null});
  }
  uit.sort((a, b) => a.van_fig - b.van_fig || a.kleur.localeCompare(b.kleur) || a.name.localeCompare(b.name));
  return uit;
}
function uniekheid(s) {
  const {start, p, c, f} = CAT.inv, pc = pcSets();
  let uniek = 0, zeldzaam = 0, soorten = 0;
  for (let i = start[s]; i < start[s + 1]; i++) {
    if (f[i]) continue;
    const n = pc.get(sl(p[i], c[i])) || 0;
    soorten++; if (n === 1) uniek++; if (n <= 5) zeldzaam++;
  }
  return {uniek, zeldzaam, soorten, minifigs: CAT.sets.figs[s]};
}
function setInfo(sn) {
  const s = X.set.get(sn);
  if (s === undefined) return null;
  const r = setRij(s);
  r.thema_pad = themaPad(CAT.sets.thema[s]);
  r.bezit = D.mijn_sets.find(m => m.set_num === sn) || null;
  return r;
}
function links(sn) {
  const n = sn.endsWith("-1") ? sn.slice(0, -2) : sn, bl = setNaarBl().get(sn) || sn;
  return {"LEGO bouwinstructies": `https://www.lego.com/nl-nl/service/building-instructions/${n}`,
    "Rebrickable": `https://rebrickable.com/sets/${sn}/`,
    "BrickLink": `https://www.bricklink.com/v2/catalog/catalogitem.page?S=${bl}`,
    "BrickLink prijsgids": `https://www.bricklink.com/v2/catalog/catalogitem.page?S=${bl}#T=P`,
    "Brickset": `https://brickset.com/sets/${sn}`};
}
function zeldzaamheid(jaar, lokaal, brickset) {
  let score = 0; const redenen = [], nu = new Date().getFullYear(), leeftijd = nu - (jaar || nu);
  if (leeftijd >= 25) { score += 30; redenen.push(`${leeftijd} jaar oud`); }
  else if (leeftijd >= 10) { score += 18; redenen.push(`${leeftijd} jaar oud`); }
  else if (leeftijd >= 4) score += 8;
  if (lokaal.uniek) { score += Math.min(25, lokaal.uniek * 5); redenen.push(`${lokaal.uniek} ${lokaal.uniek === 1 ? "onderdeel dat in geen andere set zit" : "onderdelen die in geen andere set zitten"}`); }
  else if (lokaal.zeldzaam > 5) { score += 8; redenen.push(`${lokaal.zeldzaam} zeldzame onderdelen`); }
  const b = brickset && brickset.beschikbaarheid;
  if (b && /promotional|exclusive|limited/i.test(b)) { score += 20; redenen.push(`beschikbaarheid: ${b}`); }
  score = Math.min(100, score);
  const label = score >= 65 ? "Zeer zeldzaam" : score >= 45 ? "Zeldzaam" : score >= 25 ? "Ongewoon" : "Algemeen";
  return {score, label, redenen};
}
const NOOD_KOERS = {EUR: 1, GBP: 0.85, USD: 1.08, CAD: 1.47};
async function haalExtern(sn, pdfsOpslaan) {
  const i = D.instellingen, s = X.set.get(sn);
  const uit = {instructies: [], fouten: {}, opgehaald: new Date().toLocaleString("nl-NL")};
  if (i.brickset_key) {
    try {
      const r = await fetch(`https://brickset.com/api/v3.asmx/getInstructions2?apiKey=${encodeURIComponent(i.brickset_key)}&setNumber=${encodeURIComponent(sn)}`);
      const d = await r.json();
      if (d.status !== "success") throw new Error(d.message || "Brickset fout");
      uit.instructies = (d.instructions || []).filter(x => x.URL).map(x => ({url: x.URL, titel: x.description || "Instructies", bron: "Brickset"}));
    } catch (e) { uit.fouten["Brickset instructies"] = e instanceof TypeError ? UA_HINT : e.message; }
    try {
      const params = encodeURIComponent(JSON.stringify({setNumber: sn}));
      const r = await fetch(`https://brickset.com/api/v3.asmx/getSets?apiKey=${encodeURIComponent(i.brickset_key)}&userHash=&params=${params}`);
      const d = await r.json();
      const b = d.status === "success" && d.sets && d.sets[0];
      if (b) {
        const lc = b.LEGOCom || {};
        let prijs = null;
        for (const [land, valuta] of [["DE", "EUR"], ["UK", "GBP"], ["US", "USD"], ["CA", "CAD"]]) {
          const p = (lc[land] || {}).retailPrice;
          if (p) { prijs = {bedrag: p, valuta, land, eur: Math.round(p / NOOD_KOERS[valuta] * 100) / 100}; break; }
        }
        uit.brickset = {beschikbaarheid: b.availability, adviesprijs: prijs, beoordeling: b.rating,
          eigenaren: (b.collections || {}).ownedBy, verlanglijst: (b.collections || {}).wantedBy};
        uit.winkelprijs = prijs ? prijs.eur : null;
      }
    } catch (e) { uit.fouten["Brickset"] = e instanceof TypeError ? UA_HINT : e.message; }
  }
  if (i.rebrickable_key) {
    try {
      const r = await fetch(`https://rebrickable.com/api/v3/lego/sets/${encodeURIComponent(sn)}/alternates/?page_size=50`,
        {headers: {Authorization: `key ${i.rebrickable_key}`}});
      if (!r.ok) throw new Error(`status ${r.status}`);
      uit.alternatieven = ((await r.json()).results || []).map(a => ({set_num: a.set_num, name: a.name, num_parts: a.num_parts,
        img_url: a.moc_img_url, url: a.moc_url, ontwerper: a.designer_name}));
    } catch (e) { uit.fouten["Rebrickable"] = e instanceof TypeError ? UA_HINT : e.message; }
  }
  uit.zeldzaamheid = zeldzaamheid(s !== undefined ? CAT.sets.jaar[s] : null, s !== undefined ? uniekheid(s) : {uniek: 0, zeldzaam: 0}, uit.brickset);
  if (!uit.instructies.length)
    uit.fouten["Handleidingen"] = "in de HTML-versie: open de LEGO-link, download de PDF en sleep hem in de Builder" +
      (i.brickset_key ? "" : " (met een gratis Brickset-sleutel krijg je directe PDF-links)");
  if (pdfsOpslaan && uit.instructies.length) {
    let n = 0;
    for (const ins of uit.instructies) {
      try {
        const r = await fetch(ins.url);
        const blob = await r.blob();
        if (!r.ok || blob.size < 1000) throw new Error("geen PDF");
        await pdfToevoegen(sn, blob, ins.titel);
        n++;
      } catch {
        uit.fouten["PDF opslaan"] = "LEGO staat direct downloaden vanuit een webpagina niet toe: klik de link, sla de PDF op en sleep hem in de Builder.";
      }
    }
    if (n) actie("pdf", "Handleiding opgeslagen", `${n} boekje(s) voor ${sn}`);
  }
  D.cache["extern:" + sn] = uit;
  bewaar();
  return uit;
}

/* ================================================================ bakken */
function kleurfamilie(rgb, naam = "") {
  naam = (naam || "").toLowerCase();
  const h = parseInt(rgb || "888888", 16);
  if (Number.isNaN(h)) return "Overig";
  const r = h >> 16, g = (h >> 8) & 255, b = h & 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  if (naam.includes("trans")) return "Transparant";
  if (mx < 60) return "Zwart";
  if (mx - mn < 30) return "Grijs / Wit";
  if (naam.includes("tan") || naam.includes("brown") || (naam.includes("dark") && naam.includes("orange"))) return "Bruin / Beige";
  let t;
  if (mx === r) t = ((60 * ((g - b) / (mx - mn))) % 360 + 360) % 360;
  else if (mx === g) t = 60 * ((b - r) / (mx - mn)) + 120;
  else t = 60 * ((r - g) / (mx - mn)) + 240;
  if (t < 15 || t >= 330) return "Rood";
  if (t < 40) return "Oranje";
  if (t < 70) return "Geel";
  if (t < 170) return "Groen";
  if (t < 260) return "Blauw";
  return "Paars / Roze";
}
function bakToevoegen(part, kleur, aantal, bak = "") {
  let r = D.bakken.find(x => x.part_num === part && x.color_id === kleur && x.bak === bak);
  if (r) { r.aantal += aantal; r.toegevoegd = Date.now() / 1000; }
  else { r = {id: D.volgend_id++, part_num: part, color_id: kleur, aantal, bak, toegevoegd: Date.now() / 1000}; D.bakken.push(r); }
  bewaar();
  return r;
}
function bakRij(r) {
  const p = X.part.get(r.part_num), k = X.kleur.get(r.color_id) || {};
  return {...r, name: p !== undefined ? CAT.partNames[p] : "", kleur: k.name || "", rgb: k.rgb || "888888", is_trans: k.is_trans || 0,
    img: p !== undefined ? partImg(p, r.color_id) : "", familie: kleurfamilie(k.rgb, k.name)};
}

/* ================================================================ bouwen */
function opties(d) {
  const b = (v, s) => v === undefined || v === null ? s : ["1", "true", "ja", "on", true, 1].includes(v);
  return {kleurNegeren: b(d.kleur_negeren, false), varianten: b(d.varianten, true), metFig: b(d.met_fig, false)};
}
function bakAggr(o) {
  const m = new Map();
  for (const r of D.bakken) {
    let p = X.part.get(r.part_num);
    if (p === undefined) continue;
    if (o.varianten) p = CAT.canon[p];
    const k = sl(p, o.kleurNegeren ? -1 : r.color_id);
    m.set(k, (m.get(k) || 0) + r.aantal);
  }
  return m;
}
function behoefte(s, o) {
  const {start, p, c, q, f} = CAT.inv, m = new Map();
  for (let i = start[s]; i < start[s + 1]; i++) {
    if (!o.metFig && f[i]) continue;
    const k = sl(o.varianten ? CAT.canon[p[i]] : p[i], o.kleurNegeren ? -1 : c[i]);
    m.set(k, (m.get(k) || 0) + q[i]);
  }
  return m;
}
function bouwbaar(d) {
  const t0 = performance.now(), o = opties(d);
  const bak = bakAggr(o);
  if (!bak.size) return {resultaten: [], bak_totaal: 0, kandidaten: 0, duur: 0};
  let bakTotaal = 0; for (const v of bak.values()) bakTotaal += v;
  const S = CAT.sets, {start, p, c, q, f} = CAT.inv, eigen = eigenSet();
  const minPct = +d.min_procent || 80, minStuks = +(d.min_stuks ?? 20);
  const themaF = d.thema ? themaEnKinderen(+d.thema) : null;
  const weg = d.verberg_pakketten === false || d.verberg_pakketten === "false" ? new Set() : pakketIds();
  const alleenEigen = d.alleen_eigen === true || d.alleen_eigen === "true";
  const res = [];
  let kandidaten = 0;
  const per = new Map();
  for (let s = 0; s < S.num.length; s++) {
    per.clear();
    for (let i = start[s]; i < start[s + 1]; i++) {
      if (!o.metFig && f[i]) continue;
      const k = sl(o.varianten ? CAT.canon[p[i]] : p[i], o.kleurNegeren ? -1 : c[i]);
      if (bak.has(k)) per.set(k, (per.get(k) || 0) + q[i]);
    }
    if (!per.size) continue;
    kandidaten++;
    let heb = 0; for (const [k, n] of per) heb += Math.min(n, bak.get(k));
    const totaal = o.metFig ? S.met[s] : S.zonder[s];
    if (totaal < minStuks || (themaF && !themaF.has(S.thema[s])) || weg.has(S.thema[s])) continue;
    if (alleenEigen && !eigen.has(S.num[s])) continue;
    const pct = totaal ? 100 * heb / totaal : 0;
    if (pct < minPct) continue;
    const r = setRij(s, eigen);
    const gebruik = Math.round(1000 * heb / bakTotaal) / 10;
    Object.assign(r, {totaal, heb, ontbreekt: totaal - heb, procent: Math.round(pct * 10) / 10, bak_gebruik: gebruik, eigen: eigen.has(S.num[s])});
    r.score = Math.round((pct * 0.75 + Math.min(gebruik, 100) * 0.25 + (r.eigen ? 8 : 0)) * 100) / 100;
    res.push(r);
  }
  res.sort((a, b) => b.score - a.score || b.procent - a.procent);
  const uit = {resultaten: res.slice(0, 150), bak_totaal: bakTotaal, kandidaten, duur: Math.round(performance.now() - t0) / 1000};
  if (res.length) {
    const b = res[0];
    D.meta.laatste_match = {set_num: b.set_num, name: b.name, procent: b.procent, img_url: b.img_url, aantal: res.length, tijd: Date.now() / 1000};
    actie("bouw", `${res.length} bouwbare sets`, `Beste: ${b.name} (${b.procent}%)`, b.img_url);
  }
  return uit;
}
function ontbrekend(sn, o) {
  const s = X.set.get(sn);
  if (s === undefined) return [];
  const rest = bakAggr(o), {start, p, c, q, f} = CAT.inv, rijen = new Map();
  for (let i = start[s]; i < start[s + 1]; i++) {
    if (!o.metFig && f[i]) continue;
    const id = sl(p[i], c[i]);
    if (!rijen.has(id)) rijen.set(id, {pi: p[i], color_id: c[i], nodig: 0});
    rijen.get(id).nodig += q[i];
  }
  const uit = [];
  for (const r of rijen.values()) {
    const k = X.kleur.get(r.color_id) || {};
    uit.push({part_num: CAT.partNums[r.pi], color_id: r.color_id, nodig: r.nodig, img: partImg(r.pi, r.color_id),
      name: CAT.partNames[r.pi], kleur: k.name || "", rgb: k.rgb || "888888", _k: sl(o.varianten ? CAT.canon[r.pi] : r.pi, o.kleurNegeren ? -1 : r.color_id)});
  }
  uit.sort((a, b) => a.kleur.localeCompare(b.kleur) || a.name.localeCompare(b.name));
  for (const r of uit) {
    const beschikbaar = rest.get(r._k) || 0, gebruikt = Math.min(beschikbaar, r.nodig);
    rest.set(r._k, beschikbaar - gebruikt);
    r.heb = gebruikt; r.mist = r.nodig - gebruikt; delete r._k;
  }
  return uit;
}
function bouwplan(sets, o, minPct) {
  const rest = bakAggr(o);
  let bakTotaal = 0; for (const v of rest.values()) bakTotaal += v;
  bakTotaal = Math.max(1, bakTotaal);
  const beh = new Map();
  for (const sn of sets) { const s = X.set.get(sn); if (s !== undefined) beh.set(sn, behoefte(s, o)); }
  const open = new Set(beh.keys()), plan = [];
  for (;;) {
    let beste = null, bPct = -1, bHeb = 0, bScore = -1;
    for (const sn of [...open]) {
      const nodig = beh.get(sn);
      let totaal = 0, heb = 0;
      for (const [k, n] of nodig) { totaal += n; heb += Math.min(n, rest.get(k) || 0); }
      const pct = totaal ? 100 * heb / totaal : 0;
      if (pct < minPct) { open.delete(sn); continue; }
      const score = pct * 0.75 + 25 * heb / bakTotaal;
      if (score > bScore) { beste = sn; bPct = pct; bHeb = heb; bScore = score; }
    }
    if (!beste) break;
    let totaal = 0;
    for (const [k, n] of beh.get(beste)) { totaal += n; if (rest.has(k)) rest.set(k, Math.max(0, rest.get(k) - n)); }
    const s = X.set.get(beste);
    plan.push({set_num: beste, name: CAT.sets.naam[s], img_url: setImg(s), year: CAT.sets.jaar[s],
      procent: Math.round(bPct * 10) / 10, ontbreekt: totaal - bHeb, totaal});
    open.delete(beste);
  }
  let over = 0; for (const v of rest.values()) if (v > 0) over += v;
  return {plan, over};
}

/* ================================================================ bestanden: PDF's en foto's */
const blobUrls = new Map();
async function blobUrl(key) {
  if (blobUrls.has(key)) return blobUrls.get(key);
  const b = await lees("bestanden", key);
  if (!b) return "";
  const u = URL.createObjectURL(b);
  blobUrls.set(key, u);
  return u;
}
function vergeetUrl(key) { if (blobUrls.has(key)) { URL.revokeObjectURL(blobUrls.get(key)); blobUrls.delete(key); } }
let pdfjs = null;
async function telPaginas(blob) {
  try {
    pdfjs ||= await import(new URL("static/vendor/pdf.min.mjs", document.baseURI).href);
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("static/vendor/pdf.worker.min.mjs", document.baseURI).href;
    const doc = await pdfjs.getDocument({data: new Uint8Array(await blob.arrayBuffer())}).promise;
    const n = doc.numPages; doc.destroy();
    return n;
  } catch { return null; }
}
async function pdfToevoegen(sn, blob, titel) {
  const lijst = D.pdfs[sn] ||= [];
  const nr = lijst.length + 1;
  const schoon = (titel || "handleiding").replace(/\.pdf$/i, "").replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "handleiding";
  const bestand = `${String(nr).padStart(2, "0")}_${schoon}.pdf`;
  await schrijf("bestanden", `pdf:${sn}:${bestand}`, blob);
  lijst.push({bestand, titel: schoon.replace(/_/g, " "), paginas: await telPaginas(blob)});
  bewaar();
  return bestand;
}
async function pdfLijst(sn) {
  const uit = [];
  for (const b of D.pdfs[sn] || []) uit.push({...b, url: await blobUrl(`pdf:${sn}:${b.bestand}`)});
  return uit;
}
function voortgangKort(sn) {
  const boekjes = D.pdfs[sn] || [];
  if (!boekjes.length) return null;
  const totaal = boekjes.reduce((a, b) => a + (b.paginas || 0), 0);
  const pag = D.bouw_paginas[sn] || {};
  let klaar = 0;
  for (const bk of Object.values(pag)) for (const pg of Object.values(bk)) if (pg.klaar) klaar++;
  return {klaar, totaal, procent: totaal ? Math.round(1000 * klaar / totaal) / 10 : 0};
}
// eigen foto's: vooraf object-URL's maken, zodat <img> ze meteen kan tonen
const fotoUrls = {};
async function laadFotoUrls() {
  for (const sn of Object.keys(D.fotos)) fotoUrls[sn] = await blobUrl(`foto:${sn}`);
}
window.fotoUrl = sn => fotoUrls[sn] || "data:,";

/* ================================================================ antwoorden */
const json = (d, status = 200) => new Response(JSON.stringify(d), {status, headers: {"Content-Type": "application/json"}});
const fout = (t, status = 400) => json({fout: t}, status);
const bestand = (inhoud, naam, mime) => new Response(inhoud, {headers: {"Content-Type": mime, "Content-Disposition": `attachment; filename=${naam}`}});
const vereist = () => CAT ? null : fout("Nog geen database. Ga naar Instellingen › Database en kies de Rebrickable-ZIP.", 409);
const bool = v => ["1", "true", "ja", "on", true].includes(v);

function status() {
  const i = D.instellingen;
  return {versie: VERSIE, html: true, catalogus: !!CAT, catalogus_datum: CAT ? CAT.datum : null,
    sets: CAT ? CAT.sets.num.length : 0, onderdelen: CAT ? CAT.partNums.length : 0, import: voortgang,
    bronnen: {brickset: !!i.brickset_key, rebrickable: !!i.rebrickable_key, bricklink: false, lego: false},
    handleidingen: {bezig: false, klaar: 0, totaal: 0, huidig: "", fouten: [], laatst: null}};
}

async function importeerCatalogus(bestanden) {
  if (voortgang.bezig) return;
  Object.assign(voortgang, {bezig: true, fout: null, procent: 0, stap: "Starten"});
  try {
    try { await navigator.storage?.persist?.(); } catch { /* */ }
    const w = new Worker(new URL("static/lokaal/catalogus-worker.js", document.baseURI));
    const cat = await new Promise((ok, nee) => {
      w.onmessage = e => {
        if (e.data.fout) nee(new Error(e.data.fout));
        else if (e.data.klaar) ok(e.data.klaar);
        else Object.assign(voortgang, {stap: e.data.stap, procent: e.data.procent});
      };
      w.onerror = e => nee(new Error(e.message || "inleesfout"));
      w.postMessage({bestanden});
    });
    w.terminate();
    Object.assign(voortgang, {stap: "Opslaan in de browser", procent: 98});
    await schrijf("catalogus", "huidig", cat);
    indexeer(cat);
    actie("db", "Database bijgewerkt", `${cat.sets.num.length} sets`);
    Object.assign(voortgang, {stap: "Klaar", procent: 100, klaar_op: Date.now() / 1000});
  } catch (e) {
    Object.assign(voortgang, {fout: e.message, stap: "Mislukt", procent: 0});
  } finally { voortgang.bezig = false; }
}
let losseBestanden = [];

/* ================================================================ uitwisseling */
async function blobNaarData(b) {
  return new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result); r.readAsDataURL(b); });
}
async function maakExport(metFotos) {
  const bouw = [];
  for (const [sn, bk] of Object.entries(D.bouw_paginas))
    for (const [boekje, pag] of Object.entries(bk))
      for (const [p, d] of Object.entries(pag)) bouw.push({set_num: sn, boekje, pagina: +p, klaar: d.klaar ? 1 : 0, vinkjes: d.vinkjes || [], tijd: d.tijd || 0});
  const uit = {formaat: "legosorteer-uitwisseling", versie: 1, bron: "html", gemaakt: new Date().toISOString(),
    mijn_sets: D.mijn_sets.map(({set_num, aantal, staat, notitie, toegevoegd}) => ({set_num, aantal, staat, notitie, toegevoegd})),
    bakken: D.bakken.map(({part_num, color_id, aantal, bak, toegevoegd}) => ({part_num, color_id, aantal, bak, toegevoegd})),
    bouw_paginas: bouw,
    bouw_positie: Object.entries(D.bouw_positie).map(([sn, v]) => ({set_num: sn, ...v})),
    fotos: {}};
  if (metFotos) for (const sn of Object.keys(D.fotos)) { const b = await lees("bestanden", `foto:${sn}`); if (b) uit.fotos[sn] = await blobNaarData(b); }
  return uit;
}
async function leesImport(d, modus) {
  if (d.formaat !== "legosorteer-uitwisseling") throw new Error("Dit is geen Legosorteer-exportbestand");
  if (modus === "vervangen") { D.mijn_sets = []; D.bakken = []; D.bouw_paginas = {}; D.bouw_positie = {}; }
  const n = {sets: 0, bakken: 0, paginas: 0, fotos: 0};
  for (const m of d.mijn_sets || []) {
    const bestaand = D.mijn_sets.find(x => x.set_num === m.set_num);
    if (bestaand) Object.assign(bestaand, m); else D.mijn_sets.push({...m});
    n.sets++;
  }
  for (const b of d.bakken || []) {
    const bestaand = D.bakken.find(x => x.part_num === b.part_num && x.color_id === b.color_id && (x.bak || "") === (b.bak || ""));
    if (bestaand) bestaand.aantal = b.aantal; else D.bakken.push({id: D.volgend_id++, ...b, bak: b.bak || ""});
    n.bakken++;
  }
  for (const p of d.bouw_paginas || []) {
    const doel = ((D.bouw_paginas[p.set_num] ||= {})[p.boekje] ||= {});
    const oud = doel[String(p.pagina)];
    if (!oud || (p.tijd || 0) >= (oud.tijd || 0)) doel[String(p.pagina)] = {klaar: !!p.klaar, vinkjes: p.vinkjes || [], tijd: p.tijd || 0};
    n.paginas++;
  }
  for (const p of d.bouw_positie || []) {
    const oud = D.bouw_positie[p.set_num];
    if (!oud || (p.tijd || 0) >= (oud.tijd || 0)) D.bouw_positie[p.set_num] = {boekje: p.boekje, pagina: p.pagina, beeld: p.beeld, tijd: p.tijd};
  }
  for (const [sn, data] of Object.entries(d.fotos || {})) {
    const blob = await (await fetchEcht(data)).blob();
    await schrijf("bestanden", `foto:${sn}`, blob);
    vergeetUrl(`foto:${sn}`);
    D.fotos[sn] = Math.floor(Date.now() / 1000);
    fotoUrls[sn] = await blobUrl(`foto:${sn}`);
    n.fotos++;
  }
  actie("uitwisseling", "Gegevens geïmporteerd", `${n.sets} sets, ${n.bakken} bakregels, ${n.paginas} pagina's`);
  bewaar();
  return n;
}

/* ================================================================ routes */
async function route(pad, zoek, methode, body) {
  const a = Object.fromEntries(zoek), m = methode;
  let r;
  if (pad === "status") return json(status());
  if (pad === "instellingen") {
    if (m === "POST") for (const [k, v] of Object.entries(body || {})) if (k in STANDAARD) D.instellingen[k] = v;
    bewaar();
    return json(D.instellingen);
  }
  if (pad === "db/archief" && m === "POST") {
    const f = body.get("bestand");
    if (!f) return fout("Geen bestand ontvangen");
    if (/\.csv(\.gz)?$/i.test(f.name)) { losseBestanden.push(f); return json({ok: true, los: true}); }
    importeerCatalogus([f]);
    return json({ok: true});
  }
  if (pad === "db/importeer" && m === "POST") {
    if (body && bool(body.online)) {
      Object.assign(voortgang, {fout: null});
      try {
        const lijst = [];
        for (const n of ["themes", "colors", "parts", "part_relationships", "elements", "sets", "minifigs", "inventories",
          "inventory_parts", "inventory_minifigs", "part_mappings", "set_mappings", "color_mappings"]) {
          Object.assign(voortgang, {bezig: true, stap: `Downloaden: ${n}`});
          const resp = await fetchEcht(`${CDN}downloads/${n}.csv.gz`);
          if (!resp.ok) continue;
          lijst.push(new File([await resp.blob()], `${n}.csv.gz`));
        }
        voortgang.bezig = false;
        importeerCatalogus(lijst);
      } catch {
        Object.assign(voortgang, {bezig: false, fout: "Rebrickable staat downloaden vanuit een webpagina niet toe. Download all_downloads.zip op rebrickable.com/downloads en kies het bestand hierboven."});
      }
      return json({ok: true});
    }
    const lijst = losseBestanden; losseBestanden = [];
    importeerCatalogus(lijst);
    return json({ok: true});
  }
  if (pad === "handleidingen/status") return json(status().handleidingen);
  if (pad === "netwerk") return json({html: true});
  if (pad === "fotos") return json(D.fotos);
  if (pad === "uitwisseling") {
    if (m === "POST") {
      const f = body.get("bestand");
      try { return json({ok: true, ...(await leesImport(JSON.parse(await f.text()), body.get("modus") || "samenvoegen"))}); }
      catch (e) { return fout(e.message); }
    }
    const d = await maakExport(bool(a.fotos));
    return bestand(JSON.stringify(d), `legosorteer_${new Date().toISOString().slice(0, 10)}.json`, "application/json");
  }
  if ((r = vereist())) return r;

  if (pad === "themas") {
    const aantal = new Map();
    for (const t of CAT.sets.thema) aantal.set(t, (aantal.get(t) || 0) + 1);
    return json([...X.thema.values()].map(t => ({...t, pad: themaPad(t.id), sets: aantal.get(t.id) || 0}))
      .sort((x, y) => x.pad.toLowerCase().localeCompare(y.pad.toLowerCase())));
  }
  if (pad === "kleuren") return json([...X.kleur.values()].map(k => ({...k, familie: kleurfamilie(k.rgb, k.name)}))
    .sort((x, y) => x.name.localeCompare(y.name)));
  if (pad === "sets/zoek") return json(zoekSets(a));

  let mt;
  if ((mt = pad.match(/^set\/([^/]+)$/))) {
    const sn = setNumNorm(decodeURIComponent(mt[1])), info = setInfo(sn);
    if (!info) return fout(`Set ${sn} niet gevonden`, 404);
    const s = X.set.get(sn);
    return json({...info, onderdelen: setOnderdelen(s), lokaal: uniekheid(s), links: links(sn),
      extern: D.cache["extern:" + sn] || null, pdfs_lokaal: (await pdfLijst(sn)).map(b => b.url)});
  }
  if ((mt = pad.match(/^set\/([^/]+)\/extern$/))) {
    const sn = setNumNorm(decodeURIComponent(mt[1]));
    const e = await haalExtern(sn, body && bool(body.pdfs));
    return json({...e, pdfs_lokaal: (await pdfLijst(sn)).map(b => b.url)});
  }
  if ((mt = pad.match(/^set\/([^/]+)\/foto$/))) {
    const sn = setNumNorm(decodeURIComponent(mt[1]));
    if (m === "DELETE") {
      await schrijf("bestanden", `foto:${sn}`, undefined); vergeetUrl(`foto:${sn}`);
      delete D.fotos[sn]; delete fotoUrls[sn]; bewaar();
      return json({ok: true});
    }
    const f = body.get("bestand");
    if (!f || !/^image\//.test(f.type || "image/")) return fout("Kies een foto (jpg, png, webp of gif)");
    await schrijf("bestanden", `foto:${sn}`, f); vergeetUrl(`foto:${sn}`);
    D.fotos[sn] = Math.floor(Date.now() / 1000);
    fotoUrls[sn] = await blobUrl(`foto:${sn}`);
    const i = setInfo(sn);
    actie("foto", `Eigen foto: ${i ? i.name : sn}`, sn, fotoUrls[sn]);
    return json({ok: true, versie: D.fotos[sn]});
  }

  if (pad === "mijnsets" && m === "GET") {
    return json(D.mijn_sets.slice().sort((x, y) => (y.toegevoegd || 0) - (x.toegevoegd || 0)).map(ms => {
      const s = X.set.get(ms.set_num), e = D.cache["extern:" + ms.set_num] || {};
      const basis = s !== undefined ? setRij(s) : {name: ms.set_num};
      return {...ms, name: basis.name, year: basis.year, num_parts: basis.num_parts, img_url: basis.img_url, thema: basis.thema,
        zeldzaamheid: e.zeldzaamheid, waarde_nieuw: null, waarde_gebruikt: null, instructies: (e.instructies || []).length,
        pdfs_lokaal: (D.pdfs[ms.set_num] || []).length, winkelprijs: e.winkelprijs, voortgang: voortgangKort(ms.set_num)};
    }));
  }
  if (pad === "mijnsets" && m === "POST") {
    const nummers = String(body.set_num || "").split(/[,;\n]/).map(x => setNumNorm(x)).filter(Boolean);
    const toegevoegd = [], onbekend = [];
    for (const sn of nummers) {
      const info = setInfo(sn);
      if (!info) { onbekend.push(sn); continue; }
      const b = D.mijn_sets.find(x => x.set_num === sn);
      if (b) b.aantal += +(body.aantal || 1);
      else D.mijn_sets.push({set_num: sn, aantal: +(body.aantal || 1), staat: body.staat || "gebouwd", notitie: body.notitie || "", toegevoegd: Date.now() / 1000});
      actie("set", info.name, `Set ${sn} toegevoegd`, info.img_url);
      toegevoegd.push(sn);
    }
    bewaar();
    if (D.instellingen.auto_documentatie && D.instellingen.brickset_key)
      (async () => { for (const sn of toegevoegd) { try { await haalExtern(sn, false); } catch { /* */ } } })();
    else for (const sn of toegevoegd) { const s = X.set.get(sn); D.cache["extern:" + sn] ||= {instructies: [], fouten: {}, opgehaald: "", zeldzaamheid: zeldzaamheid(CAT.sets.jaar[s], uniekheid(s), null)}; }
    return json({toegevoegd, onbekend});
  }
  if ((mt = pad.match(/^mijnsets\/([^/]+)$/))) {
    const sn = decodeURIComponent(mt[1]);
    if (m === "DELETE") D.mijn_sets = D.mijn_sets.filter(x => x.set_num !== sn);
    else { const x = D.mijn_sets.find(y => y.set_num === sn); if (x) for (const k of ["aantal", "staat", "notitie"]) if (k in body) x[k] = body[k]; }
    bewaar();
    return json({ok: true});
  }

  if (pad === "bakken" && m === "GET") return json(D.bakken.slice().sort((x, y) => (y.toegevoegd || 0) - (x.toegevoegd || 0)).map(bakRij));
  if (pad === "bakken" && m === "POST") {
    let part = String(body.part_num || "").trim(), kleur = body.color_id;
    if (/^\d+$/.test(part) && !X.part.has(part)) {
      const el = elementMap().get(part);
      if (el) { part = CAT.partNums[el[0]]; if (kleur === undefined || kleur === null || kleur === "") kleur = el[1]; }
    }
    if (!X.part.has(part)) { const p = blNaarPart().get(part); if (p !== undefined) part = CAT.partNums[p]; }
    const p = X.part.get(part);
    if (p === undefined || !CAT.partNames[p]) return fout(`Onderdeel '${part}' onbekend`, 404);
    if (kleur === undefined || kleur === null || kleur === "") return fout("Kies een kleur");
    kleur = +kleur;
    const aantal = +(body.aantal || 1);
    const rij = bakToevoegen(part, kleur, aantal, body.bak || "");
    const k = X.kleur.get(kleur) || {}, img = partImg(p, kleur);
    actie("steen", `${k.name || ""} ${CAT.partNames[p]}`, `${aantal}× ${part}`, img);
    return json({ok: true, part_num: part, id: rij.id, totaal: rij.aantal, naam: CAT.partNames[p], kleur: k.name || "", rgb: k.rgb || "", img});
  }
  if ((mt = pad.match(/^bakken\/(\d+)$/))) {
    const id = +mt[1], r2 = D.bakken.find(x => x.id === id);
    if (m === "DELETE" || (r2 && "aantal" in body && +body.aantal <= 0)) D.bakken = D.bakken.filter(x => x.id !== id);
    else if (r2) { if ("aantal" in body) r2.aantal = +body.aantal; if ("bak" in body) r2.bak = body.bak; }
    bewaar();
    return json({ok: true});
  }
  if (pad === "bakken/leeg") { D.bakken = []; actie("bak", "Bakken geleegd"); return json({ok: true}); }
  if (pad === "bakken/uit_set") {
    const sn = setNumNorm(body.set_num), s = X.set.get(sn);
    if (s === undefined) return fout("Set niet gevonden", 404);
    const vermist = +(body.vermist_procent || 0);
    let n = 0;
    for (const o of setOnderdelen(s, bool(body.met_fig))) {
      const q = o.quantity - Math.round(o.quantity * vermist / 100);
      if (q > 0) { bakToevoegen(o.part_num, o.color_id, q, body.bak || ""); n += q; }
    }
    actie("bak", `${CAT.sets.naam[s]} uit elkaar`, `${n} stenen naar de bakken`, setImg(s));
    return json({ok: true, stenen: n});
  }
  if (pad === "bakken/import") {
    const f = body.get("bestand");
    if (!f) return fout("Geen bestand");
    const tekst = (await f.text()).replace(/^﻿/, "");
    const regels = [], overgeslagen = [];
    if (tekst.trim().startsWith("<")) {
      const doc = new DOMParser().parseFromString(tekst, "text/xml");
      for (const it of doc.querySelectorAll("ITEM")) {
        if ((it.querySelector("ITEMTYPE")?.textContent || "P") !== "P") continue;
        const blp = it.querySelector("ITEMID")?.textContent, blc = it.querySelector("COLOR")?.textContent || "0";
        const q = +(it.querySelector("MINQTY")?.textContent || it.querySelector("QTY")?.textContent || 1);
        const p = blNaarPart().get(blp);
        regels.push([p !== undefined ? CAT.partNums[p] : blp, blNaarKleur().get(blc), q]);
      }
    } else {
      const rijen = tekst.split(/\r?\n/).filter(Boolean), kop = rijen.shift().split(",").map(x => x.trim().toLowerCase());
      const zk = (...n) => kop.findIndex(x => n.includes(x));
      const ip = zk("part", "part_num", "partnummer", "onderdeel"), ic = zk("color", "color_id", "kleur"), iq = zk("quantity", "qty", "aantal");
      for (const r3 of rijen) { const v = r3.split(","); if (v[ip]) regels.push([v[ip].trim(), (v[ic] || "").trim(), +(v[iq] || 1)]); }
    }
    let n = 0;
    for (let [part, kleur, q] of regels) {
      if (kleur !== undefined && kleur !== "" && !/^-?\d+$/.test(String(kleur))) {
        const k = [...X.kleur.values()].find(x => x.name === kleur); kleur = k ? k.id : undefined;
      }
      if (kleur === undefined || kleur === "" || !X.part.has(part)) { overgeslagen.push(`${part} / ${kleur}`); continue; }
      bakToevoegen(part, +kleur, q); n++;
    }
    actie("bak", "Lijst geïmporteerd", `${n} regels uit ${f.name}`);
    return json({ok: true, regels: n, overgeslagen: overgeslagen.slice(0, 50), aantal_overgeslagen: overgeslagen.length});
  }
  if (pad === "onderdelen/zoek") {
    const q = (a.q || "").trim(), uit = [];
    if (!q) return json([]);
    const el = elementMap().get(q);
    if (el) { const k = X.kleur.get(el[1]) || {}; uit.push({element_id: q, part_num: CAT.partNums[el[0]], color_id: el[1], name: CAT.partNames[el[0]], kleur: k.name, rgb: k.rgb, img: partImg(el[0], el[1])}); }
    const woorden = q.replace(/×/g, " x ").toLowerCase().split(/\s+/).filter(Boolean), ql = q.toLowerCase(), pc = partKleuren();
    const gevonden = [];
    for (let i = 0; i < CAT.partNums.length; i++) {
      const naam = CAT.partNames[i];
      if (!naam) continue;
      const pn = CAT.partNums[i].toLowerCase(), nl2 = naam.toLowerCase().replace(/×/g, "x");
      if (pn === ql || pn.startsWith(ql) || woorden.every(w => nl2.includes(w))) {
        const pop = (pc.get(i) || []).reduce((s2, x) => s2 + x[1], 0);
        gevonden.push([i, pn === ql ? 1 : 0, pop]);
      }
    }
    gevonden.sort((x, y) => y[1] - x[1] || y[2] - x[2] || CAT.partNums[x[0]].length - CAT.partNums[y[0]].length);
    for (const [i] of gevonden.slice(0, 25)) uit.push({part_num: CAT.partNums[i], name: CAT.partNames[i], color_id: null, img: partImg(i, null)});
    return json(uit);
  }
  if ((mt = pad.match(/^onderdelen\/(.+)\/kleuren$/))) {
    const p = X.part.get(decodeURIComponent(mt[1]));
    const lijst = p === undefined ? [] : (partKleuren().get(p) || []).slice().sort((x, y) => y[1] - x[1]);
    return json(lijst.map(([c, n]) => { const k = X.kleur.get(c) || {}; return {id: c, name: k.name, rgb: k.rgb, n}; }));
  }
  if (pad === "herken") {
    try {
      const blob = await (await fetchEcht(body.beeld)).blob();
      const fd = new FormData(); fd.append("query_image", blob, "scan.jpg");
      const resp = await fetchEcht("https://api.brickognize.com/predict/parts/", {method: "POST", body: fd});
      if (!resp.ok) throw new Error(`status ${resp.status}`);
      const d = await resp.json(), box = d.bounding_box || {};
      let vak = null;
      if (box.image_width && box.image_height) vak = [box.left / box.image_width, box.upper / box.image_height, box.right / box.image_width, box.lower / box.image_height];
      return json((d.items || []).slice(0, 6).map(i => {
        const p = blNaarPart().get(i.id), part = p !== undefined ? CAT.partNums[p] : i.id;
        return {bl_id: i.id, name: i.name, img: i.img_url, vak, score: Math.round((i.score || 0) * 1000) / 10, part_num: part, bekend: X.part.has(part)};
      }));
    } catch (e) {
      return fout(`Herkenning mislukt: ${e instanceof TypeError ? "Brickognize is vanuit deze webpagina niet bereikbaar – gebruik de pc-versie of zoek de steen op nummer" : e.message}`, 502);
    }
  }
  if (pad === "bouwen") return json(bouwbaar(body || {}));
  if (pad === "bouwen/plan") return json(bouwplan((body.sets || []).slice(0, 300), opties(body), +(body.min_procent || 80)));
  if ((mt = pad.match(/^bouwen\/([^/]+)\/ontbrekend$/))) return json(ontbrekend(setNumNorm(decodeURIComponent(mt[1])), opties(a)));
  if ((mt = pad.match(/^bouwen\/([^/]+)\/export$/))) {
    const sn = setNumNorm(decodeURIComponent(mt[1])), mist = ontbrekend(sn, opties(a)).filter(x => x.mist > 0);
    if (a.formaat === "bricklink") {
      const pb = partNaarBl(), cb = kleurNaarBl();
      const xml = "<INVENTORY>" + mist.map(r2 => `<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>${pb.get(X.part.get(r2.part_num)) || r2.part_num}</ITEMID><COLOR>${cb.get(r2.color_id) || 0}</COLOR><MINQTY>${r2.mist}</MINQTY></ITEM>`).join("") + "</INVENTORY>";
      return bestand(xml, `ontbrekend_${sn}_bricklink.xml`, "application/xml");
    }
    return bestand("Part,Color,Quantity\n" + mist.map(r2 => `${r2.part_num},${r2.color_id},${r2.mist}`).join("\n") + "\n", `ontbrekend_${sn}_rebrickable.csv`, "text/csv");
  }
  if (pad === "dashboard") {
    const uit = {catalogus: true, stenen: 0, soorten: 0, sets: 0, kleuren: [], families: {}, acties: D.acties.slice(0, 6),
      match: D.meta.laatste_match || null, waarde: 0, winkelwaarde: 0};
    const perKleur = new Map(), soorten = new Set();
    for (const b of D.bakken) { uit.stenen += b.aantal; soorten.add(`${b.part_num}/${b.color_id}`); perKleur.set(b.color_id, (perKleur.get(b.color_id) || 0) + b.aantal); }
    uit.soorten = soorten.size;
    uit.sets = D.mijn_sets.reduce((s2, m2) => s2 + (+m2.aantal || 1), 0);
    const kl = [...perKleur].map(([c, n]) => { const k = X.kleur.get(c) || {}; return {name: k.name, rgb: k.rgb, n}; }).sort((x, y) => y.n - x.n);
    uit.kleuren = kl.slice(0, 7);
    for (const k of kl) { const f = kleurfamilie(k.rgb, k.name); uit.families[f] = (uit.families[f] || 0) + k.n; }
    for (const m2 of D.mijn_sets) { const w = (D.cache["extern:" + m2.set_num] || {}).winkelprijs || 0; uit.winkelwaarde += w * (+m2.aantal || 1); }
    uit.winkelwaarde = Math.round(uit.winkelwaarde * 100) / 100;
    uit.waarde = uit.winkelwaarde;
    return json(uit);
  }

  /* builder */
  if (pad === "builder/sets") {
    return json(D.mijn_sets.map(ms => {
      const s = X.set.get(ms.set_num);
      return {set_num: ms.set_num, name: s !== undefined ? CAT.sets.naam[s] : ms.set_num, year: s !== undefined ? CAT.sets.jaar[s] : null,
        img_url: s !== undefined ? setImg(s) : "", num_parts: s !== undefined ? CAT.sets.stuks[s] : 0,
        boekjes: (D.pdfs[ms.set_num] || []).length, voortgang: voortgangKort(ms.set_num), laatst: (D.bouw_positie[ms.set_num] || {}).tijd || null};
    }).sort((x, y) => (y.laatst || 0) - (x.laatst || 0)));
  }
  if ((mt = pad.match(/^builder\/([^/]+)$/))) {
    const sn = setNumNorm(decodeURIComponent(mt[1])), pos = D.bouw_positie[sn];
    const paginas = {};
    for (const [bk, pag] of Object.entries(D.bouw_paginas[sn] || {}))
      for (const [p, d] of Object.entries(pag)) (paginas[bk] ||= {})[p] = {klaar: !!d.klaar, vinkjes: d.vinkjes || []};
    return json({set: setInfo(sn), boekjes: await pdfLijst(sn), paginas,
      positie: pos ? {set_num: sn, boekje: pos.boekje, pagina: pos.pagina, beeld: JSON.stringify(pos.beeld || {}), tijd: pos.tijd} : null,
      voortgang: voortgangKort(sn)});
  }
  if ((mt = pad.match(/^builder\/([^/]+)\/(pagina|positie|reset|upload)$/))) {
    const sn = setNumNorm(decodeURIComponent(mt[1])), soort = mt[2];
    if (soort === "pagina") {
      const vinkjes = (body.vinkjes || []).slice(0, 200).map(([x, y]) => [Math.round(x * 1e4) / 1e4, Math.round(y * 1e4) / 1e4]);
      ((D.bouw_paginas[sn] ||= {})[body.boekje] ||= {})[String(+body.pagina)] = {klaar: !!body.klaar, vinkjes, tijd: Date.now() / 1000};
      bewaar();
      return json({ok: true, voortgang: voortgangKort(sn)});
    }
    if (soort === "positie") { D.bouw_positie[sn] = {boekje: body.boekje, pagina: +body.pagina || 1, beeld: body.beeld || {}, tijd: Date.now() / 1000}; bewaar(); return json({ok: true}); }
    if (soort === "reset") { delete D.bouw_paginas[sn]; delete D.bouw_positie[sn]; bewaar(); return json({ok: true}); }
    const f = body.get("bestand");
    if (!f || !/\.pdf$/i.test(f.name)) return fout("Kies een PDF-bestand");
    await pdfToevoegen(sn, f, f.name);
    return json({ok: true});
  }
  return fout(`Onbekende functie: ${pad}`, 404);
}

/* ================================================================ fetch onderscheppen */
const fetchEcht = window.fetch.bind(window);
window.fetch = async (invoer, init = {}) => {
  const url = new URL(typeof invoer === "string" ? invoer : invoer.url, location.href);
  if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return fetchEcht(invoer, init);
  await gereed;
  const methode = (init.method || "GET").toUpperCase();
  let body = init.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { /* */ } }
  try {
    return await route(url.pathname.slice(5).replace(/\/$/, ""), url.searchParams, methode, body || {});
  } catch (e) {
    console.error(e);
    return fout(`${e.name}: ${e.message}`, 500);
  }
};
// downloadlinks naar /api/... (export) in de browser afhandelen
document.addEventListener("click", async e => {
  const a = e.target.closest && e.target.closest('a[href^="/api/"]');
  if (!a) return;
  e.preventDefault(); e.stopPropagation();
  const r = await window.fetch(a.getAttribute("href"));
  const naam = (r.headers.get("Content-Disposition") || "").split("filename=")[1] || "bestand";
  const u = URL.createObjectURL(await r.blob());
  const dl = Object.assign(document.createElement("a"), {href: u, download: naam});
  document.body.appendChild(dl); dl.click(); dl.remove();
  setTimeout(() => URL.revokeObjectURL(u), 5000);
}, true);

/* ================================================================ opstarten */
const gereed = (async () => {
  try {
    const eigen = await lees("data", "eigen");
    if (eigen) Object.assign(D, eigen, {instellingen: {...STANDAARD, ...(eigen.instellingen || {})}});
    await laadFotoUrls();
    const cat = await lees("catalogus", "huidig");
    if (cat && cat.versie === 2) indexeer(cat);
  } catch (e) { console.error("Opslag niet beschikbaar", e); }
})();
window.LOKAAL = {gereed, pdfToevoegen, maakExport};
})();
