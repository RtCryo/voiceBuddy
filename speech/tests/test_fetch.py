import hashlib
import io
import tarfile
import tempfile
import unittest
from pathlib import Path

import fetch


class FetchTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.target = self.folder / "target"
        self.target.mkdir()

    def test_files_are_checked(self):
        (self.folder / "voice").write_bytes(b"voice")
        source = self.folder.as_uri() + "/"
        fetch.fetch_files(self.target, source, "", {"voice": hashlib.sha256(b"voice").hexdigest()})
        self.assertEqual((self.target / "voice").read_bytes(), b"voice")
        with self.assertRaises(fetch.WrongChecksum):
            fetch.fetch_files(self.target, source, "", {"voice": hashlib.sha256(b"other").hexdigest()})

    def test_nothing_is_unpacked_from_an_archive_with_a_wrong_checksum(self):
        archive = self.folder / "model.tar.bz2"
        with tarfile.open(archive, "w:bz2") as contents:
            for name in ("tokens.txt", "other"):
                entry = tarfile.TarInfo(f"model/{name}")
                entry.size = 5
                contents.addfile(entry, io.BytesIO(b"hello"))
        sha256 = hashlib.sha256(archive.read_bytes()).hexdigest()
        with self.assertRaises(fetch.WrongChecksum):
            fetch.fetch_archive(self.target, archive.as_uri(), "0" * 64, "model", ["tokens.txt"])
        self.assertEqual(list(self.target.iterdir()), [])
        fetch.fetch_archive(self.target, archive.as_uri(), sha256, "model", ["tokens.txt"])
        self.assertEqual([path.name for path in self.target.iterdir()], ["tokens.txt"])


if __name__ == "__main__":
    unittest.main()
