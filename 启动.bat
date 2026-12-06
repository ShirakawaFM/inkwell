@echo off
chcp 65001 >nul
title 墨池 · 本地服务
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   没有找到 Node.js。
  echo   请先安装 Node.js 18 或更高版本：https://nodejs.org
  echo.
  pause
  exit /b 1
)

set PORT=5173

echo.
echo   正在启动墨池 Inkwell...
echo   浏览器会自动打开 http://127.0.0.1:5173
echo   请不要关闭这个窗口。
echo.

rem 等两秒再开浏览器，避免抢在服务起来之前打开
start "" /min cmd /c "timeout /t 2 >nul & start http://127.0.0.1:5173"
node server.mjs

echo.
echo   服务已停止。
pause
