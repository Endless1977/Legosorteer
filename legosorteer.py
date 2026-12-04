"""Legosorteer - Scan • Herken • Bouw

Start:  python legosorteer.py   (opent http://127.0.0.1:5077 in je browser)
"""
import base64
import csv
import mimetypes
import secrets
import io
import json
import os
import threading
import time
import webbrowser
import xml.etree.ElementTree as ET

from flask import Flask, Response, jsonify, redirect, render_template, request, send_from_directory

import bronnen
import db
import netwerk

mimetypes.add_type("text/javascript", ".js")
mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/pdf", ".pdf")

VERSIE = "1.6.0"
POORT = int(os.environ.get("LEGOSORTEER_POORT", "5077"))
HTTPS_POORT = POORT + 1
INST_PAD = os.path.join(db.DATA, "instellingen.json")
PDF_MAP = os.path.join(db.DATA, "bouwplannen")
FOTO_MAP = os.path.join(db.DATA, "fotos")
FOTO_EXT = (".jpg", ".jpeg", ".png", ".webp", ".gif")
STANDAARD = {
    "brickset_key": "", "rebrickable_key": "",
    "bricklink_consumer_key": "", "bricklink_consumer_secret": "",
    "bricklink_token": "", "bricklink_token_secret": "",
    "valuta": "EUR", "regio": "europe",
    "auto_documentatie": True, "auto_handleidingen": True, "lego_scrapen": True,
    "prijsgids": True, "netwerk": False, "toegangssleutel": "",
}
GEHEIM = [k for k in STANDAARD if k.endswith(("_key", "_secret", "_token"))]
INTERN = {"toegangssleutel"}   # niet via het instellingenformulier

app = Flask(__name__, template_folder=os.path.join(db.BRONNEN_MAP, "templates"),
            static_folder=os.path.join(db.BRONNEN_MAP, "static"))
LOG_PAD = os.path.join(db.DATA, "fouten.log")


def van_deze_pc():
    return (request.remote_addr or "") in ("127.0.0.1", "::1", "localhost")


@app.before_request
def toegang():
    """Andere apparaten in het netwerk hebben de sleutel uit de QR-code nodig (daarna onthouden via cookie)."""
    if van_deze_pc():
        return None
    sleutel = inst()["toegangssleutel"]
    gegeven = request.args.get("sleutel")
    if gegeven and secrets.compare_digest(gegeven, sleutel):
        doel = request.path if request.path != "/" else "/scan"
        antwoord = redirect(doel)
        # apart cookie voor http en https: een beveiligd cookie mag niet door een onbeveiligd worden overschreven
        antwoord.set_cookie("legosorteer_s" if request.is_secure else "legosorteer", sleutel, max_age=400 * 86400,
                            httponly=True, samesite="Lax", secure=request.is_secure)
        return antwoord
    for naam in ("legosorteer_s", "legosorteer"):
        if secrets.compare_digest(request.cookies.get(naam, ""), sleutel):
            return None
    if request.path.startswith("/api/"):
        return jsonify({"fout": "Geen toegang: scan de QR-code onder Instellingen › Tablet op je pc."}), 403
    return Response("""<!doctype html><meta name=viewport content="width=device-width,initial-scale=1">
        <body style="background:#050b16;color:#e8f3ff;font-family:sans-serif;padding:30px;line-height:1.5">
        <h2>Legosorteer</h2><p>Dit apparaat is nog niet gekoppeld.</p>
        <p>Open op je pc <b>Instellingen › Tablet &amp; telefoon</b> en scan de QR-code met deze tablet.</p></body>""",
                    status=403, mimetype="text/html")


@app.errorhandler(Exception)
def onverwachte_fout(e):
    """Elke fout als leesbare melding naar de interface én naar data/fouten.log."""
    import traceback
    from werkzeug.exceptions import HTTPException
    if isinstance(e, HTTPException):
        return jsonify({"fout": f"{e.code}: {e.description}"}), e.code
    tb = traceback.format_exc()
    try:
        os.makedirs(db.DATA, exist_ok=True)
        with open(LOG_PAD, "a", encoding="utf-8") as f:
            f.write(f"\n=== {time.strftime('%Y-%m-%d %H:%M:%S')} {request.method} {request.path}\n{tb}")
    except OSError:
        pass
    print(tb)
    return jsonify({"fout": f"{type(e).__name__}: {e}"}), 500
con = db.verbind()
db.init_eigen_tabellen(con)
con_lock = db._lock


def inst():
    d = dict(STANDAARD)
    if os.path.exists(INST_PAD):
        try:
            d.update(json.load(open(INST_PAD, encoding="utf-8")))
        except (OSError, ValueError):
            pass
    if not d.get("toegangssleutel"):
        d["toegangssleutel"] = secrets.token_urlsafe(9)
        bewaar_inst(d)
    return d


def bewaar_inst(d):
    os.makedirs(db.DATA, exist_ok=True)
    json.dump(d, open(INST_PAD, "w", encoding="utf-8"), indent=2)


def vereist_catalogus():
    if not db.catalogus_aanwezig(con):
        return jsonify({"fout": "Nog geen database. Ga naar Instellingen › Database en importeer de Rebrickable-bestanden."}), 409
    return None


def b(v, standaard=False):
    if v is None:
        return standaard
    return str(v).lower() in ("1", "true", "ja", "on", "yes")


# ------------------------------------------------------------------ pagina's

@app.route("/")
def index():
    return render_template("index.html", versie=VERSIE)


@app.route("/scan")
def scan():
    return render_template("scan.html", versie=VERSIE)


@app.route("/manifest.webmanifest")
def manifest():
    return jsonify({
        "name": "Legosorteer Scanner", "short_name": "Legosorteer", "start_url": "/scan", "scope": "/",
        "display": "standalone", "orientation": "any", "background_color": "#050b16", "theme_color": "#0a1a30",
        "icons": [{"src": "/static/icon-192.png", "sizes": "192x192", "type": "image/png"},
                  {"src": "/static/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"}],
    })


@app.route("/api/afsluiten", methods=["POST"])
def afsluiten():
    """Programma stoppen (nodig voor de Mac-app, die geen venster heeft)."""
    if not van_deze_pc():
        return jsonify({"fout": "Alleen op de pc zelf"}), 403
    threading.Timer(0.5, lambda: os._exit(0)).start()
    return jsonify({"ok": True})


