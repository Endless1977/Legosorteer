"""Legosorteer - externe bronnen (allemaal optioneel; de app werkt ook zonder).

- LEGO.com          : officiële bouwinstructies (PDF) - geen sleutel nodig
- Brickset API      : extra PDF-links, adviesprijs, beschikbaarheid (gratis sleutel)
- BrickLink API     : marktwaarde nieuw/gebruikt en aanbod (gratis API-toegang, OAuth)
- Rebrickable API   : alternatieve bouwwerken met dezelfde set (gratis sleutel)
- Brickognize       : onderdeel herkennen van een camerabeeld - geen sleutel nodig
"""
import json
import os
import re
import time

import requests

UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Legosorteer/1.0"}


def lego_nummer(set_num):
    return set_num.rsplit("-", 1)[0] if set_num.endswith("-1") else set_num


def links(set_num, bl_id=None):
    n = lego_nummer(set_num)
    bl = bl_id or set_num
    return {
        "LEGO bouwinstructies": f"https://www.lego.com/nl-nl/service/building-instructions/{n}",
        "Rebrickable": f"https://rebrickable.com/sets/{set_num}/",
        "BrickLink": f"https://www.bricklink.com/v2/catalog/catalogitem.page?S={bl}",
        "BrickLink prijsgids": f"https://www.bricklink.com/v2/catalog/catalogitem.page?S={bl}#T=P",
        "Brickset": f"https://brickset.com/sets/{set_num}",
    }


# ------------------------------------------------------------ instructies

def lego_instructies(set_num):
    """Zoekt PDF's op de LEGO bouwinstructie-pagina (zonder sleutel)."""
    n = lego_nummer(set_num)
    uit, gezien = [], set()
    for taal in ("en-us", "nl-nl"):
        url = f"https://www.lego.com/{taal}/service/building-instructions/{n}"
        r = requests.get(url, headers={**UA, "Accept-Language": "en-US,en;q=0.8"}, timeout=25)
        if r.status_code != 200:
            continue
        tekst = r.text.replace("\\u002F", "/").replace("\\/", "/")
        # 1) gestructureerde data: "pdfLocation":"...pdf" met een omschrijving in de buurt
        for m in re.finditer(r'"pdfLocation"\s*:\s*"([^"]+?\.pdf)"', tekst):
            u = m.group(1)
            if u.startswith("//"):
                u = "https:" + u
            if u in gezien:
                continue
            gezien.add(u)
            omgeving = tekst[max(0, m.start() - 600): m.end() + 600]
            d = re.search(r'"description"\s*:\s*"([^"]{1,120})"', omgeving)
            uit.append({"url": u, "titel": (d.group(1) if d else f"Boekje {len(uit) + 1}"), "bron": "LEGO"})
        # 2) losse links naar de PDF-opslag van LEGO
        for m in re.finditer(r'https?://(?:www\.)?lego\.com/(?:cdn/product-assets/product\.bi\.[a-z.]*pdf|biassets/[^"\'\s]*?)/[^"\'\s\\]+?\.pdf', tekst):
            u = m.group(0)
            if u not in gezien:
                gezien.add(u)
                uit.append({"url": u, "titel": f"Boekje {len(uit) + 1}", "bron": "LEGO"})
        if uit:
            break
    return uit


def brickset_instructies(sleutel, set_num):
    r = requests.get("https://brickset.com/api/v3.asmx/getInstructions2",
                     params={"apiKey": sleutel, "setNumber": set_num}, headers=UA, timeout=20)
    d = r.json()
    if d.get("status") != "success":
        raise RuntimeError(d.get("message", "Brickset fout"))
    return [{"url": i.get("URL"), "titel": i.get("description") or "Instructies", "bron": "Brickset"}
            for i in d.get("instructions", []) if i.get("URL")]


