@echo off
chcp 65001 >nul
title MR693 Hub - 推送發布上線 (Push)
cd /d "%~dp0"

echo ========================================================
echo   MR693 戰略儀控中樞 - 一鍵推送發布上線 (Push)
echo ========================================================
echo.
echo [1/3] 先拉取遠端最新進度避免衝突...
git pull --rebase origin main

echo.
echo [2/3] 檢查並提交本機變更...
git add -A
git diff --cached --quiet
if errorlevel 1 (
    set /p "MSG=請輸入本次更新說明 (直接按 Enter 使用預設時間): "
    if "%MSG%"=="" set "MSG=chore(hub): update dashboard at %date% %time%"
    git commit -m "%MSG%"
) else (
    echo 本機沒有新的變更需要提交。
)

echo.
echo [3/3] 正在推送至 GitHub (main)...
git push -u origin main
if errorlevel 1 (
    echo.
    echo [錯誤] 推送失敗，請確認網路或 GitHub 登入憑證。
    pause
    exit /b 1
)

echo.
echo ========================================================
echo   發布成功！GitHub Pages 將在數十秒內自動更新：
echo   https://kevinz1979.github.io/mr693-hub/
echo ========================================================
pause