@app.route("/api/netwerk", methods=["GET", "POST"])
def api_netwerk():
    if not van_deze_pc():
        return jsonify({"fout": "Alleen op de pc zelf"}), 403
    i = inst()
    if request.method == "POST":
        d = request.get_json(silent=True) or {}
        if "aan" in d:
            i["netwerk"] = b(d["aan"])
        if b(d.get("nieuwe_sleutel")):
            i["toegangssleutel"] = secrets.token_urlsafe(9)
        bewaar_inst(i)
    ips = netwerk.lan_ips()
    ip = ips[0] if ips else None
    actief = SERVER_INFO["netwerk"]
    http_url = f"http://{ip}:{POORT}/scan?sleutel={i['toegangssleutel']}" if ip else None
    https_url = f"https://{ip}:{HTTPS_POORT}/scan?sleutel={i['toegangssleutel']}" if ip and SERVER_INFO["https"] else None
    return jsonify({
        "aan": i["netwerk"], "actief": actief, "herstart_nodig": i["netwerk"] != actief,
        "ips": ips, "poort": POORT, "https_poort": HTTPS_POORT if SERVER_INFO["https"] else None,
        "http_url": http_url, "https_url": https_url,
        "qr_http": netwerk.qr_svg(http_url) if http_url and actief else "",
        "qr_https": netwerk.qr_svg(https_url) if https_url and actief else "",
    })


@app.route("/pdf/<path:pad>")
def pdf(pad):
    return send_from_directory(PDF_MAP, pad)


SERVER_INFO = {"netwerk": False, "https": False}


# ------------------------------------------------------------------ eigen setfoto's

def eigen_foto(set_num):
    for ext in FOTO_EXT:
        p = os.path.join(FOTO_MAP, set_num + ext)
        if os.path.exists(p):
            return p
    return None


@app.route("/foto/<set_num>")
def foto(set_num):
    p = eigen_foto(db.set_num_norm(set_num))
    if not p:
        return Response(status=404)
    return send_from_directory(FOTO_MAP, os.path.basename(p), max_age=0)


@app.route("/api/fotos")
def fotos():
    """set_num -> versie (wijzigtijd) van alle eigen foto's."""
    uit = {}
    if os.path.isdir(FOTO_MAP):
        for f in os.listdir(FOTO_MAP):
            naam, ext = os.path.splitext(f)
            if ext.lower() in FOTO_EXT:
                uit[naam] = int(os.path.getmtime(os.path.join(FOTO_MAP, f)))
    return jsonify(uit)


@app.route("/api/set/<set_num>/foto", methods=["POST", "DELETE"])
def set_foto(set_num):
    set_num = db.set_num_norm(set_num)
    if "/" in set_num or "\\" in set_num or set_num.startswith("."):
        return jsonify({"fout": "Ongeldig setnummer"}), 400
    oud = eigen_foto(set_num)
    if request.method == "DELETE":
        if oud:
            os.remove(oud)
        return jsonify({"ok": True})
    f = request.files.get("bestand")
    ext = os.path.splitext((f.filename if f else "") or "")[1].lower()
    if not f or ext not in FOTO_EXT:
        return jsonify({"fout": "Kies een foto (jpg, png, webp of gif)"}), 400
    data = f.read()
    if len(data) > 25 * 1024 * 1024:
        return jsonify({"fout": "Foto is groter dan 25 MB"}), 400
    os.makedirs(FOTO_MAP, exist_ok=True)
    if oud:
        os.remove(oud)
    pad = os.path.join(FOTO_MAP, set_num + (".jpg" if ext == ".jpeg" else ext))
    with open(pad, "wb") as uitf:
        uitf.write(data)
    with con_lock:
        info = db.set_info(con, set_num)
        db.actie(con, "foto", f"Eigen foto: {info['name'] if info else set_num}", set_num, f"/foto/{set_num}")
    return jsonify({"ok": True, "versie": int(os.path.getmtime(pad))})


# ------------------------------------------------------------------ gegevens overzetten (pc <-> HTML-versie)

