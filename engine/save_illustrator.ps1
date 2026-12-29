param([Parameter(Mandatory=$true)][string]$Folder)
$ErrorActionPreference = 'Stop'
$app = New-Object -ComObject Illustrator.Application
$source = ConvertTo-Json -Compress -InputObject (Join-Path $Folder 'plot.svg')
$target = ConvertTo-Json -Compress -InputObject (Join-Path $Folder 'plot.ai')
$jsx = @"
(function () {
    var doc, previous = Folder.current, mode = app.userInteractionLevel;
    try {
        app.userInteractionLevel = UserInteractionLevel.DONTDISPLAYALERTS;
        doc = app.open(new File($source));
        var opts = new IllustratorSaveOptions();
        opts.pdfCompatible = true;
        doc.saveAs(new File($target), opts);
    } finally {
        try { if (doc) doc.close(SaveOptions.DONOTSAVECHANGES); }
        finally { app.userInteractionLevel = mode; Folder.current = previous; }
    }
})();
"@
try { $null = $app.DoJavaScript($jsx) }
finally { $null = [System.Runtime.InteropServices.Marshal]::ReleaseComObject($app) }
