param([string]$Share = (Join-Path $env:USERPROFILE 'MeshShare'))
$ErrorActionPreference = 'Stop'
$settings = Join-Path $env:LOCALAPPDATA 'PixelMeshGateway'
New-Item -ItemType Directory -Force -Path $settings | Out-Null
$codeFile = Join-Path $settings 'pairing-code'
if (!(Test-Path -LiteralPath $codeFile)) {
    $random = [byte[]]::new(16)
    $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($random) } finally { $generator.Dispose() }
    ([BitConverter]::ToString($random) -replace '-', '').ToLowerInvariant() | Set-Content -LiteralPath $codeFile -NoNewline
}
$env:MESH_PAIRING_CODE = Get-Content -LiteralPath $codeFile -Raw
$env:MESH_SHARE = $Share
if (!$env:MESH_BIND) {
    $tsAddr = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
        Where-Object { $_.InterfaceAlias -match 'Tailscale' -and $_.IPAddress -match '^100\.' } |
        Select-Object -First 1 -ExpandProperty IPAddress
    if ($tsAddr) { $env:MESH_BIND = $tsAddr }
}
if (!$env:MESH_NODES_CONFIG) {
    $desktopConfig = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'tail app\nodes.json'
    $appConfig = Join-Path $env:APPDATA 'com.aryan.aimeshcontroller\nodes.json'
    $bundledConfig = Join-Path (Split-Path -Parent $PSScriptRoot) 'nodes.json'
    if (Test-Path -LiteralPath $appConfig) { $env:MESH_NODES_CONFIG = $appConfig }
    elseif (Test-Path -LiteralPath $desktopConfig) { $env:MESH_NODES_CONFIG = $desktopConfig }
    elseif (Test-Path -LiteralPath $bundledConfig) { $env:MESH_NODES_CONFIG = $bundledConfig }
}
$known = Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders'
$windowsFolders = [ordered]@{
    Desktop = 'Desktop'
    Documents = 'Personal'
    Downloads = '{374DE290-123F-4565-9164-39C4925E467B}'
    Pictures = 'My Pictures'
    Videos = 'My Video'
    Music = 'My Music'
}
$resolvedFolders = [ordered]@{}
foreach ($item in $windowsFolders.GetEnumerator()) {
    $registered = $known.PSObject.Properties[$item.Value].Value
    if ($registered) { $resolvedFolders[$item.Key] = [Environment]::ExpandEnvironmentVariables($registered) }
    else { $resolvedFolders[$item.Key] = Join-Path $env:USERPROFILE $item.Key }
}
$env:MESH_WINDOWS_FOLDERS = $resolvedFolders | ConvertTo-Json -Compress
Write-Host 'Pixel Mesh pairing code (enter this on your phone):'
Write-Host $env:MESH_PAIRING_CODE
& node (Join-Path $PSScriptRoot 'gateway\server.mjs')
exit $LASTEXITCODE
