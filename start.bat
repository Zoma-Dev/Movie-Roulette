@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0backend" || (
    echo Не найдена папка backend рядом со start.bat.
    pause
    exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
    echo Не найден Python в backend\.venv. Выполните в папке backend следующие команды:
    echo   py -3 -m venv .venv
    echo   .venv\Scripts\python.exe -m pip install -r requirements.txt
    pause
    exit /b 1
)

if not exist "..\frontend\dist\index.html" (
    echo Нет сборки приложения. В папке frontend выполните npm ci и npm run build.
    pause
    exit /b 1
)

echo Рулетка Просмотра — http://127.0.0.1:8765
echo Для остановки сервера нажмите Ctrl+C.
start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:8765"
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8765
if errorlevel 1 (
    echo Не удалось запустить сервер. Проверьте зависимости и доступность порта 8765.
    pause
    exit /b 1
)
