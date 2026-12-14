#!/bin/sh
# 一键启动脚本（PC / 安卓 Termux 均可使用）
# 用法：sh start.sh

cd "$(dirname "$0")" || exit 1

echo ""
echo "  大富翁·局域网 —— 启动中"
echo ""

if [ ! -d node_modules ]; then
  echo "  首次运行，正在安装依赖（需要联网，可能需要几分钟）..."
  npm install --no-audit --no-fund || exit 1
fi

echo "  启动服务器..."
node server.js
