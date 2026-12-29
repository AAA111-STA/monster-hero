param(
    [string]$ExtractedRoot = '',
    [switch]$WithBrowser
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
function Invoke-StudioCheck([string]$Binary, [string[]]$Arguments) {
    & $Binary @Arguments
    if ($LASTEXITCODE -ne 0) {throw "Check failed: $Binary ($LASTEXITCODE)"}
}
Push-Location -LiteralPath $root
$previous = @{}
foreach ($key in 'STUDIO_INTEGRATION','STUDIO_TEST_ROOT','STUDIO_UI_TEST','GIS_STUDIO_PYTHON','PYTHONUTF8','PYTHONNOUSERSITE','STUDIO_TEST_ENGINE') {
    $previous[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
}
try {
    $env:PYTHONUTF8 = '1'
    $env:PYTHONNOUSERSITE = '1'
    $env:GIS_STUDIO_PYTHON = $null
    $env:STUDIO_INTEGRATION = '1'
    $env:STUDIO_UI_TEST = '0'
    $env:STUDIO_TEST_ENGINE = $null
    $env:STUDIO_TEST_ROOT = $root
    $python = Join-Path $root 'runtime\venv\Scripts\python.exe'
    if ($ExtractedRoot) {
        $env:STUDIO_TEST_ROOT = (Resolve-Path -LiteralPath $ExtractedRoot).Path
        $env:STUDIO_TEST_ENGINE = Join-Path $env:STUDIO_TEST_ROOT 'engine'
        $python = Join-Path $env:STUDIO_TEST_ROOT 'runtime\python\python.exe'
        $shipped = (Get-FileHash -LiteralPath (Join-Path $env:STUDIO_TEST_ROOT 'gis-studio.exe')).Hash
        if ($shipped -ne (Get-FileHash -LiteralPath 'build\bin\gis-studio-rc.exe').Hash) {throw 'Wrong edition of the desktop executable.'}
    }
    $node = Join-Path $env:STUDIO_TEST_ROOT 'agent-runtime\node\node.exe'
    Invoke-StudioCheck $python @('-I','-B','-m','pip','check')
    Invoke-StudioCheck $python @('-I','-B','-c','import geopandas,rasterio,sklearn,optuna,xgboost,catboost,torch,openpyxl,xlrd,jupyter_client,ipykernel,ee,geemap,shap,onnxruntime')
    Invoke-StudioCheck $python @('-B','tests\test_desktop.py','-v')
    Invoke-StudioCheck $node @('--check',(Join-Path $env:STUDIO_TEST_ROOT 'agent-bridge\server.mjs'))
    foreach ($file in Get-ChildItem (Join-Path $env:STUDIO_TEST_ROOT 'mcp-servers') -File -Filter '*.mjs') {
        Invoke-StudioCheck $node @('--check',$file.FullName)
    }
    if ($WithBrowser) {
        $env:STUDIO_UI_TEST = '1'
        Invoke-StudioCheck 'build\qa\browser\Scripts\python.exe' @('-u','tests\test_browser.py')
    }
    Invoke-StudioCheck 'go' @('vet','.','./cmd/setup')
    Invoke-StudioCheck 'go' @('test','-count=1','-timeout','300s','-v','.','./cmd/setup')
    Write-Output "Release checks passed for $env:STUDIO_TEST_ROOT"
} finally {
    foreach ($key in $previous.Keys) { [Environment]::SetEnvironmentVariable($key,$previous[$key],'Process') }
    Pop-Location
}
