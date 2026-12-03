/* Legosorteer (HTML-versie) - Rebrickable-catalogus inlezen in een achtergrondproces.
 *
 * Leest all_downloads.zip, .tar.gz of losse .csv/.csv.gz bestanden stap voor stap
 * (ook het bestand met 1,5 miljoen onderdeelregels) en maakt er een compacte catalogus van:
 * typed arrays die snel in IndexedDB passen en waarmee 'wat kan ik bouwen' in milliseconden draait.
 */
importScripts("../vendor/fflate.js");

const TABELLEN = ["themes", "colors", "parts", "part_relationships", "elements", "sets", "minifigs",
  "inventories", "inventory_parts", "inventory_minifigs", "part_mappings", "set_mappings", "color_mappings"];
const NODIG = ["themes", "colors", "parts", "sets", "inventories", "inventory_parts"];
const CDN = "https://cdn.rebrickable.com/media/";
// sleutel voor onderdeel+kleur: kleur-id loopt van -1 tot 9999
const K = 16384;
const sleutel = (p, c) => p * K + (c + 1);

const meld = (stap, procent) => postMessage({stap, procent: Math.round(procent)});

/* ---------------------------------------------------------------- opslag tijdens het inlezen */
const R = {};
const gezien = new Set();
const partIdx = new Map(), partNums = [];
function pi(p) {
  let i = partIdx.get(p);
  if (i === undefined) { i = partNums.length; partIdx.set(p, i); partNums.push(p); }
  return i;
}
function nieuw() {
  Object.assign(R, {
    themes: [], colors: [], partNames: new Map(), rel: [], elements: {id: [], p: [], c: []},
    sets: [], minifigs: new Map(), inv: [],
    ip: {inv: [], p: [], c: [], q: []}, img: new Map(),
    im: {inv: [], fig: [], q: []},
    pmBL: {p: [], id: []}, smBL: {s: [], id: []}, cmBL: {c: [], id: []},
  });
}

/* ---------------------------------------------------------------- CSV */
function splitsCsv(regel) {
  if (regel.indexOf('"') < 0) return regel.split(",");
  const uit = []; let veld = "", inQ = false;
  for (let i = 0; i < regel.length; i++) {
    const ch = regel[i];
    if (inQ) {
      if (ch === '"') { if (regel[i + 1] === '"') { veld += '"'; i++; } else inQ = false; }
      else veld += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ",") { uit.push(veld); veld = ""; }
    else veld += ch;
  }
  uit.push(veld);
  return uit;
}
const isWaar = v => v === "t" || v === "True" || v === "true" || v === "1";

function maakVerwerker(tabel) {
  let kop = null, rest = "";
  const dec = new TextDecoder("utf-8");
  const k = naam => kop.indexOf(naam);
  let rij;
  const regels = tekst => {
    const delen = (rest + tekst).split("\n");
    rest = delen.pop();
    for (let r of delen) {
      if (r.endsWith("\r")) r = r.slice(0, -1);
      if (!r) continue;
      const v = splitsCsv(r);
      if (!kop) { kop = v.map(x => x.trim().replace(/^﻿/, "")); rij = maakRij(tabel, k); continue; }
      rij(v);
    }
  };
  return {
    data(chunk, klaar) {
      regels(dec.decode(chunk, {stream: !klaar}));
      if (klaar && rest) { const r = rest; rest = ""; regels(r + "\n"); }
    },
  };
}

