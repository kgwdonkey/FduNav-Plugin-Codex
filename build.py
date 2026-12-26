from pathlib import Path
import json
import re
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

root = Path(__file__).resolve().parent
dist = root / 'dist'
subprocess.run(['node', 'tools/build.mjs'], cwd=root, check=True)
files = ['plugin.json','index.html','style.css','appearance.css','mark.svg','README.md',
         'native/base.css','native/app.css','native/llm.css','native/tokens.css','native/LICENSE','native/NOTICE.md']
manifest = json.loads((root/'plugin.json').read_text(encoding='utf-8'))
package = json.loads((root/'package.json').read_text(encoding='utf-8'))
lock = json.loads((root/'package-lock.json').read_text(encoding='utf-8'))
version = manifest['version']
assert version == package['version'] == lock['version'] == lock['packages']['']['version']
assert re.fullmatch(r'[1-9][0-9]*\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)',version)
assert int(version.split('.')[0]) >= 2, 'API 2 drops compatibility with the 1.x desktop SDK'
assert manifest['apiVersion'] == 2 and manifest['main'] == 'backend.mjs'
assert not {'nativeHelper','permissions','operations','hostPermissions','accessPermissions'} & manifest.keys()
assert manifest['views'] == {'settings.llm': 'index.html'}
assert manifest['widgets'][0]['entry'] == 'index.html'
assert './page.js' in (root/'index.html').read_text(encoding='utf-8')
for filename in files:
    target = dist / filename
    target.parent.mkdir(exist_ok=True, parents=True)
    target.write_bytes((root/filename).read_bytes())
files.extend(['page.js','backend.mjs'])
with ZipFile(root/'package.zip','w') as archive:
    for filename in files:
        entry = ZipInfo(filename)
        entry.create_system = 3
        entry.external_attr = 0o100644 << 16
        archive.writestr(entry,(dist/filename).read_bytes(),compress_type=ZIP_DEFLATED)
with ZipFile(root/'package.zip') as archive:
    assert archive.testzip() is None and archive.namelist() == files
print('package.zip', (root/'package.zip').stat().st_size, 'bytes')
