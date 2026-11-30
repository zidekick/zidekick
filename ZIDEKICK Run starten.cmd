@echo off
rem Startet ZIDEKICK Run (Laufen, http://localhost:8788) im Hintergrund und oeffnet die Steuerung.
rem Nicht gleichzeitig mit ZIDEKICK fuers Rad (ZIDEKICK starten.cmd) laufen lassen.
cd /d "%~dp0"
node src\server.mjs --laufen --hintergrund %*
if errorlevel 1 pause
