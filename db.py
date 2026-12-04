"""Legosorteer - database laag.

Catalogus: de openbare Rebrickable database-dumps (CSV) worden in SQLite gezet.
Daardoor werken zoeken, inventarissen en 'wat kan ik bouwen' volledig lokaal en snel.
Eigen data (mijn sets, bakken, cache) staat in dezelfde database maar wordt bij
een catalogus-update nooit gewist.
"""
import csv
import gzip
import io
import json
import os
import sqlite3
import sys
import threading
import time
from collections import defaultdict

import requests

BASIS = os.path.dirname(os.path.abspath(__file__))
# als losse app (PyInstaller): templates/static zitten in de app, gegevens in de gebruikersmap
BEVROREN = getattr(sys, "frozen", False)
BRONNEN_MAP = getattr(sys, "_MEIPASS", BASIS)


def _data_map():
    if os.environ.get("LEGOSORTEER_DATA"):
        return os.environ["LEGOSORTEER_DATA"]
    if not BEVROREN:
        return os.path.join(BASIS, "data")
    if sys.platform == "darwin":
        return os.path.expanduser("~/Library/Application Support/Legosorteer")
    if os.name == "nt":
        return os.path.join(os.environ.get("APPDATA", os.path.expanduser("~")), "Legosorteer")
    return os.path.expanduser("~/.local/share/legosorteer")


DATA = _data_map()
DOWNLOADS = os.path.join(DATA, "downloads")
DB_PAD = os.path.join(DATA, "legosorteer.db")
CDN = "https://cdn.rebrickable.com/media/downloads/{}.csv.gz"

# volgorde = importvolgorde
CATALOGUS = ["themes", "colors", "part_categories", "parts", "part_relationships",
             "elements", "sets", "minifigs", "inventories", "inventory_parts",
             "inventory_minifigs", "part_mappings", "set_mappings", "color_mappings"]
OPTIONEEL = {"part_mappings", "set_mappings", "color_mappings", "elements", "minifigs"}

_lock = threading.RLock()
voortgang = {"bezig": False, "stap": "", "procent": 0, "fout": None, "klaar_op": None}


def verbind():
    os.makedirs(DATA, exist_ok=True)
    con = sqlite3.connect(DB_PAD, check_same_thread=False, timeout=30)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA synchronous=NORMAL")
    return con


def init_eigen_tabellen(con):
    con.executescript("""
    CREATE TABLE IF NOT EXISTS mijn_sets(
        set_num TEXT PRIMARY KEY, aantal INTEGER DEFAULT 1, staat TEXT DEFAULT 'gebouwd',
        notitie TEXT DEFAULT '', toegevoegd REAL);
    CREATE TABLE IF NOT EXISTS bak_onderdelen(
        id INTEGER PRIMARY KEY AUTOINCREMENT, part_num TEXT, color_id INTEGER,
        aantal INTEGER, bak TEXT DEFAULT '', toegevoegd REAL);
    CREATE INDEX IF NOT EXISTS ix_bak_part ON bak_onderdelen(part_num, color_id);
    CREATE TABLE IF NOT EXISTS cache(sleutel TEXT PRIMARY KEY, waarde TEXT, tijd REAL);
    CREATE TABLE IF NOT EXISTS acties(id INTEGER PRIMARY KEY AUTOINCREMENT, tijd REAL,
        soort TEXT, titel TEXT, detail TEXT, img TEXT);
    CREATE TABLE IF NOT EXISTS meta(sleutel TEXT PRIMARY KEY, waarde TEXT);
    CREATE TABLE IF NOT EXISTS bouw_paginas(set_num TEXT, boekje TEXT, pagina INTEGER, klaar INTEGER DEFAULT 0,
        vinkjes TEXT DEFAULT '[]', tijd REAL, PRIMARY KEY(set_num, boekje, pagina));
    CREATE TABLE IF NOT EXISTS bouw_positie(set_num TEXT PRIMARY KEY, boekje TEXT, pagina INTEGER,
        beeld TEXT, tijd REAL);
    """)
    con.commit()


def catalogus_aanwezig(con):
    r = con.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='set_inv'").fetchone()
    return r is not None


def meta(con, sleutel, waarde=None):
    if waarde is None:
        r = con.execute("SELECT waarde FROM meta WHERE sleutel=?", (sleutel,)).fetchone()
        return r[0] if r else None
    con.execute("INSERT OR REPLACE INTO meta VALUES(?,?)", (sleutel, str(waarde)))
    con.commit()


def actie(con, soort, titel, detail="", img=""):
    con.execute("INSERT INTO acties(tijd,soort,titel,detail,img) VALUES(?,?,?,?,?)",
                (time.time(), soort, titel, detail, img))
    con.execute("DELETE FROM acties WHERE id NOT IN (SELECT id FROM acties ORDER BY id DESC LIMIT 200)")
    con.commit()


# ---------------------------------------------------------------- import

def _zet(stap, procent):
    voortgang["stap"] = stap
    voortgang["procent"] = int(procent)


def _download(naam, map_lokaal=None):
    """Geeft pad naar csv(.gz). Eerst lokale map (handmatig gedownload), anders CDN."""
    for m in (map_lokaal, DOWNLOADS):
        if not m:
            continue
        for ext in (".csv", ".csv.gz"):
            p = os.path.join(m, naam + ext)
            if os.path.exists(p):
                return p
    os.makedirs(DOWNLOADS, exist_ok=True)
    doel = os.path.join(DOWNLOADS, naam + ".csv.gz")
    r = requests.get(CDN.format(naam), timeout=120, stream=True,
                     headers={"User-Agent": "Legosorteer/1.0"})
    r.raise_for_status()
    with open(doel, "wb") as f:
        for blok in r.iter_content(1 << 16):
            f.write(blok)
    return doel


