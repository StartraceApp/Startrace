"""Exercise the same archive, queue and rollback paths without network or a real service."""

import os
import zipfile
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from test_github_update import NEXT, archive, release, seal

from amo import __version__, cli
from amo import github_update as gh
from amo import runtime_update as rt
from amo import update_package as up
from amo.api import create_app
from amo.offline_patch import MAX_PATCH, open_patch
from amo.storage import Store
from scripts.package_patch import build


def locked(version, pins):
    data = release(version)
    names = ",".join(f'"{p}"' for p in pins)
    deps = ",".join('{name="' + p + '"}' for p in pins)
    data["pyproject.toml"] = (
        f'[project]\nname="test"\nversion="{version}"\nrequires-python=">=3.12,<3.13"\ndependencies=[{names}]\n'.encode()
    )
    lock = f'''version = 1
requires-python = "==3.12.*"
[[package]]
name="test"
version="{version}"
source={{editable="."}}
dependencies=[{deps}]
[package.metadata]
requires-dist=[{deps}]
'''
    for name, v in pins.items():
        wheel = filename(name, v)
        body = wheel.encode()
        lock += f'''[[package]]
name="{name}"
version="{v}"
source={{registry="https://pypi.org/simple"}}
wheels=[{{url="https://files.pythonhosted.org/packages/aa/{wheel}",hash="sha256:{up.digest(body)}",size={len(body)}}}]
'''
    data["uv.lock"] = lock.encode()
    return seal(data, version)


def filename(name, version):
    return f"{name}-{version}-py3-none-any.whl"


def put(root, files):
    for name, blob in files.items():
        path = root / name
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_bytes(blob)


def make_patch(tmp_path):
    old = locked(__version__, {"keep": "1", "change": "1", "retire": "1"})
    new = locked(NEXT, {"keep": "1", "change": "2", "added": "1"})
    a = tmp_path / f"Startrace-Windows-v{__version__}.zip"
    b = tmp_path / f"Startrace-Windows-v{NEXT}.zip"
    a.write_bytes(archive(old))
    b.write_bytes(archive(new))
    for name, v in (("change", "2"), ("added", "1")):
        wheel = filename(name, v)
        (tmp_path / wheel).write_bytes(wheel.encode())
    patch = build(
        a,
        up.digest(a.read_bytes()),
        b,
        up.digest(b.read_bytes()),
        tmp_path / "out",
        tmp_path,
    )
    root = tmp_path / "app"
    put(root, old)
    return root, new, b, patch


def test_patch_contains_only_changed_wheels(tmp_path):
    root, new, standard, patch = make_patch(tmp_path)
    with open_patch(patch, up.digest(patch.read_bytes()), root, __version__) as (
        target,
        files,
        delta,
        package,
    ):
        assert target == NEXT and files == new
        assert set(delta.needed) == {"change", "added"} and delta.retired == {
            "retire",
            "change",
        }
        assert set(package.namelist()) == {
            standard.name,
            "wheels/" + filename("change", "2"),
            "wheels/" + filename("added", "1"),
        }
    with (
        pytest.raises(ValueError, match="missing wheel"),
        open_patch(standard, up.digest(standard.read_bytes()), root, __version__),
    ):
        pass
    with pytest.raises(up.ManualUpdate):
        up.replace_release(
            root, __version__, NEXT, new, lambda _: pytest.fail("premature start")
        )


@pytest.mark.parametrize(
    "mode", ["missing", "altered", "additional", "unsafe", "wrong hash"]
)
def test_corrupt_patch_rejected_before_writes(tmp_path, mode):
    root, _, _, patch = make_patch(tmp_path)
    with zipfile.ZipFile(patch) as z:
        entries = {n: z.read(n) for n in z.namelist()}
    key = "wheels/" + filename("added", "1")
    if mode == "missing":
        entries.pop(key)
    if mode == "altered":
        entries[key] = b"x" * len(entries[key])
    if mode == "additional":
        entries["wheels/" + filename("keep", "1")] = b"unneeded"
    if mode == "unsafe":
        entries["../other.exe"] = b"unsafe"
    with zipfile.ZipFile(patch, "w") as z:
        for name, body in entries.items():
            z.writestr(name, body)
    expected = "f" * 64 if mode == "wrong hash" else up.digest(patch.read_bytes())
    with pytest.raises(ValueError), open_patch(patch, expected, root, __version__):
        pass
    assert up.baseline(root, __version__) and not (root / ".startrace-backups").exists()


def test_offline_api_validates_and_hands_off(tmp_path, monkeypatch):
    root = tmp_path / "app"
    profile = tmp_path / "profile"
    monkeypatch.setenv("AMO_HOME", str(profile))
    monkeypatch.setenv("CODEX_HOME", str(tmp_path / "codex"))
    monkeypatch.setattr(gh, "ROOT", root)
    put(root, release(__version__))
    monkeypatch.setattr(
        gh, "_request", lambda *a, **kw: pytest.fail("offline used the network")
    )
    monkeypatch.setattr(cli, "managed", lambda: SimpleNamespace(pid=os.getpid()))
    calls = []
    store = Store()
    payload = archive(release())
    addr = "http://127.0.0.1:18765"
    url = "/api/updates/offline?sha256="
    headers = {"origin": addr, "content-type": "application/octet-stream"}
    with TestClient(create_app(store, 18765), base_url=addr) as client:

        def send(sha=None, body=payload):
            return client.post(
                url + (sha or up.digest(body)), headers=headers, content=body
            )

        assert send().status_code == 401
        token = client.post("/api/pair", json={"code": store.pairing()}).json()["token"]
        headers["authorization"] = "Bearer " + token
        assert send("short").status_code == 400
        assert send("f" * 64).status_code == 422
        assert send(body=b"broken").status_code == 422
        headers["content-length"] = str(MAX_PATCH + 1)
        assert send().status_code == 413
        headers.pop("content-length")
        assert not list(profile.glob("patch-*"))
        monkeypatch.setattr(
            gh.subprocess, "Popen", lambda *a, **kw: calls.append("worker")
        )
        monkeypatch.setattr(cli, "stop", lambda: calls.append("stop"))
        monkeypatch.setattr(gh, "_boot", lambda version: calls.append(version))
        assert send().json()["state"] == "installing"
        assert send().status_code == 409
        gh.apply(NEXT, os.getpid())
        assert calls == ["worker", "stop", NEXT]
        assert not list(profile.glob("patch-*"))
        assert up.baseline(root, NEXT)


def test_failed_boot_restores_runtime_and_app(tmp_path):
    root, new, _, _ = make_patch(tmp_path)
    _, delta = up.plan(root, __version__, NEXT, new, prepare=True)
    env = root / ".venv"
    stage = tmp_path / "staged"
    a, b, c = [rt.SITE / name for name in ("a", "b", "c")]
    put(env, {a: b"v1", b: b"old"})
    put(stage, {a: b"v2", c: b"new"})
    rt_plan = rt.Prepared(delta, env, stage, {a, b}, {a, c})

    def fail(_):
        assert (
            (env / a).read_bytes() == b"v2"
            and (env / c).is_file()
            and not (env / b).exists()
        )
        raise RuntimeError("failed boot")

    with pytest.raises(RuntimeError, match="failed boot"):
        up.replace_release(root, __version__, NEXT, new, fail, runtime=rt_plan)
    assert up.baseline(root, __version__)
    assert (env / a).read_bytes() == b"v1" and (env / b).read_bytes() == b"old"
    assert not (env / c).exists()
