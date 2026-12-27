"""Resolve the locked Windows CPython 3.12 runtime without invoking an installer."""

import importlib
import importlib.util
import re
import subprocess
import sys
import tomllib
from dataclasses import dataclass
from functools import cache
from importlib.metadata import Distribution
from pathlib import Path
from types import ModuleType, SimpleNamespace


@dataclass(frozen=True)
class Wheel:
    name: str
    version: str
    filename: str
    url: str
    sha256: str
    size: int


_PYTHON = "3.12." + str(
    sys.version_info.micro if sys.version_info[:2] == (3, 12) else 0
)
_TARGET = {
    "os_name": "nt",
    "sys_platform": "win32",
    "platform_system": "Windows",
    "platform_machine": "AMD64",
    "platform_python_implementation": "CPython",
    "implementation_name": "cpython",
    "implementation_version": _PYTHON,
    "python_version": "3.12",
    "python_full_version": _PYTHON,
}
_REGISTRY = {"registry": "https://pypi.org/simple"}
_URL = re.compile(
    r"https://files\.pythonhosted\.org/packages/(?:[A-Za-z0-9_-]+/)*"
    r"([A-Za-z0-9][A-Za-z0-9_.+-]{0,245}\.whl)"
)


def _check(ok, message):
    if not ok:
        raise ValueError(message)


@cache
def _packaging():
    """A uv-created venv can lack both pip and packaging. Only expose the
    standard library's bundled packaging subtree under a private package name.
    """
    try:
        prefix = "packaging"
        if importlib.util.find_spec(prefix) is None:
            import ensurepip

            bundle = Path(ensurepip.__file__).parent / "_bundled"
            wheels = list(bundle.glob("pip-*.whl"))
            _check(len(wheels) == 1, "missing bundled packaging")
            # Install-AMO.cmd runs this file with -I before amo is importable.
            prefix = "_startrace_runtime_packaging"
            private = ModuleType(prefix)
            private.__path__ = [str(wheels[0] / "pip/_vendor/packaging")]
            sys.modules.setdefault(prefix, private)
        modules = ("markers", "requirements", "specifiers", "tags", "utils", "version")
        return SimpleNamespace(
            **{k: importlib.import_module(f"{prefix}.{k}") for k in modules}
        )
    except (ImportError, OSError) as exc:
        raise ValueError("packaging unavailable") from exc


@cache
def _tag_order():
    tags = _packaging().tags
    platforms = ["win_amd64"]
    target = [
        *tags.cpython_tags((3, 12), abis=["cp312"], platforms=platforms),
        *tags.compatible_tags((3, 12), interpreter="cp312", platforms=platforms),
    ]
    return {t: i for i, t in enumerate(target)}


def _name(value):
    return _packaging().utils.canonicalize_name(value, validate=True)


def _list(items):
    _check(isinstance(items, list), "invalid dependency list")
    return items


def _matches(marker, extra=""):
    markers = _packaging().markers
    try:
        return marker is None or marker.evaluate({**_TARGET, "extra": extra})
    except (markers.UndefinedComparison, markers.UndefinedEnvironmentName) as exc:
        raise ValueError("unsupported marker") from exc


def _parse_marker(entry):
    return _packaging().markers.Marker(entry["marker"]) if "marker" in entry else None


def _python_version(info):
    requirement = info["requires-python"]
    _check(
        isinstance(requirement, str)
        and requirement.strip()
        and _PYTHON in _packaging().specifiers.SpecifierSet(requirement),
        "unsupported Python version",
    )


def _project(project):
    spec = tomllib.loads(project.decode("utf8"))["project"]
    py = _packaging()
    _python_version(spec)
    py.version.Version(spec["version"])
    deps = [py.requirements.Requirement(r) for r in _list(spec["dependencies"])]
    active = [r for r in deps if _matches(r.marker)]
    _check(
        active and all(not r.url for r in active), "unsupported project dependencies"
    )
    return spec, active


def _root_metadata(root, requirements):
    """Check both the resolved root edges and the original version constraints."""
    wanted = {
        (_name(r.name), frozenset(map(_name, r.extras)), r.specifier)
        for r in requirements
    }
    observed = set()
    for entry in _list(root["metadata"]["requires-dist"]):
        if _matches(_parse_marker(entry)):
            _check(
                entry.keys() <= {"name", "extras", "specifier", "marker"},
                "unsupported lock requirement",
            )
            observed.add(
                (
                    _name(entry["name"]),
                    frozenset(map(_name, _list(entry.get("extras", [])))),
                    _packaging().specifiers.SpecifierSet(entry.get("specifier", "")),
                )
            )
    _check(wanted == observed, "lock metadata mismatch")
    _check(
        {(n, e) for n, e, _ in wanted} == set(_edges(root["dependencies"])),
        "lock root dependency mismatch",
    )


def _edges(entries, extra=""):
    for dep in _list(entries):
        if not _matches(_parse_marker(dep), extra):
            continue
        _check(dep.keys() <= {"name", "extra", "marker"}, "unsupported locked edge")
        yield _name(dep["name"]), frozenset(map(_name, _list(dep.get("extra", []))))


