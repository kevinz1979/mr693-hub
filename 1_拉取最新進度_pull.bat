@echo off
chcp 65001 >nul
title MR693 Hub - 拉取最新進度 (Pull)
cd /d "%~dp0"

echo ========================================================
echo   MR693 戰略儀控中樞 - 一鍵拉取最新進度 (Pull)
echo ========================================================
echo.
git status -s
echo.
echo [1/2] 正在從 GitHub 拉取最新變更 (包含手機端異動)...
git pull --rebase origin main
if errorlevel 1 (
    echo.
    echo [警告] 拉取時遇到衝突或尚未設定遠端，請檢查上方訊息。
    pause
    exit /b 1
)

echo.
echo [2/2] 同步完成！目前最新提交：
git log -n 1 --oneline
echo.
pause