def _lees(pad):
    if pad.endswith(".gz"):
        fh = io.TextIOWrapper(gzip.open(pad, "rb"), encoding="utf-8", newline="")
    else:
        fh = open(pad, encoding="utf-8", newline="")
    return fh, csv.DictReader(fh)


def _bool(v):
    return 1 if str(v).strip().lower() in ("t", "true", "1", "yes") else 0


def _int(v, standaard=None):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return standaard


SCHEMA = {
    "themes": ("id INTEGER PRIMARY KEY, name TEXT, parent_id INTEGER",
               lambda r: (_int(r["id"]), r["name"], _int(r.get("parent_id")))),
    "colors": ("id INTEGER PRIMARY KEY, name TEXT, rgb TEXT, is_trans INTEGER",
               lambda r: (_int(r["id"]), r["name"], r.get("rgb", "888888"), _bool(r.get("is_trans")))),
    "part_categories": ("id INTEGER PRIMARY KEY, name TEXT",
                        lambda r: (_int(r["id"]), r["name"])),
    "parts": ("part_num TEXT PRIMARY KEY, name TEXT, part_cat_id INTEGER",
              lambda r: (r["part_num"], r["name"], _int(r.get("part_cat_id")))),
    "part_relationships": ("rel_type TEXT, child_part_num TEXT, parent_part_num TEXT",
                           lambda r: (r["rel_type"], r["child_part_num"], r["parent_part_num"])),
    "elements": ("element_id TEXT PRIMARY KEY, part_num TEXT, color_id INTEGER",
                 lambda r: (r["element_id"], r["part_num"], _int(r["color_id"]))),
    "sets": ("set_num TEXT PRIMARY KEY, name TEXT, year INTEGER, theme_id INTEGER, num_parts INTEGER, img_url TEXT",
             lambda r: (r["set_num"], r["name"], _int(r.get("year")), _int(r.get("theme_id")),
                        _int(r.get("num_parts"), 0), r.get("img_url", ""))),
    "minifigs": ("fig_num TEXT PRIMARY KEY, name TEXT, num_parts INTEGER, img_url TEXT",
                 lambda r: (r["fig_num"], r["name"], _int(r.get("num_parts"), 0), r.get("img_url", ""))),
    "inventories": ("id INTEGER PRIMARY KEY, version INTEGER, set_num TEXT",
                    lambda r: (_int(r["id"]), _int(r.get("version"), 1), r["set_num"])),
    "inventory_parts": ("inventory_id INTEGER, part_num TEXT, color_id INTEGER, quantity INTEGER, is_spare INTEGER, img_url TEXT",
                        lambda r: (_int(r["inventory_id"]), r["part_num"], _int(r["color_id"]),
                                   _int(r.get("quantity"), 1), _bool(r.get("is_spare")), r.get("img_url", ""))),
    "inventory_minifigs": ("inventory_id INTEGER, fig_num TEXT, quantity INTEGER",
                           lambda r: (_int(r["inventory_id"]), r["fig_num"], _int(r.get("quantity"), 1))),
    # koppelingen naar BrickLink (BL), BrickOwl (BO), Brickset (BS), LEGO (LE), LDraw (LD)
    "part_mappings": ("part_num TEXT, ext_system TEXT, ext_id TEXT",
                      lambda r: (r["part_num"], r["ext_system"], r["ext_id"])),
    "set_mappings": ("set_num TEXT, ext_system TEXT, ext_id TEXT",
                     lambda r: (r["set_num"], r["ext_system"], r["ext_id"])),
    "color_mappings": ("id INTEGER, ext_system TEXT, ext_id TEXT",
                       lambda r: (_int(r["id"]), r["ext_system"], r["ext_id"])),
}


def pak_uit(archief):
    """Pak een Rebrickable all_downloads.zip / .tar.gz uit naar data/downloads."""
    import tarfile
    import zipfile
    os.makedirs(DOWNLOADS, exist_ok=True)
    namen = set(CATALOGUS)
    if zipfile.is_zipfile(archief):
        with zipfile.ZipFile(archief) as z:
            for info in z.infolist():
                naam = os.path.basename(info.filename)
                if naam.split(".")[0] in namen and naam.endswith((".csv", ".csv.gz")):
                    with z.open(info) as bron, open(os.path.join(DOWNLOADS, naam), "wb") as doel:
                        doel.write(bron.read())
    else:
        with tarfile.open(archief, "r:*") as t:
            for lid in t.getmembers():
                naam = os.path.basename(lid.name)
                if lid.isfile() and naam.split(".")[0] in namen and naam.endswith((".csv", ".csv.gz")):
                    with t.extractfile(lid) as bron, open(os.path.join(DOWNLOADS, naam), "wb") as doel:
                        doel.write(bron.read())
    return DOWNLOADS


def _leeg_downloads():
    if os.path.isdir(DOWNLOADS):
        for f in os.listdir(DOWNLOADS):
            if f.endswith((".csv", ".csv.gz")):
                os.remove(os.path.join(DOWNLOADS, f))


