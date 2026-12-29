"""Development profiles and the MyGo watch session."""
from contextlib import closing, ExitStack
import fcntl
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import tempfile
import time

HERE = Path(__file__).resolve().parent
DEV = HERE / '.cache/dev'


def source_config():
    custom = os.getenv('BLIVECHAT_SAY_CONFIG')
    if custom:
        return Path(custom).expanduser().resolve()
    base = Path(os.getenv('XDG_CONFIG_HOME', ''))
    if not base.is_absolute():
        base = Path.home() / '.config'
    return (base / 'blivechat-say/config.json').resolve()


def clone_profile(source, profile):
    """Snapshot the plugin into an empty, session-private directory."""
    if not source.is_file():
        raise SystemExit(f'No plugin configuration at {source}. Set BLIVECHAT_SAY_CONFIG to its path.')
    settings = json.loads(source.read_text(encoding='utf-8'))
    settings.setdefault('ui', {}).update(enabled=True, port=3218, openBrowser=False)
    target = profile / 'speech.json'
    with target.open('x', encoding='utf-8') as out:
        json.dump(settings, out, ensure_ascii=False, indent=2)
        out.write('\n')

    for extension in ('.sqlite3', '.history.sqlite3'):
        db = source.with_suffix(extension)
        if not db.exists():
            continue
        # Backup includes committed WAL changes without copying an active WAL
        # or taking a write lock on the running plugin's database.
        deadline = time.monotonic() + 30

        def check_timeout(status, remaining, total):
            if remaining and time.monotonic() > deadline:
                raise TimeoutError(f'Timed out copying {db.name}')

        with closing(sqlite3.connect(db.as_uri() + '?mode=ro', uri=True)) as original, \
                closing(sqlite3.connect(target.with_suffix(extension))) as snapshot:
            original.backup(snapshot, pages=256, progress=check_timeout)


def launch(mode, prepare):
    DEV.mkdir(parents=True, exist_ok=True)
    with ExitStack() as stack:
        lock = stack.enter_context((DEV / 'session.lock').open('a'))
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            raise SystemExit('A desktop development session is running. Stop it first with Ctrl+C.')
        env = dict(os.environ, BLIVECHAT_SAY_DEV_DIR=str(DEV), BLIVECHAT_SAY_DEV_MODE=mode)
        if mode == 'attach':
            print('Attach · 127.0.0.1:3210 · changes affect the running service.', flush=True)
        else:
            if mode == 'clone':
                profile = stack.enter_context(tempfile.TemporaryDirectory(prefix='blivechat-say-'))
                clone_profile(source_config(), Path(profile))
                env['BLIVECHAT_SAY_DEV_PROFILE'] = profile
                print('Clone · 127.0.0.1:3218 · temporary copy for this session.', flush=True)
            prepare(DEV)

        version = subprocess.check_output(['go', 'list', '-m', '-f', '{{.Version}}',
                                           'github.com/egoist/mygo'], text=True, cwd=HERE).strip()
        cmd = ['go', 'run', f'github.com/egoist/mygo/cmd/mygo@{version}',
               'dev', '-browser=false', '-sign', '-']
        # Keep the snapshot alive across automatic MyGo rebuilds.
        with subprocess.Popen(cmd, env=env, cwd=HERE) as watcher:
            try:
                raise SystemExit(watcher.wait())
            except KeyboardInterrupt:
                # The terminal sends Ctrl+C to MyGo as well. Allow child cleanup.
                watcher.wait()
