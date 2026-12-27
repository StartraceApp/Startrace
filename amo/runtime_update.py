"""Stage only changed, locked Windows wheels. The running interpreter stays in place."""

import hashlib
import os
import re
import subprocess
import sys
import sysconfig
import tempfile
from contextlib import contextmanager
from dataclasses import dataclass
from importlib import metadata
from pathlib import Path

import httpx

from .runtime_lock import Wheel, verify_installed, windows_wheels
from .update_package import ManualUpdate

SITE = Path("Lib/site-packages")
PROTECTED = {"amo", "ai-model-observatory", "pip", "setuptools", "uv", "wheel"}


@dataclass(frozen=True)
class Delta:
    before: dict[str, Wheel]
    after: dict[str, Wheel]

    @property
    def needed(self):
        return {
            k: w
            for k, w in self.after.items()
            if k not in self.before or w.sha256 != self.before[k].sha256
        }

    @property
    def retired(self):
        return self.before.keys() - self.after.keys() | (
            self.before.keys() & self.needed.keys()
        )


def dependency_change(root, files, before, after):
    # Only application dependencies can change. Interpreter, entry points, build
    # backend, editable install semantics and database migrations are separate.
    for spec, _ in (before, after):
        spec["project"].pop("dependencies", None)
    if before[0] != after[0] or any(
        before[1].get(k) != after[1].get(k) for k in ("version", "requires-python")
    ):
        raise ManualUpdate("incompatible project or Python")
    try:
        delta = Delta(
            windows_wheels(
                (root / "uv.lock").read_bytes(), (root / "pyproject.toml").read_bytes()
            ),
            windows_wheels(files["uv.lock"], files["pyproject.toml"]),
        )
    except (ImportError, TypeError, KeyError, ValueError) as exc:
        raise ManualUpdate("unsupported lock") from exc
    if PROTECTED.intersection(delta.before.keys() | delta.after.keys()):
        raise ManualUpdate("installer changes")
    return delta


def _write_wheel(path, wheel, chunks):
    checksum = hashlib.sha256()
    size = 0
    with path.open("xb") as f:
        for chunk in chunks:
            size += len(chunk)
            if size > wheel.size:
                raise ValueError("oversized wheel")
            checksum.update(chunk)
            f.write(chunk)
    if size != wheel.size or checksum.hexdigest() != wheel.sha256:
        raise ValueError("wrong wheel digest")


def fetch(path, wheel):
    # Only a URL from the validated target lock. No credentials, indexes, or redirects.
    with (
        httpx.Client(trust_env=False, follow_redirects=False, timeout=45) as client,
        client.stream("GET", wheel.url, headers={"Accept-Encoding": "identity"}) as r,
    ):
        r.raise_for_status()
        _write_wheel(path, wheel, r.iter_bytes())