@app.route("/api/uitwisseling", methods=["GET", "POST"])
def uitwisseling():
    if request.method == "GET":
        with con_lock:
            uit = {
                "formaat": "legosorteer-uitwisseling", "versie": 1, "bron": "pc",
                "gemaakt": time.strftime("%Y-%m-%dT%H:%M:%S"),
                "mijn_sets": [dict(r) for r in con.execute(
                    "SELECT set_num, aantal, staat, notitie, toegevoegd FROM mijn_sets")],
                "bakken": [dict(r) for r in con.execute(
                    "SELECT part_num, color_id, aantal, bak, toegevoegd FROM bak_onderdelen")],
                "bouw_paginas": [{**dict(r), "vinkjes": json.loads(r["vinkjes"] or "[]")} for r in con.execute(
                    "SELECT set_num, boekje, pagina, klaar, vinkjes, tijd FROM bouw_paginas")],
                "bouw_positie": [{**dict(r), "beeld": json.loads(r["beeld"] or "{}")} for r in con.execute(
                    "SELECT set_num, boekje, pagina, beeld, tijd FROM bouw_positie")],
                "fotos": {},
            }
        if b(request.args.get("fotos")) and os.path.isdir(FOTO_MAP):
            for f in os.listdir(FOTO_MAP):
                naam, ext = os.path.splitext(f)
                if ext.lower() in FOTO_EXT:
                    mime = "image/jpeg" if ext.lower() in (".jpg", ".jpeg") else f"image/{ext[1:].lower()}"
                    data = base64.b64encode(open(os.path.join(FOTO_MAP, f), "rb").read()).decode()
                    uit["fotos"][naam] = f"data:{mime};base64,{data}"
        return Response(json.dumps(uit), mimetype="application/json", headers={
            "Content-Disposition": f"attachment; filename=legosorteer_{time.strftime('%Y-%m-%d')}.json"})

    f = request.files.get("bestand")
    if not f:
        return jsonify({"fout": "Geen bestand ontvangen"}), 400
    try:
        d = json.loads(f.read().decode("utf-8-sig"))
    except ValueError:
        return jsonify({"fout": "Bestand is geen geldige JSON"}), 400
    if d.get("formaat") != "legosorteer-uitwisseling":
        return jsonify({"fout": "Dit is geen Legosorteer-exportbestand"}), 400
    modus = request.form.get("modus", "samenvoegen")
    n = {"sets": 0, "bakken": 0, "paginas": 0, "fotos": 0}
    with con_lock:
        if modus == "vervangen":
            for t in ("mijn_sets", "bak_onderdelen", "bouw_paginas", "bouw_positie"):
                con.execute(f"DELETE FROM {t}")
        for m in d.get("mijn_sets", []):
            con.execute("""INSERT INTO mijn_sets(set_num, aantal, staat, notitie, toegevoegd) VALUES(?,?,?,?,?)
                ON CONFLICT(set_num) DO UPDATE SET aantal=excluded.aantal, staat=excluded.staat, notitie=excluded.notitie""",
                        (m["set_num"], int(m.get("aantal") or 1), m.get("staat") or "gebouwd", m.get("notitie") or "",
                         m.get("toegevoegd") or time.time()))
            n["sets"] += 1
        for r in d.get("bakken", []):
            bak = r.get("bak") or ""
            bestaand = con.execute("SELECT id FROM bak_onderdelen WHERE part_num=? AND color_id=? AND bak=?",
                                   (r["part_num"], int(r["color_id"]), bak)).fetchone()
            if bestaand:
                con.execute("UPDATE bak_onderdelen SET aantal=? WHERE id=?", (int(r["aantal"]), bestaand[0]))
            else:
                con.execute("INSERT INTO bak_onderdelen(part_num, color_id, aantal, bak, toegevoegd) VALUES(?,?,?,?,?)",
                            (r["part_num"], int(r["color_id"]), int(r["aantal"]), bak, r.get("toegevoegd") or time.time()))
            n["bakken"] += 1
        for p in d.get("bouw_paginas", []):
            oud = con.execute("SELECT tijd FROM bouw_paginas WHERE set_num=? AND boekje=? AND pagina=?",
                              (p["set_num"], p["boekje"], int(p["pagina"]))).fetchone()
            if not oud or (p.get("tijd") or 0) >= (oud[0] or 0):
                con.execute("""INSERT OR REPLACE INTO bouw_paginas(set_num, boekje, pagina, klaar, vinkjes, tijd)
                    VALUES(?,?,?,?,?,?)""", (p["set_num"], p["boekje"], int(p["pagina"]), 1 if p.get("klaar") else 0,
                                            json.dumps(p.get("vinkjes") or []), p.get("tijd") or time.time()))
            n["paginas"] += 1
        for p in d.get("bouw_positie", []):
            oud = con.execute("SELECT tijd FROM bouw_positie WHERE set_num=?", (p["set_num"],)).fetchone()
            if not oud or (p.get("tijd") or 0) >= (oud[0] or 0):
                beeld = p.get("beeld")
                con.execute("INSERT OR REPLACE INTO bouw_positie VALUES(?,?,?,?,?)",
                            (p["set_num"], p.get("boekje"), int(p.get("pagina") or 1),
                             beeld if isinstance(beeld, str) else json.dumps(beeld or {}), p.get("tijd") or time.time()))
        con.commit()
    for sn, data in (d.get("fotos") or {}).items():
        try:
            kop, inhoud = data.split(",", 1)
            ext = {"image/png": ".png", "image/webp": ".webp", "image/gif": ".gif"}.get(kop[5:].split(";")[0], ".jpg")
            if "/" in sn or "\\" in sn or sn.startswith("."):
                continue
            os.makedirs(FOTO_MAP, exist_ok=True)
            oud = eigen_foto(sn)
            if oud:
                os.remove(oud)
            with open(os.path.join(FOTO_MAP, sn + ext), "wb") as uitf:
                uitf.write(base64.b64decode(inhoud))
            n["fotos"] += 1
        except (ValueError, OSError):
            continue
    with con_lock:
        db.actie(con, "uitwisseling", "Gegevens geïmporteerd", f"{n['sets']} sets, {n['bakken']} bakregels, {n['paginas']} pagina's")
    return jsonify({"ok": True, **n})


# ------------------------------------------------------------------ status / database

@app.route("/api/status")
def status():
    with con_lock:
        aanwezig = db.catalogus_aanwezig(con)
        i = inst()
        return jsonify({
            "versie": VERSIE, "catalogus": aanwezig,
            "catalogus_datum": db.meta(con, "catalogus_datum"),
            "sets": db.tel(con, "sets") if aanwezig else 0,
            "onderdelen": db.tel(con, "parts") if aanwezig else 0,
            "import": db.voortgang,
            "bronnen": {"brickset": bool(i["brickset_key"]), "rebrickable": bool(i["rebrickable_key"]),
                        "bricklink": bronnen.bricklink_ingesteld(i) or i["prijsgids"], "lego": i["lego_scrapen"]},
            "handleidingen": dict(hl_status),
        })


@app.route("/api/db/archief", methods=["POST"])
def db_archief():
    f = request.files.get("bestand")
    if not f:
        return jsonify({"fout": "Geen bestand ontvangen"}), 400
    os.makedirs(db.DATA, exist_ok=True)
    naam = f.filename.lower()
    if naam.endswith(".csv") or naam.endswith(".csv.gz"):
        os.makedirs(db.DOWNLOADS, exist_ok=True)
        f.save(os.path.join(db.DOWNLOADS, os.path.basename(f.filename)))
        return jsonify({"ok": True, "los": True})
    pad = os.path.join(db.DATA, "upload_" + ("archief.zip" if naam.endswith(".zip") else "archief.tar.gz"))
    f.save(pad)
    threading.Thread(target=db.importeer, kwargs={"archief": pad}, daemon=True).start()
    return jsonify({"ok": True})


@app.route("/api/db/importeer", methods=["POST"])
def db_importeer():
    d = request.get_json(silent=True) or {}
    kw = {"online": b(d.get("online"))}
    if d.get("map"):
        kw["map_lokaal"] = d["map"]
    threading.Thread(target=db.importeer, kwargs=kw, daemon=True).start()
    return jsonify({"ok": True})


@app.route("/api/themas")
def api_themas():
    if (f := vereist_catalogus()):
        return f
    with con_lock:
        return jsonify(db.themas(con))


@app.route("/api/kleuren")
def api_kleuren():
    if (f := vereist_catalogus()):
        return f
    with con_lock:
        k = db.kleuren(con)
    for x in k:
        x["familie"] = db.kleurfamilie(x["rgb"], x["name"])
    return jsonify(k)


# ------------------------------------------------------------------ sets

@app.route("/api/sets/zoek")
def api_zoek():
    if (f := vereist_catalogus()):
        return f
    a = request.args
    with con_lock:
        return jsonify(db.zoek_sets(con, a.get("q", ""), a.get("thema") or None, a.get("jaar_van"),
                                    a.get("jaar_tot"), a.get("min_stuks"), a.get("max_stuks"),
                                    int(a.get("pagina", 0)), max(1, min(100, int(a.get("per_pagina", 60))))))


