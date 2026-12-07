# Run in a Windows PowerShell window opened as Administrator.
$ErrorActionPreference = 'Stop'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Open Windows PowerShell as Administrator, then run this script.'
}
$name = 'PixelMesh-Tailscale-8791'
Remove-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
New-NetFirewallRule -Name $name -DisplayName 'Pixel Mesh (Pixel over Tailscale)' `
    -Direction Inbound -Action Allow -Protocol TCP -LocalPort 8791 `
    -InterfaceAlias 'Tailscale' -Profile Any | Out-Null
Get-NetFirewallRule -Name $name | Select-Object DisplayName, Enabled
