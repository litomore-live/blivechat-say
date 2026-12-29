"""Run or package the MyGo preview on an Apple Silicon Mac."""
import argparse
import os
import hashlib
from pathlib import Path
import platform
import plistlib
import shutil
import subprocess
import tarfile

HERE = Path(__file__).resolve().parent
PROJECT = HERE.parent
CACHE = Path.home() / 'Library/Caches/live.litomore.blivechat-say'
APP = HERE / 'dist/LitoMore Live.app'
RES = APP / 'Contents/Resources'
MAC = APP / 'Contents/MacOS'
NODE = 'node-v24.24.0-darwin-arm64'


def run(*args, cwd=HERE):
    subprocess.run(args, cwd=cwd, check=True)


def download(name, url, digest):
    path = CACHE / name
    if not path.exists():
        run('curl', '-fsSL', '--retry', '2', url, '-o', path.with_suffix('.part'))
        path.with_suffix('.part').replace(path)
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        path.unlink()
        raise ValueError(f'Checksum mismatch for {name}')
    return path


def copy(source, destination):
    # Allowlist the runtime files. Never package local profiles, SQLite or logs.
    if source.is_dir():
        shutil.copytree(source, destination, ignore=shutil.ignore_patterns(
            '__pycache__', '*.pyc', '*.map', '.DS_Store', 'test_*.py', 'runtime-status.*'))
    else:
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, destination)


def checkout(local, repo, rev, digest):
    if local:
        return local.resolve()
    name = repo.split('/')[-1]
    path = CACHE / f'{name}-{rev}'
    if not path.is_dir():
        archive = download(f'{name}-{rev}.tar.gz',
            f'https://codeload.github.com/{repo}/tar.gz/{rev}', digest)
        with tarfile.open(archive) as source:
            source.extractall(CACHE, filter='data')
    return path


def export_requirements(blc):
    requirements = CACHE / 'requirements.txt'
    pins = subprocess.check_output(['uv', 'export', '--frozen', '--no-dev', '--no-hashes',
        '--no-emit-workspace', '--no-annotate', '--no-header'], cwd=blc)
    requirements.write_bytes(pins + b'\nedge-tts==7.4.2\ncertifi==2026.11.20\ntabulate==0.10.0\n')
    return requirements


def runtimes(blc):
    python = download('python.tar.gz',
        'https://github.com/astral-sh/python-build-standalone/releases/download/20261215/'
        'cpython-3.12.16%2B20261215-aarch64-apple-darwin-install_only_stripped.tar.gz',
        '608715a9847420a9928bdf8d2fb8138b85fdd688880a5f957c25513160597255')
    with tarfile.open(python) as archive:
        archive.extractall(RES, filter='data')
    site = RES / 'python/lib/python3.12/site-packages'
    requirements = export_requirements(blc)
    run('uv', 'pip', 'install', '--target', site, '--link-mode', 'copy',
        '--python', RES / 'python/bin/python3.12', '-r', requirements)
    node = download('node.tar.xz', f'https://nodejs.org/dist/v24.24.0/{NODE}.tar.xz',
        'b44dda7ea8b483f634fc68905757ce3f75f20a52467d748a12dfc364eb605960')
    with tarfile.open(node) as archive:
        for rel in ['bin/node', 'LICENSE']:
            archive.extract(f'{NODE}/{rel}', RES, filter='data')
    (RES / NODE).rename(RES / 'node')


def stage_sources(blc, voices, resources):
    for name in ['main.py', 'config.py', 'update.py', 'LICENSE', 'api', 'services', 'models',
                 'utils', 'frontend/dist', 'blcsdk/blcsdk', 'data/loader.html']:
        copy(blc / name, resources / 'blivechat' / name)
    for name in ['src', 'native', 'voice-names.json', 'LICENSE', 'package.json']:
        copy(voices / name, resources / 'voices' / name)
    for name in ['src', 'native', 'config.example.json', 'LICENSE', 'ui/dist', 'package.json']:
        copy(PROJECT / name, resources / 'say' / name)
    for name in ['web_follow.py', 'diagnostics.py', 'follow_events.py']:
        copy(PROJECT / 'bridge' / name, resources / name)
    copy(HERE / 'host.py', resources / 'host.py')
    copy(HERE / 'helper.js', resources / 'voices/src/helper.js')
    (resources / 'plugins').mkdir()


def backend(blc, voices):
    stage_sources(blc, voices, RES)
    for name in ['package.json', 'package-lock.json']:
        copy(PROJECT / name, RES / name)
    run('npm', 'ci', '--ignore-scripts', '--omit=dev', '--legacy-peer-deps',
        '--no-audit', '--no-fund', cwd=RES)
    for folder, name in [('voices', 'voices'), ('say', 'play-audio')]:
        native = RES / folder / 'native'
        run('xcrun', 'swiftc', '-suppress-warnings', '-O', native / (name + '.swift'), '-o', native / name)