def importeer(map_lokaal=None, online=False, archief=None):
    """Importeer de catalogus uit een archief, een map, of (online=True) vers van Rebrickable."""
    if voortgang["bezig"]:
        return
    voortgang.update(bezig=True, fout=None, procent=0, stap="Starten")
    try:
        if online or archief:
            _leeg_downloads()
        if archief:
            _zet("Archief uitpakken", 1)
            pak_uit(archief)
        con = verbind()
        init_eigen_tabellen(con)
        n = len(CATALOGUS)
        for i, naam in enumerate(CATALOGUS):
            _zet(f"Ophalen: {naam}", i / n * 60)
            try:
                pad = _download(naam, map_lokaal)
            except Exception:
                if naam not in OPTIONEEL:
                    raise
                pad = None
            _zet(f"Inlezen: {naam}", (i + 0.5) / n * 60)
            kolommen, rij = SCHEMA[naam]
            tmp = "nieuw_" + naam
            con.execute(f"DROP TABLE IF EXISTS {tmp}")
            con.execute(f"CREATE TABLE {tmp}({kolommen})")
            aantal_kol = kolommen.count(",") + 1
            sql = f"INSERT OR IGNORE INTO {tmp} VALUES({','.join('?' * aantal_kol)})"
            if pad is None:
                con.commit()
                continue
            fh, lezer = _lees(pad)
            batch = []
            with fh:
                for r in lezer:
                    try:
                        batch.append(rij(r))
                    except (KeyError, TypeError):
                        continue
                    if len(batch) >= 50000:
                        con.executemany(sql, batch)
                        batch.clear()
                if batch:
                    con.executemany(sql, batch)
            con.commit()
        _zet("Tabellen wisselen", 62)
        with _lock:
            for naam in CATALOGUS:
                con.execute(f"DROP TABLE IF EXISTS {naam}")
                con.execute(f"ALTER TABLE nieuw_{naam} RENAME TO {naam}")
            con.commit()
            _bouw_afgeleiden(con)
        meta(con, "catalogus_datum", time.strftime("%Y-%m-%d %H:%M"))
        actie(con, "db", "Database bijgewerkt", f"{tel(con, 'sets')} sets")
        _zet("Klaar", 100)
        voortgang["klaar_op"] = time.time()
        con.close()
    except Exception as e:  # noqa
        voortgang["fout"] = f"{type(e).__name__}: {e}"
        _zet("Mislukt", 0)
    finally:
        voortgang["bezig"] = False


def tel(con, tabel):
    try:
        return con.execute(f"SELECT COUNT(*) FROM {tabel}").fetchone()[0]
    except sqlite3.Error:
        return 0


def _bouw_afgeleiden(con):
    _zet("Indexen maken", 65)
    con.executescript("""
    CREATE INDEX IF NOT EXISTS ix_inv_set ON inventories(set_num);
    CREATE INDEX IF NOT EXISTS ix_ip_inv ON inventory_parts(inventory_id);
    CREATE INDEX IF NOT EXISTS ix_im_inv ON inventory_minifigs(inventory_id);
    CREATE INDEX IF NOT EXISTS ix_el_part ON elements(part_num, color_id);
    CREATE INDEX IF NOT EXISTS ix_sets_theme ON sets(theme_id);
    CREATE INDEX IF NOT EXISTS ix_parts_name ON parts(name);
    CREATE INDEX IF NOT EXISTS ix_pm_ext ON part_mappings(ext_system, ext_id);
    CREATE INDEX IF NOT EXISTS ix_pm_part ON part_mappings(part_num, ext_system);
    CREATE INDEX IF NOT EXISTS ix_sm_set ON set_mappings(set_num, ext_system);
    CREATE INDEX IF NOT EXISTS ix_cm ON color_mappings(id, ext_system);
    DROP TABLE IF EXISTS laatste_inv;
    CREATE TABLE laatste_inv AS
        SELECT i.set_num, i.id FROM inventories i
        JOIN (SELECT set_num, MAX(version) v FROM inventories GROUP BY set_num) m
          ON m.set_num=i.set_num AND m.v=i.version;
    CREATE INDEX ix_li_set ON laatste_inv(set_num);
    CREATE INDEX ix_li_id ON laatste_inv(id);
    """)
    # matrijsvarianten (rel_type M) samenvoegen tot één 'canon' onderdeel
    _zet("Matrijsvarianten koppelen", 72)
    ouder = {}

    def zoek(x):
        while ouder.get(x, x) != x:
            ouder[x] = ouder.get(ouder[x], ouder[x])
            x = ouder[x]
        return x
    for kind, par in con.execute("SELECT child_part_num, parent_part_num FROM part_relationships WHERE rel_type='M'"):
        a, b = zoek(kind), zoek(par)
        if a != b:
            ouder[a] = b
    con.execute("DROP TABLE IF EXISTS part_canon")
    con.execute("CREATE TABLE part_canon(part_num TEXT PRIMARY KEY, canon TEXT)")
    con.executemany("INSERT INTO part_canon VALUES(?,?)", [(p, zoek(p)) for p in list(ouder)])
    for kant in {zoek(p) for p in list(ouder)}:
        con.execute("INSERT OR IGNORE INTO part_canon VALUES(?,?)", (kant, kant))

    _zet("Set-inventarissen samenstellen", 78)
    con.executescript("""
    DROP TABLE IF EXISTS set_inv;
    CREATE TABLE set_inv(set_num TEXT, part_num TEXT, canon TEXT, color_id INTEGER,
                         quantity INTEGER, van_fig INTEGER, img TEXT);
    INSERT INTO set_inv
        SELECT li.set_num, ip.part_num, ip.part_num, ip.color_id, SUM(ip.quantity), 0, MAX(ip.img_url)
        FROM inventory_parts ip JOIN laatste_inv li ON li.id=ip.inventory_id
        JOIN sets s ON s.set_num=li.set_num
        WHERE ip.is_spare=0 GROUP BY li.set_num, ip.part_num, ip.color_id;
    INSERT INTO set_inv
        SELECT ls.set_num, ip.part_num, ip.part_num, ip.color_id, SUM(ip.quantity*im.quantity), 1, MAX(ip.img_url)
        FROM inventory_minifigs im
        JOIN laatste_inv ls ON ls.id=im.inventory_id
        JOIN sets s ON s.set_num=ls.set_num
        JOIN laatste_inv lf ON lf.set_num=im.fig_num
        JOIN inventory_parts ip ON ip.inventory_id=lf.id
        WHERE ip.is_spare=0 GROUP BY ls.set_num, ip.part_num, ip.color_id;
    UPDATE set_inv SET canon=(SELECT canon FROM part_canon pc WHERE pc.part_num=set_inv.part_num)
        WHERE part_num IN (SELECT part_num FROM part_canon);
    CREATE INDEX ix_si_part ON set_inv(part_num, color_id);
    CREATE INDEX ix_si_canon ON set_inv(canon, color_id);
    CREATE INDEX ix_si_set ON set_inv(set_num);
    """)
    _zet("Totalen en zeldzaamheid berekenen", 92)
    con.executescript("""
    DROP TABLE IF EXISTS set_totaal;
    CREATE TABLE set_totaal AS SELECT set_num,
        SUM(CASE WHEN van_fig=0 THEN quantity ELSE 0 END) zonder_fig,
        SUM(quantity) met_fig FROM set_inv GROUP BY set_num;
    CREATE INDEX ix_st ON set_totaal(set_num);
    DROP TABLE IF EXISTS pc_sets;
    CREATE TABLE pc_sets AS SELECT part_num, color_id, COUNT(DISTINCT set_num) n
        FROM set_inv WHERE van_fig=0 GROUP BY part_num, color_id;
    CREATE INDEX ix_pcs ON pc_sets(part_num, color_id);
    DROP TABLE IF EXISTS part_img;
    CREATE TABLE part_img AS SELECT part_num, color_id, MAX(img) img FROM set_inv
        WHERE img<>'' GROUP BY part_num, color_id;
    CREATE INDEX ix_pimg ON part_img(part_num, color_id);
    """)
    con.commit()


