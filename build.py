"""Build the installable release from an explicit list of runtime files."""
from pathlib import Path, PurePosixPath
import json
import os
import subprocess
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parent
esbuild = root / 'node_modules' / '.bin' / ('esbuild.cmd' if os.name == 'nt' else 'esbuild')
subprocess.run(['node', 'tools/build-helper.mjs'], cwd=root, check=True)
assets = json.loads((root / 'files.json').read_text(encoding='utf-8'))
files = assets['page'] + assets['launcher']
assert len(set(files)) == len(files)
for name in files:
    part = PurePosixPath(name)
    assert not part.is_absolute() and '..' not in part.parts and (root / part).resolve().is_relative_to(root)
manifest = json.loads((root/'plugin.json').read_text(encoding='utf-8'))
assert not manifest.get('pages') and manifest['views'] == {'settings.llm': 'index.html'}
assert {widget['id'] for widget in manifest['widgets']} == {'codex-settings'}
assert all(widget['entry'] in assets['page'] for widget in manifest['widgets'])
assert set(manifest['permissions']) == {'llm', 'widgets'}
assert manifest['nativeHelper'] == {'entry': 'fdunav-codex-helper.cjs'}
assert manifest['nativeHelper']['entry'] in assets['launcher']
assert all(entry in assets['page'] for entry in manifest['views'].values())
assert json.loads((root/'runtime.json').read_text(encoding='utf-8'))['mark'] in assets['page']
with ZipFile(root / 'package.zip', 'w') as archive:
    for name in files:
        if name in ('profile.mjs', 'form.mjs'):
            data = subprocess.check_output([esbuild, name, '--bundle', '--format=esm',
                                            '--target=chrome110,safari16.4', '--minify-whitespace'], cwd=root)
        else:
            data = (root / name).read_bytes()
        if name.endswith('.cmd'):
            data = data.replace(b'\r\n', b'\n').replace(b'\n', b'\r\n')
        entry = ZipInfo(name)
        entry.create_system = 3
        entry.external_attr = (0o100755 if name.endswith('.command') else 0o100644) << 16
        archive.writestr(entry, data, compress_type=ZIP_DEFLATED)
with ZipFile(root / 'package.zip') as archive:
    assert archive.testzip() is None
    assert archive.namelist() == files
print('package.zip', (root / 'package.zip').stat().st_size, 'bytes')
