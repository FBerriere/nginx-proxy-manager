<#
.SYNOPSIS
    Keeps the certificate of a Remote Desktop Gateway the same as the one Nginx Proxy Manager
    holds for its Passthrough Host.

.DESCRIPTION
    A Passthrough Host hands TLS connections to this server untouched, so this server has to
    present the certificate itself. Nginx Proxy Manager requests and renews that certificate;
    this script fetches it whenever it has changed, puts it in the computer's certificate store,
    gives it to the RD Gateway and restarts the gateway service.

    Run it once with -Install on the RD Gateway server, as administrator. That copies the script
    to ProgramData and adds a scheduled task that runs it every day.

    The sync secret comes from the Passthrough Host in Nginx Proxy Manager. It is stored in the
    scheduled task, which only administrators of this server can read.

.PARAMETER Url
    Address of the Nginx Proxy Manager admin interface, for example http://192.168.1.5:81

.PARAMETER HostId
    Number of the Passthrough Host.

.PARAMETER Secret
    Sync secret of the Passthrough Host.

.PARAMETER Legacy
    Ask for a file that Windows Server 2016 and older can open. Use it when importing fails
    with "The specified network password is not correct".

.PARAMETER Check
    Only fetch the certificate and show it. Nothing on this server is changed.

.PARAMETER Install
    Add the daily scheduled task, then run once.

.EXAMPLE
    .\Sync-RDGatewayCertificate.ps1 -Url http://192.168.1.5:81 -HostId 3 -Secret 0f2d... -Check

.EXAMPLE
    .\Sync-RDGatewayCertificate.ps1 -Url http://192.168.1.5:81 -HostId 3 -Secret 0f2d... -Install
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)] [string] $Url,
    [Parameter(Mandatory = $true)] [int] $HostId,
    [Parameter(Mandatory = $true)] [string] $Secret,
    [switch] $Legacy,
    [switch] $Check,
    [switch] $Install
)

$ErrorActionPreference = 'Stop'
$friendlyName = "npm-passthrough-host-$HostId"

function Get-Sha256Hex([string] $Text) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($Text))
        return -join ($bytes | ForEach-Object { $_.ToString('x2') })
    }
    finally {
        $sha.Dispose()
    }
}

# Asks for the certificate. Returns $null when the one with thumbprint $Have is still current.
function Get-NpmCertificate([string] $Have) {
    Add-Type -AssemblyName System.Net.Http
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.ServicePointManager]::SecurityProtocol -bor [System.Net.SecurityProtocolType]::Tls12

    $uri = '{0}/api/nginx/passthrough-hosts/{1}/certificate?have={2}' -f $Url.TrimEnd('/'), $HostId, $Have
    if ($Legacy) { $uri += '&legacy=1' }

    $client = New-Object System.Net.Http.HttpClient
    try {
        $client.Timeout = [TimeSpan]::FromSeconds(60)
        # The token proves this server may have the certificate. The password of the file is
        # derived from the same secret but never sent.
        $client.DefaultRequestHeaders.Add('X-Sync-Token', (Get-Sha256Hex "npm-sync-token:$Secret"))
        $response = $client.GetAsync($uri).GetAwaiter().GetResult()
        $status = [int] $response.StatusCode

        if ($status -eq 304) { return $null }
        if ($status -eq 403) { throw "Nginx Proxy Manager refused the sync secret for Passthrough Host $HostId." }
        if ($status -eq 404) { throw "Passthrough Host $HostId has no certificate in Nginx Proxy Manager." }
        if ($status -ne 200) { throw "Nginx Proxy Manager answered $status for $uri" }

        return [pscustomobject]@{
            Bytes      = $response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
            Thumbprint = [string] ($response.Headers.GetValues('X-Certificate-Thumbprint') | Select-Object -First 1)
        }
    }
    finally {
        $client.Dispose()
    }
}

