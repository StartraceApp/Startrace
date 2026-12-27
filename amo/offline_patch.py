"""Offline transport for a standard release and exactly its changed wheels."""

import hashlib
import json
import re
import zipfile
from contextlib import contextmanager
from pathlib import Path

from .update_package import MANIFEST, MAX_ZIP, VERSION, digest, plan, unpack

MAX_PATCH = 256_000_000
PREFIX = "Startrace-Windows-v"


def checksum(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def _application(archive):
    members = archive.infolist()
    if not 1 <= len(members) <= 1501 or any(
        m.filename != m.orig_filename for m in members
    ):
        raise ValueError("unsafe archive")
    if MANIFEST in archive.namelist():
        info = archive.getinfo(MANIFEST)
        if info.file_size > 500_000 or Path(archive.filename).stat().st_size > MAX_ZIP:
            raise ValueError("large manifest")
        version = json.loads(archive.read(info))["version"]
        if not isinstance(version, str) or not re.fullmatch(VERSION, version):
            raise ValueError("invalid version")
        return version, Path(archive.filename).read_bytes(), None
    targets = [
        m for m in members if re.fullmatch(PREFIX + VERSION + r"\.zip", m.filename)
    ]
    if (
        len(targets) != 1
        or targets[0].file_size > MAX_ZIP
        or len(members) > 256
        or len(set(archive.namelist())) != len(members)
        or any(
            m.compress_type != zipfile.ZIP_STORED or m.flag_bits & 1 or m.is_dir()
            for m in members
        )
    ):
        raise ValueError("invalid patch")
    info = targets[0]
    version = info.filename.removeprefix(PREFIX).removesuffix(".zip")
    return version, archive.read(info), info.filename


@contextmanager
def open_patch(path, expected, root, current):
    if (
        path.is_symlink()
        or not path.is_file()
        or path.stat().st_nlink != 1
        or not 0 < path.stat().st_size <= MAX_PATCH
        or checksum(path) != expected
    ):
        raise ValueError("wrong patch")
    with zipfile.ZipFile(path) as archive:
        version, payload, target = _application(archive)
        files = unpack(
            payload, version, expected if target is None else digest(payload)
        )
        _, delta = plan(root, current, version, files, prepare=True)
        need = (
            {}
            if delta is None
            else {"wheels/" + w.filename: w for w in delta.needed.values()}
        )
        if target is None:
            if need:
                raise ValueError("missing wheel payload")
        elif set(archive.namelist()) != {target, *need}:
            raise ValueError("incorrect delta")
        for name, wheel in need.items():
            if archive.getinfo(name).file_size != wheel.size:
                raise ValueError("wrong wheel size")
            with archive.open(name) as source:
                if hashlib.file_digest(source, "sha256").hexdigest() != wheel.sha256:
                    raise ValueError("wrong wheel digest")
        yield version, files, delta, archive
