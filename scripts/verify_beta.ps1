# Test sources against the running GIS Studio dev server. No packaging or uploads.
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $root
$old=@{}
foreach ($key in 'PYTHONUTF8','STUDIO_INTEGRATION','STUDIO_UI_TEST','STUDIO_UI_DEV','STUDIO_TEST_ROOT','STUDIO_TEST_ENGINE') {
    $old[$key]=[Environment]::GetEnvironmentVariable($key,'Process')
}
function Invoke-GisBetaTest([string]$exe,[string[]]$paramsList){
    Write-Host ("[Beta] "+$exe+" "+($paramsList -join ' '))
    & $exe @paramsList
    if($LASTEXITCODE -ne 0){throw "Beta verification failed: $exe $paramsList"}
}
try {
    $env:PYTHONUTF8='1'
    $env:STUDIO_TEST_ROOT=$root
    $env:STUDIO_TEST_ENGINE=Join-Path $root 'engine'
    $node=Join-Path $root 'agent-runtime\node\node.exe'
    $py=Join-Path $root 'runtime\venv\Scripts\python.exe'
    $browser=Join-Path $root 'build\qa\browser\Scripts\python.exe'
    $source=Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:5280/src/api.ts' -TimeoutSec 10
    if ($source.Content -notmatch 'betaPreview'){throw 'Port 5280 does not serve the current GIS Studio source.'}
    Invoke-GisBetaTest $node @('frontend/node_modules/typescript/bin/tsc','--project','frontend','--noEmit','--pretty','false')
    foreach ($folder in 'agent-bridge','mcp-servers') {
        foreach ($file in Get-ChildItem -LiteralPath $folder -File -Filter '*.mjs'){
            Invoke-GisBetaTest $node @('--check',$file.FullName)
        }
    }
    Invoke-GisBetaTest $node @('--test','tests/dual-gis.test.mjs')
    Invoke-GisBetaTest $py @('-I','-B','-m','pip','check')
    Invoke-GisBetaTest 'go' @('vet','.','./cmd/...')
    Invoke-GisBetaTest $py @('-B','-W','ignore','tests/test_desktop.py')
    Invoke-GisBetaTest $py @('-B','-W','ignore','tests/test_toolbox.py')
    Invoke-GisBetaTest $browser @('-B','-u','tests/test_browser.py')
    Invoke-GisBetaTest $browser @('-B','-u','tests/beta_resume.py')
    $env:STUDIO_INTEGRATION='1'
    $env:STUDIO_UI_TEST='1'
    $env:STUDIO_UI_DEV='1'
    Invoke-GisBetaTest 'go' @('test','-count=1','-timeout','4m','.')
    Write-Host 'PASS: local Beta source checks'
}finally{
    foreach($key in $old.Keys){[Environment]::SetEnvironmentVariable($key,$old[$key],'Process')}
    Pop-Location
}