if ($Install) {
    $folder = Join-Path $env:ProgramData 'NpmCertificateSync'
    $target = Join-Path $folder 'Sync-RDGatewayCertificate.ps1'
    New-Item -ItemType Directory -Path $folder -Force | Out-Null
    if ($PSCommandPath -ne $target) { Copy-Item -Path $PSCommandPath -Destination $target -Force }

    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "{0}" -Url "{1}" -HostId {2} -Secret {3}' -f $target, $Url, $HostId, $Secret
    if ($Legacy) { $arguments += ' -Legacy' }

    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments
    $trigger = New-ScheduledTaskTrigger -Daily -At '03:30'
    $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
    Register-ScheduledTask -TaskName "NPM certificate sync (Passthrough Host $HostId)" -Action $action -Trigger $trigger -Principal $principal -Force | Out-Null
    Write-Output "Scheduled task added. It runs every day at 03:30."
}

$current = ''
if (-not $Check) {
    Import-Module RemoteDesktopServices
    $current = [string] (Get-Item 'RDS:\GatewayServer\SSLCertificate\Thumbprint').CurrentValue
}

$download = Get-NpmCertificate -Have $current
if ($null -eq $download) {
    Write-Output "The RD Gateway already has the current certificate ($current)."
    return
}

$password = Get-Sha256Hex "npm-sync-pfx:$Secret"
$flags = [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::MachineKeySet -bor [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::PersistKeySet
if ($Check) {
    # Nothing is kept
    $flags = [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet
}

$collection = New-Object System.Security.Cryptography.X509Certificates.X509Certificate2Collection
$collection.Import($download.Bytes, $password, $flags)
$leaf = $collection | Where-Object { $_.HasPrivateKey } | Select-Object -First 1
if ($null -eq $leaf) { throw 'The downloaded file holds no certificate with a private key.' }
if ($leaf.Thumbprint -ne $download.Thumbprint) { throw "Expected certificate $($download.Thumbprint), the file holds $($leaf.Thumbprint)." }

if ($Check) {
    Write-Output "Certificate fetched, nothing changed on this server:"
    Write-Output "  Subject:    $($leaf.Subject)"
    Write-Output "  Thumbprint: $($leaf.Thumbprint)"
    Write-Output "  Expires:    $($leaf.NotAfter.ToString('yyyy-MM-dd'))"
    Write-Output "  Chain:      $($collection.Count - 1) more certificate(s) in the file"
    return
}

# The certificate with its key goes into Personal, the rest of the chain into Intermediate
$leaf.FriendlyName = $friendlyName
$my = New-Object System.Security.Cryptography.X509Certificates.X509Store('My', 'LocalMachine')
$my.Open('ReadWrite')
try { $my.Add($leaf) } finally { $my.Close() }

$intermediate = New-Object System.Security.Cryptography.X509Certificates.X509Store('CA', 'LocalMachine')
$intermediate.Open('ReadWrite')
try {
    foreach ($certificate in $collection) {
        if (-not $certificate.HasPrivateKey -and $certificate.Subject -ne $certificate.Issuer) { $intermediate.Add($certificate) }
    }
}
finally { $intermediate.Close() }

Set-Item -Path 'RDS:\GatewayServer\SSLCertificate\Thumbprint' -Value $leaf.Thumbprint
Restart-Service -Name TSGateway -Force
Write-Output "RD Gateway now uses certificate $($leaf.Thumbprint), valid until $($leaf.NotAfter.ToString('yyyy-MM-dd'))."

# Earlier certificates this script installed are no longer used by anything
Get-ChildItem -Path Cert:\LocalMachine\My |
    Where-Object { $_.FriendlyName -eq $friendlyName -and $_.Thumbprint -ne $leaf.Thumbprint } |
    ForEach-Object {
        Remove-Item -Path $_.PSPath -DeleteKey
        Write-Output "Removed the previous certificate $($_.Thumbprint)."
    }
