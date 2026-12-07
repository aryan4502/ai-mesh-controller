# Run in a Windows PowerShell window opened as Administrator.
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Open Windows PowerShell as Administrator, then run this script.'
}
$name = 'PixelMesh-Tailscale-8791'
if (!(Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -Name $name -DisplayName 'Pixel Mesh (Pixel over Tailscale)' `
        -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8791 `
        -LocalAddress 100.101.38.17 -RemoteAddress 100.126.111.82 `
        -InterfaceAlias 'Tailscale' -Program (Get-Command node.exe).Source | Out-Null
}
Get-NetFirewallRule -Name $name | Select-Object DisplayName, Enabled
