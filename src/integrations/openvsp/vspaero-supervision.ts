/** OpenVSP 3.46 discards the exit status of programs it launches. Private
 * supervisors retain that evidence; complete output files alone are insufficient. */
const supervisor = `import json, os, pathlib, subprocess, sys, uuid
executable, records = sys.argv[1:3]
token = uuid.uuid4().hex
record = pathlib.Path(records) / token
evidence = {"executable": pathlib.Path(executable).name, "args": sys.argv[3:]}
record.with_suffix('.started.json').write_text(json.dumps(evidence))
try:
    code = subprocess.run([executable] + sys.argv[3:], stdin=subprocess.DEVNULL).returncode
    evidence['exitCode'] = code
except Exception as error:
    evidence['exitCode'] = None
    evidence['error'] = str(error)
    code = 1
temporary = record.with_suffix('.tmp')
temporary.write_text(json.dumps(evidence))
os.replace(temporary, record.with_suffix('.finished.json'))
sys.exit(code if code >= 0 else 128 - code)
`;

export const VSPAERO_SUPERVISION_SETUP = `
import pathlib, shlex
if os.name != 'posix':
    raise RuntimeError("VSPAERO exit verification is not implemented on this platform; analysis cannot be accepted")
original_solver_dir = pathlib.Path(vsp.GetVSPAEROPath()).resolve()
supervisor_dir = pathlib.Path(run_dir) / 'supervisors'
supervisor_dir.mkdir(mode=0o700)
exit_records = supervisor_dir / 'exits'
exit_records.mkdir(mode=0o700)
supervisor_script = supervisor_dir / 'supervise.py'
supervisor_script.write_text(${JSON.stringify(supervisor)})
for tool in ['vspaero', 'vsploads', 'vspviewer']:
    executable = original_solver_dir / tool
    if tool == 'vspviewer' and not executable.exists():
        continue
    if not executable.is_file() or not os.access(executable, os.X_OK):
        raise RuntimeError('VSPAERO executable is missing or not executable: ' + str(executable))
    launcher = supervisor_dir / tool
    launcher.write_text('#!/bin/sh\\nexec ' + ' '.join(shlex.quote(value) for value in
        [sys.executable, str(supervisor_script), str(executable), str(exit_records)]) + ' "$@"\\n')
    launcher.chmod(0o700)
if not vsp.SetVSPAEROPath(str(supervisor_dir)):
    raise RuntimeError('OpenVSP could not activate VSPAERO exit verification')
`;

export const VSPAERO_SUPERVISION_VERIFY = `
started = sorted(exit_records.glob('*.started.json'))
if not started:
    raise RuntimeError('VSPAERO did not provide solver exit evidence')
solver_completed = False
for entry in started:
    completion = pathlib.Path(str(entry).replace('.started.json', '.finished.json'))
    if not completion.is_file():
        raise RuntimeError('VSPAERO subprocess did not finish: ' + entry.name)
    evidence = json.loads(completion.read_text())
    if evidence.get('exitCode') != 0:
        raise RuntimeError(str(evidence.get('executable')) + ' exited unsuccessfully: ' + str(evidence.get('exitCode')))
    if evidence.get('executable') == 'vspaero' and evidence.get('args', [])[-1:] == [os.path.splitext(model_path)[0]]:
        solver_completed = True
if not solver_completed:
    raise RuntimeError('VSPAERO did not provide a successful solver exit for this model')
`;
