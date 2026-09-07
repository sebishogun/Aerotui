#!/usr/bin/env python3
"""Linux regression: smoke cleanup must kill a child after its leader exits."""
from pathlib import Path
import json
import os
import signal
import subprocess
import sys
import tempfile
import time

smoke = Path(__file__).with_name('smoke-compiled-tui.py')
for mode in ('normal', 'startup-failure', 'termination', 'cleanup-termination'):
    with tempfile.TemporaryDirectory(prefix='aerotui-smoke-cleanup-') as directory:
        root = Path(directory)
        fixture = root / 'fixture.py'
        ids = root / 'owned.json'
        fixture.write_text('''#!'''+sys.executable+'''
import os, sys, signal, time, tty, termios, json
from pathlib import Path
original_terminal=termios.tcgetattr(0)
tty.setraw(0)
ready_read,ready_write=os.pipe()
child=os.fork()
if child == 0:
 signal.signal(signal.SIGTERM, signal.SIG_IGN)
 signal.signal(signal.SIGHUP, signal.SIG_IGN)
 os.write(ready_write,b'1')
 for fd in [0,1,2]: os.close(fd)
 while True: time.sleep(1)
os.read(ready_read,1)
Path('''+repr(str(ids))+''').write_text(json.dumps({'child':child,'group':os.getpgrp()}))
if '''+repr(mode)+''' == 'startup-failure':
 os.write(1,b'Failed to start AeroTUI\\n')
 sys.exit(1)
os.write(1,b'Choose an exercise\\n[airfoils] NACA 2412\\n')
while True:
 key=os.read(0,1)
 if key==b'1': os.write(1,b'Read first\\n')
 # The terminal can retain '[' and emit only the changed status-bar cells.
 if key==b'5': os.write(1,b'cfd]\\nBackend: Auto\\nOpenFOAM CFD\\n')
 if key==b'?': os.write(1,b'AeroTUI Help\\n')
 if key==b'q':
  (Path(os.environ['AEROTUI_HOME'])/'session.json').write_text(json.dumps({'exerciseChooserDismissed':True,'analysisSettings':{'engine':'analytical'}}))
  termios.tcsetattr(0,termios.TCSANOW,original_terminal)
  sys.exit(0)
        ''')
        fixture.chmod(0o700)
        try:
            running = subprocess.Popen([sys.executable,str(smoke),str(fixture)],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
            if mode in ('termination', 'cleanup-termination'):
                deadline = time.monotonic()+5
                while not ids.exists() and time.monotonic()<deadline:
                    time.sleep(.01)
                assert ids.exists(), 'fixture did not start'
                if mode == 'cleanup-termination':
                    leader = Path('/proc') / str(json.loads(ids.read_text())['group'])
                    while leader.exists() and time.monotonic() < deadline:
                        time.sleep(.01)
                    assert not leader.exists(), 'leader did not exit before cleanup cancellation'
                    assert running.poll() is None, 'smoke already finished cleanup'
                running.terminate()
            stdout, stderr = running.communicate(timeout=15)
            owned = json.loads(ids.read_text())
            state = Path('/proc') / str(owned['child']) / 'stat'
            deadline = time.monotonic()+1
            while True:
                try:
                    child_state = state.read_text().split()[2]
                except FileNotFoundError:
                    child_state = 'absent'
                if child_state in ('absent', 'Z', 'X') or time.monotonic() >= deadline:
                    break
                time.sleep(.01)
            print(json.dumps({'mode':mode,'smoke_exit':running.returncode,'stdout':stdout.strip(),'stderr':stderr.strip(),'descendant_state':child_state}))
            assert running.returncode == {'normal':0,'startup-failure':1,'termination':143,'cleanup-termination':143}[mode]
            if mode != 'normal':
                assert '"status": "passed"' not in stdout
            assert child_state in ('absent','Z','X'), 'owned descendant is still running after smoke success'
        finally:
            if 'running' in locals() and running.poll() is None:
                running.kill()
                running.wait(timeout=2)
            if ids.exists():
                owned = json.loads(ids.read_text())
                try:
                    os.killpg(owned['group'], signal.SIGKILL)
                except ProcessLookupError:
                    pass
