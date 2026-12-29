@echo off
setlocal
set "ROOT=%~dp0"
if exist "%ROOT%MonsterHero.exe" (
  start "" "%ROOT%MonsterHero.exe" %*
  exit /b 0
)
if exist "%ROOT%runtime\python\python.exe" (
  "%ROOT%runtime\python\python.exe" -B "%ROOT%scripts\start_browser_workbench.py" %*
  exit /b %errorlevel%
)
if exist "%ROOT%runtime\venv\Scripts\python.exe" (
  "%ROOT%runtime\venv\Scripts\python.exe" -B "%ROOT%scripts\start_browser_workbench.py" %*
  exit /b %errorlevel%
)
where py >nul 2>nul
if not errorlevel 1 (
  py -3 -B "%ROOT%scripts\start_browser_workbench.py" %*
  exit /b %errorlevel%
)
python -B "%ROOT%scripts\start_browser_workbench.py" %*