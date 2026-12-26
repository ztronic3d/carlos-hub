# Puts Jarvis on this Windows laptop. Everything stays in this folder, plus one shortcut that starts it when you sign in.
#   Set up:     powershell -ExecutionPolicy Bypass -File setup.ps1            (on the HP, add: -Device hp)
#               Prints this laptop's key hash for the hub database. The key itself never leaves this laptop.
#   Remove it:  powershell -ExecutionPolicy Bypass -File setup.ps1 -Remove
param([ValidateSet('laptop', 'hp')][string]$Device = 'laptop', [switch]$Remove)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'      # the progress bar makes downloads very slow

$KeyFile  = Join-Path $PSScriptRoot 'jarvis-key.txt'      # never copy it into GitHub
$Venv     = Join-Path $PSScriptRoot 'venv'
$Models   = Join-Path $PSScriptRoot 'models'
$Python   = Join-Path $Venv 'Scripts\python.exe'
$Shortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'Jarvis.lnk'

if ($Remove) {
    foreach ($item in $Shortcut, $Venv, $Models, $KeyFile) {
        if (Test-Path $item) { Remove-Item $item -Recurse -Force }
    }
    Write-Output "Removed. Close the Jarvis window if it is open. To switch off the old key, delete '$Device' from device_keys."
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

$link = (New-Object -ComObject WScript.Shell).CreateShortcut($Shortcut)
$link.TargetPath = $Python
$link.Arguments = "`"$(Join-Path $PSScriptRoot 'jarvis.py')`""
$link.WorkingDirectory = $PSScriptRoot
$link.WindowStyle = 7                          # starts minimized; close that window to stop Jarvis
$link.Save()

Write-Output "Done. Jarvis starts when you sign in. To start it now, open: $Shortcut"
Write-Output "Key hash for the hub database, stored as '$Device': $hash"
