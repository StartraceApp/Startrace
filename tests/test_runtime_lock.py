"""Offline runtime lock selection and verification, without fetching packages."""

import importlib.metadata
import subprocess
import sys
from dataclasses import replace
from pathlib import Path

import pytest

from amo import runtime_lock as runtime

ROOT = Path(__file__).resolve().parents[1]
PROJECT = b"""
[project]
name = "example"
version = "1.0"
requires-python = ">=3.12,<3.13"
dependencies = ["server[win]>=2", "debug; sys_platform == 'linux'"]
"""
URL = "https://files.pythonhosted.org/packages/1a/2b/abcd/"
HASH = "b" * 64


def record(file):
    return f'{{url="{URL}{file}", hash="sha256:{HASH}", size=300}}'


WIN = "server-2.0-cp312-cp312-win_amd64.whl"
LOCK = f"""
version = 1
revision = 5
requires-python = "==3.12.*"
[[package]]
name = "example"
version = "1.0"
source = {{ editable = "." }}
dependencies = [{{name="server", extra=["win"]}}]
[package.metadata]
requires-dist = [
    {{name="server", extras=["win"], specifier=">=2"}},
    {{name="debug", marker="sys_platform == 'linux'"}},
]
[[package]]
name = "server"
version = "2.0"
source = {{ registry = "https://pypi.org/simple" }}
wheels = [
    {record("server-2.0-cp312-cp312-win_arm64.whl")},
    {record("server-2.0-py3-none-any.whl")},
    {record(WIN)},
]
[package.optional-dependencies]
win = [
    {{name="helper", marker="sys_platform == 'win32' and python_version == '3.12'"}},
    {{name="debug", marker="platform_machine == 'ARM64'"}},
]
custom = [{{name="not-requested"}}]
[[package]]
name = "helper"
version = "3.0"
source = {{ registry = "https://pypi.org/simple" }}
dependencies = [{{name="server"}}]
wheels = [{record("helper-3.0-cp37-abi3-win_amd64.whl")}]
"""


class Installed(importlib.metadata.Distribution):
    def __init__(self, name, version, *headers):
        self.info = "\n".join([f"Name: {name}", f"Version: {version}", *headers])

    def read_text(self, filename):
        return self.info if filename == "METADATA" else None

    def locate_file(self, path):
        raise AssertionError("dependency validation must only read metadata")


def installed():
    return {
        "Server": Installed(
            "server",
            "2.0",
            "Provides-Extra: win",
            "Requires-Dist: helper>=3; extra == 'win'",
            "Requires-Dist: debug; extra == 'custom'",
        ),
        "helper": Installed("helper", "3.0", "Requires-Dist: server>=2"),
        "unrelated": Installed("unrelated", "1", "Requires-Dist: absent"),
    }


def test_fresh_pip_bootstrap_without_amo_or_site_packages():
    """Execute the installer entry point and intercept pip before it can download."""
    script = """
import importlib.util, platform, runpy, subprocess, sys, sysconfig
from pathlib import Path

assert importlib.util.find_spec('amo') is None
assert importlib.util.find_spec('packaging') is None
before = sys.path[:]
# Populate the stdlib's platform cache before intercepting the pip invocation.
platform.uname()
def capture(args, *, cwd, check):
    assert check and args[:4] == [sys.executable, '-m', 'pip', 'install']
    assert '--require-hashes' in args and '--no-deps' in args
    assert '--only-binary=:all:' in args and args[-2] == '-r'
    print(Path(args[-1]).read_text(encoding='ascii'), end='')

subprocess.run = capture
sysconfig.get_platform = lambda: 'win-amd64'
runpy.run_path(sys.argv[1], run_name='__main__')
assert before == sys.path and 'amo' not in sys.modules
"""
    result = subprocess.run(
        [
            sys.executable,
            "-I",
            "-B",
            "-S",
            "-X",
            "utf8",
            "-c",
            script,
            ROOT / "amo/runtime_lock.py",
        ],
        capture_output=True,
        encoding="utf8",
        timeout=30,
        check=True,
    )
    expected = runtime.windows_wheels(
        (ROOT / "uv.lock").read_bytes(), (ROOT / "pyproject.toml").read_bytes()
    )
    assert result.stdout.splitlines() == [
        f"{w.name}=={w.version} --hash=sha256:{w.sha256}" for w in expected.values()
    ]


