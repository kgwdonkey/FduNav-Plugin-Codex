@echo off
setlocal
chcp 65001 >nul
title FduNav Codex Helper
set "HELPER_MODE="
if /i "%~1"=="--stop" set "HELPER_MODE=--stop"
cd /d "%SystemRoot%"
where node.exe >nul 2>&1
if not errorlevel 1 (
  node.exe "%~dp0helper.mjs" %HELPER_MODE%
  goto finish
)
set "FDUBIN="
if defined FDUNAV_INSTALL_DIR set "FDUBIN=%FDUNAV_INSTALL_DIR%\bin\"
if not defined FDUBIN for %%F in (fdunav.cmd) do set "FDUBIN=%%~dp$PATH:F"
if not defined FDUBIN if exist "%LOCALAPPDATA%\Programs\FduNav\bin\fdunav.cmd" set "FDUBIN=%LOCALAPPDATA%\Programs\FduNav\bin\"
if not defined FDUBIN if exist "%ProgramFiles%\FduNav\bin\fdunav.cmd" set "FDUBIN=%ProgramFiles%\FduNav\bin\"
if defined FDUBIN if exist "%FDUBIN%..\FduNav.exe" (
  set "ELECTRON_RUN_AS_NODE=1"
  "%FDUBIN%..\FduNav.exe" "%~dp0helper.mjs" %HELPER_MODE%
  goto finish
)
echo 请安装 Node.js 24 或将 FDUNAV_INSTALL_DIR 设为 FduNav.exe 所在目录，再重新启动助手。
pause
exit /b 1
:finish
if errorlevel 1 pause
