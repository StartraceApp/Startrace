from pathlib import Path

import pytest

from scripts import package_observatory as package


@pytest.mark.parametrize(
    "path",
    [
        "docs/handoff.md", "docs/acceptance.md", "docs/open-set-next.md",
        "docs/research.md", "AGENTS.md", "app/.AGENTS/skills/demo/agents/openai.yaml",
        "nested/skill.md", "output/bundle.zip", "private/.env.local",
        "docs/dev-handoff-2.md", "app/交接记录.txt", r"app\local\private.key",
    ],
)
def test_private_paths_blocked(path):
    with pytest.raises(ValueError, match="Private file blocked"):
        package.check_public_paths(["README.md", path])


def test_public_documentation():
    package.check_public_paths(["docs/updates.md", "README.md", "tests/test_acceptance.py",
                                "third_party/LICENSE", ".env.example"])


def test_tracked_files_block_release_even_outside_allowlist(monkeypatch, tmp_path):
    (tmp_path / ".git").mkdir()
    monkeypatch.setattr(package, "ROOT", Path(tmp_path))
    monkeypatch.setattr(package.subprocess, "check_output",
                        lambda *args, **kwargs: b"README.md\0docs/handoff.md\0")
    with pytest.raises(ValueError, match="Private file blocked"):
        package.check_index()
