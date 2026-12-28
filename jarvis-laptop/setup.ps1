# Puts Jarvis on this Windows laptop. Everything stays in this folder, plus two shortcuts: one on the desktop, one that starts it when you sign in.
#   Set up:     powershell -ExecutionPolicy Bypass -File setup.ps1            (on the HP, add: -Device hp)
#               Prints this laptop's key hash for the hub database. The key itself never leaves this laptop.
#   Room:       add -Room "https://<Home Assistant address>" to let Jarvis control the TV, plugs and lights.
#               It asks for a Home Assistant token, which also never leaves this laptop.
#   Remove it:  powershell -ExecutionPolicy Bypass -File setup.ps1 -Remove
param([ValidateSet('laptop', 'hp')][string]$Device = 'laptop', [string]$Room, [switch]$Remove)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'      # the progress bar makes downloads very slow

$KeyFile  = Join-Path $PSScriptRoot 'jarvis-key.txt'      # never copy it into GitHub
$RoomFile = Join-Path $PSScriptRoot 'home-key.txt'        # Home Assistant's address and token: never copy it anywhere either
$Venv     = Join-Path $PSScriptRoot 'venv'
$Models   = Join-Path $PSScriptRoot 'models'
$Python   = Join-Path $Venv 'Scripts\python.exe'
$App      = Join-Path $PSScriptRoot 'jarvis.py'
$Links    = 'Startup', 'Desktop' | ForEach-Object { Join-Path ([Environment]::GetFolderPath($_)) 'Jarvis.lnk' }

# Close Jarvis if it is running
Get-CimInstance Win32_Process -Filter "Name = 'python.exe' OR Name = 'pythonw.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($App) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

if ($Remove) {
    foreach ($item in $Links + $Venv, $Models, $KeyFile, $RoomFile, (Join-Path $PSScriptRoot 'window')) {
        if (Test-Path $item) { Remove-Item $item -Recurse -Force }
    }
    Write-Output "Removed. To switch off the old key, delete '$Device' from device_keys. In Home Assistant, delete the Jarvis token on your profile's Security page."
    return
}

function Find-Python {
    foreach ($version in '3.13', '3.12', '3.11') {
        $path = Join-Path $env:LOCALAPPDATA "Programs\Python\Python$($version.Replace('.', ''))\python.exe"
        if (Test-Path $path) { return $path }
        if (Get-Command py -ErrorAction SilentlyContinue) {
            # through cmd, because Windows PowerShell stops on a program's error text
            $path = cmd /c "py -$version -c ""import sys; print(sys.executable)"" 2>nul"
            if ($LASTEXITCODE -eq 0 -and $path) { return $path }
        }
    }
}

if (-not (Test-Path $Python)) {
    $base = Find-Python
    if (-not $base) {
        Write-Output 'Installing Python (free, from python.org)...'
        winget install --id Python.Python.3.13 --exact --scope user --silent --accept-package-agreements --accept-source-agreements
        $base = Find-Python
        if (-not $base) { throw 'Python did not install. Get Python 3.13 from python.org, then run this again.' }
    }
    & $base -m venv $Venv
    if ($LASTEXITCODE -ne 0) { throw 'Could not make the Python folder.' }
}
Write-Output 'Installing the parts Jarvis needs (a few minutes the first time)...'
& $Python -m pip install --quiet --disable-pip-version-check --only-binary ':all:' -r (Join-Path $PSScriptRoot 'requirements.txt')
if ($LASTEXITCODE -ne 0) { throw 'Installing the parts failed. The lines above say why.' }

# The "Hey Jarvis" listener, from the openWakeWord project. Each file must match its known fingerprint.
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$files = @{
    'hey_jarvis_v0.1.onnx' = '94a13cfe60075b132f6a472e7e462e8123ee70861bc3fb58434a73712ee0d2cb'
    'melspectrogram.onnx'  = 'ba2b0e0f8b7b875369a2c89cb13360ff53bac436f2895cced9f479fa65eb176f'
    'embedding_model.onnx' = '70d164290c1d095d1d4ee149bc5e00543250a7316b59f31d056cff7bd3075c1f'
}
New-Item -ItemType Directory -Force -Path $Models | Out-Null
foreach ($name in $files.Keys) {
    $path = Join-Path $Models $name
    if (-not (Test-Path $path)) {
        Invoke-WebRequest -Uri "https://github.com/dscripka/openWakeWord/releases/download/v0.5.1/$name" -OutFile $path -UseBasicParsing
    }
    if ((Get-FileHash $path -Algorithm SHA256).Hash -ne $files[$name]) {
        Remove-Item $path
        throw "$name is not the file we expected, so it was deleted. Run this again."
    }
}

