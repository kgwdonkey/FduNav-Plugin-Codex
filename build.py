"""Build the installable release from an explicit list of runtime files."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parent
files = [
    'plugin.json', 'index.html', 'style.css', 'fdunav.mjs', 'page.mjs', 'README.md',
    'start.cmd', 'start.mjs', 'bridge/codex.mjs', 'bridge/http.mjs', 'bridge/protocol.mjs',
]
with ZipFile(root / 'package.zip', 'w') as archive:
    for name in files:
        data = (root / name).read_bytes()
        if name == 'start.cmd':
            data = data.replace(b'\r\n', b'\n').replace(b'\n', b'\r\n')
        entry = ZipInfo(name)
        entry.external_attr = 0o100644 << 16
        archive.writestr(entry, data, compress_type=ZIP_DEFLATED)
with ZipFile(root / 'package.zip') as archive:
    assert archive.testzip() is None
    assert archive.namelist() == files
print('package.zip', (root / 'package.zip').stat().st_size, 'bytes')