function maakRij(tabel, k) {
  switch (tabel) {
    case "themes": { const a = k("id"), b = k("name"), c = k("parent_id");
      return v => R.themes.push([+v[a], v[b], v[c] ? +v[c] : null]); }
    case "colors": { const a = k("id"), b = k("name"), c = k("rgb"), d = k("is_trans");
      return v => R.colors.push([+v[a], v[b], v[c] || "888888", isWaar(v[d]) ? 1 : 0]); }
    case "parts": { const a = k("part_num"), b = k("name");
      return v => { pi(v[a]); R.partNames.set(v[a], v[b]); }; }
    case "part_relationships": { const a = k("rel_type"), b = k("child_part_num"), c = k("parent_part_num");
      return v => { if (v[a] === "M") R.rel.push([pi(v[b]), pi(v[c])]); }; }
    case "elements": { const a = k("element_id"), b = k("part_num"), c = k("color_id");
      return v => { R.elements.id.push(v[a]); R.elements.p.push(pi(v[b])); R.elements.c.push(+v[c]); }; }
    case "sets": { const a = k("set_num"), b = k("name"), c = k("year"), d = k("theme_id"), e = k("num_parts"), f = k("img_url");
      return v => R.sets.push([v[a], v[b], +v[c] || 0, +v[d] || 0, +v[e] || 0, v[f] || ""]); }
    case "minifigs": { const a = k("fig_num"), b = k("name");
      return v => R.minifigs.set(v[a], v[b]); }
    case "inventories": { const a = k("id"), b = k("version"), c = k("set_num");
      return v => R.inv.push([+v[a], +v[b] || 1, v[c]]); }
    case "inventory_parts": { const a = k("inventory_id"), b = k("part_num"), c = k("color_id"), d = k("quantity"),
      e = k("is_spare"), f = k("img_url");
      return v => {
        if (isWaar(v[e])) return;
        const p = pi(v[b]), c2 = +v[c];
        R.ip.inv.push(+v[a]); R.ip.p.push(p); R.ip.c.push(c2); R.ip.q.push(+v[d] || 1);
        const sl = sleutel(p, c2);
        if (!R.img.has(sl) && v[f]) R.img.set(sl, v[f].startsWith(CDN) ? v[f].slice(CDN.length) : v[f]);
      }; }
    case "inventory_minifigs": { const a = k("inventory_id"), b = k("fig_num"), c = k("quantity");
      return v => { R.im.inv.push(+v[a]); R.im.fig.push(v[b]); R.im.q.push(+v[c] || 1); }; }
    case "part_mappings": { const a = k("part_num"), b = k("ext_system"), c = k("ext_id");
      return v => { if (v[b] === "BL") { R.pmBL.p.push(pi(v[a])); R.pmBL.id.push(v[c]); } }; }
    case "set_mappings": { const a = k("set_num"), b = k("ext_system"), c = k("ext_id");
      return v => { if (v[b] === "BL") { R.smBL.s.push(v[a]); R.smBL.id.push(v[c]); } }; }
    case "color_mappings": { const a = k("id"), b = k("ext_system"), c = k("ext_id");
      return v => { if (v[b] === "BL") { R.cmBL.c.push(+v[a]); R.cmBL.id.push(v[c]); } }; }
  }
  return () => {};
}

function tabelVan(naam) {
  const basis = naam.split("/").pop().toLowerCase();
  const m = basis.match(/^([a-z_]+)\.csv(\.gz)?$/);
  return m && TABELLEN.includes(m[1]) ? {tabel: m[1], gz: !!m[2]} : null;
}

/* ---------------------------------------------------------------- bestanden lezen (streaming) */
async function leesStroom(bestand, opData) {
  const lezer = bestand.stream().getReader();
  let gelezen = 0;
  for (;;) {
    const {done, value} = await lezer.read();
    if (done) { opData(new Uint8Array(0), true); break; }
    gelezen += value.length;
    opData(value, false, gelezen);
  }
}

function csvSink(tabel, gz) {
  const v = maakVerwerker(tabel);
  gezien.add(tabel);
  if (!gz) return (chunk, klaar) => v.data(chunk, klaar);
  const g = new fflate.Gunzip((d, klaar) => v.data(d, klaar));
  return (chunk, klaar) => g.push(chunk, klaar);
}

async function leesZip(bestand, voortgang) {
  const uz = new fflate.Unzip();
  uz.register(fflate.UnzipInflate);
  uz.onfile = f => {
    const t = tabelVan(f.name);
    if (!t) return;
    meld(`Inlezen: ${t.tabel}`, voortgang());
    const sink = csvSink(t.tabel, t.gz);
    f.ondata = (err, data, klaar) => { if (err) throw err; sink(data, klaar); };
    f.start();
  };
  await leesStroom(bestand, (chunk, klaar) => uz.push(chunk, klaar));
}

