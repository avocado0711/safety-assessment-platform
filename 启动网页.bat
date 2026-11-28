@echo off
chcp 65001 >nul
cd /d "%~dp0"

set "NODE_EXE="
for /f "delims=" %%I in ('where node.exe 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%I"

if not defined NODE_EXE if exist "C:\Program Files\nodejs\node.exe" set "NODE_EXE=C:\Program Files\nodejs\node.exe"
if not defined NODE_EXE if exist "C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1116-1220-0_26.1116.1220.0_x64__3k8sg7r9htsxt\dependencies\node\bin\node.exe" set "NODE_EXE=C:\Program Files\WindowsApps\OpenAI.CodexPrimaryRuntime.v26-1116-1220-0_26.1116.1220.0_x64__3k8sg7r9htsxt\dependencies\node\bin\node.exe"

if not defined NODE_EXE (
  echo 未找到可用的 Node.js 运行环境。
  echo 请安装 Node.js 22 或更高版本后重新启动。
  pause
  exit /b 1
)

echo 正在启动安全生产检查考核平台...
echo 本机地址：http://localhost:8787
echo 请保持此窗口开启。关闭窗口会停止网页服务。
start "" "http://localhost:8787/"
"%NODE_EXE%" server.mjs
pause
