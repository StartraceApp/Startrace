# 星鉴 · GitHub 更新与发布

## 安装后的更新

打开设置中的「应用更新」，选择是否自动更新。开关默认关闭。打开后，后台启动时和运行期间每隔约 12 小时联系一次 [项目的 GitHub Releases](https://github.com/StartraceApp/Startrace/releases)。也可以点「检查更新」，在升级前查看发布说明。软件不会发送聊天、模型检测结果或本地数据库，不会发起模型请求。退出后台时暂停自动检查。

更新检查和下载均使用 `StartraceApp/Startrace`。为兼容旧版，发行清单的 `repository` 字段和本地更新设置仍沿用原标识，无需手动修改。

- **Windows 发行包**须完整解压，保留根目录里的 `startrace-release.json`，使用 `Install-AMO.cmd` 安装并通过本安装的后台服务升级。启用自动更新代表允许从上述仓库安装通过校验的新版并重启星鉴后台。界面已有标签页可刷新载入新版。旧的桌面 Codex 会话无需强制退出。
- **开发目录**带有 Git 元数据或缺少发行清单时，只检查版本和提示，不写入程序目录。独立的更新设置按本机安装目录保存，切换安装不会继承自动安装权限。
- **私有仓库**需要获得读取权限并通过 [GitHub CLI](https://cli.github.com/manual/gh_api) 登录，使用与后台相同的 Windows 账号。星鉴只调用 CLI，不读取其凭据文件。公开仓库还可以直接通过 GitHub API 获取更新。网络不通或无权限会明确提示，不会改用代理站或其他仓库。

## 安装保护

只选择严格符合 `v主版.次版.修订版` 的较新正式版本，跳过草稿、预发布及源码压缩包。当前在最新 50 个发行记录中按数字版本排序。下载前重新核对资产 ID、字节数和 GitHub 给出的 SHA-256，随后复核压缩包路径、体积、清单、每个文件的摘要及版本号。摘要校验依赖 GitHub 和发布账号的可信度，发布者可为仓库开启[不可变发行版](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/secure-your-dependencies/verifying-the-integrity-of-a-release)以加强保护。

自动升级保留现有路径、用户数据库、指纹样本和监控设置。程序变更前备份被替换的文件和依赖到安装目录下的 `.startrace-backups`。升级只重启对应星鉴后台，核验版本、健康接口和首页。写入或启动失败时尝试恢复程序与依赖并重启旧版本。断电或强制结束更新器时，保留备份并核对文件后再启动。

## 依赖变化与离线更新

v0.3.12 沿用 v0.3.11 的运行依赖。v0.3.10 及更早版本还没有本地导入功能，请先用「检查更新」升级。如遇依赖不兼容，可从 [v0.3.12 发布页](https://github.com/StartraceApp/Startrace/releases/tag/v0.3.12)下载离线一键安装包，解压到新目录。不要把 ZIP 直接覆盖到旧目录。

Windows x64 的标准版和离线版使用相同的更新器。每次在线更新都先下载新版标准包。只要 Python 3.12 环境兼容，更新器会比较两个版本锁定的 Windows 运行依赖，包括间接依赖。它只向 `files.pythonhosted.org` 请求新增或摘要改变的 wheel，核对文件名、大小和 SHA-256，在临时目录准备并检查依赖后才停止服务。移除旧依赖不需要下载。遇到本地改动、文件冲突、未受支持的 Python 或安装配置变化、缺少兼容 wheel、共享包路径或数据库迁移时，保留旧安装并提示手动处理。

**断网机器更新**

1. 在联网设备上从星鉴官方发布页取得对应 ZIP。依赖未变时用新版标准包。依赖有变化时，选文件名中起止版本匹配的 `Startrace-Patch-Windows-x64-v旧版本-to-v新版本.zip`。不要选择离线全量安装包或 GitHub 的 Source code。
2. 从可信发布页独立核对并记录该 ZIP 的 64 位 SHA-256。把 ZIP 复制到目标机器，保持压缩状态。请勿使用陌生来源提供的文件和摘要。
3. 打开「数据与设置 → 外观与更新 → 应用更新 → 从本地 ZIP 更新」，选择文件、粘贴摘要并确认。提交后等待星鉴重启，刷新原面板。导入过程不访问更新源。缺件、校验失败或版本不匹配时请换用正确补丁。单个补丁上限 256 MB。

**发布者制作补丁**

在装有星鉴的 Python 3.12 环境中执行以下命令。两份输入都是已发布或待发布的标准 Windows ZIP。用真实路径和各自的可信摘要替换示例参数。

~~~powershell
.\.venv\Scripts\python.exe -I -B scripts\package_patch.py --previous $oldZip --previous-sha256 $oldSha --target $newZip --target-sha256 $newSha --output .\patches
~~~

默认从目标锁文件指定的官方地址取所需 wheel。加 `--wheels 本地目录` 可全程离线制作。补丁只包含目标标准包和所需 wheel，发布时将它和生成的 `.zip.sha256` 一起附到目标版本。无需补充 wheel 时直接使用标准包。遇到不兼容的 Python、数据库迁移或补丁超过上限，请提供完整安装和迁移说明。

## 为灰测模型发布新版本

1. 按[题包维护说明](gray-lab.md)添加新版本 JSON。保留往期题目，指定目标型号并核对引用来源。在源码的 `scripts/package_observatory.py` 的 `amo/gray_packs` 文件清单中登记新文件。测试时对新老型号使用同一套题，分开记录调题集和盲测集。
2. 将 `amo/__init__.py`、`pyproject.toml` 与 `uv.lock` 里的星鉴应用版本同步提高。例如下一次小改可以发布 `0.2.1`。在已装开发依赖的源码目录构建两个前端后，执行以下命令。

~~~powershell
.\.venv\Scripts\python.exe -B -m pytest -q tests
.\.venv\Scripts\python.exe -I -B -X utf8 scripts\package_observatory.py --check
.\.venv\Scripts\python.exe -I -B -X utf8 scripts\package_observatory.py
~~~

3. 脚本在项目旁的 `AMO-Research/release-windows` 下生成独立的版本目录。它仅收录审核过的程序和题包，不会自动上传。确认需要发布后，在 GitHub Releases 创建与应用版本对应的正式标签（例如 `v0.2.1`），上传同一次构建的 `Startrace-Windows-v0.2.1.zip` 与 `.zip.sha256`。说明新题适合的模型、试验条件及尚未验证的差异。不要把测试版冒充正式版。
4. 复核 GitHub 上[发行资产](https://docs.github.com/en/rest/releases/assets)的文件名、大小和 SHA-256。请在独立的上一版本安装上测试自动更新、旧题保留、回执与通知。仅发布源码或打标签不会触发自动安装。

## Windows x64 离线包

离线包单独命名为 `Startrace-Offline-Windows-x64-v版本.zip`。解压后双击最外层 **Start.cmd**。首次启动会在 `app/.venv` 内离线安装依赖并初始化预置库，以后复用该环境。`app` 中的发行清单和程序来自同版本标准包。应用内更新只选 `Startrace-Windows-v版本.zip`。已装用户无需另下离线包，也不要覆盖旧目录。

维护者可用项目的 Python 3.12 环境运行 `scripts/offline_windows/build.py`。先核对标准包和离线包在 GitHub 发行页的 SHA-256，把已验证离线包解压到 `inputs`。另备 [Astral 的 CPython 3.12.16 Windows x64 运行时](https://github.com/astral-sh/python-build-standalone/releases/download/20261215/cpython-3.12.16%2B20261215-x86_64-pc-windows-msvc-install_only_stripped.tar.gz)，保留原始 tar.gz。脚本会核对运行时及轮子的摘要。

~~~powershell
$standard = ".\Startrace-Windows-v0.3.12.zip"
$expected = (Get-Content -LiteralPath "$standard.sha256" -Raw).Split(" ")[0]
.\.venv\Scripts\python.exe -B -m scripts.offline_windows.build `
  --standard $standard `
  --sha256 $expected `
  --runtime .\cpython-3.12.16+20261215-x86_64-pc-windows-msvc-install_only_stripped.tar.gz `
  --inputs .\inputs\Startrace\offline --output .\output\offline
~~~

输入目录提供审核过的 `wheels`、`requirements.txt`、`sources.json` 和两份第三方许可汇总。构建器不复制旧程序、用户目录、已安装的虚拟环境或临时文件。依赖发生变化时，按新锁文件重新审查 Windows 依赖集合、构建工具和许可。发布前在无系统 Python 的独立用户目录解压，运行 `Start.cmd --check` 两次，再用 **Start.cmd** 验证配对。保留标准包及其校验文件，将两份离线附件加入同一发行版。
