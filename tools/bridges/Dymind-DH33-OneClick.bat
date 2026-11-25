@echo off
title Dymind DH33 One-Click Bridge - Labryo LIMS
cd /d "%~dp0"

echo =====================================================
echo   Dymind DH33 / DH36 One-Click Bridge - Labryo LIMS
echo =====================================================

:: Show this PC's LAN IPv4 addresses (for DH33 Host Server IP)
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) | Where-Object { $_.AddressFamily -eq 'InterNetwork' -and -not $_.ToString().StartsWith('127.') } | ForEach-Object { Write-Host ('[PC IP] Set DH33 Server IP = ' + $_.ToString() + '  |  Port = 5050') -ForegroundColor Cyan } } catch {}"

:: Allow TCP 5050 in Windows Firewall if running as Administrator
netsh advfirewall firewall show rule name="Labryo Dymind DH33 5050" >nul 2>&1
if errorlevel 1 (
    netsh advfirewall firewall add rule name="Labryo Dymind DH33 5050" dir=in action=allow protocol=TCP localport=5050 >nul 2>&1
)

set "BAT_SELF=%~f0"
set "PS_FILE=%TEMP%\dymind-dh33-bridge.ps1"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$raw = [System.IO.File]::ReadAllText($env:BAT_SELF, [System.Text.Encoding]::ASCII); $m = '###__PS_START__' + '###'; $idx = $raw.IndexOf($m); if ($idx -lt 0) { throw 'Payload marker not found' }; $psCode = $raw.Substring($idx + $m.Length).TrimStart([char]13, [char]10); [System.IO.File]::WriteAllText($env:PS_FILE, $psCode, [System.Text.Encoding]::ASCII)"
if errorlevel 1 (
    echo [ERROR] Failed to extract bridge script.
    pause
    exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%PS_FILE%" %*
if errorlevel 1 pause
goto :EOF

###__PS_START__###
param(
    [ValidateSet('Server', 'Client')]
    [string]$Mode = 'Server',
    [int]$ListenPort = 5050,
    [string]$DeviceIp = '192.168.1.102',
    [int]$DevicePort = 5100,
    [string]$LabryoHost = '127.0.0.1',
    [int]$LabryoPort = 0,
    [switch]$Once
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Web.Extensions
$jsonSerializer = New-Object System.Web.Script.Serialization.JavaScriptSerializer
$jsonSerializer.MaxJsonLength = 10485760

function Write-Log {
    param([string]$Msg, [string]$Color = 'Gray')
    $ts = (Get-Date).ToString('HH:mm:ss')
    Write-Host "[$ts] $Msg" -ForegroundColor $Color
}

function Invoke-WebJson {
    param(
        [string]$Url,
        [string]$Method = 'GET',
        [hashtable]$BodyObj = $null
    )
    $wc = New-Object System.Net.WebClient
    $wc.Encoding = [System.Text.Encoding]::UTF8
    $wc.Headers.Add('Content-Type', 'application/json; charset=utf-8')
    try {
        if ($Method -eq 'GET') {
            $respStr = $wc.DownloadString($Url)
        } else {
            $json = $jsonSerializer.Serialize($BodyObj)
            $respStr = $wc.UploadString($Url, $Method, $json)
        }
        if ([string]::IsNullOrEmpty($respStr)) { return @{} }
        return $jsonSerializer.DeserializeObject($respStr)
    } finally {
        $wc.Dispose()
    }
}

function Find-LabryoUrl {
    if ($LabryoPort -gt 0) {
        return "http://${LabryoHost}:${LabryoPort}"
    }
    $ports = @(8080, 8085, 8088, 8090, 8180, 3080, 3880)
    foreach ($p in $ports) {
        $base = "http://${LabryoHost}:${p}"
        try {
            $res = Invoke-WebJson -Url "$base/api/devices" -Method 'GET'
            if ($null -ne $res -and $res.ContainsKey('devices')) {
                return $base
            }
        } catch {
            # Port not active
        }
    }
    return $null
}

function Ensure-DymindDevice {
    param([string]$BaseUrl)
    $res = Invoke-WebJson -Url "$BaseUrl/api/devices" -Method 'GET'
    $devices = $res['devices']
    if ($devices) {
        foreach ($d in $devices) {
            $dName = [string]$d['name']
            $dModel = [string]$d['model']
            $dBrand = [string]$d['brand']
            if ($dName -match 'DH33|Dymind' -or $dModel -match 'DH33|Dymind' -or $dBrand -match 'Dymind') {
                Write-Log "Found existing Labryo device: $dName (ID: $($d['id']))" 'Green'
                return [string]$d['apiKey']
            }
        }
    }

    Write-Log "Registering 'Dymind DH33 (3-Part CBC)' inside Labryo..." 'Cyan'
    $payload = @{
        name           = 'Dymind DH33 (3-Part CBC)'
        brand          = 'Dymind'
        model          = 'DH33'
        category       = 'CBC'
        connectionType = 'TCP_IP'
        protocol       = 'HL7_V2'
        port           = $ListenPort
        autoMatchSample = $true
        notes          = "Dymind DH33 Bridge via external LIS forwarder on port $ListenPort"
    }
    $created = Invoke-WebJson -Url "$BaseUrl/api/devices" -Method 'POST' -BodyObj $payload
    $devObj = $created['device']
    if ($devObj -and $devObj['apiKey']) {
        Write-Log "Registered device successfully (API Key ready)." 'Green'
        return [string]$devObj['apiKey']
    }
    return 'dev-mindray-bc30'
}

function Normalize-DymindHl7 {
    param([string]$RawText)
    $lines = $RawText -split "`r`n|`r|`n"
    $outLines = New-Object System.Collections.Generic.List[string]
    $pidSampleId = ''
    $clinicalRegex = '^(WBC|RBC|HGB|HB|HCT|PCV|MCV|MCH|MCHC|PLT|LYM%|LYM#|LYMPH%|LYMPH#|MID%|MID#|GRAN%|GRAN#|NEU%|NEU#|NEUT%|NEUT#|MON%|MON#|MONO%|MONO#|EOS%|EOS#|BAS%|BAS#|RDW-CV|RDW-SD|RDW|MPV|PDW|PCT|P-LCR|P-LCC)$'

    foreach ($rawLine in $lines) {
        $line = $rawLine.Trim()
        if ([string]::IsNullOrEmpty($line)) { continue }

        $fields = $line.Split('|')
        $seg = if ($fields.Count -gt 0) { $fields[0].ToUpper() } else { '' }

        if ($seg -eq 'PID' -and $fields.Count -gt 3 -and $fields[3]) {
            $pidSampleId = ($fields[3].Split('^')[0]).Trim()
        }

        if ($seg -eq 'OBR' -and $fields.Count -gt 3) {
            $obr2 = if ($fields[2]) { ($fields[2].Split('^')[0]).Trim() } else { '' }
            $obr3 = if ($fields[3]) { ($fields[3].Split('^')[0]).Trim() } else { '' }
            if ([string]::IsNullOrEmpty($obr2) -and [string]::IsNullOrEmpty($obr3) -and -not [string]::IsNullOrEmpty($pidSampleId)) {
                $fields[3] = $pidSampleId
                $line = [string]::Join('|', $fields)
            }
        }

        if ($seg -eq 'OBX' -and $fields.Count -gt 5) {
            $valType = $fields[2].Trim().ToUpper()
            $idParts = $fields[3].Split('^')
            $codeCandidate = ''
            if ($idParts.Count -ge 2 -and $idParts[0] -notmatch '^[A-Za-z]') {
                $codeCandidate = if ($idParts.Count -ge 4 -and $idParts[3]) { $idParts[3].Trim() } else { $idParts[1].Trim() }
            } else {
                $codeCandidate = $idParts[0].Trim()
            }
            $valStr = $fields[5].Trim()

            # Dymind DH33 sometimes emits clinical results with OBX-2 = IS; convert clinical numeric/CBC codes to NM
            if ($valType -eq 'IS' -and $valStr -match '^[<>]?\d+(\.\d+)?$' -and ($codeCandidate.ToUpper() -match $clinicalRegex)) {
                $fields[2] = 'NM'
                $line = [string]::Join('|', $fields)
            }
        }

        $outLines.Add($line)
    }

    return [string]::Join("`r", $outLines.ToArray())
}

function Build-Hl7Ack {
    param([string]$Hl7Text)
    $first = ($Hl7Text -split "`r`n|`r|`n")[0]
    $fields = $first.Split('|')
    $sendApp = if ($fields.Count -gt 2 -and $fields[2]) { $fields[2] } else { 'DH33' }
    $sendFac = if ($fields.Count -gt 3 -and $fields[3]) { $fields[3] } else { 'Dymind' }
    $msgId = if ($fields.Count -gt 9 -and $fields[9]) { $fields[9] } else { '1' }
    $procId = if ($fields.Count -gt 10 -and $fields[10]) { $fields[10] } else { 'P' }
    $verId = if ($fields.Count -gt 11 -and $fields[11]) { $fields[11] } else { '2.3.1' }
    $ts = (Get-Date).ToString('yyyyMMddHHmmss')

    return "$([char]0x0B)MSH|^~\&|LIS|LAB|$sendApp|$sendFac|$ts||ACK^R01|$msgId|$procId|$verId||||||UNICODE`rMSA|AA|$msgId||||0`r$([char]0x1C)`r"
}

function Send-ToLabryo {
    param([string]$BaseUrl, [string]$ApiKey, [string]$NormalizedHl7)
    try {
        $resp = Invoke-WebJson -Url "$BaseUrl/api/devices/ingest" -Method 'POST' -BodyObj @{
            apiKey     = $ApiKey
            protocol   = 'HL7_V2'
            rawPayload = $NormalizedHl7
        }
        if ($resp['success']) {
            $smp = $resp['sampleNumber']
            $tot = $resp['totalItems']
            Write-Log "LIS OK -> Sample #$smp | Parameters extracted: $tot" 'Green'
        } else {
            Write-Log "LIS Notice -> $($resp['message']) $($resp['error'])" 'Yellow'
        }
    } catch {
        $errMsg = $_.Exception.Message
        if ($_.Exception.Response) {
            try {
                $reader = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
                $errBody = $reader.ReadToEnd()
                $errMsg = "$errMsg | $errBody"
            } catch {}
        }
        Write-Log "LIS HTTP Error: $errMsg" 'Red'
    }
}

function Handle-Stream {
    param($Stream, [string]$RemoteLabel, [string]$BaseUrl, [string]$ApiKey)
    $buffer = New-Object byte[] 65536
    $msgBytes = New-Object System.Collections.Generic.List[byte]
    $inMsg = $false

    while ($true) {
        $read = $Stream.Read($buffer, 0, $buffer.Length)
        if ($read -le 0) {
            Write-Log "Connection closed by $RemoteLabel" 'DarkGray'
            break
        }

        for ($i = 0; $i -lt $read; $i++) {
            $b = $buffer[$i]
            if ($b -eq 0x0B) {
                $msgBytes.Clear()
                $inMsg = $true
                continue
            }
            if ($b -eq 0x1C) {
                $inMsg = $false
                if ($msgBytes.Count -gt 0) {
                    $rawText = [System.Text.Encoding]::UTF8.GetString($msgBytes.ToArray())
                    Write-Log "Received HL7 MLLP packet ($($rawText.Length) chars) from $RemoteLabel" 'Cyan'

                    # 1. Reply immediately with HL7 ACK so Dymind marks transmission as OK
                    $ack = Build-Hl7Ack -Hl7Text $rawText
                    $ackBytes = [System.Text.Encoding]::UTF8.GetBytes($ack)
                    $Stream.Write($ackBytes, 0, $ackBytes.Length)
                    $Stream.Flush()
                    Write-Log "Sent HL7 ACK^R01 (MSA|AA)" 'Green'

                    # 2. Normalize IS -> NM if needed and push to Labryo
                    $normalized = Normalize-DymindHl7 -RawText $rawText
                    Send-ToLabryo -BaseUrl $BaseUrl -ApiKey $ApiKey -NormalizedHl7 $normalized

                    if ($Once) { return $true }
                }
                continue
            }
            if ($inMsg) {
                $msgBytes.Add($b)
            }
        }
    }
    return $false
}

Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "  Dymind DH33 / DH36 External Bridge -> Labryo LIMS  " -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Cyan

$baseUrl = $null
while (-not $baseUrl) {
    $baseUrl = Find-LabryoUrl
    if (-not $baseUrl) {
        Write-Log "Waiting for Labryo LIMS Desktop to start on 127.0.0.1..." 'Yellow'
        Start-Sleep -Seconds 3
    }
}
Write-Log "Connected to Labryo API at $baseUrl" 'Green'
$deviceApiKey = Ensure-DymindDevice -BaseUrl $baseUrl

if ($Mode -eq 'Server') {
    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $ListenPort)
    $listener.Start()
    Write-Log "Listening on 0.0.0.0:$ListenPort for Dymind DH33 (Set DH33 Host Port = $ListenPort)..." 'Green'

    try {
        while ($true) {
            $client = $listener.AcceptTcpClient()
            $remote = $client.Client.RemoteEndPoint.ToString()
            Write-Log "Dymind analyzer connected from $remote" 'Green'
            try {
                $stream = $client.GetStream()
                $done = Handle-Stream -Stream $stream -RemoteLabel $remote -BaseUrl $baseUrl -ApiKey $deviceApiKey
                if ($done) { break }
            } catch {
                Write-Log "Socket error ($remote): $($_.Exception.Message)" 'Red'
            } finally {
                $client.Close()
            }
        }
    } finally {
        $listener.Stop()
    }
} else {
    while ($true) {
        $client = $null
        try {
            Write-Log "Connecting to Dymind at ${DeviceIp}:${DevicePort}..." 'Cyan'
            $client = New-Object System.Net.Sockets.TcpClient
            $client.Connect($DeviceIp, $DevicePort)
            Write-Log "Connected to Dymind at ${DeviceIp}:${DevicePort}" 'Green'
            $stream = $client.GetStream()
            $done = Handle-Stream -Stream $stream -RemoteLabel "${DeviceIp}:${DevicePort}" -BaseUrl $baseUrl -ApiKey $deviceApiKey
            if ($done) { break }
        } catch {
            Write-Log "Connection error: $($_.Exception.Message) - retrying in 5s..." 'Red'
        } finally {
            if ($client) { $client.Close() }
        }
        Start-Sleep -Seconds 5
    }
}
