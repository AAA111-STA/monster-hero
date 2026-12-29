param(
    [switch]$ReuseDependencies,
    [string]$SignerThumbprint = '',
    [string]$TimestampServer = '',
    [string]$UpdateFeed = '',
    [string]$SignTool = 'signtool.exe'
)
$ErrorActionPreference = 'Stop'
$project = Split-Path -Parent $PSScriptRoot
function Invoke-StudioReleaseStep([string]$Binary, [string[]]$Arguments) {
    & $Binary @Arguments
    if ($LASTEXITCODE -ne 0) {throw "$Binary failed ($LASTEXITCODE)"}
}
function Add-StudioSignature([string]$File) {
    Invoke-StudioReleaseStep $SignTool @('sign','/sha1',$SignerThumbprint,'/fd','SHA256','/tr',$TimestampServer,'/td','SHA256',$File)
    $signature = Get-AuthenticodeSignature -LiteralPath $File
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Thumbprint -ne $SignerThumbprint) {
        throw "Publisher verification failed for $File"
    }
}
Push-Location -LiteralPath $project
try {
    $py = Join-Path $project 'runtime\venv\Scripts\python.exe'
    if (-not (Test-Path -LiteralPath $py)) {throw 'Run scripts/bootstrap_runtime.ps1 first.'}
    $version = (Get-Content -LiteralPath wails.json -Raw -Encoding UTF8 | ConvertFrom-Json).info.productVersion
    if (-not (Select-String -LiteralPath updates.go -SimpleMatch ('const desktopVersion = "'+$version+'"'))) {
        throw 'Desktop and updater versions are inconsistent.'
    }
    if ($UpdateFeed -and (-not $SignerThumbprint -or $UpdateFeed -notmatch '^https://[^\s]+$')) {throw 'An update feed requires HTTPS and a publisher certificate.'}
    if ($SignerThumbprint) {
        $SignerThumbprint = $SignerThumbprint.Replace(' ','').ToUpperInvariant()
        if ($SignerThumbprint -notmatch '^[A-F0-9]{40}$' -or $TimestampServer -notmatch '^https?://[^\s]+$') {throw 'Specify the signing certificate thumbprint and timestamp server.'}
        Get-Command $SignTool -ErrorAction Stop | Out-Null
    }
    New-Item -ItemType Directory -Path build/releases -Force | Out-Null
    Invoke-StudioReleaseStep $py @('-I','-B','-m','pip','check')
    Push-Location frontend
    try {
        Invoke-StudioReleaseStep 'npm.cmd' @('ci','--no-audit','--no-fund')
        Invoke-StudioReleaseStep 'npm.cmd' @('run','build')
    } finally { Pop-Location }
    $buildArgs = @('build','-s','-m','-nosyncgomod','-o','gis-studio-rc.exe')
    if ($UpdateFeed) {
        $buildArgs += @('-ldflags',"-X main.releaseFeed=$UpdateFeed -X main.publisherThumbprint=$SignerThumbprint")
    }
    Invoke-StudioReleaseStep 'wails' $buildArgs
    Invoke-StudioReleaseStep 'go' @('build','-trimpath','-ldflags','-s -w -H windowsgui','-o','build/releases/setup-stub.exe','./cmd/setup')
    if ($SignerThumbprint) {Add-StudioSignature 'build\bin\gis-studio-rc.exe'}
    if (-not $ReuseDependencies) {Invoke-StudioReleaseStep $py @('-B','scripts/package.py','base')}
    Invoke-StudioReleaseStep $py @('-B','scripts/package.py','final')
    $setup = "build\releases\GIS-Studio-$version-Setup.exe"
    if ($SignerThumbprint) {
        Add-StudioSignature $setup
        $digest = (Get-FileHash -LiteralPath $setup -Algorithm SHA256).Hash.ToLowerInvariant()
        $shaFile = [IO.Path]::ChangeExtension($setup,'sha256')
        Set-Content -LiteralPath $shaFile -Encoding ASCII -Value "$digest  $(Split-Path -Leaf $setup)"
    } else { Write-Warning 'Unsigned local build. Online update checks are disabled.' }
    Get-Item -LiteralPath $setup
} finally { Pop-Location }