async function leesTarGz(bestand, voortgang) {
  // tar: blokken van 512 bytes; kop met naam (0-100) en grootte (124-136, octaal)
  let buf = new Uint8Array(0), kop = null, over = 0, sink = null, pad = 0;
  const voeg = (a, b) => { const c = new Uint8Array(a.length + b.length); c.set(a); c.set(b, a.length); return c; };
  const tar = (d, klaar) => {
    buf = buf.length ? voeg(buf, d) : d;
    let pos = 0;
    for (;;) {
      if (over > 0) {
        const n = Math.min(over, buf.length - pos);
        if (n <= 0) break;
        if (sink) sink(buf.subarray(pos, pos + n), over - n === 0);
        pos += n; over -= n;
        if (over === 0) { pad = (512 - (kop.grootte % 512)) % 512; sink = null; }
        continue;
      }
      if (pad > 0) { const n = Math.min(pad, buf.length - pos); pos += n; pad -= n; if (pad > 0) break; continue; }
      if (buf.length - pos < 512) break;
      const blok = buf.subarray(pos, pos + 512); pos += 512;
      if (blok.every(x => x === 0)) continue;
      const naam = new TextDecoder().decode(blok.subarray(0, 100)).replace(/\0.*$/s, "");
      const grootte = parseInt(new TextDecoder().decode(blok.subarray(124, 136)).replace(/\0.*$/s, "").trim() || "0", 8);
      kop = {naam, grootte}; over = grootte;
      const t = tabelVan(naam);
      sink = t ? csvSink(t.tabel, t.gz) : null;
      if (t) meld(`Inlezen: ${t.tabel}`, voortgang());
      if (grootte === 0) { if (sink) sink(new Uint8Array(0), true); sink = null; }
    }
    buf = buf.slice(pos);
    if (klaar && sink) sink(new Uint8Array(0), true);
  };
  const g = new fflate.Gunzip((d, klaar) => tar(d, klaar));
  await leesStroom(bestand, (chunk, klaar) => g.push(chunk, klaar));
}

