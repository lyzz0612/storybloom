@echo off
rem ===========================================================================
rem StoryBloom 本地一键启动
rem   用法：双击本文件，或在命令行执行 dev.bat
rem   流程：检查 Node/pnpm -> 首次装依赖 -> 首次生成 .env.local
rem         -> 启动 next dev -> 服务就绪后自动打开浏览器
rem   停止：在本窗口按 Ctrl+C，再按 Y 结束
rem ===========================================================================
setlocal EnableExtensions EnableDelayedExpansion
title StoryBloom 本地开发服务
cd /d "%~dp0"

set "PORT=3000"
set "URL=http://localhost:%PORT%"
set "LOCAL_ADMIN_PASSWORD=storybloom"

echo.
echo  StoryBloom 本地开发服务
echo  ------------------------------------------------------------
echo.

echo  [1/5] 检查 Node.js ...
where node >nul 2>nul
if errorlevel 1 goto :no_node
for /f "delims=" %%v in ('node -p "process.versions.node.split('.')[0]"') do set "NODE_MAJOR=%%v"
if !NODE_MAJOR! LSS 20 goto :old_node
echo         Node.js v!NODE_MAJOR!.x OK

echo  [2/5] 检查 pnpm ...
where pnpm >nul 2>nul
if errorlevel 1 call :enable_pnpm
where pnpm >nul 2>nul
if errorlevel 1 goto :no_pnpm
echo         pnpm OK

echo  [3/5] 检查依赖 ...
if exist "node_modules\.modules.yaml" goto :deps_ok
echo         首次安装依赖，需要几分钟 ...
call pnpm install
if errorlevel 1 goto :install_failed
:deps_ok
echo         依赖 OK

echo  [4/5] 检查 .env.local ...
if exist ".env.local" goto :env_exists
copy /y ".env.example" ".env.local" >nul
if errorlevel 1 goto :env_failed
for /f "delims=" %%s in ('node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"') do set "ADMIN_COOKIE_SECRET=%%s"
for /f "delims=" %%s in ('node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"') do set "MASTER_KEY=%%s"
node -e "const fs=require('fs');let t=fs.readFileSync('.env.local','utf8');t=t.replace(/^ADMIN_PASSWORD=.*$/m,'ADMIN_PASSWORD=%LOCAL_ADMIN_PASSWORD%').replace(/^ADMIN_COOKIE_SECRET=.*$/m,'ADMIN_COOKIE_SECRET=%ADMIN_COOKIE_SECRET%').replace(/^STORYBLOOM_MASTER_KEY=.*$/m,'STORYBLOOM_MASTER_KEY=%MASTER_KEY%');fs.writeFileSync('.env.local',t)"
if errorlevel 1 goto :env_failed
echo         已生成 .env.local：后台密码 %LOCAL_ADMIN_PASSWORD%，/admin 用它登录。
goto :env_ok
:env_exists
echo         已存在，保持原样
:env_ok

echo  [5/5] 检查端口 %PORT% ...
set "PORT_STATE=free"
for /f "delims=" %%p in ('node -e "const net=require('net');const s=net.createConnection({host:'127.0.0.1',port:%PORT%});let busy=false;s.setTimeout(600);s.on('connect',function(){busy=true;s.destroy()});s.on('error',function(){s.destroy()});s.on('timeout',function(){s.destroy()});s.on('close',function(){console.log(busy?'busy':'free')})"') do set "PORT_STATE=%%p"
if /i "%PORT_STATE%"=="busy" goto :port_busy
echo         端口空闲

echo.
echo  服务地址：%URL%
echo  停止服务：在本窗口按 Ctrl+C
echo.

start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for($i=0;$i -lt 120;$i++){try{if((Invoke-WebRequest -UseBasicParsing -Uri '%URL%/api/health' -TimeoutSec 2).StatusCode -eq 200){Start-Process '%URL%';break}}catch{};Start-Sleep -Seconds 1}"

call pnpm exec next dev -p %PORT%
goto :end

:enable_pnpm
echo         未找到 pnpm，尝试用 corepack 启用 ...
call corepack enable pnpm >nul 2>nul
exit /b 0

:no_node
echo.
echo  [错误] 未找到 Node.js，请先安装 Node.js 20 或更新版本：https://nodejs.org/
goto :fail

:old_node
echo.
echo  [错误] Node.js 版本过低（v!NODE_MAJOR!.x），需要 20 或更新版本。
goto :fail

:no_pnpm
echo.
echo  [错误] 未找到 pnpm。请执行：corepack enable pnpm
goto :fail

:install_failed
echo.
echo  [错误] 依赖安装失败，请检查上方 pnpm 输出。
goto :fail

:env_failed
echo.
echo  [错误] 自动生成 .env.local 失败，请手动复制 .env.example 为 .env.local。
goto :fail

:port_busy
echo.
echo  [错误] 端口 %PORT% 已被占用，可能已有一个开发服务在运行。
echo         请先关闭占用该端口的程序，或修改本文件顶部的 PORT 后重试。
goto :fail

:fail
echo.
pause
exit /b 1

:end
echo.
echo  开发服务已停止。
if "%~1"=="" pause
exit /b 0
