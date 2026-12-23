# Prevue AEC Extensions - PowerShell Terminal Build Script
Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  Prevue AEC Extensions - Terminal Build Script" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

$scriptPath = Join-Path $PSScriptRoot "extensions\build_packages.py"
& python $scriptPath $args

if ($LASTEXITCODE -eq 0) {
    Write-Host "`n[SUCCESS] All extension packages built successfully." -ForegroundColor Green
} else {
    Write-Host "`n[ERROR] Package build failed with code $LASTEXITCODE." -ForegroundColor Red
}