def test_real_project_and_fallback(monkeypatch):
    lock = (ROOT / "uv.lock").read_bytes()
    project = (ROOT / "pyproject.toml").read_bytes()
    normal = runtime.windows_wheels(lock, project)
    assert {"uvicorn", "watchfiles", "httptools", "playwright"} <= set(normal)
    assert not {"uvloop", "lightgbm", "onnxruntime", "pytest", "ruff"} & set(normal)
    assert all(
        "win_amd64" in w.filename or w.filename.endswith("-any.whl")
        for w in normal.values()
    )
    initial = sys.path[:]
    find = runtime.importlib.util.find_spec
    monkeypatch.setattr(
        runtime.importlib.util,
        "find_spec",
        lambda name, *a, **kw: None if name == "packaging" else find(name, *a, **kw),
    )
    runtime._tag_order.cache_clear()
    runtime._packaging.cache_clear()
    try:
        assert runtime.windows_wheels(lock, project) == normal
        assert sys.path == initial
    finally:
        runtime._tag_order.cache_clear()
        runtime._packaging.cache_clear()


def test_windows_tags_extras_and_cycles():
    wheels = runtime.windows_wheels(LOCK.encode(), PROJECT)
    assert set(wheels) == {"server", "helper"}
    assert wheels["server"] == runtime.Wheel("server", "2.0", WIN, URL + WIN, HASH, 300)
    runtime.verify_installed(PROJECT, wheels, installed())


@pytest.mark.parametrize(
    ("old", "bad"),
    [
        ("version = 1", "version = 0"),
        ("revision = 5", "revision = -1"),
        ("sys_platform == 'win32'", "sys_platform ~= 'win32'"),
        ("==3.12.*", ""),
        ('version = "1.0"', 'version = "1.1"'),
        ("==3.12.*", ">=3.13"),
        ("editable", "directory"),
        ("https://pypi.org/simple", "https://mirror.invalid/simple"),
        ('specifier=">=2"', 'specifier=">=1"'),
        ('extra=["win"]', 'extra=["other"]'),
        ('name="helper"', 'name="missing"'),
        ("cp37-abi3-win_amd64", "cp37-abi3-win_arm64"),
        ("cp37-abi3-win_amd64", "cp313-cp313-win_amd64"),
        ("https://files.pythonhosted.org/", "http://files.pythonhosted.org/"),
        (
            "https://files.pythonhosted.org/",
            "https://files.pythonhosted.org@evil.invalid/",
        ),
        ("/packages/", "/elsewhere/"),
        (WIN, "../" + WIN),
        (WIN, "%2f" + WIN),
        (WIN, WIN + "?download"),
        (WIN, WIN.replace("server", "helper")),
        (WIN, WIN.replace("2.0", "2.1")),
        ("sha256:", "md5:"),
        (HASH, "0" * 63),
        ("size=300", "size=true"),
        ("size=300", "size=0"),
        ("size=300", "size=200000001"),
        (record(WIN), record(WIN) + "," + record(WIN)),
        ('name = "helper"', 'name = "server"'),
    ],
)
def test_invalid_lock(old, bad):
    assert old in LOCK
    with pytest.raises(ValueError):
        runtime.windows_wheels(LOCK.replace(old, bad).encode(), PROJECT)


@pytest.mark.parametrize(
    "entry",
    [
        Installed("helper", "2.9"),
        Installed("someone", "3.0"),
        Installed("helper", "3.0", "Requires-Python: >=3.13"),
        Installed("helper", "3.0", "Requires-Dist: server>2"),
        Installed("helper", "3.0", "Requires-Dist: absent"),
        Installed("helper", "3.0", "Requires-Dist: server @ https://example.invalid"),
    ],
)
def test_invalid_installed_dependencies(entry):
    wheels = runtime.windows_wheels(LOCK.encode(), PROJECT)
    with pytest.raises(ValueError):
        runtime.verify_installed(PROJECT, wheels, {**installed(), "helper": entry})


def test_missing_or_unreachable_entries():
    wheels = runtime.windows_wheels(LOCK.encode(), PROJECT)
    for dists in [
        {"server": installed()["Server"]},
        {**installed(), "server": installed()["Server"]},
        {**installed(), "Server": Installed("server", "2.0")},
        {**installed(), "Server": Installed("server", "2.0", "Provides-Extra: win")},
    ]:
        with pytest.raises(ValueError):
            runtime.verify_installed(PROJECT, wheels, dists)
    with pytest.raises(ValueError):
        runtime.verify_installed(
            PROJECT,
            {**wheels, "other": replace(wheels["helper"], name="other")},
            installed(),
        )