def _wheel(pkg):
    name, version = pkg["name"], pkg["version"]
    _check(pkg["source"] == _REGISTRY, "unsupported wheel source")
    tags = _tag_order()
    options = {}
    for record in _list(pkg["wheels"]):
        url, sha, size = record["url"], record["hash"], record["size"]
        match = _URL.fullmatch(url)
        _check(match and ".." not in url and len(url) <= 512, "unsafe wheel URL")
        filename = match[1]
        fn, fv, _, supported = _packaging().utils.parse_wheel_filename(filename)
        _check(fn == name and str(fv) == version, "wheel identity mismatch")
        _check(re.fullmatch("sha256:[0-9a-f]{64}", sha), "invalid wheel hash")
        _check(type(size) is int and 0 < size <= 200_000_000, "invalid wheel size")
        ranks = [tags[t] for t in supported if t in tags]
        if ranks:
            rank = min(ranks)
            _check(rank not in options, "ambiguous Windows wheels")
            options[rank] = Wheel(name, version, filename, url, sha[7:], size)
    _check(options, "no Windows wheel for " + name)
    return options[min(options)]


def windows_wheels(lock: bytes, project: bytes) -> dict[str, Wheel]:
    """Return the default dependency closure, including requested transitive extras."""
    try:
        spec, requirements = _project(project)
        data = tomllib.loads(lock.decode("utf8"))
        _check(type(data["version"]) is int and data["version"] == 1, "lock version")
        revision = data.get("revision", 1)
        _check(
            type(revision) is int and 1 <= revision <= 5, "unsupported lock revision"
        )
        _python_version(data)
        packages = {}
        for pkg in _list(data["package"]):
            name = _name(pkg["name"])
            _check(
                name == pkg["name"] and name not in packages, "ambiguous lock package"
            )
            packages[name] = pkg
        root = packages[_name(spec["name"])]
        _check(
            root["version"] == spec["version"] and root["source"] == {"editable": "."},
            "lock project mismatch",
        )
        _root_metadata(root, requirements)
        todo = list(_edges(root["dependencies"]))
        result = {}
        seen = set()
        while todo:
            name, extras = todo.pop()
            package = packages[name]
            if name not in result:
                result[name] = _wheel(package)
                todo.extend(_edges(package.get("dependencies", [])))
            for extra in extras:
                if (name, extra) not in seen:
                    seen.add((name, extra))
                    todo.extend(_edges(package["optional-dependencies"][extra], extra))
        for req in requirements:
            _check(
                result[_name(req.name)].version in req.specifier,
                "lock version mismatch",
            )
        return dict(sorted(result.items()))
    except (LookupError, TypeError, AttributeError, OverflowError) as exc:
        raise ValueError("invalid runtime lock") from exc


def verify_installed(
    project: bytes, expected: dict[str, Wheel], distributions: dict[str, Distribution]
) -> None:
    """Reconstruct the actual runtime graph from installed package metadata."""
    try:
        _, todo = _project(project)
        installed = {}
        for key, dist in distributions.items():
            name = _name(key)
            if name in expected:
                _check(name not in installed, "duplicate installed package")
                installed[name] = dist
        seen = set()
        while todo:
            req = todo.pop()
            name = _name(req.name)
            wheel, dist = expected[name], installed[name]
            meta = dist.metadata
            _check(
                _name(meta["Name"]) == wheel.name == name
                and dist.version == wheel.version
                and not req.url
                and wheel.version in req.specifier,
                "installed requirement mismatch: " + name,
            )
            _check(
                _PYTHON
                in _packaging().specifiers.SpecifierSet(
                    meta.get("Requires-Python", "")
                ),
                "installed Python mismatch",
            )
            for extra in {"", *map(_name, req.extras)}:
                if (name, extra) in seen:
                    continue
                seen.add((name, extra))
                if extra:
                    provided = meta.get_all("Provides-Extra", [])
                    _check(extra in map(_name, provided), "missing installed extra")
                for raw in dist.requires or ():
                    dep = _packaging().requirements.Requirement(raw)
                    if _matches(dep.marker, extra):
                        todo.append(dep)
        _check({name for name, _ in seen} == set(expected), "runtime closure mismatch")
    except (LookupError, TypeError, AttributeError, OverflowError) as exc:
        raise ValueError("invalid installed runtime") from exc


if __name__ == "__main__":
    # Keep the pip fallback on exactly the same runtime pins as uv and offline installs.
    import sysconfig
    import tempfile

    if sysconfig.get_platform() == "win-amd64":
        root = Path(__file__).resolve().parents[1]
        wheels = windows_wheels(
            (root / "uv.lock").read_bytes(), (root / "pyproject.toml").read_bytes()
        )
        pins = "".join(
            f"{w.name}=={w.version} --hash=sha256:{w.sha256}\n" for w in wheels.values()
        )
        with tempfile.TemporaryDirectory() as temp:
            constraints = Path(temp) / "runtime.txt"
            constraints.write_text(pins, encoding="ascii")
            subprocess.run(
                [
                    sys.executable,
                    "-m",
                    "pip",
                    "install",
                    "--disable-pip-version-check",
                    "--only-binary=:all:",
                    "--no-deps",
                    "--require-hashes",
                    "-r",
                    constraints,
                ],
                cwd=root,
                check=True,
            )