# ---------------------------------------------------------------- hulpjes

def set_num_norm(s):
    s = (s or "").strip()
    if s and "-" not in s:
        s += "-1"
    return s


def thema_pad(con, theme_id):
    namen = []
    gezien = set()
    while theme_id and theme_id not in gezien:
        gezien.add(theme_id)
        r = con.execute("SELECT name, parent_id FROM themes WHERE id=?", (theme_id,)).fetchone()
        if not r:
            break
        namen.insert(0, r["name"])
        theme_id = r["parent_id"]
    return " › ".join(namen)


def thema_en_kinderen(con, theme_id):
    ids, rij = {theme_id}, [theme_id]
    while rij:
        t = rij.pop()
        for (k,) in con.execute("SELECT id FROM themes WHERE parent_id=?", (t,)):
            if k not in ids:
                ids.add(k)
                rij.append(k)
    return ids


def kleuren(con):
    return [dict(r) for r in con.execute("SELECT id, name, rgb, is_trans FROM colors ORDER BY name")]


def themas(con):
    rijen = [dict(r) for r in con.execute("SELECT id, name, parent_id FROM themes")]
    per_id = {r["id"]: r for r in rijen}
    for r in rijen:
        r["pad"] = thema_pad(con, r["id"])
    aantallen = dict(con.execute("SELECT theme_id, COUNT(*) FROM sets GROUP BY theme_id").fetchall())
    for r in rijen:
        r["sets"] = aantallen.get(r["id"], 0)
    del per_id
    return sorted(rijen, key=lambda r: r["pad"].lower())


# Nederlandse zoekwoorden -> Engelse woorden zoals Rebrickable ze gebruikt
SYNONIEMEN = {
    "kasteel": ["castle"], "burcht": ["castle", "fort"], "ridder": ["knight"], "ridders": ["knight"],
    "piraat": ["pirate"], "piraten": ["pirate"], "schip": ["ship"], "boot": ["boat"], "zeilschip": ["ship"],
    "ruimte": ["space"], "ruimteschip": ["spaceship", "starship", "space"], "raket": ["rocket"],
    "brandweer": ["fire"], "brandweerauto": ["fire truck", "fire engine"], "politie": ["police"],
    "ziekenhuis": ["hospital"], "ambulance": ["ambulance"], "trein": ["train"], "station": ["station"],
    "auto": ["car"], "vrachtwagen": ["truck"], "vliegtuig": ["plane", "airplane", "aircraft"],
    "helikopter": ["helicopter"], "vliegveld": ["airport"], "haven": ["harbor", "harbour"],
    "huis": ["house", "home"], "boerderij": ["farm"], "school": ["school"], "dierentuin": ["zoo"],
    "draak": ["dragon"], "tovenaar": ["wizard"], "heks": ["witch"], "dino": ["dino", "dinosaur"],
    "dinosaurus": ["dinosaur"], "tempel": ["temple"], "molen": ["windmill", "mill"], "eiland": ["island"],
    "kerst": ["christmas", "winter"], "winkel": ["shop", "store"], "bakker": ["bakery"], "garage": ["garage"],
    "graafmachine": ["excavator", "digger"], "kraan": ["crane"], "bouwplaats": ["construction"],
    "onderzeeer": ["submarine"], "onderzeeër": ["submarine"], "duiker": ["diver", "diving"],
    "robot": ["robot", "mech"], "monster": ["monster"], "spook": ["ghost"], "spookhuis": ["haunted"],
    "politiebureau": ["police station"], "brandweerkazerne": ["fire station"], "tankstation": ["gas station"],
    "motor": ["motorcycle", "bike"], "fiets": ["bicycle", "bike"], "race": ["race", "racer"],
    "raceauto": ["race car", "racer"], "stad": ["city", "town"], "dorp": ["village"], "bos": ["forest"],
    "ijs": ["ice"], "sneeuw": ["snow"], "strand": ["beach"], "zee": ["sea", "ocean"], "bloem": ["flower"],
    "bloemen": ["flower"], "boom": ["tree"], "paard": ["horse"], "hond": ["dog"], "kat": ["cat"],
    "leeuw": ["lion"], "haai": ["shark"], "uil": ["owl"], "koning": ["king"], "koningin": ["queen"],
    "prinses": ["princess"], "ster": ["star"], "sterren": ["star"], "oorlog": ["wars"], "maan": ["moon"],
    "licht": ["light"], "lichtzwaard": ["lightsaber"], "minifiguur": ["minifigure"], "poppetje": ["minifigure"],
    "stenen": ["bricks"], "steen": ["brick"], "doos": ["box", "bucket"], "emmer": ["bucket"],
}


