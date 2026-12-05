@echo off
setlocal
cd /d "%~dp0"
set "MAYOTARKOV_ENV=%LOCALAPPDATA%\Mayotarkov\Companion\venv-v1"
if exist "%MAYOTARKOV_ENV%\Scripts\pythonw.exe" goto dependencies
rem A Python venv cannot be moved. Reuse an existing installation at its original path.
if exist "%LOCALAPPDATA%\TarkovBuddy\Companion\venv-v1\Scripts\pythonw.exe" (
  set "MAYOTARKOV_ENV=%LOCALAPPDATA%\TarkovBuddy\Companion\venv-v1"
  goto dependencies
)
echo Preparing the local Mayotarkov companion...
for %%V in (3.12 3.13 3.11) do (
  py -%%V -c "import tkinter,struct; assert struct.calcsize('P') == 8" >nul 2>nul && (
    py -%%V -m venv "%MAYOTARKOV_ENV%"
    if errorlevel 1 goto failed
    goto dependencies
  )
)
for %%V in (312 313 311) do (
  if exist "%LOCALAPPDATA%\Programs\Python\Python%%V\python.exe" (
    "%LOCALAPPDATA%\Programs\Python\Python%%V\python.exe" -m venv "%MAYOTARKOV_ENV%"
    if errorlevel 1 goto failed
    goto dependencies
  )
)
where winget >nul 2>nul
if errorlevel 1 goto manual
choice /M "Install the official Python 3.12 runtime for your Windows user with winget"
if errorlevel 2 exit /b 1
winget install --id Python.Python.3.12 --exact --scope user --source winget --accept-package-agreements --accept-source-agreements
if errorlevel 1 goto manual
if not exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" goto manual
"%LOCALAPPDATA%\Programs\Python\Python312\python.exe" -m venv "%MAYOTARKOV_ENV%"
if errorlevel 1 goto failed
:dependencies
"%MAYOTARKOV_ENV%\Scripts\python.exe" -c "import cv2,numpy,PIL.ImageTk,tkinter" >nul 2>nul
if errorlevel 1 (
  echo Installing the companion's image libraries into its private runtime...
  "%MAYOTARKOV_ENV%\Scripts\python.exe" -m pip install --only-binary=:all: -r "%~dp0requirements.txt"
  if errorlevel 1 goto failed
)
"%MAYOTARKOV_ENV%\Scripts\python.exe" -c "import buddy, recognition"
if errorlevel 1 goto failed
start "" "%MAYOTARKOV_ENV%\Scripts\pythonw.exe" "%~dp0buddy.py"
exit /b
:manual
echo Install 64-bit Python 3.12 for Windows, keeping Tcl/Tk enabled, then run this launcher again.
echo https://www.python.org/downloads/windows/
pause
exit /b 1
:failed
echo Setup could not finish. Check the message above and the troubleshooting section in README.md.
pause
exit /b 1