def _install(prefix, wheels):
    # uv-created environments have no pip command. Run the interpreter's own
    # bundled pip directly, without installing it or reading user configuration.
    from ensurepip import __file__ as ensurepip_path

    bundled = list((Path(ensurepip_path).parent / "_bundled").glob("pip-*.whl"))
    if len(bundled) != 1:
        raise ManualUpdate("bundled installer missing")
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.upper().startswith(("PIP_", "PYTHON"))
    }
    env["PIP_CONFIG_FILE"] = os.devnull
    subprocess.run(
        [
            sys.executable,
            "-I",
            "-B",
            "-X",
            "utf8",
            "-c",
            "import sys,runpy;sys.path.insert(0,sys.argv.pop(1));runpy.run_module('pip',run_name='__main__')",
            bundled[0],
            "--isolated",
            "--disable-pip-version-check",
            "--no-input",
            "--no-cache-dir",
            "install",
            "--no-index",
            "--no-deps",
            "--no-compile",
            "--ignore-installed",
            "--only-binary=:all:",
            "--prefix",
            prefix,
            *wheels,
        ],
        check=True,
        timeout=600,
        env=env,
        cwd=prefix,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


def _distributions(prefix):
    packages = {}
    for dist in metadata.distributions(path=[str(prefix / SITE)]):
        name = re.sub(r"[-_.]+", "-", dist.name).lower()
        if name in packages:
            raise ManualUpdate("ambiguous installed package")
        packages[name] = dist
    return packages


def _unit(prefix, path):
    # RECORD entries can point out of site-packages to launchers and headers.
    # Move complete module directories, never shared directories such as Scripts.
    try:
        rel = path.relative_to(prefix)
    except ValueError as exc:
        raise ManualUpdate("external file") from exc
    parts = rel.parts
    if rel.is_relative_to(SITE) and len(parts) > 2 and not parts[2].startswith("."):
        return SITE / parts[2]
    if (
        len(parts) == 2
        and parts[0].lower() == "scripts"
        and path.stem.lower()
        not in {"python", "pythonw", "amo", "activate", "deactivate", "pip", "uv"}
    ):
        return rel
    if len(parts) > 2 and parts[0].lower() == "include":
        return rel
    raise ManualUpdate("unsupported install path")


def _safe(prefix, rel):
    dest = prefix / rel
    if dest.resolve() != dest or dest.is_symlink() or dest.is_junction():
        raise ManualUpdate("linked dependency")
    return dest


def _owned(prefix, packages, names):
    units = set()
    for name in names:
        dist = packages[name]
        if not dist.files:
            raise ManualUpdate("missing RECORD")
        for record in dist.files:
            path = Path(os.path.abspath(dist.locate_file(record)))
            if "__pycache__" in path.parts or not path.is_file():
                continue
            unit = _unit(prefix, path)
            _safe(prefix, unit)
            units.add(unit)
    return units


@dataclass
class Prepared:
    delta: Delta
    venv: Path
    stage: Path
    old: set[Path]
    new: set[Path]

    @contextmanager
    def activate(self, backup):
        moved = []
        try:
            for rel in sorted(self.old | self.new):
                path = _safe(self.venv, rel)
                saved = backup / ".venv" / rel
                if rel in self.old:
                    saved.parent.mkdir(parents=True, exist_ok=True)
                    os.replace(path, saved)
                elif path.exists():
                    raise ManualUpdate("late dependency conflict")
                moved.append((path, saved, rel))
                if rel in self.new:
                    path.parent.mkdir(parents=True, exist_ok=True)
                    os.replace(self.stage / rel, path)
            yield
        except BaseException:
            for path, saved, rel in reversed(moved):
                if rel in self.new and path.exists():
                    os.replace(path, self.stage / rel)
                if saved.exists():
                    os.replace(saved, path)
            raise


@contextmanager
def prepare(root, delta, files, offline=None):
    if delta is None:
        yield None
        return
    venv = root / ".venv"
    if (
        os.name != "nt"
        or sysconfig.get_platform() != "win-amd64"
        or sys.version_info[:2] != (3, 12)
        or Path(sys.executable).resolve().parent != venv / "Scripts"
        or venv.resolve() != venv
        or not (venv / "pyvenv.cfg").is_file()
    ):
        raise ManualUpdate("other environment")
    live = _distributions(venv)
    if any(
        k not in live or live[k].version != w.version for k, w in delta.before.items()
    ):
        raise ManualUpdate("local dependency changes")
    if (delta.needed.keys() - delta.before.keys()) & live.keys():
        raise ManualUpdate("locally installed package")
    with tempfile.TemporaryDirectory(dir=root, prefix=".startrace-deps-") as folder:
        work = Path(folder)
        stage = work / "env"
        stage.mkdir()
        wheels = []
        for wheel in delta.needed.values():
            path = work / wheel.filename
            if offline is not None:
                with offline.open("wheels/" + wheel.filename) as src:
                    _write_wheel(path, wheel, iter(lambda: src.read(1024 * 1024), b""))
            else:
                fetch(path, wheel)
            wheels.append(path)
        if wheels:
            _install(stage, wheels)
        fresh = _distributions(stage)
        if fresh.keys() != delta.needed.keys():
            raise ValueError("incomplete wheel installation")
        old = _owned(venv, live, delta.retired)
        new = _owned(stage, fresh, fresh.keys())
        if any(_safe(venv, rel).exists() for rel in new - old):
            raise ManualUpdate("unmanaged destination")
        # Shared namespaces cannot be replaced safely as a single directory.
        retained = {k: v for k, v in live.items() if k not in delta.retired}
        for name, dist in retained.items():
            if name == "ai-model-observatory":
                continue
            for record in dist.files or ():
                path = Path(os.path.abspath(dist.locate_file(record)))
                if (
                    path.is_relative_to(venv / SITE)
                    and len(path.relative_to(venv).parts) > 2
                    and SITE / path.relative_to(venv).parts[2] in old
                ):
                    raise ManualUpdate("shared package directory")
        verify_installed(files["pyproject.toml"], delta.after, retained | fresh)
        yield Prepared(delta, venv, stage, old, new)
