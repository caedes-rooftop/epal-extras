#!/usr/bin/env python3
"""Makes the packages for Chrome and Firefox in dist/. Run: python3 build.py

The same code always gives exactly the same files, so anyone can build them and
compare the checksums in dist/SHA256SUMS.txt.
"""
import hashlib
import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST = ROOT / 'dist'
manifest = json.loads((ROOT / 'manifest.json').read_text())
files = sorted([*ROOT.glob('*.js'), *ROOT.glob('*.css'), *ROOT.glob('*.html'), *ROOT.glob('icons/*.png')])

# The code is the same; each browser only gets the settings meant for it.
targets = {
    'chrome.zip': 'browser_specific_settings',
    'firefox.xpi': 'minimum_chrome_version',
}



def add(package, name, data):
    entry = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
    entry.create_system = 3
    entry.external_attr = 0o644 << 16
    package.writestr(entry, data)  # not compressed, as that differs between computers


DIST.mkdir(exist_ok=True)
sums = []
for ending, left_out in targets.items():
    own = {key: value for key, value in manifest.items() if key != left_out}
    path = DIST / f'epal-extras-{manifest["version"]}-{ending}'
    with zipfile.ZipFile(path, 'w') as package:
        add(package, 'manifest.json', json.dumps(own, indent=2, ensure_ascii=False) + '\n')
        for file in files:
            add(package, file.relative_to(ROOT).as_posix(), file.read_bytes())
    sums.append(f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n')
(DIST / 'SHA256SUMS.txt').write_text(''.join(sums))
print(''.join(sums), end='')