/* ---------------------------------------------------------------- afgeleide catalogus */
function bouw() {
  meld("Catalogus samenstellen", 72);
  const nParts = partNums.length;
  // matrijsvarianten (M) samenvoegen
  const ouder = new Int32Array(nParts).map((_, i) => i);
  const zoek = x => { while (ouder[x] !== x) { ouder[x] = ouder[ouder[x]]; x = ouder[x]; } return x; };
  for (const [a, b] of R.rel) { const x = zoek(a), y = zoek(b); if (x !== y) ouder[x] = y; }
  const canon = new Int32Array(nParts);
  for (let i = 0; i < nParts; i++) canon[i] = zoek(i);

  // laatste versie van elke inventaris
  const laatste = new Map();   // set_num/fig_num -> [id, versie]
  for (const [id, versie, sn] of R.inv) {
    const h = laatste.get(sn);
    if (!h || versie > h[1]) laatste.set(sn, [id, versie]);
  }
  const nodigInv = new Map();   // inventaris-id -> lijst met regelnummers
  const wil = new Set();
  for (const [, [id]] of laatste) wil.add(id);
  const ip = R.ip;
  for (let i = 0; i < ip.inv.length; i++) {
    const id = ip.inv[i];
    if (!wil.has(id)) continue;
    let l = nodigInv.get(id);
    if (!l) nodigInv.set(id, l = []);
    l.push(i);
  }
  const figsPerInv = new Map();
  for (let i = 0; i < R.im.inv.length; i++) {
    const id = R.im.inv[i];
    if (!wil.has(id)) continue;
    let l = figsPerInv.get(id);
    if (!l) figsPerInv.set(id, l = []);
    l.push([R.im.fig[i], R.im.q[i]]);
  }

  meld("Set-inventarissen samenstellen", 80);
  const sets = R.sets;
  const nS = sets.length;
  const start = new Int32Array(nS + 1);
  const P = [], C = [], Q = [], F = [];
  const zonder = new Int32Array(nS), met = new Int32Array(nS), figAantal = new Uint16Array(nS);
  for (let s = 0; s < nS; s++) {
    start[s] = P.length;
    const inv = laatste.get(sets[s][0]);
    if (inv) {
      const eigen = new Map();
      for (const i of nodigInv.get(inv[0]) || []) {
        const sl = sleutel(ip.p[i], ip.c[i]);
        eigen.set(sl, (eigen.get(sl) || 0) + ip.q[i]);
      }
      for (const [sl, q] of eigen) { P.push(Math.floor(sl / K)); C.push(sl % K - 1); Q.push(q); F.push(0); zonder[s] += q; }
      const figs = figsPerInv.get(inv[0]) || [];
      const fig = new Map();
      for (const [fn, fq] of figs) {
        figAantal[s] += fq;
        const fi = laatste.get(fn);
        if (!fi) continue;
        for (const i of nodigInv.get(fi[0]) || []) {
          const sl = sleutel(ip.p[i], ip.c[i]);
          fig.set(sl, (fig.get(sl) || 0) + ip.q[i] * fq);
        }
      }
      for (const [sl, q] of fig) { P.push(Math.floor(sl / K)); C.push(sl % K - 1); Q.push(q); F.push(1); }
      met[s] = zonder[s];
      for (const [, q] of fig) met[s] += q;
    }
    if (s % 2000 === 0) meld("Set-inventarissen samenstellen", 80 + 15 * s / nS);
  }
  start[nS] = P.length;

  meld("Opslaan voorbereiden", 96);
  const imgK = new Float64Array(R.img.size), imgV = new Array(R.img.size);
  let i = 0;
  for (const [k, v] of R.img) { imgK[i] = k; imgV[i] = v; i++; }
  const kleurAlleen = new Set(R.colors.map(c => c[0]));
  return {
    versie: 2, datum: new Date().toISOString().slice(0, 16).replace("T", " "),
    themes: R.themes, colors: R.colors.filter(c => kleurAlleen.has(c[0])),
    partNums, partNames: partNums.map(p => R.partNames.get(p) || ""), canon,
    sets: {num: sets.map(s => s[0]), naam: sets.map(s => s[1]), jaar: Int16Array.from(sets, s => s[2]),
      thema: Int32Array.from(sets, s => s[3]), stuks: Int32Array.from(sets, s => s[4]),
      img: sets.map(s => s[5] === `${CDN}sets/${s[0]}.jpg` ? "" : s[5]), zonder, met, figs: figAantal},
    inv: {start, p: Int32Array.from(P), c: Int16Array.from(C), q: Int32Array.from(Q), f: Uint8Array.from(F)},
    img: {k: imgK, v: imgV},
    elements: {id: R.elements.id, p: Int32Array.from(R.elements.p), c: Int16Array.from(R.elements.c)},
    pmBL: {p: Int32Array.from(R.pmBL.p), id: R.pmBL.id}, smBL: R.smBL, cmBL: {c: Int16Array.from(R.cmBL.c), id: R.cmBL.id},
  };
}

/* ---------------------------------------------------------------- start */
onmessage = async e => {
  try {
    nieuw(); gezien.clear(); partIdx.clear(); partNums.length = 0;
    const lijst = e.data.bestanden || [];
    const totaal = lijst.reduce((a, b) => a + (b.size || 0), 0) || 1;
    let klaar = 0;
    for (const b of lijst) {
      const naam = (b.name || "").toLowerCase();
      const voortgang = () => 2 + 68 * klaar / totaal;
      meld(`Lezen: ${b.name}`, voortgang());
      if (naam.endsWith(".zip")) await leesZip(b, voortgang);
      else if (naam.endsWith(".tar.gz") || naam.endsWith(".tgz")) await leesTarGz(b, voortgang);
      else {
        const t = tabelVan(naam);
        if (!t) continue;
        const sink = csvSink(t.tabel, t.gz);
        await leesStroom(b, (c, k) => sink(c, k));
      }
      klaar += b.size || 0;
    }
    const mist = NODIG.filter(t => !gezien.has(t));
    if (mist.length) throw new Error(`Ontbrekende bestanden: ${mist.join(", ")}. Kies all_downloads.zip van rebrickable.com/downloads.`);
    const cat = bouw();
    const overdracht = [cat.canon.buffer, cat.inv.start.buffer, cat.inv.p.buffer, cat.inv.c.buffer, cat.inv.q.buffer,
      cat.inv.f.buffer, cat.img.k.buffer];
    postMessage({klaar: cat}, overdracht);
  } catch (x) {
    postMessage({fout: x.message || String(x)});
  }
};
