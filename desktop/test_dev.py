from contextlib import closing, ExitStack
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import patch

import dev


class ProfileTests(unittest.TestCase):
    def test_snapshot_copies_committed_wal_rows_and_keeps_sources_independent(self):
        with ExitStack() as stack:
            root = Path(stack.enter_context(tempfile.TemporaryDirectory()))
            source = root / 'test #1.json'
            source.write_text('{"ui":{"port":3210,"openBrowser":true,"enabled":false},"maxLength":88}')
            profile = root / 'profile'
            profile.mkdir()
            databases = {}
            for suffix in ('.sqlite3', '.history.sqlite3'):
                db = stack.enter_context(closing(sqlite3.connect(source.with_suffix(suffix))))
                db.execute('PRAGMA journal_mode=WAL')
                db.execute('CREATE TABLE items (n INTEGER)')
                db.execute('INSERT INTO items VALUES (1)')
                db.commit()
                db.execute('INSERT INTO items VALUES (2)')
                databases[suffix] = db
            dev.clone_profile(source, profile)
            config = json.loads((profile / 'speech.json').read_text())
            self.assertEqual(config['ui'], dict(port=3218, enabled=True, openBrowser=False))
            self.assertEqual(config['maxLength'], 88)
            self.assertEqual(json.loads(source.read_text())['ui']['port'], 3210)
            for suffix, db in databases.items():
                with closing(sqlite3.connect(profile / ('speech' + suffix))) as copy:
                    self.assertEqual(copy.execute('SELECT n FROM items').fetchall(), [(1,)])
                    copy.execute('DELETE FROM items')
                    copy.commit()
                db.rollback()
                self.assertEqual(db.execute('SELECT n FROM items').fetchall(), [(1,)])

    def test_new_profile_and_missing_configuration(self):
        with tempfile.TemporaryDirectory() as directory, patch.dict(os.environ, {'XDG_CONFIG_HOME':directory,
                                                                               'BLIVECHAT_SAY_CONFIG':''}):
            source = dev.source_config()
            self.assertEqual(source, Path(directory).resolve() / 'blivechat-say/config.json')
            with self.assertRaises(SystemExit):
                dev.clone_profile(source, Path(directory))
            source.parent.mkdir()
            source.write_text('{}')
            dev.clone_profile(source, Path(directory))
            self.assertFalse(source.with_suffix('.sqlite3').exists())
            self.assertFalse((Path(directory) / 'speech.sqlite3').exists())

    def test_attach_skips_local_backend_and_profiles(self):
        with tempfile.TemporaryDirectory() as directory, patch.object(dev, 'DEV', Path(directory)), \
                patch.object(dev, 'source_config', side_effect=AssertionError), \
                patch('dev.subprocess.check_output', return_value='v1'), patch('dev.subprocess.Popen') as popen:
            popen.return_value.__enter__.return_value.wait.return_value = 0
            with self.assertRaises(SystemExit) as result:
                dev.launch('attach', lambda _: self.fail('prepared a second host'))
            self.assertEqual(result.exception.code, 0)
            self.assertEqual(popen.call_args.kwargs['env']['BLIVECHAT_SAY_DEV_MODE'], 'attach')


if __name__ == '__main__':
    unittest.main()
