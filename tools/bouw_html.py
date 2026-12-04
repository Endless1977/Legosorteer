"""Maakt de HTML-versie van Legosorteer in docs/ (voor GitHub Pages).

Dezelfde templates en scripts als de pc-versie; in HTML-modus wordt de 'server' vervangen door
static/lokaal/lokale-api.js, die alles in de browser doet.

Gebruik:  python tools/bouw_html.py
"""
import json
import os
import re
import shutil
import sys

BASIS = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASIS)

import db  # noqa: E402
from jinja2 import Environment, FileSystemLoader  # noqa: E402

DOCS = os.path.join(BASIS, "docs")


def main():
    versie = re.search(r'VERSIE = "([^"]+)"', open(os.path.join(BASIS, "legosorteer.py"), encoding="utf-8").read()).group(1)
    gedeeld = "/* gegenereerd door tools/bouw_html.py - niet met de hand aanpassen */\nwindow.LS_GEDEELD = " + json.dumps(
        {"VERSIE": versie, "SYNONIEMEN": db.SYNONIEMEN, "PAKKET_THEMAS": list(db.PAKKET_THEMAS)},
        ensure_ascii=False, indent=1) + ";\n"
    with open(os.path.join(BASIS, "static", "lokaal", "gedeeld.js"), "w", encoding="utf-8") as f:
        f.write(gedeeld)

    # alleen wat dit script zelf maakt vervangen; eigen bestanden in docs/ (zoals _config.yml en info.md) blijven staan
    os.makedirs(DOCS, exist_ok=True)
    if os.path.isdir(os.path.join(DOCS, "static")):
        shutil.rmtree(os.path.join(DOCS, "static"))
    shutil.copytree(os.path.join(BASIS, "static"), os.path.join(DOCS, "static"))
    env = Environment(loader=FileSystemLoader(os.path.join(BASIS, "templates")))
    for naam, doel in (("index.html", "index.html"), ("scan.html", "scan.html")):
        html = env.get_template(naam).render(versie=versie, html=True)
        with open(os.path.join(DOCS, doel), "w", encoding="utf-8") as f:
            f.write(html)
    manifest = {"name": "Legosorteer Scanner", "short_name": "Legosorteer", "start_url": "./scan.html", "scope": "./",
                "display": "standalone", "orientation": "any", "background_color": "#050b16", "theme_color": "#0a1a30",
                "icons": [{"src": "static/icon-192.png", "sizes": "192x192", "type": "image/png"},
                          {"src": "static/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any maskable"}]}
    with open(os.path.join(DOCS, "manifest.webmanifest"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=1)
    print(f"HTML-versie {versie} gebouwd in {DOCS}")


if __name__ == "__main__":
    main()
