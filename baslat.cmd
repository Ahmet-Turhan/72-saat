@echo off
rem 72 Saat: sunucuyu acar ve tarayicida gosterir. Pencere kapaninca uygulama da kapanir.
title 72 Saat (kapatmak icin bu pencereyi kapatin)
cd /d "%~dp0"
set ADRES=http://127.0.0.1:8017
curl -s -m 2 %ADRES%/api/health >nul 2>&1 && goto ac
echo 72 Saat aciliyor. Bu pencere acik kaldikca calisir, kapatinca kapanir.
start "" /b cmd /c "for /l %%i in (1,1,60) do @(curl -s -m 1 %ADRES%/api/health >nul 2>&1 && (start "" %ADRES% & exit)) || ping -n 2 127.0.0.1 >nul"
.venv\Scripts\python -m uvicorn saat72.api.app:app --port 8017 --log-level warning
echo.
echo Uygulama kapandi. Bir hata yazisi varsa ekran goruntusunu alin.
pause
exit /b
:ac
start "" %ADRES%
