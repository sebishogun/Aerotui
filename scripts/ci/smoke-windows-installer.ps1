# Native Windows installer smoke test for scripts/install.ps1.
# Exercises plan, verify-only, install (with spaces/apostrophe in prefix), version/catalogue
# search, idempotent reinstall, corrupt-ZIP rejection, binary repair, and uninstall preserving
# saved student data on a local NTFS volume.
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$Installer,
    [Parameter(Mandatory = $true)][string]$Manifest,
    [Parameter(Mandatory = $true)][string]$Archive,
    [Parameter(Mandatory = $true)][string]$Version,
    [Parameter(Mandatory = $true)][string]$ExpectedSha256
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Assert-Sha256([string]$Path, [string]$Expected) {
    $actual = (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $Expected.ToLowerInvariant()) {
        throw "SHA-256 mismatch for ${Path}: got ${actual}, expected ${Expected}"
    }
}

$installerPath = (Resolve-Path -LiteralPath $Installer).Path
$manifestPath = (Resolve-Path -LiteralPath $Manifest).Path
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
$shellExe = (Get-Process -Id $PID).Path

function Invoke-Installer([string[]]$InstallerArgs) {
    $previousEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $shellExe -NoProfile -ExecutionPolicy Bypass -File $installerPath @InstallerArgs | Out-Host
        return [int]$LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previousEap
    }
}

# Keep prefix short so Windows legacy path bounds (<140 chars) are respected cleanly.
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("atui-smoke-" + [System.Guid]::NewGuid().ToString('N').Substring(0, 8))
$null = New-Item -ItemType Directory -Path $tempRoot -Force
$previousHome = $env:AEROTUI_HOME

try {
    $studentHome = Join-Path $tempRoot 'student-data'
    $null = New-Item -ItemType Directory -Path $studentHome -Force
    $sentinelPath = Join-Path $studentHome 'saved-work.txt'
    Set-Content -LiteralPath $sentinelPath -Value 'preserve student work' -Encoding Ascii -NoNewline

    $prefix = Join-Path $tempRoot "student's app"
    $entry = Join-Path $prefix 'bin\aerotui.exe'
    $env:AEROTUI_HOME = $studentHome

    $code = Invoke-Installer @('-Version', $Version, '-Manifest', $manifestPath, '-Archive', $archivePath, '-Prefix', $prefix, '-Plan')
    if ($code -ne 0) { throw "Installer -Plan failed with exit code $code" }
    if (Test-Path -LiteralPath $entry) { throw '-Plan must not create executable' }

    $code = Invoke-Installer @('-VerifyOnly', '-Version', $Version, '-Manifest', $manifestPath, '-Archive', $archivePath)
    if ($code -ne 0) { throw "Installer -VerifyOnly failed with exit code $code" }

    $code = Invoke-Installer @('-Version', $Version, '-Manifest', $manifestPath, '-Archive', $archivePath, '-Prefix', $prefix, '-Yes')
    if ($code -ne 0) { throw "Installer install failed with exit code $code" }
    Assert-Sha256 -Path $entry -Expected $ExpectedSha256

    # Repeat install of verified identical bytes must remain idempotent.
    $code = Invoke-Installer @('-Version', $Version, '-Manifest', $manifestPath, '-Archive', $archivePath, '-Prefix', $prefix, '-Yes')
    if ($code -ne 0) { throw "Installer repeat install failed with exit code $code" }
    Assert-Sha256 -Path $entry -Expected $ExpectedSha256

    $versionOutput = (& $entry --version | Out-String).Trim()
    if ($LASTEXITCODE -ne 0 -or $versionOutput -ne "AeroTUI v$Version") {
        throw "Installed binary --version mismatch: got '$versionOutput' (exit $LASTEXITCODE)"
    }
    $searchOutput = (& $entry search 2412 --limit 3 --json | Out-String)
    if ($LASTEXITCODE -ne 0 -or ($searchOutput -notmatch 'naca\s*2412')) {
        throw "Installed binary catalogue search failed (exit $LASTEXITCODE)"
    }
    Write-Host 'Bundled catalogue initialized and NACA 2412 search passed.'

    # Corrupt ZIP of identical byte length must be rejected without damaging the installed binary.
    $corruptArchive = Join-Path $tempRoot 'corrupt.zip'
    [System.IO.File]::Copy($archivePath, $corruptArchive, $true)
    $corruptBytes = [System.IO.File]::ReadAllBytes($corruptArchive)
    $corruptBytes[0] = $corruptBytes[0] -bxor 0xFF
    [System.IO.File]::WriteAllBytes($corruptArchive, $corruptBytes)
    $code = Invoke-Installer @('-Version', $Version, '-Manifest', $manifestPath, '-Archive', $corruptArchive, '-Prefix', $prefix, '-Yes')
    if ($code -eq 0) {
        throw 'Corrupt ZIP archive was incorrectly accepted'
    }
    Assert-Sha256 -Path $entry -Expected $ExpectedSha256

    # Repair a damaged installed binary by reinstalling the verified archive.
    Set-Content -LiteralPath $entry -Value 'damaged' -Encoding Ascii -NoNewline
    $code = Invoke-Installer @('-Version', $Version, '-Manifest', $manifestPath, '-Archive', $archivePath, '-Prefix', $prefix, '-Yes')
    if ($code -ne 0) { throw "Installer repair failed with exit code $code" }
    Assert-Sha256 -Path $entry -Expected $ExpectedSha256

    # Uninstall must remove binary and runtime while preserving saved student data.
    $code = Invoke-Installer @('-Uninstall', '-Prefix', $prefix, '-Yes')
    if ($code -ne 0) { throw "Installer uninstall failed with exit code $code" }
    if (Test-Path -LiteralPath $entry) { throw 'Installed binary still exists after uninstall' }
    if (Test-Path -LiteralPath (Join-Path $prefix 'runtime')) { throw 'Managed runtime still exists after uninstall' }
    $saved = Get-Content -LiteralPath $sentinelPath -Raw
    if ($saved -ne 'preserve student work') {
        throw "Student data sentinel changed after uninstall: '$saved'"
    }
    Write-Host "Windows archive installer acceptance passed: version=$Version sha256=$ExpectedSha256"
} finally {
    if ($null -eq $previousHome) {
        Remove-Item Env:AEROTUI_HOME -ErrorAction SilentlyContinue
    } else {
        $env:AEROTUI_HOME = $previousHome
    }
    if (Test-Path -LiteralPath $tempRoot) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
    }
}