def prepare_dev(dev, blc, voices):
    # Keep one isolated Python environment across launches. The Go dev server
    # rebuilds the window without reinstalling or signing the service runtimes.
    venv = dev / 'venv'
    if not (venv / 'bin/python3.12').exists():
        run('uv', 'venv', '--python', '3.12', venv)
    run('uv', 'pip', 'install', '--python', venv / 'bin/python3.12',
        '-r', export_requirements(blc))
    resources = dev / 'Resources'
    if resources.exists():
        shutil.rmtree(resources)
    stage_sources(blc, voices, resources)
    (resources / 'python').symlink_to(venv)
    (resources / 'node/bin').mkdir(parents=True)
    (resources / 'node/bin/node').symlink_to(shutil.which('node'))
    (resources / 'node_modules').symlink_to(PROJECT / 'node_modules')


def sources(args):
    CACHE.mkdir(parents=True, exist_ok=True)
    voices = checkout(args.voices, 'litomore-live/voices',
        'f775e87c33461fd8baa9c179f76af30afeb09d30',
        '3510d695ed70279cdd642a69b67143730b9fcf7ad0db09a363c1d92df8869db0')
    blc = checkout(args.blivechat, 'xfgryujk/blivechat',
        '848409df78d2cca65d3cc8ffe938eb6b6f261b76',
        'b40dabfd025a8a56ffeefb28921caf8a3d72ac60ef5ba8c1afce19ffe26dbfa8')
    frontend = blc / 'frontend'
    if not (frontend / 'dist/index.html').is_file():
        if args.blivechat:
            raise SystemExit('Build frontend/dist in the local blivechat checkout first.')
        run('npm', 'install', '--ignore-scripts', '--no-audit', '--no-fund', cwd=frontend)
        subprocess.run(['npm', 'run', 'build'], env=dict(os.environ, PROD_SOURCE_MAP='false'),
                       cwd=frontend, check=True)
    run('npm', 'run', 'ui:build', cwd=PROJECT)
    return blc, voices


def main():
    if platform.system() != 'Darwin' or platform.machine() != 'arm64':
        raise SystemExit('This preview builder targets Apple Silicon Macs.')
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dev', action='store_true', help='start MyGo in development mode')
    parser.add_argument('--voices', type=Path, help='use a local voices checkout')
    parser.add_argument('--blivechat', type=Path, help='use a local host with frontend/dist already built')
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument('--attach', action='store_true', help='use the live console at 127.0.0.1:3210')
    modes.add_argument('--clone-profile', action='store_true', help='start with a temporary plugin snapshot')
    args = parser.parse_args()
    if (args.attach or args.clone_profile) and not args.dev:
        parser.error('--attach and --clone-profile are development options')
    if args.attach and (args.voices or args.blivechat):
        parser.error('--attach uses the existing service and cannot load local checkouts')
    if args.dev:
        from dev import launch
        mode = 'attach' if args.attach else 'clone' if args.clone_profile else 'dev'
        return launch(mode, lambda dev: prepare_dev(dev, *sources(args)))
    blc, voices = sources(args)
    if APP.exists():
        shutil.rmtree(APP)
    MAC.mkdir(parents=True)
    RES.mkdir()
    runtimes(blc)
    backend(blc, voices)
    run('go', 'build', '-trimpath', '-ldflags=-s -w -X github.com/egoist/mygo.production=1', '-o', MAC / 'LitoMore Live', '.')
    info = dict(CFBundleName='LitoMore Live', CFBundleExecutable='LitoMore Live',
                CFBundleIdentifier='live.litomore.blivechat-say', CFBundleVersion='1',
                CFBundleShortVersionString='0.1.0', CFBundlePackageType='APPL',
                CFBundleIconFile='Live.icns', LSUIElement=True, NSHighResolutionCapable=True,
                NSAppTransportSecurity={'NSAllowsLocalNetworking': True})
    (MAC.parent / 'Info.plist').write_bytes(plistlib.dumps(info))
    icons = CACHE / 'Live.iconset'
    icons.mkdir(exist_ok=True)
    for size in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            filename = f'icon_{size}x{size}' + ('@2x' if scale == 2 else '') + '.png'
            pixels = str(size * scale)
            run('rsvg-convert', '-w', pixels, '-h', pixels, '--keep-aspect-ratio',
                '--page-width', pixels, '--page-height', pixels, '--top', str(size * scale // 14),
                PROJECT / 'ui/src/assets/speech.svg', '-o', icons / filename)
    run('iconutil', '-c', 'icns', icons, '-o', RES / 'Live.icns')
    run('codesign', '--force', '--sign', '-', APP)
    print(APP)


if __name__ == '__main__':
    main()