@app.route("/api/set/<set_num>")
def api_set(set_num):
    if (f := vereist_catalogus()):
        return f
    set_num = db.set_num_norm(set_num)
    with con_lock:
        info = db.set_info(con, set_num)
        if not info:
            return jsonify({"fout": f"Set {set_num} niet gevonden"}), 404
        info["onderdelen"] = db.set_onderdelen(con, set_num)
        info["lokaal"] = db.uniekheid_lokaal(con, set_num)
        bl = con.execute("SELECT ext_id FROM set_mappings WHERE set_num=? AND ext_system='BL'", (set_num,)).fetchone()
        info["links"] = bronnen.links(set_num, bl[0] if bl else None)
        info["extern"] = db.cache_get(con, "extern:" + set_num, 7 * 86400)
    info["pdfs_lokaal"] = lokale_pdfs(set_num)
    return jsonify(info)


def lokale_pdfs(set_num):
    m = os.path.join(PDF_MAP, set_num)
    if not os.path.isdir(m):
        return []
    return [f"/pdf/{set_num}/{f}" for f in sorted(os.listdir(m)) if f.lower().endswith(".pdf")]


def haal_extern(set_num, pdfs_opslaan=False):
    """Bouwplannen, waarde en zeldzaamheid ophalen bij alle ingestelde bronnen."""
    i = inst()
    with con_lock:
        info = db.set_info(con, set_num)
        lokaal = db.uniekheid_lokaal(con, set_num)
        bl = con.execute("SELECT ext_id FROM set_mappings WHERE set_num=? AND ext_system='BL'", (set_num,)).fetchone()
    bl_id = bl[0] if bl else set_num
    uit = {"instructies": [], "fouten": {}, "opgehaald": time.strftime("%Y-%m-%d %H:%M")}
    if i["lego_scrapen"]:
        try:
            uit["instructies"] += bronnen.lego_instructies(set_num)
        except Exception as e:  # noqa
            uit["fouten"]["LEGO"] = str(e)
    if i["brickset_key"]:
        try:
            bekend = {x["url"] for x in uit["instructies"]}
            uit["instructies"] += [x for x in bronnen.brickset_instructies(i["brickset_key"], set_num)
                                   if x["url"] not in bekend]
        except Exception as e:  # noqa
            uit["fouten"]["Brickset instructies"] = str(e)
        try:
            uit["brickset"] = bronnen.brickset_set(i["brickset_key"], set_num)
        except Exception as e:  # noqa
            uit["fouten"]["Brickset"] = str(e)
    if i["prijsgids"]:
        try:
            uit["bricklink"] = bronnen.bricklink_prijsgids(bl_id)
        except Exception as e:  # noqa
            uit["fouten"]["BrickLink prijsgids"] = str(e)
    if "bricklink" not in uit and bronnen.bricklink_ingesteld(i):
        try:
            uit["bricklink"] = bronnen.bricklink_prijs(i, bl_id)
        except Exception as e:  # noqa
            uit["fouten"]["BrickLink API"] = str(e)
    winkel = (uit.get("brickset") or {}).get("adviesprijs") or {}
    uit["winkelprijs"] = winkel.get("eur")
    if i["rebrickable_key"]:
        try:
            uit["alternatieven"] = bronnen.rebrickable_alternatieven(i["rebrickable_key"], set_num)
        except Exception as e:  # noqa
            uit["fouten"]["Rebrickable"] = str(e)
    uit["zeldzaamheid"] = bronnen.zeldzaamheid(info["year"] if info else None, lokaal,
                                                uit.get("brickset"), uit.get("bricklink"))
    if pdfs_opslaan and uit["instructies"]:
        try:
            bronnen.download_pdfs(uit["instructies"], os.path.join(PDF_MAP, set_num))
        except Exception as e:  # noqa
            uit["fouten"]["PDF opslaan"] = str(e)
    if not uit["instructies"]:
        uit["fouten"].setdefault("Handleidingen", "geen PDF's gevonden bij LEGO.com" +
                                 ("" if i["brickset_key"] else " (tip: vul een gratis Brickset-sleutel in)"))
    with con_lock:
        db.cache_set(con, "extern:" + set_num, uit)
    return uit


@app.route("/api/set/<set_num>/extern", methods=["POST"])
def api_extern(set_num):
    if (f := vereist_catalogus()):
        return f
    set_num = db.set_num_norm(set_num)
    d = request.get_json(silent=True) or {}
    uit = haal_extern(set_num, b(d.get("pdfs")))
    uit["pdfs_lokaal"] = lokale_pdfs(set_num)
    return jsonify(uit)


# ------------------------------------------------------------------ handleidingen (alle eigen sets)

hl_status = {"bezig": False, "klaar": 0, "totaal": 0, "huidig": "", "fouten": [], "laatst": None}


def download_alle_handleidingen(opnieuw=False):
    if hl_status["bezig"]:
        return
    with con_lock:
        sets = [r[0] for r in con.execute("SELECT set_num FROM mijn_sets ORDER BY toegevoegd")]
    te_doen = [sn for sn in sets if opnieuw or not lokale_pdfs(sn)]
    hl_status.update(bezig=True, klaar=0, totaal=len(te_doen), huidig="", fouten=[])
    try:
        for sn in te_doen:
            hl_status["huidig"] = sn
            try:
                uit = haal_extern(sn, True)
                if not lokale_pdfs(sn):
                    hl_status["fouten"].append(f"{sn}: " + "; ".join(f"{k}: {v}" for k, v in uit["fouten"].items())[:200])
            except Exception as e:  # noqa
                hl_status["fouten"].append(f"{sn}: {e}")
            hl_status["klaar"] += 1
            time.sleep(1)   # vriendelijk voor de servers van LEGO
        if te_doen:
            with con_lock:
                db.actie(con, "pdf", "Handleidingen gedownload",
                         f"{hl_status['totaal'] - len(hl_status['fouten'])} van {hl_status['totaal']} sets")
    finally:
        hl_status.update(bezig=False, huidig="", laatst=time.time())


@app.route("/api/handleidingen/alles", methods=["POST"])
def api_hl_alles():
    if (f := vereist_catalogus()):
        return f
    d = request.get_json(silent=True) or {}
    threading.Thread(target=download_alle_handleidingen, args=(b(d.get("opnieuw")),), daemon=True).start()
    return jsonify({"ok": True})


@app.route("/api/handleidingen/status")
def api_hl_status():
    return jsonify(hl_status)


# ------------------------------------------------------------------ builder

def _paginas(set_num, bestand):
    pad = os.path.join(PDF_MAP, set_num, bestand)
    sleutel = f"paginas:{set_num}/{bestand}:{os.path.getsize(pad) if os.path.exists(pad) else 0}"
    with con_lock:
        n = db.cache_get(con, sleutel, 10 ** 9)
    if n is None and os.path.exists(pad):
        n = bronnen.pdf_paginas(pad)
        with con_lock:
            db.cache_set(con, sleutel, n)
    return n


