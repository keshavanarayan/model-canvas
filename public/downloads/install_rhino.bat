@echo off
setlocal EnableDelayedExpansion
echo ============================================================
echo   PrevueSync - McNeel Rhino Plugin Installer
echo ============================================================

set "INSTALLED=0"
set "SRC_DIR=%~dp0RhinoCommentsSync {79c24a21-9964-469b-9871-33dc7ec14f25}"

if not exist "%SRC_DIR%" (
    set "SRC_DIR=%~dp0..\RhinoCommentsSync {79c24a21-9964-469b-9871-33dc7ec14f25}"
)

if not exist "%SRC_DIR%" (
    echo [ERROR] Could not find RhinoCommentsSync {79c24a21-9964-469b-9871-33dc7ec14f25} folder adjacent to script.
    pause
    exit /b 1
)

for %%V in (7.0 8.0 6.0) do (
    set "TARGET_DIR=%APPDATA%\McNeel\Rhinoceros\%%V\Plug-ins\PythonPlugins\RhinoCommentsSync {79c24a21-9964-469b-9871-33dc7ec14f25}"
    if exist "%APPDATA%\McNeel\Rhinoceros\%%V" (
        echo Installing to Rhino %%V: !TARGET_DIR!
        if not exist "!TARGET_DIR!" mkdir "!TARGET_DIR!"
        xcopy /E /I /Y "%SRC_DIR%" "!TARGET_DIR!" >nul
        if !ERRORLEVEL! EQU 0 (
            echo   [OK] Installed successfully for Rhino %%V!
            set "INSTALLED=1"
        )
    )
)

echo.
if "!INSTALLED!"=="1" (
    echo [SUCCESS] PrevueSync Rhino plugin installed!
    echo Start Rhino and type 'prevueLogin' or 'prevueSync' to run.
) else (
    echo [WARNING] No standard McNeel Rhino AppData directory detected.
    echo Please copy 'RhinoCommentsSync {79c24a21-9964-469b-9871-33dc7ec14f25}' to:
    echo   %%APPDATA%%\McNeel\Rhinoceros\^<version^>\Plug-ins\PythonPlugins\
)
echo ============================================================
pause