# Jarvis's voice: Kokoro (free, Apache license), about 320 MB to download once
$voice = Join-Path $Models 'kokoro-en-v0_19'
$model = Join-Path $voice 'model.onnx'
$modelHash = '10ff414106a038ce7e9e0126c6461e4dc8a86efaa89dc91d2009d69fe635e339'
if (-not (Test-Path $model) -or (Get-FileHash $model -Algorithm SHA256).Hash -ne $modelHash) {      # missing, or cut off halfway
    Write-Output "Downloading Jarvis's voice (320 MB, a few minutes)..."
    $pack = Join-Path $Models 'voice.tar.bz2'
    Invoke-WebRequest -Uri 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-en-v0_19.tar.bz2' -OutFile $pack -UseBasicParsing
    if ((Get-FileHash $pack -Algorithm SHA256).Hash -ne '912804855a04745fa77a30be545b3f9a5d15c4d66db00b88cbcd4921df605ac7') {
        Remove-Item $pack
        throw 'The voice is not the file we expected, so it was deleted. Run this again.'
    }
    & $Python -c "import sys, tarfile; tarfile.open(sys.argv[1]).extractall(sys.argv[2], filter='data')" $pack $Models
    if ($LASTEXITCODE -ne 0) { throw 'Could not unpack the voice.' }
    Remove-Item $pack
}
Write-Output 'Testing the voice...'
& $Python $App --check
if ($LASTEXITCODE -ne 0) { Write-Output 'George did not work yet, so Jarvis uses the Windows voice for now. Copy the lines above and send them to Claude.' }

if (-not (Test-Path $KeyFile)) {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    $rng.GetBytes($bytes)
    $rng.Dispose()
    $newKey = -join ($bytes | ForEach-Object { $_.ToString('x2') })
    Set-Content -Path $KeyFile -Value $newKey -Encoding Ascii
}
$key = (Get-Content $KeyFile -Raw).Trim()
$sha = [Security.Cryptography.SHA256]::Create()
$hash = -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($key)) | ForEach-Object { $_.ToString('x2') })

# What Home Assistant answers: 200 the token works, 401 it is there but the token is wrong, 0 it can't be reached
function Test-Room([string]$token) {
    try { return [int](Invoke-WebRequest -Uri "$Room/api/" -Headers @{ Authorization = "Bearer $token" } -UseBasicParsing -TimeoutSec 15).StatusCode }
    catch { if ($_.Exception.Response) { return [int]$_.Exception.Response.StatusCode } else { return 0 } }
}

if ($Room) {
    $Room = $Room.TrimEnd('/')
    if ($Room -notmatch '^https://[\w.-]+(:\d+)?$') { throw 'The -Room address must look like https://name:port' }
    $old = if (Test-Path $RoomFile) { @(Get-Content $RoomFile)[1] } else { 'none' }
    $status = Test-Room $old
    if ($status -eq 200) {
        Set-Content -Path $RoomFile -Value $Room, $old -Encoding Ascii
        Write-Output 'Your room is already connected.'
    } elseif ($status -ne 401) {
        Write-Output "ROOM NOT CONNECTED: this laptop can't reach Home Assistant (answer $status). Open Tailscale on this laptop, sign in with the same account as the HP, and check the HP is on. Then run this again."
    } else {
        Start-Process "$Room/profile/security"
        Write-Output ''
        Write-Output 'Home Assistant is opening. Sign in if it asks, then:'
        Write-Output '  1. Scroll to the bottom and click Create token. Name it Jarvis.'
        Write-Output '  2. Copy the token it shows. Do not paste it here or in any chat.'
        for ($try = 1; $try -le 5; $try++) {
            Read-Host '  3. Come back here and press Enter' | Out-Null
            $token = "$(Get-Clipboard -Raw)".Trim()
            if ($token -notmatch '^[\w-]+\.[\w-]+\.[\w-]+$') { Write-Output "That isn't the token yet. Copy it again."; continue }
            $status = Test-Room $token
            if ($status -eq 200) { break }
            Write-Output "Home Assistant didn't accept that (answer $status). Copy the token again."
        }
        if ($status -eq 200) {
            Set-Content -Path $RoomFile -Value $Room, $token -Encoding Ascii
            Set-Clipboard -Value ' '                             # so the token isn't pasted somewhere by accident
            Write-Output 'Your room is connected.'
        } else { Write-Output 'ROOM NOT CONNECTED. Everything else still works. Run this again to retry.' }
    }
}

foreach ($path in $Links) {
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($path)
    $link.TargetPath = Join-Path $Venv 'Scripts\pythonw.exe'      # no black window
    $link.Arguments = "`"$App`""
    $link.WorkingDirectory = $PSScriptRoot
    $link.IconLocation = Join-Path $PSScriptRoot 'screen\jarvis.ico'
    $link.Save()
}

Start-Process $Links[1]
Write-Output 'Done. Jarvis is opening now. Next time, use the Jarvis icon on your desktop. It also starts when you sign in.'
Write-Output "Key hash for the hub database, stored as '$Device': $hash"
