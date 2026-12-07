param([string]$Executable = 'AI Mesh Controller Updated.exe')
$ErrorActionPreference = 'Stop'
$desktop = [Environment]::GetFolderPath('DesktopDirectory')
$exe = Join-Path $PSScriptRoot $Executable
if (!(Test-Path -LiteralPath $exe)) { throw 'The updated Windows executable is missing.' }

Add-Type -AssemblyName System.Drawing
$bitmap = [Drawing.Bitmap]::new(64, 64)
$graphics = [Drawing.Graphics]::FromImage($bitmap)
$png = [IO.MemoryStream]::new()
try {
    $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $background = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(22, 23, 35))
    $foreground = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(232, 235, 255))
    $line = [Drawing.Pen]::new([Drawing.Color]::FromArgb(193, 201, 255), 3)
    try {
        $graphics.FillEllipse($background, 1, 1, 62, 62)
        $graphics.DrawPolygon($line, [Drawing.Point[]]@([Drawing.Point]::new(32, 17), [Drawing.Point]::new(18, 44), [Drawing.Point]::new(46, 44)))
        $graphics.FillEllipse($foreground, 27, 12, 10, 10)
        $graphics.FillEllipse($foreground, 13, 39, 10, 10)
        $graphics.FillEllipse($foreground, 41, 39, 10, 10)
        $bitmap.Save($png, [Drawing.Imaging.ImageFormat]::Png)
    } finally { $background.Dispose(); $foreground.Dispose(); $line.Dispose() }
    $icon = Join-Path $PSScriptRoot 'Mesh Controller.ico'
    $output = [IO.BinaryWriter]::new([IO.File]::Create($icon))
    try {
        $output.Write([uint16]0)
        $output.Write([uint16]1)
        $output.Write([uint16]1)
        $output.Write([byte[]]@(64,64,0,0))
        $output.Write([uint16]1)
        $output.Write([uint16]32)
        $output.Write([uint32]$png.Length)
        $output.Write([uint32]22)
        $output.Write($png.ToArray())
    } finally { $output.Dispose() }
} finally { $graphics.Dispose(); $bitmap.Dispose(); $png.Dispose() }
$shell = New-Object -ComObject WScript.Shell
$shortcutPath = Join-Path $desktop 'AI Mesh Controller.lnk'
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $exe
$shortcut.WorkingDirectory = $PSScriptRoot
$shortcut.IconLocation = "$icon,0"
$shortcut.Description = 'Open AI Mesh Controller with its device configuration'
$shortcut.Save()
$verified = $shell.CreateShortcut($shortcutPath)
if ($verified.TargetPath -ne $exe -or $verified.WorkingDirectory -ne $PSScriptRoot) { throw 'Shortcut verification failed.' }
Get-Item -LiteralPath $shortcutPath | Select-Object FullName
