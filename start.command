#!/bin/sh
cd "$(dirname "$0")" || exit 1
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.npm-global/bin:$PATH"
if command -v node >/dev/null 2>&1; then
  exec node ./start.mjs --desktop
fi
for app in /Applications/FduNav.app "$HOME/Applications/FduNav.app"; do
  if [ -x "$app/Contents/MacOS/FduNav" ]; then
    export ELECTRON_RUN_AS_NODE=1
    exec "$app/Contents/MacOS/FduNav" "$PWD/start.mjs" --desktop
  fi
done
echo "请先安装 Node.js 24 或 FduNav 桌面版，然后重新双击启动。"
exit 1
