@echo off
title Legosorteer
cd /d "%~dp0"
if not exist .venv (
  echo Eerste keer: omgeving klaarzetten...
  python -m venv .venv
  .venv\Scripts\python -m pip install --upgrade pip
)
rem nieuwe of bijgewerkte onderdelen installeren (snel als alles er al is)
.venv\Scripts\python -m pip install -q --disable-pip-version-check -r requirements.txt
.venv\Scripts\python legosorteer.py
pause