def brickset_set(sleutel, set_num):
    r = requests.get("https://brickset.com/api/v3.asmx/getSets",
                     params={"apiKey": sleutel, "userHash": "",
                             "params": json.dumps({"setNumber": set_num})}, headers=UA, timeout=20)
    d = r.json()
    if d.get("status") != "success" or not d.get("sets"):
        return None
    s = d["sets"][0]
    lc = s.get("LEGOCom", {}) or {}
    prijs = None
    for land, valuta in (("DE", "EUR"), ("UK", "GBP"), ("US", "USD"), ("CA", "CAD")):
        p = (lc.get(land) or {}).get("retailPrice")
        if p:
            eur = naar_eur(float(p), valuta)
            prijs = {"bedrag": p, "valuta": valuta, "land": land, "eur": round(eur, 2) if eur else None}
            break
    return {"beschikbaarheid": s.get("availability"), "adviesprijs": prijs,
            "beoordeling": s.get("rating"), "eigenaren": (s.get("collections") or {}).get("ownedBy"),
            "verlanglijst": (s.get("collections") or {}).get("wantedBy"),
            "uitgebracht": s.get("launchDate"), "uit_productie": s.get("exitDate")}


# ------------------------------------------------------------ valuta

_koersen = {"tijd": 0, "eur": {"EUR": 1.0}}


def ecb_koersen():
    """Dagkoersen van de Europese Centrale Bank (1 EUR = x valuta). Eén keer per dag opgehaald."""
    if time.time() - _koersen["tijd"] < 86400 and len(_koersen["eur"]) > 1:
        return _koersen["eur"]
    try:
        r = requests.get("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml", headers=UA, timeout=15)
        k = {"EUR": 1.0}
        for m in re.finditer(r"currency='([A-Z]{3})'\s+rate='([\d.]+)'", r.text):
            k[m.group(1)] = float(m.group(2))
        if len(k) > 5:
            _koersen.update(tijd=time.time(), eur=k)
    except Exception:  # noqa
        pass
    if len(_koersen["eur"]) == 1:   # noodkoersen als de ECB niet bereikbaar is
        _koersen["eur"].update({"USD": 1.08, "GBP": 0.85, "CAD": 1.47, "AUD": 1.63})
    return _koersen["eur"]


def naar_eur(bedrag, valuta):
    if bedrag is None:
        return None
    valuta = (valuta or "EUR").upper()
    k = ecb_koersen().get(valuta)
    return bedrag / k if k else None


# ------------------------------------------------------------ waarde: openbare BrickLink-prijsgids

_VALUTA = {"US $": "USD", "$": "USD", "EUR": "EUR", "€": "EUR", "GBP": "GBP", "£": "GBP",
           "CA $": "CAD", "AU $": "AUD", "CHF": "CHF", "DKK": "DKK", "SEK": "SEK", "PLN": "PLN"}
_GELD = re.compile(r"~?\s*(US \$|CA \$|AU \$|EUR|GBP|CHF|DKK|SEK|PLN|€|£|\$)\s*([\d.,]+)")


def _getal(t):
    t = t.strip()
    if "," in t and "." in t:
        t = t.replace(",", "") if t.rfind(".") > t.rfind(",") else t.replace(".", "").replace(",", ".")
    elif "," in t:
        t = t.replace(",", ".") if len(t.split(",")[-1]) == 2 else t.replace(",", "")
    return float(t)


def _prijs_blok(tekst):
    def geld(label):
        m = re.search(re.escape(label) + r"\s*\|*\s*" + _GELD.pattern, tekst)
        if not m:
            return None
        return naar_eur(_getal(m.group(2)), _VALUTA.get(m.group(1), "USD"))

    def aantal(label):
        m = re.search(re.escape(label) + r"\s*\|*\s*([\d,.]+)", tekst)
        return int(_getal(m.group(1))) if m else 0
    return {"gem": round(geld("Avg Price:") or 0, 2), "min": round(geld("Min Price:") or 0, 2),
            "max": round(geld("Max Price:") or 0, 2), "stuks": aantal("Total Qty:"),
            "partijen": aantal("Times Sold:") or aantal("Total Lots:"), "valuta": "EUR"}


