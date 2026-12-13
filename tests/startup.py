"""Smoke check for the extracted launcher. Uses no user profile or credentials."""
import json
import os
import pathlib
import signal
import socket
import subprocess
import tempfile
import urllib.request
import zipfile

root = pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as temp:
    directory = pathlib.Path(temp)
    package = directory / 'plugin'
    with zipfile.ZipFile(root / 'package.zip') as archive:
        assert archive.testzip() is None
        archive.extractall(package)
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        port = listener.getsockname()[1]
    fixture = directory / 'fixture.js'
    fixture.write_text("import " + json.dumps((root/'tests/mock-cli.mjs').as_uri()), encoding='utf-8')
    env = dict(os.environ, HOME=temp, USERPROFILE=temp, FDUNAV_CODEX_BIN=str(fixture), FDUNAV_CODEX_PORT=str(port))
    env['OPENAI_API_KEY'] = 'fixture-only'
    env['CODEX_API_KEY'] = 'fixture-only'
    for repeat in range(2):
        child = subprocess.Popen(['node', 'start.mjs'], cwd=package, stdout=subprocess.PIPE,
                                 env=env, text=True, encoding='utf-8')
        try:
            base = next(line.strip() for line in child.stdout if line.startswith('http://'))
            assert base.startswith(f'http://127.0.0.1:{port}/') and base.endswith('/v1')
            if repeat == 0:
                original = base
            else:
                assert original == base
            with urllib.request.urlopen(base + '/models', timeout=5) as response:
                assert json.load(response)['data'][0]['id'] == 'codex-default'
            request = urllib.request.Request(base + '/chat/completions', data=json.dumps({
                'model':'codex-default', 'messages':[{'role':'user', 'content':'sample'}]
            }).encode(), headers={'Content-Type':'application/json'})
            with urllib.request.urlopen(request, timeout=5) as response:
                assert json.load(response)['choices'][0]['message']['content'] == 'OK'
        finally:
            if os.name == 'nt':
                child.terminate()
                child.wait(timeout=5)
            else:
                child.send_signal(signal.SIGINT)
                assert child.wait(timeout=5) == 0
    pairing = directory / '.fdunav-codex' / 'pairing'
    assert pairing.is_file()
    if os.name != 'nt':
        assert pairing.stat().st_mode & 0o077 == 0
    print('Extracted startup, isolated pairing, model discovery, completion and restart passed.'
          + (' POSIX pairing permissions verified.' if os.name != 'nt' else ' Windows ACLs not checked.'))
