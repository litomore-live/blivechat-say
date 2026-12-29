"""Private BLiveChat host for the desktop process. Control messages use stdio."""
import asyncio
import json
import logging
import os
from pathlib import Path
import secrets
import subprocess
import sys
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parent
BLC = ROOT / 'blivechat'
DATA = Path.cwd()
PROFILE = DATA / 'speech.json'
HOST_PORT = 12458
UI_PORT = 3218


def report(**state):
    print(json.dumps(state), file=sys.__stdout__, flush=True)


class Room:
    """A persistent local viewer, independent of WebView and OBS lifetimes."""
    auto_translate = False
    request = SimpleNamespace(remote_ip='desktop')

    def __init__(self, chat):
        self.chat = chat
        self.key = None
        self.error = ''
        self.authenticated = None

    def close(self):
        if self.key is not None and not self.error:
            self.error = 'lost'
        self.key = None
        self.authenticated = None

    def disconnect(self):
        key = self.key
        self.key = self.authenticated = None
        self.error = ''
        if key is not None:
            manager = self.chat.client_room_manager
            manager.del_client(key, self)
            room = manager.get_room(key)
            # Skip the browser refresh grace period, but leave other OBS clients alone.
            if room and not room.client_count:
                manager.del_room(key)

    def connect(self, kind, value):
        if kind == 'room':
            key = self.chat.RoomKey(self.chat.RoomKeyType.ROOM_ID, int(value))
        else:
            key = self.chat.RoomKey(self.chat.RoomKeyType.AUTH_CODE, value)
        self.disconnect()
        self.key = key
        self.chat.client_room_manager.add_client(key, self)

    def send_body_no_raise(self, body):
        # The speech plugin already receives the messages via its SDK socket.
        event = json.loads(body)
        if event['cmd'] == 8:
            self.error = {1: 'auth', 3: 'limit'}.get(event['data']['type'], 'lost')

    def observe(self, client):
        if client.room_key == self.key:
            self.authenticated = client._websocket

    def status(self):
        if self.error:
            return self.error, ''
        if self.key is None:
            return 'idle', ''
        for client in self.chat.iter_live_clients():
            if client.room_key == self.key:
                ws = client._websocket
                if ws and not ws.closed and ws is self.authenticated:
                    return 'live', str(client.room_id or '')
        return 'connecting', ''


def prepare():
    for name in ['data', 'log']:
        (DATA / name).mkdir(exist_ok=True)
    settings = json.loads(PROFILE.read_text()) if PROFILE.exists() else {}
    ui = settings.setdefault('ui', {})
    if 'port' not in ui:
        ui['port'] = UI_PORT
        PROFILE.write_text(json.dumps(settings, ensure_ascii=False, indent=2) + '\n')
    port = ui['port']
    # An explicit config avoids the host's defaults for opening browsers and
    # allowing plugin administration. Never load the user's PM2 plugin folder.
    ini = DATA / 'data/desktop.ini'
    ini.write_text('[app]\nopen_browser_at_startup = false\nenable_admin_plugins = false\nenable_upload_file = false\n')
    sys.path[:0] = [str(ROOT), str(BLC), str(BLC / 'blcsdk')]
    import config
    config.BASE_PATH = str(DATA)
    config.DATA_PATH = str(DATA / 'data')
    config.CONFIG_PATH_LIST = [str(ini)]
    import main
    import services.chat as chat
    import services.plugin as plugin
    import update
    from diagnostics import Diagnostics
    import follow_events
    import web_follow

    # This build owns its plugin and upgrades as one unit.
    plugin.PLUGINS_PATH = str(ROOT / 'plugins')
    update.check_update = lambda: None
    diagnostics = Diagnostics(DATA / 'runtime-status.json')
    forward = follow_events.install(chat, plugin.broadcast_cmd_data, diagnostics=diagnostics)
    if settings.get('followWebFallback', True):
        web_follow.install(chat, forward, diagnostics)
    room = Room(chat)
    handle = chat.LiveMsgHandler.handle

    def observed(handler, client, command):
        # Wait for a real event or heartbeat, not just the socket opening.
        room.observe(client)
        return handle(handler, client, command)

    chat.LiveMsgHandler.handle = observed
    sys.argv = [str(BLC / 'main.py'), '--host', '127.0.0.1', '--port', str(HOST_PORT)]
    return main, plugin, room, port


async def read_console(stream, port, ready):
    # Keep draining the pipe during the stream, even after the UI starts.
    url = f'http://127.0.0.1:{port}'.encode()
    async for line in stream:
        if line.rstrip().endswith(url):
            ready.set()


async def run():
    sys.stdout = sys.stderr
    main, plugin, room, port = prepare()
    if not main.init():
        report(state='port')
        return 1
    # The upstream auth failure log includes the full identity code.
    for handler in logging.getLogger().handlers:
        handler.addFilter(lambda record: 'auth_code=' not in record.getMessage())
    speech = plugin.Plugin('blivechat-say', plugin.PluginConfig(name='Native Speech', enabled=True))
    speech._set_token(secrets.token_hex(16))
    plugin._plugins['blivechat-say'] = speech
    child = command = output = transport = None
    try:
        env = dict(os.environ, BLC_PORT=str(HOST_PORT), BLC_TOKEN=speech.token,
                   BLIVECHAT_SAY_CONFIG=str(PROFILE), VOICES_EDGE_PYTHON=sys.executable,
                   PYTHONDONTWRITEBYTECODE='1', PYTHONNOUSERSITE='1')
        env['LIVE_SWIFT_INTERPRETER'] = '1' if subprocess.run(
            ['/usr/bin/xcode-select', '-p'], stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL).returncode == 0 else '0'
        child = await asyncio.create_subprocess_exec(
            ROOT / 'node/bin/node', ROOT / 'say/src/index.js', env=env,
            stdin=subprocess.DEVNULL, stdout=asyncio.subprocess.PIPE)
        reader = asyncio.StreamReader()
        transport, _ = await asyncio.get_running_loop().connect_read_pipe(
            lambda: asyncio.StreamReaderProtocol(reader), sys.stdin)
        command = asyncio.create_task(reader.readline())
        ready = asyncio.Event()
        output = asyncio.create_task(read_console(child.stdout, port, ready))
        previous = None
        start = asyncio.get_running_loop().time()
        while not main.shut_down_event.is_set():
            if child.returncode is not None:
                report(state='speech')
                return 1
            if output.done():
                await output
                report(state='speech')
                return 1
            if not ready.is_set() and asyncio.get_running_loop().time() - start > 20:
                report(state='console')
                return 1
            status, number = room.status()
            if not speech.is_connected or not ready.is_set():
                status = 'starting'
            if (status, number) != previous:
                report(state=status, room=number, port=port)
                previous = status, number
            await asyncio.wait([command], timeout=0.35)
            if command.done():
                raw = command.result()
                if not raw:
                    break
                msg = json.loads(raw)
                if msg['kind'] == 'stop':
                    room.disconnect()
                elif status != 'starting':
                    room.connect(msg['kind'], msg['value'])
                command = asyncio.create_task(reader.readline())
    finally:
        if command:
            command.cancel()
        if transport:
            transport.close()
        room.disconnect()
        plugin._plugins.pop('blivechat-say', None)
        if child and child.returncode is None:
            child.terminate()
            try:
                await asyncio.wait_for(child.wait(), timeout=4)
            except asyncio.TimeoutError:
                child.kill()
                await child.wait()
        if output:
            output.cancel()
        await main.shut_down()


if __name__ == '__main__':
    raise SystemExit(asyncio.run(run()))
