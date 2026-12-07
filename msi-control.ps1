param([Parameter(Mandatory)][ValidateSet('status', 'start', 'stop', 'models')][string]$Action, [string]$Model = '')
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$aiFolder = Join-Path (Split-Path -Parent $PSScriptRoot) 'ai'
if (!(Test-Path -LiteralPath (Join-Path $aiFolder 'llama-bin\llama-server.exe'))) {
    $aiFolder = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'ai'
}
$serverExe = Join-Path $aiFolder 'llama-bin\llama-server.exe'
$stateFolder = Join-Path $env:LOCALAPPDATA 'PixelMeshGateway'
$starterFile = Join-Path $stateFolder 'msi-starter.json'

function Get-MsiProcess {
    if (!(Get-Process -Name 'llama-server' -ErrorAction SilentlyContinue)) { return }
    Get-CimInstance -ClassName Win32_Process -Filter "Name='llama-server.exe'" | Where-Object {
        $_.ExecutablePath -eq $serverExe -and
        $_.CommandLine -match '(?:^|\s)--port\s+8080(?:\s|$)' -and
        $_.CommandLine -match '(?i)\.gguf(?:"|\s|$)'
    }
}
function Get-MsiStarter {
    if (!(Test-Path -LiteralPath $starterFile)) { return }
    try {
        $record = Get-Content -LiteralPath $starterFile -Raw | ConvertFrom-Json
        $p = Get-Process -Id $record.id -ErrorAction Stop
        if ($p.ProcessName -eq 'cmd' -and $p.StartTime.ToFileTimeUtc().ToString() -eq $record.born) { return $p }
    } catch { return }
}
function Test-MsiListener {
    $client = New-Object Net.Sockets.TcpClient
    try {
        $connection = $client.ConnectAsync('127.0.0.1', 8080)
        return ($connection.Wait(350) -and $client.Connected)
    } catch { return $false }
    finally { $client.Dispose() }
}
function Get-MsiState {
    if (Test-MsiListener) {
        try {
            $health = Invoke-WebRequest -Uri 'http://127.0.0.1:8080/health' -UseBasicParsing -TimeoutSec 1
            if ($health.StatusCode -eq 200) { return 'ready' }
        } catch {}
        return 'starting'
    }
    if (@(Get-MsiProcess).Count -or (Get-MsiStarter)) { return 'starting' }
    return 'stopped'
}
function Write-MsiResult([bool]$Ok, [string]$State, [string]$Message) {
    @{ ok = $Ok; state = $State; message = $Message } | ConvertTo-Json -Compress
}

$mutex = $null
$locked = $false
try {
    if ($Action -eq 'models') {
        $names = @(Get-ChildItem -LiteralPath (Join-Path $aiFolder 'models') -Filter '*.gguf' -File -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match '^[A-Za-z0-9._-]+\.gguf$' } | Select-Object -ExpandProperty Name)
        @{ ok = $true; models = $names } | ConvertTo-Json -Compress
        exit
    }
    if ($Action -eq 'status') {
        Write-MsiResult $true (Get-MsiState) ''
        exit
    }
    $mutex = New-Object Threading.Mutex($false, 'Local\AI-Mesh-MSI-Control-v1')
    try { $locked = $mutex.WaitOne(5000) }
    catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Another MSI command is running. Try again in a moment.' }

    if ($Action -eq 'start') {
        if (!$Model) { $Model = 'Qwen3.5-9B-UD-Q4_K_XL.gguf' }
        if ($Model -notmatch '^[A-Za-z0-9._-]+\.gguf$' -or !(Test-Path -LiteralPath (Join-Path $aiFolder "models\$Model") -PathType Leaf)) {
            throw 'Choose an installed GGUF model from the list.'
        }
        $current = Get-MsiState
        if ($current -ne 'stopped') {
            Write-MsiResult $true $current 'The MSI server is already running or starting.'
            exit
        }
        if (!(Test-Path -LiteralPath $serverExe)) { throw 'The configured MSI server executable could not be found.' }
        if (Get-Process -Name 'llama-server' -ErrorAction SilentlyContinue) {
            throw 'Another llama-server is running on Windows. Stop that instance before starting MSI AI.'
        }
        $serverArgs = @('-m', "models\$Model", '-ngl', '12', '-np', '1', '-t', '6', '-c', '8192', '-b', '512', '-ub', '256', '-fa', 'on', '-ctk', 'q8_0', '-ctv', 'q8_0', '--repeat-penalty', '1.05', '--ui-mcp-proxy', '--host', '127.0.0.1', '--port', '8080')
        Start-Process -FilePath $serverExe -ArgumentList $serverArgs -WorkingDirectory $aiFolder -WindowStyle Hidden | Out-Null
        Write-MsiResult $true 'starting' 'MSI AI is loading.'
        exit
    }

    $owned = @(Get-MsiProcess)
    $starter = Get-MsiStarter
    if (!$owned.Count -and !$starter -and (Test-MsiListener)) {
        throw 'Port 8080 is in use by a different process. It was left running.'
    }
    if ($starter -and !$starter.HasExited) { Stop-Process -InputObject $starter -Force }
    for ($attempt = 0; $attempt -lt 12; $attempt++) {
        foreach ($item in @(Get-MsiProcess)) {
            $p = Get-Process -Id $item.ProcessId -ErrorAction SilentlyContinue
            if ($p -and $p.Path -eq $serverExe -and !$p.HasExited) {
                try { Stop-Process -InputObject $p -Force }
                catch { if (!$p.HasExited) { throw } }
            }
        }
        if (!(Test-MsiListener) -and !@(Get-MsiProcess).Count -and !(Get-MsiStarter)) {
            Write-MsiResult $true 'stopped' 'MSI AI has stopped on Windows.'
            exit
        }
        Start-Sleep -Milliseconds 180
    }
    throw 'Windows could not confirm that MSI AI stopped. Its current state will be checked again.'
} catch {
    Write-MsiResult $false 'unknown' $_.Exception.Message
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    if ($mutex) { $mutex.Dispose() }
}