def bricklink_prijsgids(bl_id, soort="S"):
    """Leest de openbare prijsgids-pagina van BrickLink (geen account of API nodig).

    Kolommen op die pagina: verkocht laatste 6 mnd (nieuw, gebruikt) en nu te koop (nieuw, gebruikt).
    Lege kolommen tonen '(Unavailable)'. Bedragen worden met ECB-koersen naar euro omgerekend.
    """
    r = requests.get("https://www.bricklink.com/catalogPG.asp", params={soort: bl_id},
                     headers={**UA, "Accept": "text/html", "Accept-Language": "en-US,en;q=0.8"}, timeout=25)
    if r.status_code != 200:
        raise RuntimeError(f"BrickLink gaf status {r.status_code}")
    html = r.text
    if "Times Sold" not in html and "Total Lots" not in html and "Unavailable" not in html:
        raise RuntimeError("prijsgids niet gevonden (geblokkeerd of onbekend setnummer)")
    tekst = re.sub(r"<[^>]+>", "|", html)
    tekst = re.sub(r"&nbsp;|&#160;", " ", tekst)
    tekst = re.sub(r"\s+", " ", tekst)
    tekst = re.sub(r"(\s*\|\s*)+", " | ", tekst)
    # volgorde van kolommen bepalen: elk blok begint met Times Sold / Total Lots, of is (Unavailable)
    gebeurtenissen = [(m.start(), m.group(0)) for m in re.finditer(r"\(Unavailable\)|Times Sold:|Total Lots:", tekst)]
    kolommen = []
    for i, (pos, soort_ev) in enumerate(gebeurtenissen):
        eind = gebeurtenissen[i + 1][0] if i + 1 < len(gebeurtenissen) else len(tekst)
        kolommen.append(None if soort_ev.startswith("(") else _prijs_blok(tekst[pos:eind]))
    namen = ["nieuw_verkocht", "gebruikt_verkocht", "nieuw_aanbod", "gebruikt_aanbod"]
    uit = {naam: kol for naam, kol in zip(namen, kolommen) if kol}
    if not uit:
        raise RuntimeError("geen prijzen gevonden op de prijsgids-pagina")
    uit["bron"] = "BrickLink prijsgids"
    return uit


# ------------------------------------------------------------ waarde: BrickLink API (alleen verkopers)

def _bl_auth(inst):
    from requests_oauthlib import OAuth1
    return OAuth1(inst["bricklink_consumer_key"], inst["bricklink_consumer_secret"],
                  inst["bricklink_token"], inst["bricklink_token_secret"])


def bricklink_ingesteld(inst):
    return all(inst.get(k) for k in ("bricklink_consumer_key", "bricklink_consumer_secret",
                                      "bricklink_token", "bricklink_token_secret"))


def bricklink_prijs(inst, bl_id, soort="SET"):
    auth = _bl_auth(inst)
    uit = {}
    for staat, label in (("N", "nieuw"), ("U", "gebruikt")):
        for gids in ("sold", "stock"):
            r = requests.get(f"https://api.bricklink.com/api/store/v1/items/{soort}/{bl_id}/price",
                             params={"guide_type": gids, "new_or_used": staat,
                                     "currency_code": inst.get("valuta", "EUR"),
                                     "region": inst.get("regio", "europe")},
                             auth=auth, headers=UA, timeout=20)
            d = r.json()
            if d.get("meta", {}).get("code") != 200:
                raise RuntimeError(d.get("meta", {}).get("description", "BrickLink fout"))
            p = d["data"]
            v = p.get("currency_code") or "EUR"
            uit[f"{label}_{'verkocht' if gids == 'sold' else 'aanbod'}"] = {
                "gem": round(naar_eur(float(p.get("avg_price") or 0), v) or 0, 2),
                "min": round(naar_eur(float(p.get("min_price") or 0), v) or 0, 2),
                "max": round(naar_eur(float(p.get("max_price") or 0), v) or 0, 2),
                "stuks": p.get("total_quantity", 0), "partijen": p.get("unit_quantity", 0), "valuta": "EUR"}
    uit["bron"] = "BrickLink API"
    return uit


# ------------------------------------------------------------ alternatieven

def rebrickable_alternatieven(sleutel, set_num):
    r = requests.get(f"https://rebrickable.com/api/v3/lego/sets/{set_num}/alternates/",
                     headers={**UA, "Authorization": f"key {sleutel}"}, params={"page_size": 50}, timeout=20)
    r.raise_for_status()
    return [{"set_num": a.get("set_num"), "name": a.get("name"), "num_parts": a.get("num_parts"),
             "img_url": a.get("moc_img_url"), "url": a.get("moc_url"), "ontwerper": a.get("designer_name")}
            for a in r.json().get("results", [])]


# ------------------------------------------------------------ zeldzaamheid