def _varianten(woord):
    w = woord.lower().strip()
    uit = {w}
    uit.update(SYNONIEMEN.get(w, []))
    if w.endswith("en") and len(w) > 4:
        uit.update(SYNONIEMEN.get(w[:-2], []))
    if w.endswith("s") and len(w) > 3:
        uit.add(w[:-1])
    return [w] + sorted(v for v in uit if v and v != w)


def zoek_sets(con, q="", theme=None, jaar_van=None, jaar_tot=None, min_stuks=None,
              max_stuks=None, pagina=0, per_pagina=60, los=False):
    """Zoekt sets op trefwoorden (ook Nederlands), setnummer, thema, jaar en aantal stenen.

    Resultaten met trefwoorden worden op waarschijnlijkheid gesorteerd. Zijn er geen treffers
    waarin álle woorden voorkomen, dan wordt los gezocht (één van de woorden is genoeg).
    """
    q = (q or "").strip()
    woorden = [w for w in q.replace(",", " ").split() if w]
    waar, par = [], []
    woord_sql = []
    for woord in woorden:
        delen = []
        for v in _varianten(woord):
            delen.append("(s.name LIKE ? OR s.set_num LIKE ? OR t.name LIKE ? OR tp.name LIKE ?)")
            par_v = [f"%{v}%", f"{v}%", f"%{v}%", f"%{v}%"]
            par += par_v
        woord_sql.append("(" + " OR ".join(delen) + ")")
    if woord_sql:
        waar.append("(" + (" OR " if los else " AND ").join(woord_sql) + ")")
    if theme:
        ids = thema_en_kinderen(con, int(theme))
        waar.append(f"s.theme_id IN ({','.join('?' * len(ids))})")
        par += list(ids)
    for kol, op, w in (("s.year", ">=", jaar_van), ("s.year", "<=", jaar_tot),
                       ("s.num_parts", ">=", min_stuks), ("s.num_parts", "<=", max_stuks)):
        if w not in (None, ""):
            waar.append(f"{kol} {op} ?")
            par.append(int(w))
    sql_waar = ("WHERE " + " AND ".join(waar)) if waar else ""
    sql = f"""SELECT s.*, t.name thema, tp.name hoofdthema,
            (SELECT 1 FROM mijn_sets m WHERE m.set_num=s.set_num) bezit
        FROM sets s LEFT JOIN themes t ON t.id=s.theme_id LEFT JOIN themes tp ON tp.id=t.parent_id {sql_waar}"""

    if not woorden:
        totaal = con.execute(f"SELECT COUNT(*) FROM ({sql})", par).fetchone()[0]
        rijen = con.execute(sql + " ORDER BY s.year DESC, s.set_num LIMIT ? OFFSET ?",
                            par + [per_pagina, int(pagina) * per_pagina]).fetchall()
        return {"totaal": totaal, "sets": [dict(r) for r in rijen], "los": False}

    rijen = [dict(r) for r in con.execute(sql + " LIMIT 5000", par)]
    if not rijen and not los and len(woorden) > 1:
        uit = zoek_sets(con, q, theme, jaar_van, jaar_tot, min_stuks, max_stuks, pagina, per_pagina, los=True)
        uit["los"] = True
        return uit
    pakket = pakket_thema_ids(con)
    varianten = [_varianten(w) for w in woorden]
    for r in rijen:
        naam = (r["name"] or "").lower()
        thema = f"{r.get('thema') or ''} {r.get('hoofdthema') or ''}".lower()
        score = 0.0
        for vs in varianten:
            nummer = r["set_num"].lower()
            if any(ch.isdigit() for ch in vs[0]):   # alleen bij cijfers op setnummer letten
                if any(nummer == v or nummer == v + "-1" for v in vs):
                    score += 100
                elif any(nummer.startswith(v) for v in vs):
                    score += 40
            if any(f" {v} " in f" {naam} " for v in vs):
                score += 25          # heel woord in de naam
            elif any(v in naam for v in vs):
                score += 15          # deel van de naam
            if any(v in thema for v in vs):
                score += 8 if any(v in naam for v in vs) else 18   # thema telt mee als het niet in de naam staat
        if varianten and all(any(v in naam for v in vs) for vs in varianten):
            score += 20              # alle woorden in de naam
        if r["num_parts"]:
            score += min(12, r["num_parts"] ** 0.5 / 3)   # echte bouwsets boven boekjes/sleutelhangers
        else:
            score -= 25
        if r["theme_id"] in pakket:
            score -= 15
        basis_nr = r["set_num"].split("-")[0]
        if basis_nr.isdigit() and len(basis_nr) >= 9:
            score -= 20              # ISBN-nummers: boeken
        elif not any(ch.isdigit() for ch in basis_nr):
            score -= 10              # codes als HPEXPRESS: promoties/merchandise
        if r["set_num"].endswith("-1"):
            score += 3               # hoofdversie boven varianten
        if r.get("bezit"):
            score += 5
        r["score"] = round(score, 1)
    rijen.sort(key=lambda r: (-r["score"], -(r["year"] or 0)))
    begin = int(pagina) * per_pagina
    return {"totaal": len(rijen), "sets": rijen[begin:begin + per_pagina], "los": los}