def bouw_voortgang_kort(set_num):
    boekjes = [p.rsplit("/", 1)[-1] for p in lokale_pdfs(set_num)]
    if not boekjes:
        return None
    totaal = sum(_paginas(set_num, b_) or 0 for b_ in boekjes)
    with con_lock:
        klaar = con.execute("SELECT COUNT(*) FROM bouw_paginas WHERE set_num=? AND klaar=1", (set_num,)).fetchone()[0]
    return {"klaar": klaar, "totaal": totaal, "procent": round(100.0 * klaar / totaal, 1) if totaal else 0}


@app.route("/api/builder/sets")
def builder_sets():
    if (f := vereist_catalogus()):
        return f
    with con_lock:
        rijen = [dict(r) for r in con.execute("""SELECT m.set_num, s.name, s.year, s.img_url, s.num_parts
            FROM mijn_sets m LEFT JOIN sets s ON s.set_num=m.set_num ORDER BY m.toegevoegd DESC""")]
        posities = {r["set_num"]: r["tijd"] for r in con.execute("SELECT set_num, tijd FROM bouw_positie")}
    for r in rijen:
        r["boekjes"] = len(lokale_pdfs(r["set_num"]))
        r["voortgang"] = bouw_voortgang_kort(r["set_num"])
        r["laatst"] = posities.get(r["set_num"])
    # laatst gebouwd bovenaan
    rijen.sort(key=lambda r: -(r["laatst"] or 0))
    return jsonify(rijen)


@app.route("/api/builder/<set_num>")
def builder_set(set_num):
    set_num = db.set_num_norm(set_num)
    boekjes = []
    for url in lokale_pdfs(set_num):
        naam = url.rsplit("/", 1)[-1]
        titel = os.path.splitext(naam)[0]
        titel = titel[3:] if titel[:2].isdigit() and titel[2:3] == "_" else titel
        boekjes.append({"bestand": naam, "url": url, "titel": titel.replace("_", " "), "paginas": _paginas(set_num, naam)})
    with con_lock:
        pagina_data = {}
        for r in con.execute("SELECT boekje, pagina, klaar, vinkjes FROM bouw_paginas WHERE set_num=?", (set_num,)):
            pagina_data.setdefault(r["boekje"], {})[str(r["pagina"])] = {
                "klaar": bool(r["klaar"]), "vinkjes": json.loads(r["vinkjes"] or "[]")}
        pos = con.execute("SELECT * FROM bouw_positie WHERE set_num=?", (set_num,)).fetchone()
        info = db.set_info(con, set_num)
    return jsonify({"set": info, "boekjes": boekjes, "paginas": pagina_data,
                    "positie": dict(pos) if pos else None, "voortgang": bouw_voortgang_kort(set_num)})


@app.route("/api/builder/<set_num>/pagina", methods=["POST"])
def builder_pagina(set_num):
    d = request.get_json(silent=True) or {}
    vinkjes = [[round(float(x), 4), round(float(y), 4)] for x, y in (d.get("vinkjes") or [])][:200]
    with con_lock:
        con.execute("""INSERT INTO bouw_paginas(set_num, boekje, pagina, klaar, vinkjes, tijd) VALUES(?,?,?,?,?,?)
            ON CONFLICT(set_num, boekje, pagina) DO UPDATE SET klaar=excluded.klaar, vinkjes=excluded.vinkjes,
            tijd=excluded.tijd""", (db.set_num_norm(set_num), d["boekje"], int(d["pagina"]),
                                    1 if d.get("klaar") else 0, json.dumps(vinkjes), time.time()))
        con.commit()
    return jsonify({"ok": True, "voortgang": bouw_voortgang_kort(db.set_num_norm(set_num))})


@app.route("/api/builder/<set_num>/positie", methods=["POST"])
def builder_positie(set_num):
    d = request.get_json(silent=True) or {}
    with con_lock:
        con.execute("""INSERT OR REPLACE INTO bouw_positie(set_num, boekje, pagina, beeld, tijd) VALUES(?,?,?,?,?)""",
                    (db.set_num_norm(set_num), d.get("boekje"), int(d.get("pagina", 1)),
                     json.dumps(d.get("beeld") or {}), time.time()))
        con.commit()
    return jsonify({"ok": True})


@app.route("/api/builder/<set_num>/reset", methods=["POST"])
def builder_reset(set_num):
    with con_lock:
        con.execute("DELETE FROM bouw_paginas WHERE set_num=?", (db.set_num_norm(set_num),))
        con.execute("DELETE FROM bouw_positie WHERE set_num=?", (db.set_num_norm(set_num),))
        con.commit()
    return jsonify({"ok": True})


@app.route("/api/builder/<set_num>/upload", methods=["POST"])
def builder_upload(set_num):
    """Eigen PDF toevoegen (bijv. een gescande of zelf gevonden handleiding)."""
    set_num = db.set_num_norm(set_num)
    f = request.files.get("bestand")
    if not f or not f.filename.lower().endswith(".pdf"):
        return jsonify({"fout": "Kies een PDF-bestand"}), 400
    m = os.path.join(PDF_MAP, set_num)
    os.makedirs(m, exist_ok=True)
    nr = len(lokale_pdfs(set_num)) + 1
    import re as _re
    naam = _re.sub(r"[^\w.-]+", "_", os.path.splitext(f.filename)[0]).strip("_")[:60] or "handleiding"
    f.save(os.path.join(m, f"{nr:02d}_{naam}.pdf"))
    return jsonify({"ok": True})


# ------------------------------------------------------------------ mijn sets

@app.route("/api/mijnsets", methods=["GET"])
def mijnsets():
    if (f := vereist_catalogus()):
        return f
    with con_lock:
        rijen = con.execute("""SELECT m.*, s.name, s.year, s.num_parts, s.img_url, t.name thema
            FROM mijn_sets m LEFT JOIN sets s ON s.set_num=m.set_num LEFT JOIN themes t ON t.id=s.theme_id
            ORDER BY m.toegevoegd DESC""").fetchall()
        uit = []
        for r in rijen:
            d = dict(r)
            e = db.cache_get(con, "extern:" + d["set_num"], 10 ** 9)
            d["zeldzaamheid"] = (e or {}).get("zeldzaamheid")
            blp = (e or {}).get("bricklink") or {}
            d["waarde_nieuw"] = (blp.get("nieuw_verkocht") or {}).get("gem")
            d["waarde_gebruikt"] = (blp.get("gebruikt_verkocht") or {}).get("gem")
            d["instructies"] = len((e or {}).get("instructies") or [])
            d["pdfs_lokaal"] = len(lokale_pdfs(d["set_num"]))
            d["winkelprijs"] = (e or {}).get("winkelprijs")
            d["voortgang"] = bouw_voortgang_kort(d["set_num"])
            uit.append(d)
    return jsonify(uit)


