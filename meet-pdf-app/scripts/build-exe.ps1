$ErrorActionPreference = "Stop"

$AppRoot = Split-Path -Parent $PSScriptRoot
$DistDir = Join-Path $AppRoot "dist"
$StageDir = Join-Path $DistDir "stage"
$ZipPath = Join-Path $DistDir "app-bundle.zip"
$IconPath = Join-Path $AppRoot "launcher\app.ico"
$ExeOut = Join-Path $DistDir "Meet-PDF-Collab.exe"
$DesktopPath = [Environment]::GetFolderPath("Desktop")
$DesktopExe = Join-Path $DesktopPath "Meet PDF Collab.exe"

Write-Host "1. Generating app icon..."
Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap 64, 64
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.Clear([System.Drawing.Color]::Transparent)

$bgBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 26, 115, 232))
$g.FillEllipse($bgBrush, 2, 2, 60, 60)

$whiteBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
# Camera body
$g.FillRectangle($whiteBrush, 14, 21, 24, 22)
# Camera lens triangle
$pts = @(
    [System.Drawing.Point]::new(39, 27),
    [System.Drawing.Point]::new(50, 21),
    [System.Drawing.Point]::new(50, 43),
    [System.Drawing.Point]::new(39, 37)
)
$g.FillPolygon($whiteBrush, $pts)

# Green pencil accent dot
$accentBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(255, 52, 168, 83))
$g.FillEllipse($accentBrush, 40, 40, 18, 18)
$g.Dispose()

# Save as valid PNG-wrapped ICO (64x64)
$pngStream = New-Object System.IO.MemoryStream
$bmp.Save($pngStream, [System.Drawing.Imaging.ImageFormat]::Png)
$pngBytes = $pngStream.ToArray()
$bmp.Dispose()
$pngStream.Dispose()

$icoStream = New-Object System.IO.FileStream $IconPath, ([System.IO.FileMode]::Create)
$bw = New-Object System.IO.BinaryWriter $icoStream
$bw.Write([UInt16]0)   # reserved
$bw.Write([UInt16]1)   # ICO type
$bw.Write([UInt16]1)   # 1 image
$bw.Write([byte]64)    # width
$bw.Write([byte]64)    # height
$bw.Write([byte]0)     # palette
$bw.Write([byte]0)     # reserved
$bw.Write([UInt16]1)   # color planes
$bw.Write([UInt16]32)  # bpp
$bw.Write([UInt32]$pngBytes.Length)
$bw.Write([UInt32]22)  # offset
$bw.Write($pngBytes)
$bw.Close()
$icoStream.Close()

Write-Host "2. Staging standalone bundle + Node.js runtime..."
if (Test-Path $StageDir) { Remove-Item $StageDir -Recurse -Force }
New-Item -ItemType Directory -Path $StageDir -Force | Out-Null

$StandaloneSrc = Join-Path $AppRoot ".next\standalone"
if (-not (Test-Path (Join-Path $StandaloneSrc "server.js"))) {
    throw "Standalone build missing. Run npm run build first."
}

# Copy standalone files excluding .data
Get-ChildItem $StandaloneSrc -Force | Where-Object { $_.Name -ne ".data" } | ForEach-Object {
    Copy-Item $_.FullName -Destination (Join-Path $StageDir $_.Name) -Recurse -Force
}

# Copy .next/static and public
$StaticDest = Join-Path $StageDir ".next\static"
New-Item -ItemType Directory -Path $StaticDest -Force | Out-Null
Copy-Item (Join-Path $AppRoot ".next\static\*") -Destination $StaticDest -Recurse -Force

$PublicDest = Join-Path $StageDir "public"
New-Item -ItemType Directory -Path $PublicDest -Force | Out-Null
Copy-Item (Join-Path $AppRoot "public\*") -Destination $PublicDest -Recurse -Force

# Copy node.exe
$NodePath = (Get-Command node).Source
Copy-Item $NodePath -Destination (Join-Path $StageDir "node.exe") -Force

Write-Host "3. Compressing app-bundle.zip..."
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::CreateFromDirectory($StageDir, $ZipPath, [System.IO.Compression.CompressionLevel]::Optimal, $false)

Write-Host "4. Compiling Meet-PDF-Collab.exe..."
$Csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$FxDir = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319"
$ProgramCs = Join-Path $AppRoot "launcher\Program.cs"

& $Csc `
    /nologo `
    /target:winexe `
    /optimize+ `
    "/win32icon:$IconPath" `
    "/resource:$ZipPath,app-bundle.zip" `
    "/reference:$FxDir\System.Windows.Forms.dll" `
    "/reference:$FxDir\System.Drawing.dll" `
    "/reference:$FxDir\System.IO.Compression.dll" `
    "/reference:$FxDir\System.IO.Compression.FileSystem.dll" `
    "/out:$ExeOut" `
    $ProgramCs

if ($LASTEXITCODE -ne 0) {
    throw "csc.exe compilation failed"
}

Write-Host "5. Copying executable to Desktop..."
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -like "*Meet PDF Collab*" -or $_.CommandLine -like "*MeetPdfCollab*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
$StateFile = Join-Path $env:LOCALAPPDATA "MeetPdfCollab\running-port.txt"
if (Test-Path $StateFile) { Remove-Item $StateFile -Force -ErrorAction SilentlyContinue }
for ($attempt = 1; $attempt -le 5; $attempt++) {
    try {
        Copy-Item $ExeOut -Destination $DesktopExe -Force -ErrorAction Stop
        break
    } catch {
        if ($attempt -eq 5) { throw }
        Start-Sleep -Milliseconds 800
    }
}

$exeSizeMb = [Math]::Round((Get-Item $ExeOut).Length / 1MB, 2)
Write-Host "Done! Built $ExeOut ($exeSizeMb MB) and placed on Desktop: $DesktopExe"