def set_info(con, set_num):
    r = con.execute("SELECT s.*, t.name thema FROM sets s LEFT JOIN themes t ON t.id=s.theme_id WHERE s.set_num=?",
                    (set_num,)).fetchone()
    if not r:
        return None
    d = dict(r)
    d["thema_pad"] = thema_pad(con, d["theme_id"])
    m = con.execute("SELECT * FROM mijn_sets WHERE set_num=?", (set_num,)).fetchone()
    d["bezit"] = dict(m) if m else None
    return d


def set_onderdelen(con, set_num, met_fig=True):
    rijen = con.execute(f"""SELECT si.part_num, si.color_id, si.quantity, si.van_fig, si.img,
            p.name, c.name kleur, c.rgb, pc.n in_sets
        FROM set_inv si LEFT JOIN parts p ON p.part_num=si.part_num
        LEFT JOIN colors c ON c.id=si.color_id
        LEFT JOIN pc_sets pc ON pc.part_num=si.part_num AND pc.color_id=si.color_id
        WHERE si.set_num=? {'' if met_fig else 'AND si.van_fig=0'}
        ORDER BY si.van_fig, c.name, p.name""", (set_num,)).fetchall()
    return [dict(r) for r in rijen]


def uniekheid_lokaal(con, set_num):
    """Hoeveel onderdeel/kleur-combinaties komen alleen (of bijna alleen) in deze set voor."""
    r = con.execute("""SELECT
            SUM(CASE WHEN pc.n=1 THEN 1 ELSE 0 END) uniek,
            SUM(CASE WHEN pc.n<=5 THEN 1 ELSE 0 END) zeldzaam,
            COUNT(*) soorten
        FROM set_inv si JOIN pc_sets pc ON pc.part_num=si.part_num AND pc.color_id=si.color_id
        WHERE si.set_num=? AND si.van_fig=0""", (set_num,)).fetchone()
    figs = con.execute("""SELECT COUNT(DISTINCT im.fig_num) FROM inventory_minifigs im
        JOIN laatste_inv li ON li.id=im.inventory_id WHERE li.set_num=?""", (set_num,)).fetchone()[0]
    return {"uniek": r["uniek"] or 0, "zeldzaam": r["zeldzaam"] or 0,
            "soorten": r["soorten"] or 0, "minifigs": figs}


def zoek_onderdeel(con, q, limiet=25):
    q = (q or "").strip()
    if not q:
        return []
    uit = []
    el = con.execute("""SELECT e.element_id, e.part_num, e.color_id, p.name, c.name kleur, c.rgb
        FROM elements e LEFT JOIN parts p ON p.part_num=e.part_num LEFT JOIN colors c ON c.id=e.color_id
        WHERE e.element_id=?""", (q,)).fetchone()
    if el:
        uit.append({**dict(el), "img": part_img(con, el["part_num"], el["color_id"])})
    woorden = q.replace("×", " x ").split()
    naam_sql = " AND ".join(["REPLACE(name,'×','x') LIKE ?"] * len(woorden))
    for r in con.execute(f"""SELECT part_num, name FROM parts WHERE part_num=? OR part_num LIKE ? OR ({naam_sql})
            ORDER BY (part_num=?) DESC, (SELECT COALESCE(SUM(n),0) FROM pc_sets pc WHERE pc.part_num=parts.part_num) DESC,
            LENGTH(part_num) LIMIT ?""",
                         (q, q + "%", *[f"%{w}%" for w in woorden], q, limiet)):
        uit.append({"part_num": r["part_num"], "name": r["name"], "color_id": None,
                    "img": part_img(con, r["part_num"], None)})
    return uit


def part_img(con, part_num, color_id):
    if color_id is not None:
        r = con.execute("SELECT img FROM part_img WHERE part_num=? AND color_id=?", (part_num, color_id)).fetchone()
        if r and r[0]:
            return r[0]
    r = con.execute("SELECT img FROM part_img WHERE part_num=? LIMIT 1", (part_num,)).fetchone()
    return r[0] if r else ""


# ---------------------------------------------------------------- bakken

def bakken_lijst(con):
    rijen = con.execute("""SELECT b.*, p.name, c.name kleur, c.rgb, c.is_trans
        FROM bak_onderdelen b LEFT JOIN parts p ON p.part_num=b.part_num
        LEFT JOIN colors c ON c.id=b.color_id ORDER BY b.toegevoegd DESC""").fetchall()
    uit = []
    for r in rijen:
        d = dict(r)
        d["img"] = part_img(con, d["part_num"], d["color_id"])
        uit.append(d)
    return uit


