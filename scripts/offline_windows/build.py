"""Build the separate offline ZIP from a standard release and audited vendor inputs.

The inputs directory contains the approved offline/{sources.json,requirements.txt,
wheels/,THIRD-PARTY-NOTICES-*.txt}. Supply the original Python tarball separately.
This tool does not download, install, launch processes, or change the normal ZIP.
"""

import argparse
import hashlib
import json
import re
import tarfile
import zipfile
from pathlib import Path

from amo import update_package
from amo.runtime_lock import windows_wheels

HERE = Path(__file__).resolve().parent
PYTHON = "51ce1061f62891598a63d3adefd55d4e6381ac82f2d2dbc7fe352511789831da"
SETUPTOOLS = "ca140b45d5325a9478f880e351484f62fef15f336462e449ca0c03c873d589c2"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(obj):
    return (
        json.dumps(obj, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    ).encode()


def check(ok, message):
    if not ok:
        raise ValueError(message)


def crlf(file):
    return (HERE / file).read_bytes().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")


def add_wheels(write, inputs, sources, app):
    approved = windows_wheels(app["uv.lock"], app["pyproject.toml"])
    order = [item["purpose"] for item in sources]
    check(
        order == ["runtime"] * len(approved) + ["build"],
        "review the Windows dependency set",
    )
    pins = []
    for role in ("runtime", "build"):
        notice = f"THIRD-PARTY-NOTICES-{role}.txt"
        write("offline/" + notice, (inputs / notice).read_bytes())
        for item in sources:
            if item["purpose"] != role:
                continue
            name, version, wheel = item["name"], item["version"], item["filename"]
            check(re.fullmatch(r"[\w.+-]+\.whl", wheel), "wheel name")
            data = (inputs / "wheels" / wheel).read_bytes()
            sha = digest(data)
            check(sha == item["sha256"] and len(data) == item["size"], wheel)
            if role == "runtime":
                pin = approved.pop(name)
                check(
                    (version, wheel, len(data), sha)
                    == (pin.version, pin.filename, pin.size, pin.sha256),
                    wheel,
                )
            else:
                check(name == "setuptools" and sha == SETUPTOOLS, wheel)
            pins.append(f"{name}=={version} --hash=sha256:{sha}\n")
            write("offline/wheels/" + wheel, data, stored=True)
    requirements = "".join(pins).encode()
    check(requirements == (inputs / "requirements.txt").read_bytes(), "requirements")
    write("offline/requirements.txt", requirements)


def build(standard, sha256, runtime, inputs, output):
    match = re.fullmatch(r"Startrace-Windows-v(\d+\.\d+\.\d+)\.zip", standard.name)
    check(match, "standard Windows release required")
    version = match[1]
    app = update_package.unpack(standard.read_bytes(), version, sha256)
    sources = json.loads((inputs / "sources.json").read_bytes())
    check(
        digest(runtime.read_bytes()) == PYTHON == sources["python"]["sha256"], "runtime"
    )
    sources["app"] = {"version": version, "sha256": sha256}
    target = output / f"Startrace-Offline-Windows-x64-v{version}.zip"
    output.mkdir(parents=True, exist_ok=True)
    files = {}
    seen = set()
    with zipfile.ZipFile(target, "x", allowZip64=False) as archive:

        def write(name, data, stored=False):
            check(name.lower() not in seen, name)
            check(not re.search(r'[\\:*?"<>|]', name), name)
            check(all(part not in ("", ".", "..") for part in name.split("/")), name)
            seen.add(name.lower())
            item = zipfile.ZipInfo("Startrace/" + name, (2026, 12, 27, 0, 0, 0))
            item.create_system = 0
            item.external_attr = 32
            kind = zipfile.ZIP_STORED if stored else zipfile.ZIP_DEFLATED
            archive.writestr(item, data, kind, compresslevel=5)
            files[name] = digest(data)

        write("Start.cmd", crlf("Start.cmd"))
        write("README.txt", b"\xef\xbb\xbf" + crlf("README.txt"))
        write(
            "offline/install.py",
            (HERE / "install.py").read_bytes().replace(b"\r\n", b"\n"),
        )
        for name, data in sorted(app.items()):
            write("app/" + name, data)
        with tarfile.open(runtime, "r:gz") as bundle:
            for member in bundle:
                if (
                    member.isdir()
                    or member.name.endswith(".pyc")
                    or "/__pycache__/" in member.name
                ):
                    continue
                check(
                    member.isfile() and member.name.startswith("python/"), member.name
                )
                write("offline/" + member.name, bundle.extractfile(member).read())
        add_wheels(write, inputs, sources["wheels"], app)
        write("offline/sources.json", encode(sources))
        write("offline/files.json", encode(files))
    with zipfile.ZipFile(target) as archive:
        check(archive.testzip() is None, "bad ZIP")
    with target.open("rb") as stream:
        actual = hashlib.file_digest(stream, "sha256").hexdigest()
    target.with_suffix(".zip.sha256").write_bytes(f"{actual}  {target.name}\n".encode())
    print(target.name, actual)


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    for arg in ("standard", "runtime", "inputs", "output"):
        cli.add_argument("--" + arg, type=Path, required=True)
    cli.add_argument("--sha256", required=True)
    build(**vars(cli.parse_args()))
