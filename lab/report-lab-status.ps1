# Sends the lab laptop's status to Zara's Hub. It only sends: nothing on this laptop is opened to the internet.
#   First time:  powershell -ExecutionPolicy Bypass -File report-lab-status.ps1 -Setup
#                Makes this laptop's key, runs the report every 5 minutes, and prints the key's hash for the hub database.
#   Remove it:   powershell -ExecutionPolicy Bypass -File report-lab-status.ps1 -Remove
param([switch]$Setup, [switch]$Remove)
$ErrorActionPreference = 'Stop'

$HubUrl    = 'https://lzqwpqivyihldrikccyq.supabase.co'
$PublicKey = 'sb_publishable_rYCCAZygigqkoQdWV3VNJQ_U8AYnG6h'   # the same public key the website uses
$TaskName  = 'Zaras Hub lab status'
$KeyFile   = Join-Path $PSScriptRoot 'lab-key.txt'              # stays on this laptop: never copy it into GitHub

if ($Remove) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    Write-Output 'Removed. The hub will say the laptop has gone quiet.'
    return
}

if ($Setup) {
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

    # conhost --headless keeps a window from flashing up every 5 minutes
    $arguments = "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    $action   = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument $arguments
    $trigger  = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
    $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 2)
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
    Write-Output "Key hash for the hub database: $hash"
    return
}

function Test-Web([string]$Url) {
    try { Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 10 | Out-Null; return $true } catch { return $false }
}

$os = Get-CimInstance Win32_OperatingSystem
$disk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
$tailscale = Get-Service -Name Tailscale -ErrorAction SilentlyContinue

$report = @{
    apps = @(
        @{ name = 'Uptime Kuma'; up = (Test-Web 'http://localhost:3001') }
        @{ name = 'Jellyfin';    up = (Test-Web 'http://localhost:8096/health') }
        @{ name = 'Tailscale';   up = [bool]($tailscale -and $tailscale.Status -eq 'Running') }
    )
    ram_free_gb  = [math]::Round($os.FreePhysicalMemory / 1MB, 1)       # Windows gives KB, so this is GB
    ram_total_gb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
    disk_free_gb = [math]::Round($disk.FreeSpace / 1GB)
}

$body = @{ lab_key = (Get-Content $KeyFile -Raw).Trim(); lab_report = $report } | ConvertTo-Json -Depth 5
Invoke-RestMethod -Method Post -Uri "$HubUrl/rest/v1/rpc/report_lab" -Headers @{ apikey = $PublicKey } -ContentType 'application/json' -Body $body -TimeoutSec 30 | Out-Null
