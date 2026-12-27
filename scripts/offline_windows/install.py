"""Bootstrap an isolated Windows installation from the adjacent signed-off files."""

import hashlib
import json
import msvcrt
import os
import subprocess
import sys
from pathlib import Path

OFFLINE = Path(__file__).resolve().parent
APP = OFFLINE.parent / "app"
VENV = APP / ".venv"
PY = VENV / "Scripts" / "python.exe"
BRIDGE = PY.with_name("amo.exe")
READY = VENV / "startrace-ready"
FLAGS = ["-I", "-B", "-X", "utf8"]


def require(condition, message):
    if not condition:
        raise ValueError(message)


def run(*args, env=None, quiet=False):
    result = subprocess.run(args, check=False, cwd=APP, env=env, capture_output=quiet)
    if quiet and result.returncode:
        print((result.stdout + result.stderr).decode("utf8", "replace"), flush=True)
    result.check_returncode()


def prepare():
    require(VENV.resolve() == VENV, "安装目录不能是外部链接。")
    if READY.is_file():
        require(
            READY.read_text(encoding="utf8") == str(APP),
            "启用后请保留原安装路径。需要搬迁时，请用原压缩包在新目录重新安装。",
        )
        require(
            PY.is_file() and BRIDGE.is_file(), "运行环境不完整，请重新解压到新目录。"
        )
        return

    print("1/3  正在检查离线安装文件…", flush=True)
    inventory = json.loads((OFFLINE / "files.json").read_bytes())
    for relative, expected in inventory.items():
        file = OFFLINE.parent / relative
        require(
            file.resolve() == file and file.is_file(),
            f"缺少安装文件，请完整解压。{relative}",
        )
        with file.open("rb") as stream:
            require(
                hashlib.file_digest(stream, "sha256").hexdigest() == expected,
                f"文件校验失败，请重新下载并解压。{relative}",
            )

    owner = OFFLINE / "installing"
    if VENV.exists():
        require(
            owner.is_file() and owner.read_text(encoding="utf8") == str(APP),
            "检测到已有运行环境，请把离线版解压到空目录。",
        )
    else:
        owner.write_text(str(APP), encoding="utf8")
    print(
        "2/3  正在本地准备 Python 和依赖，首次启动需要几分钟，请不要关闭窗口。",
        flush=True,
    )
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.upper().startswith(("PIP_", "PYTHON"))
    }
    env.update(
        PIP_CONFIG_FILE=os.devnull,
        PIP_NO_INDEX="1",
        PIP_NO_INPUT="1",
        PIP_DISABLE_PIP_VERSION_CHECK="1",
        PYTHONUTF8="1",
    )
    run(sys.executable, *FLAGS, "-m", "venv", "--copies", VENV, env=env)
    pip = [
        PY,
        *FLAGS,
        "-m",
        "pip",
        "--isolated",
        "--disable-pip-version-check",
        "--no-input",
        "--no-cache-dir",
        "--quiet",
        "install",
        "--no-index",
        "--no-deps",
        "--no-compile",
        "--no-warn-script-location",
    ]
    run(
        *pip,
        "--only-binary=:all:",
        "--require-hashes",
        "--find-links",
        OFFLINE / "wheels",
        "-r",
        OFFLINE / "requirements.txt",
        env=env,
    )
    # Editable install keeps the entry points attached to the files the normal updater replaces.
    run(*pip, "--no-build-isolation", "-e", ".", env=env, quiet=True)
    run(
        PY,
        *FLAGS,
        "-m",
        "pip",
        "--isolated",
        "--disable-pip-version-check",
        "check",
        env=env,
        quiet=True,
    )
    require(BRIDGE.is_file(), "未找到星鉴命令行入口，请检查解压目录权限。")
    print("3/3  正在验证面板并初始化本地指纹库…", flush=True)
    run(
        PY,
        *FLAGS,
        "-c",
        "import amo,fastapi,playwright.sync_api,pyarrow,sklearn,psutil;"
        "from pathlib import Path;"
        "from amo.setup_options import _supported;"
        "from amo.update_package import baseline;"
        "root=Path.cwd();"
        "assert Path(amo.__file__).resolve().parent==root/'amo' and _supported();"
        "assert baseline(root,amo.__version__)",
        env=env,
    )
    run(PY, *FLAGS, "-m", "amo.reference_setup", env=env)
    owner.replace(READY)


def main():
    require(
        Path(sys.executable).resolve() == OFFLINE / "python" / "python.exe",
        "请使用离线包最外层的 Start.cmd 启动。",
    )
    with (OFFLINE / "setup.lock").open("a+b") as lock:
        try:
            msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
        except OSError:
            raise ValueError("已有安装窗口正在运行，请等待安装结束。") from None
        prepare()
    if "--check" in sys.argv[1:]:
        run(PY, *FLAGS, "-c", "import amo; print('Startrace', amo.__version__)")
        return
    print("正在启动星鉴并连接本机面板…", flush=True)
    run(PY, *FLAGS, "-m", "amo", "open")


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as exc:
        print(
            f"星鉴未能完成操作（退出码 {exc.returncode}）。请检查上方提示后重试 Start.cmd。"
        )
        sys.exit(1)
    except (OSError, ValueError) as exc:
        print(exc)
        if getattr(exc, "winerror", None) == 206:
            print("安装路径太长，请将原压缩包解压到较短的目录。")
        sys.exit(1)
