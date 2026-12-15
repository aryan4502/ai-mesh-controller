param([string]$Sdk = (Join-Path $env:TEMP 'tail-mesh-android-sdk'))
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'android'
$out = Join-Path $PSScriptRoot 'release'
$work = Join-Path $env:TEMP ('pixel-mesh-build-' + [guid]::NewGuid())
$tools = Join-Path $Sdk 'build-tools\35.0.0'
$jar = Join-Path $Sdk 'platforms\android-35\android.jar'
if (!(Test-Path -LiteralPath $jar)) { throw "Android 35 SDK not found at $Sdk" }
New-Item -ItemType Directory -Force -Path $out,$work,"$work\classes" | Out-Null
$keyDirectory = Join-Path $env:LOCALAPPDATA 'PixelMeshSigning'
New-Item -ItemType Directory -Force -Path $keyDirectory | Out-Null
$keyFile = Join-Path $keyDirectory 'pixel-mesh.p12'
if (!$env:PIXEL_MESH_SIGN_PASSWORD) {
    $passwordFile = Join-Path $keyDirectory 'password'
    if (!(Test-Path -LiteralPath $passwordFile)) {
        $rngBytes = New-Object byte[] 24
        [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($rngBytes)
        ([BitConverter]::ToString($rngBytes) -replace '-', '') | Set-Content -LiteralPath $passwordFile -NoNewline
    }
    $env:PIXEL_MESH_SIGN_PASSWORD = Get-Content -LiteralPath $passwordFile -Raw
}
function Assert-Exit { if ($LASTEXITCODE -ne 0) { throw "Android build command failed ($LASTEXITCODE)." } }
if (!(Test-Path -LiteralPath $keyFile)) {
    & keytool -genkeypair -keystore $keyFile -storetype PKCS12 -storepass:env PIXEL_MESH_SIGN_PASSWORD -alias pixel-mesh -keyalg RSA -keysize 3072 -validity 10000 -dname 'CN=Pixel Mesh Local Signing'
    Assert-Exit
}
& "$tools\aapt2.exe" compile --dir "$source\res" -o "$work\resources.zip"
Assert-Exit
& "$tools\aapt2.exe" link -I $jar --manifest "$source\AndroidManifest.xml" -o "$work\unsigned.apk" "$work\resources.zip"
Assert-Exit
$zxing = Join-Path $source 'libs\zxing-core.jar'
$cp = if (Test-Path -LiteralPath $zxing) { "$jar;$zxing" } else { $jar }
$javaFiles = @(Get-ChildItem -LiteralPath $source -Filter '*.java' | Select-Object -ExpandProperty FullName)
& javac --release 8 -classpath $cp -d "$work\classes" @javaFiles
Assert-Exit
& jar cf "$work\classes.jar" -C "$work\classes" .
Assert-Exit
$dexInputs = @("$work\classes.jar")
if (Test-Path -LiteralPath $zxing) { $dexInputs += $zxing }
& "$tools\d8.bat" --min-api 26 --lib $jar --output $work @dexInputs
Assert-Exit
Push-Location $work
try { & jar uf unsigned.apk classes.dex; Assert-Exit }
finally { Pop-Location }
& "$tools\zipalign.exe" -f 4 "$work\unsigned.apk" "$work\aligned.apk"
Assert-Exit
& "$tools\apksigner.bat" sign --ks $keyFile --ks-key-alias pixel-mesh --ks-pass env:PIXEL_MESH_SIGN_PASSWORD --out "$out\Pixel Mesh.apk" "$work\aligned.apk"
Assert-Exit
& "$tools\apksigner.bat" verify --verbose "$out\Pixel Mesh.apk"
Assert-Exit
