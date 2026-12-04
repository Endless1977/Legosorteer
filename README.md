# Legosorteer

**Scan • Herken • Bouw**: beheer je LEGO-sets en losse stenen, haal bouwplannen op en ontdek welke sets je nog kunt bouwen uit je bakken, ook als er door de jaren heen stenen kwijt zijn geraakt.

![Dashboard](screenshots/dashboard.png)

![Builder](screenshots/builder.png)

## Wat kan het?

| Onderdeel | Wat het doet |
|---|---|
| **Mijn sets** | Typ een setnummer (bijv. `6080` of `10497-1`, meerdere tegelijk mag) óf trefwoorden zoals `kasteel`, `galaxy explorer` of `piraten schip`: je krijgt meteen een lijst met de meest waarschijnlijke sets om uit te kiezen. De app zoekt daarna automatisch de bouwinstructies, de waarde en de zeldzaamheid op. Heeft een set geen foto, klik dan op de lege afbeelding om je eigen foto toe te voegen; komt er later een officiële foto, dan krijgt die voorrang. |
| **Mijn bakken** | Voer losse stenen in via partnummer, element-ID (het nummer op Pick a Brick / zakjes) of naam. Bij elke steen staan de kleuren waarin hij echt voorkomt bovenaan. Je kunt ook een lijst importeren (Rebrickable CSV of BrickLink XML) of een set "uit elkaar halen" naar je bakken. |
| **Zoeken** | Zoek op trefwoorden (Nederlands of Engels), setnummer, thema/genre (alle ±500 Rebrickable-thema's), jaar en aantal stenen. De waarschijnlijkste sets staan bovenaan; met **＋ Mijn sets** voeg je ze direct toe. |
| **Bouwen** | Vergelijkt al je bakken met ruim 20.000 sets en toont welke je (bijna) kunt bouwen, met het percentage dat compleet is en hoeveel stenen er ontbreken. |
| **Bouwplan** | Rekent uit welke sets je **tegelijk** kunt bouwen zonder een steen dubbel te gebruiken. |
| **Ontbrekend** | Per set de lijst met ontbrekende stenen, te exporteren als BrickLink wanted list (XML) of Rebrickable CSV om ze bij te bestellen. |
| **Scanner** | Camera of foto: de steen wordt herkend via Brickognize en met één klik in je bak gezet. |
| **Uniek / waarde** | Telt onderdelen die in geen enkele andere set voorkomen en geeft een zeldzaamheidsscore. Marktwaarde (gemiddelde verkoopprijs nieuw en gebruikt, en het aanbod) komt van de openbare BrickLink-prijsgids, zonder account. De winkelprijs komt van Brickset. Alles in euro (dagkoers ECB). |
| **Handleidingen** | Van al je sets worden de officiële bouwinstructies (PDF) automatisch gedownload naar `data/bouwplannen/`: bij het toevoegen, bij het opstarten en met één knop in de Builder. Ook kun je een eigen PDF toevoegen. |
| **Builder** | Lees de handleiding als echt papier op een snijmat: slepen om te schuiven, scrollen om te zoomen (rond de muis), Shift+scroll of rechts-slepen om te draaien, knijpen en draaien met twee vingers op een touchscreen. Vink stappen af met een dubbelklik of de ✓-modus, markeer pagina's als klaar en ga de volgende dag verder waar je was: pagina, zoom en draaiing worden onthouden. |

| **Tablet-scanner** | Loop met je tablet of telefoon naar je bakken: camera op een steen, tik op ⌖, kies de herkende steen. De kleur wordt geschat uit het beeld, aantal en bak instellen en **In de bak**. Alles komt direct in de database op je pc. Ook stenen en sets zoeken, en de Builder werkt met aanraken (knijpen/draaien). |

### Slim matchen
- **Vermiste stenen**: je stelt zelf in hoe compleet een set minimaal moet zijn (standaard 85%).
- **Matrijsvarianten**: oude en nieuwe versies van hetzelfde onderdeel (bijv. `3062a`/`3062b`) tellen als gelijk.
- **Kleur negeren**: handig om te zien welke modellen je kunt bouwen in je eigen kleuren.
- **Meest voor de hand liggend**: sets die je zelf hebt (gehad) en sets die een groot deel van je bakken verklaren komen bovenaan.
- Losse-stenendoosjes (Supplemental, Bulk Bricks, Service Packs) worden standaard verborgen.

## Twee versies

| | **pc-versie** (Windows / Mac) | **HTML-versie** (browser, GitHub Pages) |
|---|---|---|
| Openen | Windows: `start.bat` · Mac: **Legosorteer.app** of `start.command` | **https://endless1977.github.io/Legosorteer/** |
| Installeren | Windows: Python · Mac: app downloaden | niets: werkt in Chrome, Edge, Safari, op tablet en telefoon |
| Database | Rebrickable-ZIP, map of online | Rebrickable-ZIP kiezen (ca. 10 seconden) |
| Sets, bakken, zoeken, bouwen, bouwplan | ✓ | ✓ |
| Builder (zoomen, draaien, afvinken) | ✓ | ✓ |
| Handleidingen | automatisch van LEGO.com | zelf downloaden en in de Builder slepen |
| Marktwaarde (BrickLink-prijsgids) | ✓ | – |
| Winkelprijs (Brickset-sleutel) | ✓ | ✓ als Brickset het toestaat |
| Tablet-scanner | via thuisnetwerk + QR-code | dezelfde link openen op de tablet |
| Opslag | `data\` naast het programma (Mac-app: `~/Library/Application Support/Legosorteer`) | in de browser (per apparaat) |

Met **Instellingen › Gegevens overzetten** zet je sets, bakken, bouwvoortgang en eigen foto's over tussen de versies (en tussen pc en tablet). Het exportbestand werkt in beide richtingen; *samenvoegen* telt niets dubbel.

![HTML-versie](screenshots/html_dashboard.png)

## Installatie op de Mac

**Kant-en-klare app (aanbevolen):**
1. Ga naar [Releases](https://github.com/Endless1977/Legosorteer/releases/latest) en download de zip voor jouw Mac:
   `Legosorteer-mac-apple-silicon.zip` (M1/M2/M3/M4, Apple-menu › Over deze Mac › Chip) of `Legosorteer-mac-intel.zip`.
2. Pak uit en sleep **Legosorteer** naar **Programma's**.
3. Eerste keer: **rechtsklik › Open › Open**. Lukt dat niet: Systeeminstellingen › Privacy en beveiliging › **Open toch**.
   (De app is niet bij Apple geregistreerd; daarom vraagt macOS dit één keer.)
4. Legosorteer opent in je browser. Er is geen venster: stoppen doe je via **Info › Legosorteer afsluiten**.

Je gegevens staan in `~/Library/Application Support/Legosorteer` en blijven bewaard als je de app vervangt door een nieuwere versie.

**Of met Python:** download de broncode, dubbelklik **`start.command`** (eerste keer: rechtsklik › Open). Heb je nog geen Python, dan opent de downloadpagina van python.org.

## Installatie (Windows)

1. Installeer [Python](https://www.python.org/downloads/) (3.10 of nieuwer).
2. Download deze repo (groene knop **Code → Download ZIP**) en pak hem uit.
3. Dubbelklik op **`start.bat`**. De eerste keer worden de benodigde pakketten geïnstalleerd, daarna opent de app in je browser op <http://127.0.0.1:5077>.

Handmatig:

```bash
pip install -r requirements.txt
python legosorteer.py
```

## Tablet of telefoon koppelen

1. Zet op de pc **Instellingen › Tablet & telefoon › Bereikbaar in mijn thuisnetwerk** aan.
2. Sluit het zwarte venster en start `start.bat` opnieuw. Windows vraagt of Python het netwerk mag gebruiken: kies **Privénetwerken** en klik **Toestaan**.
3. Scan op de tablet een van de twee QR-codes:
   - **Live camera** (https): de eerste keer waarschuwt Chrome over het certificaat. Tik op *Geavanceerd › Doorgaan naar …*: het certificaat is door je eigen pc gemaakt. Daarna heb je live camerabeeld.
   - **Zonder waarschuwing** (http): geen live beeld, wel foto's maken met de camera-app van de tablet.
4. Kies in Chrome **⋮ › Toevoegen aan startscherm**, dan staat de scanner als app op je tablet.

Alleen apparaten die de QR-code hebben gescand komen erin (de code bevat een geheime sleutel). Met **Nieuwe sleutel** ontkoppel je alle apparaten in één keer. De pc en de tablet moeten op hetzelfde (wifi-)netwerk zitten.

![Tablet-scanner](screenshots/tablet_scan.png)

## Database laden

De app gebruikt de openbare CSV-bestanden van **[rebrickable.com/downloads](https://rebrickable.com/downloads/)** (sets, onderdelen, kleuren, inventarissen). Ga naar **Instellingen › Database** en kies één van de drie manieren:

1. **Archief uploaden**: `all_downloads.zip` of `.tar.gz` (of losse `.csv`/`.csv.gz` bestanden).
2. **Map op je pc**: de map waarin je de CSV's hebt gezet.
3. **Online bijwerken**: de app haalt de nieuwste versie zelf op.

Het importeren duurt ongeveer een halve minuut. Daarna werkt alles lokaal en snel. Je eigen sets en bakken blijven bewaard als je de database bijwerkt.

## Bronnen

| Bron | Waarvoor | Sleutel nodig? |
|---|---|---|
| Rebrickable (CSV) | catalogus, inventarissen, kleuren, koppeling naar BrickLink-nummers | nee |
| LEGO.com | officiële bouwinstructies (PDF), optioneel opslaan op schijf | nee |
| Brickognize | steen herkennen van camerabeeld | nee |
| BrickLink prijsgids | marktwaarde en aanbod (openbare pagina) | nee |
| ECB | wisselkoersen naar euro | nee |
| Brickset | winkelprijs, extra instructielinks, beschikbaarheid | gratis sleutel |
| BrickLink API | alternatief voor de prijsgids, alleen voor verkopers | verkopersaccount |
| Rebrickable API | alternatieve bouwwerken met dezelfde set | gratis sleutel |

Alle sleutels zijn optioneel en worden alleen lokaal opgeslagen (`data/instellingen.json`). De app legt geen verbinding met gebruikersaccounts.

### Sneltoetsen in de Builder

| Toets | Actie |
|---|---|
| ← / → | vorige / volgende pagina |
| + / − | zoomen |
| R / Shift+R | 15° rechtsom / linksom draaien |
| 0 | passend maken en rechtzetten |
| V | vinkmodus aan/uit |
| Spatie | pagina klaar en door naar de volgende |
| F | volledig scherm |

## Screenshots

| | |
|---|---|
| ![Mijn sets](screenshots/mijn_sets.png) | ![Set zoeken op trefwoord](screenshots/set_zoeken.png) |
| ![Bakken](screenshots/bakken.png) | ![Instellingen](screenshots/instellingen.png) |
| ![Zoeken](screenshots/zoeken.png) | ![Bouwen](screenshots/bouwen.png) |
| ![Ontbrekend](screenshots/ontbrekend.png) | ![Set-detail](screenshots/set_detail.png) |
| ![Builder](screenshots/builder.png) | |

## Bestanden

```
legosorteer.py   webserver + API (Flask) – pc-versie
static/lokaal/   HTML-versie: dezelfde API, maar in de browser (IndexedDB + achtergrondproces voor de catalogus)
tools/bouw_html.py  bouwt de HTML-versie in docs/ (na elke wijziging opnieuw draaien)
docs/            de HTML-versie zoals GitHub Pages hem toont
db.py            import van de Rebrickable-CSV's, zoeken, matching, bouwplan
bronnen.py       LEGO, Brickset, BrickLink-prijsgids, ECB, Rebrickable API, Brickognize
netwerk.py       thuisnetwerk: IP-adressen, eigen HTTPS-certificaat, QR-codes
templates/scan.html, static/scan.js   tablet-scanner
static/builder.js  handleiding-viewer (pdf.js, Apache-2.0, in static/vendor)
static/vendor/   pdf.js (Apache-2.0), fflate (MIT), qrcode-generator (MIT)
templates/       interface
static/          stijl, script, wapen
data/            database, instellingen, opgeslagen PDF's (niet in git)
```

---
LEGO® is een handelsmerk van de LEGO Group, die deze app niet sponsort of goedkeurt. Catalogusgegevens: [Rebrickable](https://rebrickable.com).
Gemaakt door **ENDLESS**.