@app.route("/api/mijnsets", methods=["POST"])
def mijnsets_toevoegen():
    if (f := vereist_catalogus()):
        return f
    d = request.get_json(silent=True) or {}
    nummers = [db.set_num_norm(x) for x in str(d.get("set_num", "")).replace(";", ",").replace("\n", ",").split(",") if x.strip()]
    toegevoegd, onbekend = [], []
    with con_lock:
        for sn in nummers:
            info = db.set_info(con, sn)
            if not info:
                onbekend.append(sn)
                continue
            con.execute("""INSERT INTO mijn_sets(set_num, aantal, staat, notitie, toegevoegd) VALUES(?,?,?,?,?)
                ON CONFLICT(set_num) DO UPDATE SET aantal=aantal+excluded.aantal""",
                        (sn, int(d.get("aantal", 1)), d.get("staat", "gebouwd"), d.get("notitie", ""), time.time()))
            con.commit()
            db.actie(con, "set", info["name"], f"Set {sn} toegevoegd", info["img_url"])
            toegevoegd.append(sn)
    i = inst()
    if i["auto_documentatie"]:
        def werk():
            for sn in toegevoegd:
                try:
                    haal_extern(sn, i["auto_handleidingen"])
                except Exception:  # noqa
                    pass
        threading.Thread(target=werk, daemon=True).start()
    return jsonify({"toegevoegd": toegevoegd, "onbekend": onbekend})


@app.route("/api/mijnsets/<set_num>", methods=["PUT", "DELETE"])
def mijnset_wijzig(set_num):
    with con_lock:
        if request.method == "DELETE":
            con.execute("DELETE FROM mijn_sets WHERE set_num=?", (set_num,))
        else:
            d = request.get_json(silent=True) or {}
            for k in ("aantal", "staat", "notitie"):
                if k in d:
                    con.execute(f"UPDATE mijn_sets SET {k}=? WHERE set_num=?", (d[k], set_num))
        con.commit()
    return jsonify({"ok": True})


# ------------------------------------------------------------------ bakken

@app.route("/api/bakken", methods=["GET"])
def bakken():
    if (f := vereist_catalogus()):
        return f
    with con_lock:
        rijen = db.bakken_lijst(con)
    for r in rijen:
        r["familie"] = db.kleurfamilie(r.get("rgb"), r.get("kleur"))
    return jsonify(rijen)


@app.route("/api/bakken", methods=["POST"])
def bak_toevoegen():
    if (f := vereist_catalogus()):
        return f
    d = request.get_json(silent=True) or {}
    part = str(d.get("part_num", "")).strip()
    kleur = d.get("color_id")
    with con_lock:
        if part.isdigit() and not con.execute("SELECT 1 FROM parts WHERE part_num=?", (part,)).fetchone():
            el = con.execute("SELECT part_num, color_id FROM elements WHERE element_id=?", (part,)).fetchone()
            if el:
                part, kleur = el["part_num"], el["color_id"] if kleur in (None, "") else kleur
        p = con.execute("SELECT name FROM parts WHERE part_num=?", (part,)).fetchone()
        if not p:
            bl = con.execute("SELECT part_num FROM part_mappings WHERE ext_system='BL' AND ext_id=?", (part,)).fetchone()
            if bl:
                part = bl[0]
                p = con.execute("SELECT name FROM parts WHERE part_num=?", (part,)).fetchone()
        if not p:
            return jsonify({"fout": f"Onderdeel '{part}' onbekend"}), 404
        if kleur in (None, ""):
            return jsonify({"fout": "Kies een kleur"}), 400
        kleur = int(kleur)
        aantal = int(d.get("aantal", 1))
        rij, totaal = db.bak_toevoegen(con, part, kleur, aantal, d.get("bak", ""))
        kn = con.execute("SELECT name, rgb FROM colors WHERE id=?", (kleur,)).fetchone()
        afb = db.part_img(con, part, kleur)
        db.actie(con, "steen", f"{kn[0] if kn else ''} {p[0]}", f"{aantal}× {part}", afb)
    return jsonify({"ok": True, "part_num": part, "id": rij, "totaal": totaal, "naam": p[0],
                    "kleur": kn[0] if kn else "", "rgb": kn[1] if kn else "", "img": afb})


@app.route("/api/bakken/<int:rij>", methods=["PUT", "DELETE"])
def bak_wijzig(rij):
    with con_lock:
        if request.method == "DELETE":
            con.execute("DELETE FROM bak_onderdelen WHERE id=?", (rij,))
        else:
            d = request.get_json(silent=True) or {}
            if "aantal" in d:
                if int(d["aantal"]) <= 0:
                    con.execute("DELETE FROM bak_onderdelen WHERE id=?", (rij,))
                else:
                    con.execute("UPDATE bak_onderdelen SET aantal=? WHERE id=?", (int(d["aantal"]), rij))
            if "bak" in d:
                con.execute("UPDATE bak_onderdelen SET bak=? WHERE id=?", (d["bak"], rij))
        con.commit()
    return jsonify({"ok": True})


@app.route("/api/bakken/leeg", methods=["POST"])
def bak_leeg():
    with con_lock:
        con.execute("DELETE FROM bak_onderdelen")
        con.commit()
        db.actie(con, "bak", "Bakken geleegd")
    return jsonify({"ok": True})


@app.route("/api/bakken/uit_set", methods=["POST"])
def bak_uit_set():
    """Een set uit elkaar gehaald: alle onderdelen naar de bakken (min de vermiste)."""
    if (f := vereist_catalogus()):
        return f
    d = request.get_json(silent=True) or {}
    sn = db.set_num_norm(d.get("set_num"))
    met_fig = b(d.get("met_fig"))
    vermist_pct = float(d.get("vermist_procent", 0))
    with con_lock:
        info = db.set_info(con, sn)
        if not info:
            return jsonify({"fout": "Set niet gevonden"}), 404
        n = 0
        for r in db.set_onderdelen(con, sn, met_fig):
            q = r["quantity"] - int(round(r["quantity"] * vermist_pct / 100.0))
            if q > 0:
                db.bak_toevoegen(con, r["part_num"], r["color_id"], q, d.get("bak", ""))
                n += q
        db.actie(con, "bak", f"{info['name']} uit elkaar", f"{n} stenen naar de bakken", info["img_url"])
    return jsonify({"ok": True, "stenen": n})


