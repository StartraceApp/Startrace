@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
set "CHECK="
if /i "%~1"=="--check" set "CHECK=--check"
for %%F in ("offline\python\python.exe" "offline\install.py" "app\startrace-release.json") do (
  if not exist "%%~F" (
    echo 请先将离线压缩包完整解压到可写的固定目录，再双击最外层的 Start.cmd。
    popd
    if not defined CHECK pause
    exit /b 1
  )
)
"offline\python\python.exe" -I -B -X utf8 "offline\install.py" %CHECK%
set "RESULT=%ERRORLEVEL%"
popd
if not "%RESULT%"=="0" if not defined CHECK pause
exit /b %RESULT%