def bak_toevoegen(con, part_num, color_id, aantal, bak=""):
    bestaand = con.execute("SELECT id FROM bak_onderdelen WHERE part_num=? AND color_id=? AND bak=?",
                           (part_num, color_id, bak)).fetchone()
    if bestaand:
        con.execute("UPDATE bak_onderdelen SET aantal=aantal+?, toegevoegd=? WHERE id=?",
                    (aantal, time.time(), bestaand[0]))
        rij = bestaand[0]
    else:
        rij = con.execute("INSERT INTO bak_onderdelen(part_num,color_id,aantal,bak,toegevoegd) VALUES(?,?,?,?,?)",
                          (part_num, color_id, aantal, bak, time.time())).lastrowid
    con.commit()
    totaal = con.execute("SELECT aantal FROM bak_onderdelen WHERE id=?", (rij,)).fetchone()[0]
    return rij, totaal


def kleurfamilie(rgb, naam=""):
    """Grove indeling in sorteerbakken op kleur."""
    naam = (naam or "").lower()
    try:
        r, g, b = (int(rgb[i:i + 2], 16) for i in (0, 2, 4))
    except (ValueError, TypeError):
        return "Overig"
    mx, mn = max(r, g, b), min(r, g, b)
    if "trans" in naam:
        return "Transparant"
    if mx < 60:
        return "Zwart"
    if mx - mn < 30:
        return "Grijs / Wit"
    if "tan" in naam or "brown" in naam or ("dark" in naam and "orange" in naam):
        return "Bruin / Beige"
    # tint
    if mx == r:
        h = (60 * ((g - b) / (mx - mn))) % 360
    elif mx == g:
        h = 60 * ((b - r) / (mx - mn)) + 120
    else:
        h = 60 * ((r - g) / (mx - mn)) + 240
    if h < 15 or h >= 330:
        return "Rood"
    if h < 40:
        return "Oranje"
    if h < 70:
        return "Geel"
    if h < 170:
        return "Groen"
    if h < 260:
        return "Blauw"
    return "Paars / Roze"


# ---------------------------------------------------------------- bouwen

def _bak_aggregaat(con, kleur_negeren, varianten):
    sleutel = "COALESCE(pc.canon, b.part_num)" if varianten else "b.part_num"
    kleur = "-1" if kleur_negeren else "b.color_id"
    rijen = con.execute(f"""SELECT {sleutel} k, {kleur} c, SUM(b.aantal) q FROM bak_onderdelen b
        LEFT JOIN part_canon pc ON pc.part_num=b.part_num GROUP BY k, c""").fetchall()
    return {(r["k"], r["c"]): r["q"] for r in rijen}


def _set_behoefte(con, set_nums, kleur_negeren, varianten, met_fig):
    """set_num -> {(sleutel, kleur): aantal}"""
    kol = "canon" if varianten else "part_num"
    kleur = "-1" if kleur_negeren else "color_id"
    uit = defaultdict(dict)
    set_nums = list(set_nums)
    for i in range(0, len(set_nums), 500):
        deel = set_nums[i:i + 500]
        for r in con.execute(f"""SELECT set_num, {kol} k, {kleur} c, SUM(quantity) q FROM set_inv
                WHERE set_num IN ({','.join('?' * len(deel))}) {'' if met_fig else 'AND van_fig=0'}
                GROUP BY set_num, k, c""", deel):
            uit[r["set_num"]][(r["k"], r["c"])] = r["q"]
    return uit


PAKKET_THEMAS = ("Supplemental", "Bulk Bricks", "Service Packs", "Gear", "Key Chain", "Books")


def pakket_thema_ids(con):
    """Thema's die geen echte bouwsets zijn (losse-stenen-doosjes, sleutelhangers, boeken)."""
    ids = set()
    for r in con.execute("SELECT id, name FROM themes"):
        if any(w.lower() in r["name"].lower() for w in PAKKET_THEMAS):
            ids |= thema_en_kinderen(con, r["id"])
    return ids


