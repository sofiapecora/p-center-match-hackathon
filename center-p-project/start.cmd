@echo off
rem Starts Center P Match using the portable Node in ..\.tools\node (or Node from PATH).
cd /d "%~dp0"
if exist "%~dp0..\.tools\node\node.exe" set "PATH=%~dp0..\.tools\node;%PATH%"
if not exist node_modules call npm install || exit /b 1
call npm run build || exit /b 1
echo.
echo Open http://localhost:8787 in your browser. Press Ctrl+C to stop.
call npm start
