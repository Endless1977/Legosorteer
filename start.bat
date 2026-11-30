@echo off
title Legosorteer
cd /d "%~dp0"
if not exist .venv (
  echo Eerste keer: omgeving klaarzetten...
  python -m venv .venv
  .venv\Scripts\python -m pip install --upgrade pip
  .venv\Scripts\pip install -r requirements.txt
)
.venv\Scripts\python legosorteer.py
pause
