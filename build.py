#!/usr/bin/env python3
"""Makes the packages for Chrome and Firefox in dist/. Run: python3 build.py"""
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

DIST.mkdir(exist_ok=True)
for ending, left_out in targets.items():
    own = {key: value for key, value in manifest.items() if key != left_out}
    path = DIST / f'epal-extras-{manifest["version"]}-{ending}'
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as package:
        package.writestr('manifest.json', json.dumps(own, indent=2, ensure_ascii=False) + '\n')
        for file in files:
            package.write(file, file.relative_to(ROOT).as_posix())
    print(path.relative_to(ROOT))
