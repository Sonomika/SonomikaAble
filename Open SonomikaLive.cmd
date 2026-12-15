@echo off
cd /d "%~dp0"
python App\main.py --open %*
if errorlevel 1 pause
