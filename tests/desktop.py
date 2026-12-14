"""Test the zip via a pseudo-terminal, a fake FduNav CLI and a fake Codex CLI on Linux/macOS."""
import json, os, pathlib, pty, signal, socket, subprocess, tempfile, zipfile

root = pathlib.Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as temp:
    home = pathlib.Path(temp).resolve()
    package = home / '下载 folder'
    with zipfile.ZipFile(root / 'package.zip') as archive:
        assert archive.getinfo('start.command').external_attr >> 16 & 0o111
        archive.extractall(package)
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        port = listener.getsockname()[1]
    workspace = home/'校园笔记'
    workspace.mkdir()
    cli = home/'fixture.js'
    cli.write_text('import ' + json.dumps((root/'tests/mock-cli.mjs').as_uri()), encoding='utf-8')
    env = dict(os.environ, HOME=str(home), FIXTURE_HOME=str(home), FDUNAV_CODEX_BIN=str(cli),
               FDUNAV_CODEX_PORT=str(port), FDUNAV_CLI_BIN=str(root/'tests/mock-host.mjs'))
    def read(name):
        return json.loads((home/name).read_text(encoding='utf-8'))
    def run(args, confirmations=0):
        master, slave = pty.openpty()
        child = subprocess.Popen(args, cwd=package, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                 stdin=slave)
        output = bytearray()
        try:
            while True:
                c = child.stdout.read(1)
                assert c, output.decode(errors='replace')
                output.extend(c)
                if output.endswith(b'[Y/n] '):
                    assert confirmations > 0, 'Unexpected prompt'
                    os.write(master,b'\n')
                    confirmations -= 1
                if output.endswith('停止。'.encode()): break
            assert confirmations == 0
            assert 'http://127.0.0.1' not in output.decode(), output
            return output.decode()
        finally:
            if child.poll() is None: child.send_signal(signal.SIGINT)
            child.wait(timeout=5)
            os.close(slave)
            os.close(master)
    assert '已连接 GPT-6.1 Terra' in run(['sh','start.command'], 2)
    pair = read('desktop-v1')
    assert read('settings.json')['baseUrl']==pair['address']
    assert read('settings.json')['model']=='gpt-6.1-terra'
    assert not pair['workspace']['name'] and not pair['workspace']['missing']
    assert '已恢复连接' in run(['sh','start.command'])
    assert read('desktop-v1')['session'] != pair['session']
    assert read('desktop-v1')['address']==pair['address']
    assert (home/'calls.txt').read_text().count('llm test') == 1
    assert (home/'calls.txt').read_text().count('install-directory') == 1
    (home/'settings.json').write_text(json.dumps({'enabled':True,'model':'existing','hasApiKey':True,
                                                   'baseUrl':'https://example.invalid'}))
    assert '已自动配对' in run(['sh','start.command'])
    assert read('settings.json')['hasApiKey'] and read('settings.json')['model']=='existing'
    (home/'settings.json').unlink()
    env['FIXTURE_CWD']=str(workspace)
    assert '已连接 GPT-6.1 Terra' in run(['node','start.mjs','--workspace',str(workspace)],1)
    assert read('desktop-v1')['workspace']['name']==workspace.name
    assert str(home) not in json.dumps(read('desktop-v1'))
    assert '已恢复连接' in run(['node','start.mjs','--workspace','auto'])
    assert read('desktop-v1')['workspace']['name']==''
    print('Desktop CLI fixture passed: packaged launch, automatic install, pairing, first activation, Terra, restart, old key, custom cwd and reset.')
