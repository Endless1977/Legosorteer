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
    """Zoekt PDF's op de LEGO bouwinstructie-pagina."""
    n = lego_nummer(set_num)
    url = f"https://www.lego.com/en-us/service/building-instructions/{n}"
    r = requests.get(url, headers=UA, timeout=20)
    if r.status_code != 200:
        return []
    tekst = r.text.replace("\\u002F", "/").replace("\\/", "/")
    gezien, uit = set(), []
    for m in re.finditer(r'https://www\.lego\.com/cdn/product-assets/product\.bi\.[a-z.]*pdf/[^"\'\s\\]+?\.pdf', tekst):
        u = m.group(0)
        if u in gezien:
            continue
        gezien.add(u)
        uit.append({"url": u, "titel": f"Boekje {len(uit) + 1}", "bron": "LEGO"})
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
    for land in ("DE", "UK", "US"):
        p = (lc.get(land) or {}).get("retailPrice")
        if p:
            prijs = {"bedrag": p, "land": land}
            break
    return {"beschikbaarheid": s.get("availability"), "adviesprijs": prijs,
            "beoordeling": s.get("rating"), "eigenaren": (s.get("collections") or {}).get("ownedBy"),
            "verlanglijst": (s.get("collections") or {}).get("wantedBy"),
            "uitgebracht": s.get("launchDate"), "uit_productie": s.get("exitDate")}


# ------------------------------------------------------------ waarde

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
            uit[f"{label}_{'verkocht' if gids == 'sold' else 'aanbod'}"] = {
                "gem": float(p.get("avg_price") or 0), "min": float(p.get("min_price") or 0),
                "max": float(p.get("max_price") or 0), "stuks": p.get("total_quantity", 0),
                "partijen": p.get("unit_quantity", 0), "valuta": p.get("currency_code")}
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
    return [{"bl_id": i.get("id"), "name": i.get("name"), "img": i.get("img_url"),
             "score": round(float(i.get("score", 0)) * 100, 1)} for i in d.get("items", [])[:6]]


# ------------------------------------------------------------ PDF's opslaan

def download_pdfs(instructies, map_doel):
    os.makedirs(map_doel, exist_ok=True)
    opgeslagen = []
    for i, ins in enumerate(instructies, 1):
        naam = re.sub(r"[^\w.-]+", "_", ins.get("titel") or f"boekje_{i}")[:60]
        pad = os.path.join(map_doel, f"{i:02d}_{naam}.pdf")
        if not os.path.exists(pad):
            r = requests.get(ins["url"], headers=UA, timeout=120)
            r.raise_for_status()
            with open(pad, "wb") as f:
                f.write(r.content)
        opgeslagen.append(pad)
    return opgeslagen
