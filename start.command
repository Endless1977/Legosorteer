#!/bin/bash
# Legosorteer starten op de Mac (dubbelklikken). Eerste keer: rechtsklik › Open.
cd "$(dirname "$0")" || exit 1
echo "Legosorteer"
PY=""
for kandidaat in python3.13 python3.12 python3.11 python3.10 python3 /usr/local/bin/python3 /opt/homebrew/bin/python3; do
  if command -v "$kandidaat" >/dev/null 2>&1 && "$kandidaat" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 9) else 1)' 2>/dev/null; then
    PY="$kandidaat"; break
  fi
done
if [ -z "$PY" ]; then
  osascript -e 'display dialog "Python 3 is nodig voor Legosorteer.\n\nInstalleer Python van python.org (knop Download) en dubbelklik daarna opnieuw op start.command.\n\nOf gebruik de kant-en-klare Legosorteer.app." buttons {"OK"} default button "OK" with title "Legosorteer"' >/dev/null 2>&1
  open "https://www.python.org/downloads/macos/"
  exit 1
fi
if [ ! -d .venv ]; then
  echo "Eerste keer: omgeving klaarzetten (dit duurt even)..."
  "$PY" -m venv .venv || exit 1
  .venv/bin/python -m pip install --upgrade pip >/dev/null
fi
# nieuwe of bijgewerkte onderdelen installeren (snel als alles er al is)
.venv/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
exec .venv/bin/python legosorteer.py
