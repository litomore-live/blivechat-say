"""Offline integration test using the host and dependencies in the built app."""
import asyncio
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, Mock, patch


class HostTest(unittest.IsolatedAsyncioTestCase):
    async def test_room_lifecycle(self):
        resources = Path(__file__).resolve().parent / 'dist/LitoMore Live.app/Contents/Resources'
        self.assertTrue((resources / 'host.py').is_file(), 'Build the desktop preview first')
        with TemporaryDirectory() as data, patch.object(sys, 'argv', []), patch.object(sys, 'path', [str(resources), *sys.path]):
            old = Path.cwd()
            try:
                os.chdir(data)
                import host
                _, plugin, room, port = host.prepare()
                self.assertEqual(port, 3218)
                chat = room.chat
                chat.init()
                try:
                    client = Mock(room_id=123, stop_and_close=AsyncMock())
                    client._websocket = SimpleNamespace(closed=False)
                    with patch.object(chat.LiveClientManager, '_create_live_client', return_value=client), \
                            patch.object(plugin, 'broadcast_cmd_data'):
                        room.connect('room', '123')
                        client.room_key = room.key
                        self.assertEqual(room.status(), ('connecting', ''))
                        handler = client.set_handler.call_args.args[0]
                        heartbeat = {'cmd': '_HEARTBEAT', 'data': {'popularity': 1}}
                        handler.handle(client, heartbeat)
                        self.assertEqual(room.status(), ('live', '123'))
                        client._websocket.closed = True
                        self.assertEqual(room.status(), ('connecting', ''))
                        client._websocket = SimpleNamespace(closed=False)
                        self.assertEqual(room.status(), ('connecting', ''))
                        handler.handle(client, heartbeat)
                        self.assertEqual(room.status(), ('live', '123'))
                        viewer = host.Room(chat)
                        viewer.connect('room', '123')
                        room.disconnect()
                        self.assertEqual(room.status(), ('idle', ''))
                        self.assertEqual(list(chat.iter_live_clients()), [client])
                        viewer.disconnect()
                        self.assertEqual(list(chat.iter_live_clients()), [])
                        room.connect('auth', 'test-code')
                        client.room_key = room.key
                        room.send_body_no_raise(b'{"cmd":8,"data":{"type":1}}')
                        chat.client_room_manager.del_room(room.key)
                        self.assertEqual(room.status(), ('auth', ''))
                        room.disconnect()
                        self.assertEqual(room.status(), ('idle', ''))
                finally:
                    await chat.shut_down()
            finally:
                os.chdir(old)

    async def test_startup_pipe(self):
        resources = Path(__file__).resolve().parent / 'dist/LitoMore Live.app/Contents/Resources'
        with patch.object(sys, 'path', [str(resources), *sys.path]):
            import host
            stream = asyncio.StreamReader()
            ready = asyncio.Event()
            stream.feed_data(b'http://127.0.0.1:3218\n' + b'activity\n' * 20000)
            stream.feed_eof()
            await host.read_console(stream, 3218, ready)
            self.assertTrue(ready.is_set())
            self.assertTrue(stream.at_eof())


if __name__ == '__main__':
    unittest.main()
