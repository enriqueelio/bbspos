@echo off
rem DEPRECADO: usa prod-start.bat, que levanta proxy HTTPS + los cuatro servidores.
call "%~dp0prod-start.bat" %*
exit /b %ERRORLEVEL%