@app.route("/api/bakken/import", methods=["POST"])
def bak_import():
    """CSV (Rebrickable: Part,Color,Quantity) of BrickLink XML (wanted list / inventaris)."""
    if (f := vereist_catalogus()):
        return f
    bestand = request.files.get("bestand")
    if not bestand:
        return jsonify({"fout": "Geen bestand"}), 400
    tekst = bestand.read().decode("utf-8-sig", errors="replace")
    regels, fouten = [], []
    with con_lock:
        if tekst.lstrip().startswith("<"):
            for item in ET.fromstring(tekst).iter("ITEM"):
                if (item.findtext("ITEMTYPE") or "P") != "P":
                    continue
                bl_p, bl_c = item.findtext("ITEMID"), item.findtext("COLOR") or "0"
                q = int(item.findtext("MINQTY") or item.findtext("QTY") or 1)
                p = con.execute("SELECT part_num FROM part_mappings WHERE ext_system='BL' AND ext_id=?", (bl_p,)).fetchone()
                c = con.execute("SELECT id FROM color_mappings WHERE ext_system='BL' AND ext_id=?", (bl_c,)).fetchone()
                regels.append((p[0] if p else bl_p, c[0] if c else None, q))
        else:
            lezer = csv.DictReader(io.StringIO(tekst))
            for r in lezer:
                r = {k.strip().lower(): (v or "").strip() for k, v in r.items() if k}
                part = r.get("part") or r.get("part_num") or r.get("partnummer") or r.get("onderdeel")
                kleur = r.get("color") or r.get("color_id") or r.get("kleur")
                q = r.get("quantity") or r.get("qty") or r.get("aantal") or "1"
                if part:
                    regels.append((part, kleur, int(float(q))))
        n = 0
        for part, kleur, q in regels:
            if kleur not in (None, "") and not str(kleur).lstrip("-").isdigit():
                k = con.execute("SELECT id FROM colors WHERE name=?", (kleur,)).fetchone()
                kleur = k[0] if k else None
            if kleur in (None, "") or not con.execute("SELECT 1 FROM parts WHERE part_num=?", (part,)).fetchone():
                fouten.append(f"{part} / {kleur}")
                continue
            db.bak_toevoegen(con, part, int(kleur), q)
            n += 1
        db.actie(con, "bak", "Lijst geïmporteerd", f"{n} regels uit {bestand.filename}")
    return jsonify({"ok": True, "regels": n, "overgeslagen": fouten[:50], "aantal_overgeslagen": len(fouten)})


@app.route("/api/onderdelen/zoek")
def onderdeel_zoek():
    if (f := vereist_catalogus()):
        return f
    with con_lock:
        return jsonify(db.zoek_onderdeel(con, request.args.get("q", "")))


@app.route("/api/onderdelen/<path:part_num>/kleuren")
def onderdeel_kleuren(part_num):
    """Kleuren waarin dit onderdeel ooit in een set zat (meest voorkomend eerst)."""
    with con_lock:
        rijen = con.execute("""SELECT pc.color_id id, c.name, c.rgb, pc.n FROM pc_sets pc
            JOIN colors c ON c.id=pc.color_id WHERE pc.part_num=? ORDER BY pc.n DESC""", (part_num,)).fetchall()
        return jsonify([dict(r) for r in rijen])


@app.route("/api/herken", methods=["POST"])
def herken():
    if (f := vereist_catalogus()):
        return f
    if "beeld" in request.files:
        data = request.files["beeld"].read()
    else:
        d = request.get_json(silent=True) or {}
        data = base64.b64decode(d.get("beeld", "").split(",")[-1])
    try:
        resultaten = bronnen.brickognize(data)
    except Exception as e:  # noqa
        return jsonify({"fout": f"Herkenning mislukt: {e}"}), 502
    with con_lock:
        for r in resultaten:
            m = con.execute("SELECT part_num FROM part_mappings WHERE ext_system='BL' AND ext_id=?", (r["bl_id"],)).fetchone()
            r["part_num"] = m[0] if m else r["bl_id"]
            r["bekend"] = bool(con.execute("SELECT 1 FROM parts WHERE part_num=?", (r["part_num"],)).fetchone())
    return jsonify(resultaten)


# ------------------------------------------------------------------ bouwen

def bouw_opties(d):
    return dict(kleur_negeren=b(d.get("kleur_negeren")), varianten=b(d.get("varianten"), True),
                met_fig=b(d.get("met_fig")))


@app.route("/api/bouwen", methods=["POST"])
def api_bouwen():
    if (f := vereist_catalogus()):
        return f
    d = request.get_json(silent=True) or {}
    t = time.time()
    with con_lock:
        uit = db.bouwbaar(con, min_procent=float(d.get("min_procent", 80)), min_stuks=int(d.get("min_stuks", 20)),
                          alleen_eigen=b(d.get("alleen_eigen")), theme=d.get("thema") or None,
                          verberg_pakketten=b(d.get("verberg_pakketten"), True), **bouw_opties(d))
        uit["duur"] = round(time.time() - t, 2)
        if uit["resultaten"]:
            beste = uit["resultaten"][0]
            db.meta(con, "laatste_match", json.dumps({k: beste[k] for k in ("set_num", "name", "procent", "img_url")}
                                                     | {"aantal": len(uit["resultaten"]), "tijd": time.time()}))
            db.actie(con, "bouw", f"{len(uit['resultaten'])} bouwbare sets",
                     f"Beste: {beste['name']} ({beste['procent']}%)", beste["img_url"])
    return jsonify(uit)


@app.route("/api/bouwen/plan", methods=["POST"])
def api_plan():
    d = request.get_json(silent=True) or {}
    with con_lock:
        return jsonify(db.bouwplan(con, d.get("sets", [])[:300], min_procent=float(d.get("min_procent", 80)),
                                   **bouw_opties(d)))


@app.route("/api/bouwen/<set_num>/ontbrekend")
def api_ontbrekend(set_num):
    if (f := vereist_catalogus()):
        return f
    with con_lock:
        return jsonify(db.ontbrekend(con, db.set_num_norm(set_num), **bouw_opties(request.args)))


