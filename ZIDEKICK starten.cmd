@echo off
rem Startet ZIDEKICK im Hintergrund und oeffnet die Steuerung im Browser.
rem Dieses Fenster schliesst sich von selbst; beenden ueber die Steuerung ("BEENDEN").
cd /d "%~dp0"
node src\server.mjs --hintergrund %*
if errorlevel 1 pause
