"""Downloads the pinned models of models.json and checks them: python fetch.py <target>"""

import hashlib
import json
import sys
import tarfile
import tempfile
import urllib.request
from pathlib import Path
from typing import BinaryIO

BLOCK = 1024 * 1024


class WrongChecksum(Exception):
    pass


def download(url: str, sha256: str, output: BinaryIO) -> None:
    digest = hashlib.sha256()
    with urllib.request.urlopen(url, timeout=60) as response:
        while block := response.read(BLOCK):
            digest.update(block)
            output.write(block)
    if digest.hexdigest() != sha256:
        raise WrongChecksum(f"{url}: expected {sha256}, got {digest.hexdigest()}")


def fetch_archive(target: Path, archive: str, sha256: str, folder: str, files: list[str]) -> None:
    with tempfile.TemporaryFile() as packed:
        download(archive, sha256, packed)
        packed.seek(0)
        with tarfile.open(fileobj=packed) as contents:
            for name in files:
                with contents.extractfile(f"{folder}/{name}") as source, (target / name).open("wb") as output:
                    while block := source.read(BLOCK):
                        output.write(block)


def fetch_files(target: Path, source: str, folder: str, files: dict[str, str]) -> None:
    for name, sha256 in files.items():
        path = target / name
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("wb") as output:
            download(f"{source}{folder}{name}", sha256, output)


def main(target: Path) -> None:
    models = json.loads(Path(__file__).with_name("models.json").read_text("utf-8"))
    for name, fetch in (("parakeet", fetch_archive), ("pokka", fetch_files)):
        (target / name).mkdir(parents=True, exist_ok=True)
        fetch(target / name, **models[name])
        print(f"{name} is complete", flush=True)


if __name__ == "__main__":
    main(Path(sys.argv[1]))