@app.route("/api/bouwen/<set_num>/export")
def api_export(set_num):
    """Ontbrekende stenen als Rebrickable-CSV of BrickLink wanted list (XML)."""
    set_num = db.set_num_norm(set_num)
    formaat = request.args.get("formaat", "csv")
    with con_lock:
        mist = [r for r in db.ontbrekend(con, set_num, **bouw_opties(request.args)) if r["mist"] > 0]
        if formaat == "bricklink":
            root = ET.Element("INVENTORY")
            for r in mist:
                p = con.execute("SELECT ext_id FROM part_mappings WHERE part_num=? AND ext_system='BL'", (r["part_num"],)).fetchone()
                c = con.execute("SELECT ext_id FROM color_mappings WHERE id=? AND ext_system='BL'", (r["color_id"],)).fetchone()
                it = ET.SubElement(root, "ITEM")
                for k, v in (("ITEMTYPE", "P"), ("ITEMID", p[0] if p else r["part_num"]),
                             ("COLOR", c[0] if c else "0"), ("MINQTY", str(r["mist"]))):
                    ET.SubElement(it, k).text = v
            body = ET.tostring(root, encoding="unicode")
            return Response(body, mimetype="application/xml",
                            headers={"Content-Disposition": f"attachment; filename=ontbrekend_{set_num}_bricklink.xml"})
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["Part", "Color", "Quantity"])
    for r in mist:
        w.writerow([r["part_num"], r["color_id"], r["mist"]])
    return Response(out.getvalue(), mimetype="text/csv",
                    headers={"Content-Disposition": f"attachment; filename=ontbrekend_{set_num}_rebrickable.csv"})


# ------------------------------------------------------------------ dashboard

@app.route("/api/dashboard")
def dashboard():
    with con_lock:
        aanwezig = db.catalogus_aanwezig(con)
        uit = {"catalogus": aanwezig, "stenen": 0, "soorten": 0, "sets": 0, "kleuren": [], "families": {},
               "acties": [], "match": None, "waarde": 0}
        uit["acties"] = [dict(r) for r in con.execute("SELECT * FROM acties ORDER BY id DESC LIMIT 6")]
        if not aanwezig:
            return jsonify(uit)
        r = con.execute("SELECT COALESCE(SUM(aantal),0), COUNT(DISTINCT part_num||'/'||color_id) FROM bak_onderdelen").fetchone()
        uit["stenen"], uit["soorten"] = r[0], r[1]
        uit["sets"] = con.execute("SELECT COALESCE(SUM(aantal),0) FROM mijn_sets").fetchone()[0]
        per_kleur = con.execute("""SELECT c.name, c.rgb, SUM(b.aantal) n FROM bak_onderdelen b
            JOIN colors c ON c.id=b.color_id GROUP BY b.color_id ORDER BY n DESC""").fetchall()
        uit["kleuren"] = [dict(x) for x in per_kleur[:7]]
        fam = {}
        for x in per_kleur:
            f = db.kleurfamilie(x["rgb"], x["name"])
            fam[f] = fam.get(f, 0) + x["n"]
        uit["families"] = fam
        m = db.meta(con, "laatste_match")
        uit["match"] = json.loads(m) if m else None
        totaal, winkel = 0.0, 0.0
        for (sn, aantal) in con.execute("SELECT set_num, aantal FROM mijn_sets").fetchall():
            e = db.cache_get(con, "extern:" + sn, 10 ** 9) or {}
            bl = e.get("bricklink") or {}
            g = (bl.get("gebruikt_verkocht") or {}).get("gem") or (bl.get("nieuw_verkocht") or {}).get("gem") \
                or e.get("winkelprijs") or 0
            totaal += g * (aantal or 1)
            winkel += (e.get("winkelprijs") or 0) * (aantal or 1)
        uit["waarde"] = round(totaal, 2)
        uit["winkelwaarde"] = round(winkel, 2)
    return jsonify(uit)


# ------------------------------------------------------------------ instellingen

@app.route("/api/instellingen", methods=["GET", "POST"])
def instellingen():
    i = inst()
    if request.method == "POST":
        d = request.get_json(silent=True) or {}
        for k, v in d.items():
            if k not in STANDAARD or k in INTERN:
                continue
            if k in GEHEIM and v == "••••••":
                continue
            i[k] = v
        bewaar_inst(i)
    return jsonify({k: ("••••••" if k in GEHEIM and v else v) for k, v in i.items() if k not in INTERN})


def start_https(host):
    """Tweede server met HTTPS, zodat de browser op de tablet de live camera mag gebruiken."""
    try:
        cert = netwerk.certificaat(db.DATA, netwerk.lan_ips())
        if not cert:
            print("  (HTTPS niet beschikbaar: pakket 'cryptography' ontbreekt)")
            return
        import ssl
        from werkzeug.serving import make_server
        ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        ctx.load_cert_chain(*cert)
        srv = make_server(host, HTTPS_POORT, app, threaded=True, ssl_context=ctx)
        SERVER_INFO["https"] = True
        threading.Thread(target=srv.serve_forever, daemon=True).start()
    except Exception as e:  # noqa
        print(f"  (HTTPS niet gestart: {e})")


def draait_al():
    """Draait Legosorteer al? Dan alleen de browser openen in plaats van een tweede keer starten."""
    import socket
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.5)
    try:
        return s.connect_ex(("127.0.0.1", POORT)) == 0
    finally:
        s.close()


if __name__ == "__main__":
    url = f"http://127.0.0.1:{POORT}"
    if draait_al():
        print(f"Legosorteer draait al – browser openen op {url}")
        webbrowser.open(url)
        raise SystemExit(0)
    import platform
    import sqlite3
    i = inst()
    host = "0.0.0.0" if i["netwerk"] else "127.0.0.1"
    SERVER_INFO["netwerk"] = bool(i["netwerk"])
    print(f"Legosorteer {VERSIE} draait op {url}  (Ctrl+C om te stoppen)")
    print(f"Python {platform.python_version()} · SQLite {sqlite3.sqlite_version} · data: {db.DATA}")
    print("Database:", "geladen" if db.catalogus_aanwezig(con) else "NOG NIET GELADEN - ga naar Instellingen › Database")
    if i["netwerk"]:
        start_https(host)
        for ip in netwerk.lan_ips():
            print(f"Tablet/telefoon: http://{ip}:{POORT}/scan" + (f"  of  https://{ip}:{HTTPS_POORT}/scan" if SERVER_INFO["https"] else ""))
        print("  Koppelen: Instellingen › Tablet & telefoon › scan de QR-code. Sta Python/Legosorteer toe in de firewall"
              " (Windows: privénetwerk, Mac: 'Sta inkomende verbindingen toe').")
    if i["auto_handleidingen"] and db.catalogus_aanwezig(con):
        threading.Timer(4, download_alle_handleidingen).start()
    if not os.environ.get("LEGOSORTEER_GEEN_BROWSER"):
        threading.Timer(1.2, lambda: webbrowser.open(url)).start()
    app.run(host=host, port=POORT, debug=False, threaded=True)