def bouwbaar(con, kleur_negeren=False, varianten=True, met_fig=False, min_procent=80,
             min_stuks=20, alleen_eigen=False, limiet=150, theme=None, verberg_pakketten=True):
    """Welke sets kun je (bijna) bouwen met de onderdelen in je bakken?"""
    bak = _bak_aggregaat(con, kleur_negeren, varianten)
    if not bak:
        return {"resultaten": [], "bak_totaal": 0}
    bak_totaal = sum(bak.values())
    kol = "canon" if varianten else "part_num"
    con.execute("DROP TABLE IF EXISTS temp.bak")
    con.execute("CREATE TEMP TABLE bak(k TEXT, c INTEGER, q INTEGER)")
    con.executemany("INSERT INTO temp.bak VALUES(?,?,?)", [(k, c, q) for (k, c), q in bak.items()])
    con.execute("CREATE INDEX temp.ix_bak ON bak(k, c)")
    filter_fig = "" if met_fig else "AND si.van_fig=0"
    join_kleur = "" if kleur_negeren else "AND si.color_id=bak.c"
    # stap 1: per set, per onderdeel: behoefte en wat in de bak zit
    rijen = con.execute(f"""SELECT si.set_num, si.{kol} k, {('-1' if kleur_negeren else 'si.color_id')} c,
            SUM(si.quantity) nodig, bak.q heb
        FROM set_inv si JOIN temp.bak bak ON bak.k=si.{kol} {join_kleur}
        WHERE 1=1 {filter_fig}
        GROUP BY si.set_num, k, c""").fetchall()
    heb = defaultdict(int)
    for r in rijen:
        heb[r["set_num"]] += min(r["nodig"], r["heb"])
    totaal_kol = "met_fig" if met_fig else "zonder_fig"
    eigen = {r[0] for r in con.execute("SELECT set_num FROM mijn_sets")}
    thema_ids = thema_en_kinderen(con, int(theme)) if theme else None
    weg_ids = pakket_thema_ids(con) if verberg_pakketten else set()
    kandidaten = []
    for set_num, h in heb.items():
        if alleen_eigen and set_num not in eigen:
            continue
        kandidaten.append((set_num, h))
    resultaten = []
    for i in range(0, len(kandidaten), 500):
        deel = dict(kandidaten[i:i + 500])
        for r in con.execute(f"""SELECT s.set_num, s.name, s.year, s.img_url, s.theme_id, t.name thema,
                st.{totaal_kol} totaal FROM sets s JOIN set_totaal st ON st.set_num=s.set_num
                LEFT JOIN themes t ON t.id=s.theme_id
                WHERE s.set_num IN ({','.join('?' * len(deel))})""", list(deel)):
            totaal = r["totaal"] or 0
            if totaal < min_stuks:
                continue
            if thema_ids and r["theme_id"] not in thema_ids:
                continue
            if r["theme_id"] in weg_ids:
                continue
            h = deel[r["set_num"]]
            pct = 100.0 * h / totaal if totaal else 0
            if pct < min_procent:
                continue
            d = dict(r)
            d.update(heb=h, ontbreekt=totaal - h, procent=round(pct, 1),
                     bak_gebruik=round(100.0 * h / bak_totaal, 1), eigen=r["set_num"] in eigen)
            # 'meest voor de hand liggend': compleetheid, gewogen met hoeveel van je bak het verklaart,
            # en een bonus voor sets die je zelf hebt (gehad).
            d["score"] = round(pct * 0.75 + min(d["bak_gebruik"], 100) * 0.25 + (8 if d["eigen"] else 0), 2)
            resultaten.append(d)
    resultaten.sort(key=lambda d: (-d["score"], -d["procent"]))
    return {"resultaten": resultaten[:limiet], "bak_totaal": bak_totaal, "kandidaten": len(heb)}


def ontbrekend(con, set_num, kleur_negeren=False, varianten=True, met_fig=False):
    bak = _bak_aggregaat(con, kleur_negeren, varianten)
    kol = "canon" if varianten else "part_num"
    rijen = con.execute(f"""SELECT si.part_num, si.{kol} k, si.color_id, SUM(si.quantity) nodig, MAX(si.img) img,
            p.name, c.name kleur, c.rgb FROM set_inv si
        LEFT JOIN parts p ON p.part_num=si.part_num LEFT JOIN colors c ON c.id=si.color_id
        WHERE si.set_num=? {'' if met_fig else 'AND si.van_fig=0'}
        GROUP BY si.part_num, si.color_id ORDER BY c.name, p.name""", (set_num,)).fetchall()
    rest = dict(bak)
    uit = []
    for r in rijen:
        sleutel = (r["k"], -1 if kleur_negeren else r["color_id"])
        beschikbaar = rest.get(sleutel, 0)
        gebruikt = min(beschikbaar, r["nodig"])
        rest[sleutel] = beschikbaar - gebruikt
        d = dict(r)
        d.update(heb=gebruikt, mist=r["nodig"] - gebruikt)
        uit.append(d)
    return uit


def bouwplan(con, set_nums, kleur_negeren=False, varianten=True, met_fig=False, min_procent=80):
    """Gulzige combinatie: welke sets kun je TEGELIJK bouwen zonder onderdelen dubbel te gebruiken."""
    rest = _bak_aggregaat(con, kleur_negeren, varianten)
    bak_totaal = max(1, sum(rest.values()))
    behoefte = _set_behoefte(con, set_nums, kleur_negeren, varianten, met_fig)
    gekozen = []
    open_sets = set(behoefte)
    while open_sets:
        beste, beste_pct, beste_heb, beste_score = None, -1, 0, -1
        for s in list(open_sets):
            nodig = behoefte[s]
            totaal = sum(nodig.values())
            heb = sum(min(q, rest.get(k, 0)) for k, q in nodig.items())
            pct = 100.0 * heb / totaal if totaal else 0
            if pct < min_procent:
                open_sets.discard(s)
                continue
            score = pct * 0.75 + 25.0 * heb / bak_totaal
            if score > beste_score:
                beste, beste_pct, beste_heb, beste_score = s, pct, heb, score
        if beste is None:
            break
        nodig = behoefte[beste]
        for k, q in nodig.items():
            if k in rest:
                rest[k] = max(0, rest[k] - q)
        totaal = sum(nodig.values())
        info = con.execute("SELECT name, img_url, year FROM sets WHERE set_num=?", (beste,)).fetchone()
        gekozen.append({"set_num": beste, "name": info["name"] if info else beste,
                        "img_url": info["img_url"] if info else "", "year": info["year"] if info else None,
                        "procent": round(beste_pct, 1), "ontbreekt": totaal - beste_heb, "totaal": totaal})
        open_sets.discard(beste)
    return {"plan": gekozen, "over": sum(v for v in rest.values() if v > 0)}


# ---------------------------------------------------------------- cache

def cache_get(con, sleutel, max_leeftijd):
    r = con.execute("SELECT waarde, tijd FROM cache WHERE sleutel=?", (sleutel,)).fetchone()
    if r and time.time() - r["tijd"] < max_leeftijd:
        return json.loads(r["waarde"])
    return None


def cache_set(con, sleutel, waarde):
    con.execute("INSERT OR REPLACE INTO cache VALUES(?,?,?)", (sleutel, json.dumps(waarde), time.time()))
    con.commit()
