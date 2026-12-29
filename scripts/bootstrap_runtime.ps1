param(
    [string]$BasePython = "",
    [switch]$Offline,
    [switch]$DownloadWheels
)
$ErrorActionPreference = 'Stop'
$ProjectRoot = Split-Path -Parent $PSScriptRoot
$VenvDir = Join-Path $ProjectRoot 'runtime\venv'
$WheelDir = Join-Path $ProjectRoot 'runtime\wheels'
$Req = Join-Path $ProjectRoot 'engine\requirements-win-py311.lock'
$VenvPy = Join-Path $VenvDir 'Scripts\python.exe'
if ($DownloadWheels -and $Offline) {throw 'DownloadWheels and Offline cannot be combined.'}

function Invoke-StudioPython([string]$Binary, [string[]]$Arguments){
    & $Binary @Arguments
    if ($LASTEXITCODE -ne 0) { throw "Runtime setup failed ($LASTEXITCODE)" }
}

if (-not (Test-Path -LiteralPath $VenvPy)) {
    if (-not $BasePython -and (Get-Command uv -ErrorAction SilentlyContinue)) {
        $BasePython = (& uv python find --system 3.11 | Select-Object -First 1)
    }
    if (-not $BasePython -and (Get-Command py -ErrorAction SilentlyContinue)) {
        $BasePython = (& py -3.11 -c 'import sys; print(sys.executable)')
    }
    if (-not $BasePython) { $BasePython='python' }
    Invoke-StudioPython $BasePython @('-c','import sys; assert sys.version_info[:2] == (3,11) and sys.maxsize > 2**32, "Requires CPython 3.11 x64"')
    Invoke-StudioPython $BasePython @('-m','venv',$VenvDir)
}
Invoke-StudioPython $VenvPy @('-c','import sys; assert sys.version_info[:2] == (3,11) and sys.maxsize>2**32')
if ($DownloadWheels) {
    New-Item -ItemType Directory -Force -Path $WheelDir | Out-Null
    Invoke-StudioPython $VenvPy @('-m','pip','download','--only-binary=:all:','--dest',$WheelDir,'-r',$Req)
}
$InstallArgs=@('-m','pip','install','--only-binary=:all:','--disable-pip-version-check','-r',$Req)
if ($Offline) {
    if (-not (Test-Path -LiteralPath $WheelDir)) {throw 'No local wheel directory. Use the offline installer or download wheels first.'}
    $InstallArgs+=@('--no-index','--find-links',$WheelDir)
}
Invoke-StudioPython $VenvPy $InstallArgs
Invoke-StudioPython $VenvPy @('-m','pip','check')
Invoke-StudioPython $VenvPy @('-I','-B','-c','import geopandas,rasterio,sklearn,optuna,xgboost,catboost,torch,openpyxl,xlrd,jupyter_client,ipykernel,ee,geemap,shap,onnxruntime')
Write-Output "Runtime ready $VenvPy"
