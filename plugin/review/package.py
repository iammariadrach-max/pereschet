"""Pack the offline Figma plugin and its in-browser demonstration."""
from base64 import b64encode
import json
import os
import subprocess
from tempfile import TemporaryDirectory
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

root = Path(__file__).resolve().parents[1]
src = root / 'review'
build = root / 'dist' / 'standalone'
manifest = json.loads((build / 'manifest.json').read_text())
assert manifest['networkAccess'] == {'allowedDomains': ['none']}
ui = (build / manifest['ui']).read_text()
host = (build / manifest['main']).read_text()
for forbidden in ['localhost', '127.0.0.1', 'fetch(', 'XMLHttpRequest', 'WebSocket(', 'api.openai.com']:
    assert forbidden not in ui + host, forbidden
font = ui.split('<style>', 1)[1].split(':root{--font:', 1)[0]
demo = (src / 'template.html').read_text().replace('__FONT__', font)
demo = demo.replace('__ICON__', 'data:image/svg+xml;base64,' + b64encode((root / 'assets/icon.svg').read_bytes()).decode())
demo = demo.replace('__PLAN__', (build / 'plan.js').read_text()).replace('__FRAMES__', (build / 'frames.json').read_text())
demo = demo.replace('__APP__', json.dumps(ui, ensure_ascii=False).replace('<', r'\u003c'))
(build / 'DEMO.html').write_text(demo)
# The self-contained UI embeds the font and model notices.
for notice in ['RuBERT-tiny2 weights', 'SIL OPEN FONT LICENSE', 'Meta Platforms']:
    assert notice in ui, notice
files = {
    'START.txt': (src / 'START.txt').read_bytes(),
    'README.md': (root.parent / 'README.md').read_bytes(),
}
for name in ['manifest.json',manifest['main'],manifest['ui']]:
    files[name] = (build / name).read_bytes()
archive = root / 'dist' / 'Pereschet.zip'
with ZipFile(archive,'w') as z:
    for name,data in files.items():
        info = ZipInfo(name)
        info.external_attr = 0o100644 << 16
        z.writestr(info,data,compress_type=ZIP_DEFLATED)
with ZipFile(archive) as z:
    assert z.testzip() is None and all(z.read(k)==v for k,v in files.items())
    # Run the demo against the host actually delivered in the ZIP.
    with TemporaryDirectory() as tmp:
        host_path = z.extract(manifest['main'], tmp)
        subprocess.run(['node', '--test', 'tests/demo.test.mjs'], cwd=root,
                       env={**os.environ, 'DEMO_HOST': host_path}, check=True)
print(archive)
