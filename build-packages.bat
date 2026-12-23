@echo off
setlocal
echo ============================================================
echo   Prevue AEC Extensions - Terminal Build Script
echo ============================================================
python "%~dp0extensions\build_packages.py" %*
if %ERRORLEVEL% EQU 0 (
    echo [SUCCESS] All extension packages built successfully.
) else (
    echo [ERROR] Package build failed with code %ERRORLEVEL%.
)
