"""Build an offline upgrade from two independently verified Windows releases."""

import argparse
import re
import tempfile
import zipfile
from pathlib import Path

from amo import runtime_update
from amo.offline_patch import MAX_PATCH, PREFIX, checksum, open_patch
from amo.update_package import MAX_ZIP, VERSION, plan, unpack


def read_release(path, sha):
    match = re.fullmatch(PREFIX + "(" + VERSION + r")\.zip", path.name)
    if not match or path.stat().st_size > MAX_ZIP:
        raise ValueError("expected a standard Windows release")
    return match[1], unpack(path.read_bytes(), match[1], sha.lower())


def build(previous, previous_sha256, target, target_sha256, output, wheels=None):
    current, before = read_release(previous, previous_sha256)
    version, after = read_release(target, target_sha256)
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as temp:
        root = Path(temp) / "app"
        for name, data in before.items():
            path = root / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        _, delta = plan(root, current, version, after, prepare=True)
        needed = delta.needed if delta else {}
        if not needed:
            print("No changed wheels. Import the verified standard ZIP directly.")
            return target
        if target.stat().st_size + sum(w.size for w in needed.values()) > MAX_PATCH:
            raise ValueError("use a full offline installer for this release")
        patch = Path(temp) / f"Startrace-Patch-Windows-x64-v{current}-to-v{version}.zip"
        with zipfile.ZipFile(patch, "x") as archive:
            archive.writestr(zipfile.ZipInfo(target.name), target.read_bytes())
            for w in needed.values():
                if wheels is None:
                    path = Path(temp) / w.filename
                    runtime_update.fetch(path, w)
                else:
                    path = wheels / w.filename
                if path.stat().st_size != w.size or checksum(path) != w.sha256:
                    raise ValueError("wheel mismatch")
                archive.writestr(
                    zipfile.ZipInfo("wheels/" + w.filename), path.read_bytes()
                )
        sha = checksum(patch)
        with open_patch(patch, sha, root, current):
            pass
        dest = output / patch.name
        sums = dest.with_suffix(".zip.sha256")
        if dest.exists() or sums.exists():
            raise FileExistsError(dest)
        patch.rename(dest)
        with sums.open("xb") as stream:
            stream.write(f"{sha}  {dest.name}\n".encode())
        print(dest.name, sha, len(needed), "wheels")
        return dest


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for name in ("previous", "target"):
        cli.add_argument("--" + name, type=Path, required=True)
        cli.add_argument("--" + name + "-sha256", required=True)
    cli.add_argument("--output", type=Path, required=True)
    cli.add_argument(
        "--wheels",
        type=Path,
        help="Use only these local wheels, without internet access.",
    )
    build(**vars(cli.parse_args()))