def zeldzaamheid(jaar, lokaal, brickset=None, bricklink=None, num_parts=0):
    """Score 0-100 + label. Combineert leeftijd, unieke onderdelen, beschikbaarheid en aanbod."""
    score, redenen = 0, []
    leeftijd = time.localtime().tm_year - (jaar or time.localtime().tm_year)
    if leeftijd >= 25:
        score += 30; redenen.append(f"{leeftijd} jaar oud")
    elif leeftijd >= 10:
        score += 18; redenen.append(f"{leeftijd} jaar oud")
    elif leeftijd >= 4:
        score += 8
    if lokaal["uniek"]:
        score += min(25, lokaal["uniek"] * 5)
        redenen.append(f"{lokaal['uniek']} {'onderdeel dat' if lokaal['uniek'] == 1 else 'onderdelen die'} in geen andere set {'zit' if lokaal['uniek'] == 1 else 'zitten'}")
    elif lokaal["zeldzaam"] > 5:
        score += 8; redenen.append(f"{lokaal['zeldzaam']} zeldzame onderdelen")
    if brickset and brickset.get("beschikbaarheid"):
        b = brickset["beschikbaarheid"].lower()
        if any(w in b for w in ("promotional", "exclusive", "limited")):
            score += 20; redenen.append(f"beschikbaarheid: {brickset['beschikbaarheid']}")
    if bricklink:
        aanbod = (bricklink.get("nieuw_aanbod", {}).get("partijen", 0) or 0) + \
                 (bricklink.get("gebruikt_aanbod", {}).get("partijen", 0) or 0)
        if aanbod == 0:
            score += 25; redenen.append("nergens te koop op BrickLink")
        elif aanbod < 10:
            score += 18; redenen.append(f"slechts {aanbod} aanbieders op BrickLink")
        elif aanbod < 40:
            score += 8; redenen.append(f"{aanbod} aanbieders op BrickLink")
    score = min(100, score)
    label = ("Zeer zeldzaam" if score >= 65 else "Zeldzaam" if score >= 45
             else "Ongewoon" if score >= 25 else "Algemeen")
    return {"score": score, "label": label, "redenen": redenen}


# ------------------------------------------------------------ herkennen

def brickognize(beeld_bytes, bestandsnaam="scan.jpg"):
    r = requests.post("https://api.brickognize.com/predict/parts/",
                      files={"query_image": (bestandsnaam, beeld_bytes, "image/jpeg")},
                      headers=UA, timeout=40)
    r.raise_for_status()
    d = r.json()
    box = d.get("bounding_box") or {}
    vak = None
    try:
        bw, bh = float(box.get("image_width") or 0), float(box.get("image_height") or 0)
        if bw and bh:   # als fractie van het beeld, voor de kleurschatting in de browser
            vak = [float(box["left"]) / bw, float(box["upper"]) / bh, float(box["right"]) / bw, float(box["lower"]) / bh]
    except (KeyError, TypeError, ValueError):
        vak = None
    return [{"bl_id": i.get("id"), "name": i.get("name"), "img": i.get("img_url"), "vak": vak,
             "score": round(float(i.get("score", 0)) * 100, 1)} for i in d.get("items", [])[:6]]


# ------------------------------------------------------------ PDF's opslaan

def pdf_paginas(pad):
    try:
        from pypdf import PdfReader
        return len(PdfReader(pad).pages)
    except Exception:  # noqa
        try:
            data = open(pad, "rb").read()
            return len(re.findall(rb"/Type\s*/Page[^s]", data)) or None
        except OSError:
            return None


def download_pdfs(instructies, map_doel):
    os.makedirs(map_doel, exist_ok=True)
    opgeslagen = []
    for i, ins in enumerate(instructies, 1):
        naam = re.sub(r"[^\w.-]+", "_", ins.get("titel") or f"boekje_{i}").strip("_")[:60] or f"boekje_{i}"
        pad = os.path.join(map_doel, f"{i:02d}_{naam}.pdf")
        if not os.path.exists(pad) or os.path.getsize(pad) < 1000:
            r = requests.get(ins["url"], headers=UA, timeout=180)
            r.raise_for_status()
            if not r.content.startswith(b"%PDF"):
                raise RuntimeError(f"{ins['url']} is geen PDF")
            tmp = pad + ".deel"
            with open(tmp, "wb") as f:
                f.write(r.content)
            os.replace(tmp, pad)
        opgeslagen.append(pad)
    return opgeslagen
