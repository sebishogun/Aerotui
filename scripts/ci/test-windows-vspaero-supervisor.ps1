# Native Windows acceptance verification for Issue #388:
# Proves packaged Win32 VSPAERO supervision outside the source tree across:
# 1. Spaces and Unicode paths + arguments (exit 0 accepted)
# 2. Non-zero exit (7) rejected even when fresh output files exist
# 3. Postprocessor (vsploads.exe) non-zero exit (3) rejected after vspaero.exe succeeds
# 4. Mid-run cancellation terminates BOTH child solver AND nested grandchild via Win32 Job Object
# 5. Real Python VSPAERO_SUPERVISION_SETUP / VSPAERO_SUPERVISION_VERIFY on os.name == 'nt'
param(
	[Parameter(Mandatory = $true)]
	[string]$SupervisorExe,
	[Parameter(Mandatory = $true)]
	[string]$FakeSolverExe,
	[Parameter(Mandatory = $true)]
	[string]$RepoRoot
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

function Assert-True {
	param([bool]$Condition, [string]$Message)
	if (-not $Condition) {
		throw "ASSERTION FAILED: $Message"
	}
}

function Write-Utf8NoBom {
	param([string]$Path, [string]$Text)
	$enc = New-Object System.Text.UTF8Encoding($false)
	[System.IO.File]::WriteAllText($Path, $Text, $enc)
}

function Read-Utf8Text {
	param([string]$Path)
	$enc = New-Object System.Text.UTF8Encoding($false)
	return [System.IO.File]::ReadAllText($Path, $enc)
}

$SupervisorExe = (Resolve-Path -LiteralPath $SupervisorExe).Path
$FakeSolverExe = (Resolve-Path -LiteralPath $FakeSolverExe).Path
$RepoRoot = (Resolve-Path -LiteralPath $RepoRoot).Path

# Create an isolated workspace OUTSIDE the source tree containing spaces and Unicode.
$unicodeTag = "AeroTUI VSPAERO " + [char]0x03B1 + [char]0x03B2 + [char]0x03B3 + " " + [char]0x7FFC + " " + [Guid]::NewGuid().ToString("N").Substring(0, 8)
$workRoot = Join-Path ([System.IO.Path]::GetTempPath()) $unicodeTag
New-Item -ItemType Directory -Path $workRoot -Force | Out-Null

try {
	$solverDir = Join-Path $workRoot ("Real Solver Dir " + [char]0x03B1 + " " + [char]0x7FFC)
	New-Item -ItemType Directory -Path $solverDir -Force | Out-Null
	Copy-Item -LiteralPath $FakeSolverExe -Destination (Join-Path $solverDir "vspaero.exe") -Force
	Copy-Item -LiteralPath $FakeSolverExe -Destination (Join-Path $solverDir "vsploads.exe") -Force

	# Extract the exact Python supervision snippets from src/integrations/openvsp/vspaero-supervision.ts via Bun.
	# Write a temporary script file rather than passing inline code to `bun -e` so Windows PowerShell 5.1
	# does not strip embedded double quotes when invoking native executables.
	$snippetsJson = Join-Path $workRoot "snippets.json"
	$emptyBunfig = Join-Path $workRoot "empty-bunfig.toml"
	$exportScript = Join-Path $workRoot "export-snippets.ts"
	$supervisionTs = Join-Path $RepoRoot "src\integrations\openvsp\vspaero-supervision.ts"
	Write-Utf8NoBom -Path $emptyBunfig -Text ""
	Write-Utf8NoBom -Path $exportScript -Text @'
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const mod = await import(pathToFileURL(process.argv[2]).href);
writeFileSync(
	process.argv[3],
	JSON.stringify({
		setup: mod.VSPAERO_SUPERVISION_SETUP,
		verify: mod.VSPAERO_SUPERVISION_VERIFY,
	}),
	"utf8",
);
'@
	& bun "--config=$emptyBunfig" $exportScript $supervisionTs $snippetsJson
	Assert-True ($LASTEXITCODE -eq 0) "Failed to export VSPAERO supervision Python snippets via bun"

	# Run all checks from outside the source tree.
	Push-Location $workRoot
	try {
		$pyHarness = @'
import json, os, pathlib, subprocess, sys, time

mode = sys.argv[1]
snippets = json.loads(pathlib.Path(sys.argv[2]).read_text(encoding='utf-8'))
solver_dir = sys.argv[3]
supervisor_exe = sys.argv[4]
run_dir = sys.argv[5]
os.makedirs(run_dir, exist_ok=True)
model_path = os.path.join(run_dir, 'wing model \u03b1\u03b2\u03b3 \u7ffc.vsp3')
model_stem = os.path.splitext(model_path)[0]

class FakeVsp:
    def __init__(self, path):
        self.path = path
    def GetVSPAEROPath(self):
        return self.path
    def SetVSPAEROPath(self, new_path):
        self.path = new_path
        return True

vsp = FakeVsp(solver_dir)
args = {'vspaero_supervisor': supervisor_exe} if mode != 'missing-supervisor' else {}
ns = {'os': os, 'sys': sys, 'json': json, 'vsp': vsp, 'run_dir': run_dir, 'model_path': model_path, 'args': args}

if mode == 'missing-supervisor':
    try:
        exec(snippets['setup'], ns)
    except RuntimeError as e:
        assert 'not available' in str(e).lower(), f'Unexpected error: {e}'
        print('PASS: missing-supervisor rejected cleanly')
        sys.exit(0)
    raise AssertionError('Expected RuntimeError when supervisor is missing')

exec(snippets['setup'], ns)
sup_vspaero = os.path.join(vsp.path, 'vspaero.exe')
sup_vsploads = os.path.join(vsp.path, 'vsploads.exe')
assert os.path.isfile(sup_vspaero), 'Supervised vspaero.exe not staged'
assert os.path.isfile(sup_vsploads), 'Supervised vsploads.exe not staged'

if mode == 'happy':
    args_out = os.path.join(run_dir, 'received args \u03b1.txt')
    env = dict(os.environ, FAKE_SOLVER_EXIT_CODE='0', FAKE_SOLVER_ARGS_OUT=args_out)
    proc = subprocess.run([sup_vspaero, '-omp', '2', 'quoted "arg" with spaces', model_stem], env=env)
    assert proc.returncode == 0, f'Expected exit 0, got {proc.returncode}'
    received = pathlib.Path(args_out).read_text(encoding='utf-8').splitlines()
    assert received == ['-omp', '2', 'quoted "arg" with spaces', model_stem], f'Arg mismatch: {received}'
    exec(snippets['verify'], ns)
    print('PASS: happy path with spaces + Unicode accepted')
elif mode == 'exit7-with-fresh-file':
    polar_file = model_stem + '.polar'
    env = dict(os.environ, FAKE_SOLVER_EXIT_CODE='7', FAKE_SOLVER_WRITE_FILE=polar_file)
    proc = subprocess.run([sup_vspaero, '-omp', '1', model_stem], env=env)
    assert proc.returncode == 7, f'Expected exit 7, got {proc.returncode}'
    assert os.path.isfile(polar_file), 'Fresh output file should exist on disk'
    try:
        exec(snippets['verify'], ns)
    except RuntimeError as e:
        assert 'exited unsuccessfully: 7' in str(e), f'Unexpected verify error: {e}'
        print('PASS: exit 7 rejected even with fresh output file')
        sys.exit(0)
    raise AssertionError('Verify accepted exit 7!')
elif mode == 'vsploads-fail':
    env_ok = dict(os.environ, FAKE_SOLVER_EXIT_CODE='0')
    env_bad = dict(os.environ, FAKE_SOLVER_EXIT_CODE='3')
    assert subprocess.run([sup_vspaero, '-omp', '1', model_stem], env=env_ok).returncode == 0
    assert subprocess.run([sup_vsploads, model_stem], env=env_bad).returncode == 3
    try:
        exec(snippets['verify'], ns)
    except RuntimeError as e:
        assert 'vsploads.exe exited unsuccessfully: 3' in str(e), f'Unexpected verify error: {e}'
        print('PASS: vsploads.exe exit 3 rejected')
        sys.exit(0)
    raise AssertionError('Verify accepted vsploads failure!')
elif mode == 'verify-incomplete':
    try:
        exec(snippets['verify'], ns)
    except RuntimeError as e:
        assert 'did not finish' in str(e), f'Unexpected verify error: {e}'
        print('PASS: incomplete run rejected after kill')
        sys.exit(0)
    raise AssertionError('Verify accepted incomplete run!')
'@
		$pyScript = Join-Path $workRoot "verify_supervision.py"
		Write-Utf8NoBom -Path $pyScript -Text $pyHarness

		# 1. Fail-closed when no Windows supervisor is provided
		$run0 = Join-Path $workRoot "run0"
		$env:AEROTUI_VSPAERO_SUPERVISOR = ""
		& python $pyScript "missing-supervisor" $snippetsJson $solverDir $SupervisorExe $run0
		Assert-True ($LASTEXITCODE -eq 0) "Check 0 (missing-supervisor) failed"

		# 2. Happy path with spaces + Unicode paths and quoted arguments
		$run1 = Join-Path $workRoot ("run 1 " + [char]0x03B1 + [char]0x03B2 + " " + [char]0x7FFC)
		& python $pyScript "happy" $snippetsJson $solverDir $SupervisorExe $run1
		Assert-True ($LASTEXITCODE -eq 0) "Check 1 (happy path) failed"

		# 3. Non-zero exit 7 rejected even when fresh output file exists
		$run2 = Join-Path $workRoot ("run 2 " + [char]0x03B1)
		& python $pyScript "exit7-with-fresh-file" $snippetsJson $solverDir $SupervisorExe $run2
		Assert-True ($LASTEXITCODE -eq 0) "Check 2 (exit7-with-fresh-file) failed"

		# 4. Postprocessor vsploads.exe non-zero exit 3 rejected after vspaero.exe exits 0
		$run3 = Join-Path $workRoot ("run 3 " + [char]0x03B2)
		& python $pyScript "vsploads-fail" $snippetsJson $solverDir $SupervisorExe $run3
		Assert-True ($LASTEXITCODE -eq 0) "Check 3 (vsploads-fail) failed"

		# 5. Cancellation + Win32 Job Object kills BOTH child solver AND nested grandchild
		$run4 = Join-Path $workRoot ("run 4 cancel " + [char]0x7FFC)
		$supDir4 = Join-Path $run4 "supervisors"
		$exits4 = Join-Path $supDir4 "exits"
		New-Item -ItemType Directory -Path $exits4 -Force | Out-Null
		$supVspaero4 = Join-Path $supDir4 "vspaero.exe"
		Copy-Item -LiteralPath $SupervisorExe -Destination $supVspaero4 -Force
		$cfg4 = @{
			executable = (Join-Path $solverDir "vspaero.exe")
			recordsDir = $exits4
		} | ConvertTo-Json -Compress
		Write-Utf8NoBom -Path (Join-Path $supDir4 "vspaero.supervisor.json") -Text $cfg4

		$pidFile = Join-Path $run4 "grandchild.pid"
		$psi = New-Object System.Diagnostics.ProcessStartInfo
		$psi.FileName = $supVspaero4
		$psi.Arguments = "-omp 1 cancel-model"
		$psi.UseShellExecute = $false
		$psi.EnvironmentVariables["FAKE_SOLVER_GRANDCHILD_PID_FILE"] = $pidFile
		$proc = [System.Diagnostics.Process]::Start($psi)

		# Wait up to 10s for fake solver to spawn its sleeping grandchild and record both PIDs
		$deadline = [DateTime]::UtcNow.AddSeconds(10)
		while (-not (Test-Path -LiteralPath $pidFile) -and [DateTime]::UtcNow -lt $deadline) {
			Start-Sleep -Milliseconds 50
		}
		Assert-True (Test-Path -LiteralPath $pidFile) "Fake solver did not write grandchild.pid within 10s"
		$parts = (Read-Utf8Text -Path $pidFile).Trim().Split(" ")
		Assert-True ($parts.Length -eq 2) "Expected 'childPid grandchildPid' in pid file, got: $($parts -join ' ')"
		$childPid = [int]$parts[0]
		$grandchildPid = [int]$parts[1]
		Assert-True ($null -ne (Get-Process -Id $childPid -ErrorAction SilentlyContinue)) "Child solver PID $childPid should be running before cancel"
		Assert-True ($null -ne (Get-Process -Id $grandchildPid -ErrorAction SilentlyContinue)) "Grandchild PID $grandchildPid should be running before cancel"

		# Kill ONLY the supervisor process — Win32 Job Object (JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE) must reap child + grandchild!
		$proc.Kill()
		$proc.WaitForExit(5000) | Out-Null

		$killDeadline = [DateTime]::UtcNow.AddSeconds(5)
		while ([DateTime]::UtcNow -lt $killDeadline) {
			$cAlive = $null -ne (Get-Process -Id $childPid -ErrorAction SilentlyContinue)
			$gAlive = $null -ne (Get-Process -Id $grandchildPid -ErrorAction SilentlyContinue)
			if (-not $cAlive -and -not $gAlive) { break }
			Start-Sleep -Milliseconds 50
		}
		Assert-True ($null -eq (Get-Process -Id $childPid -ErrorAction SilentlyContinue)) "Child solver PID $childPid survived supervisor kill!"
		Assert-True ($null -eq (Get-Process -Id $grandchildPid -ErrorAction SilentlyContinue)) "Grandchild PID $grandchildPid survived supervisor kill (Job Object cleanup failed)!"

		$startedFiles = @(Get-ChildItem -LiteralPath $exits4 -Filter "*.started.json")
		$finishedFiles = @(Get-ChildItem -LiteralPath $exits4 -Filter "*.finished.json")
		Assert-True ($startedFiles.Count -eq 1) "Expected 1 .started.json record after cancel, got $($startedFiles.Count)"
		Assert-True ($finishedFiles.Count -eq 0) "Expected 0 .finished.json records after cancel, got $($finishedFiles.Count)"

		# Verify Python VSPAERO_SUPERVISION_VERIFY rejects the incomplete run
		$verifyIncomplete = @'
import json, os, pathlib, sys
snippets = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding='utf-8'))
exit_records = pathlib.Path(sys.argv[2])
model_path = sys.argv[3]
ns = {'os': os, 'json': json, 'pathlib': pathlib, 'exit_records': exit_records, 'model_path': model_path}
try:
    exec(snippets['verify'], ns)
except RuntimeError as e:
    assert 'did not finish' in str(e), f'Unexpected error: {e}'
    print('PASS: Win32 Job Object killed child+grandchild and verify rejected incomplete run')
    sys.exit(0)
raise AssertionError('Verify accepted incomplete killed run!')
'@
		$incScript = Join-Path $workRoot "verify_incomplete.py"
		Write-Utf8NoBom -Path $incScript -Text $verifyIncomplete
		& python $incScript $snippetsJson $exits4 (Join-Path $run4 "cancel-model.vsp3")
		Assert-True ($LASTEXITCODE -eq 0) "Check 4 (incomplete verification after cancel) failed"

		Write-Host "ALL WINDOWS VSPAERO SUPERVISION CHECKS PASSED"
	} finally {
		Pop-Location
	}
} finally {
	if (Test-Path -LiteralPath $workRoot) {
		Remove-Item -LiteralPath $workRoot -Recurse -Force -ErrorAction SilentlyContinue
	}
}
