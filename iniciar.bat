@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

echo === Inicializando CaixaFacil ===

where node >nul 2>&1
if errorlevel 1 (
  echo Erro: Node.js nao encontrado. Instale o Node.js 20 ou superior.
  pause
  exit /b 1
)

if not exist ".env" if exist ".env.example" (
  copy /Y ".env.example" ".env" >nul
  echo Arquivo .env criado a partir de .env.example.
)

if not exist "node_modules" (
  echo Instalando dependencias...
  call npm install
  if errorlevel 1 (
    echo Falha ao instalar dependencias.
    pause
    exit /b 1
  )
)

if "%PORT%"=="" set PORT=3000

if /I "%~1"=="--prod" goto run_prod
if /I "%~1"=="prod" goto run_prod

echo Iniciando CaixaFacil em modo desenvolvimento: http://localhost:%PORT%
call npm run dev
exit /b %errorlevel%

:run_prod
echo Compilando aplicacao para producao...
call npm run build
if errorlevel 1 (
  echo Falha na compilacao.
  pause
  exit /b 1
)
set NODE_ENV=production
echo Iniciando CaixaFacil em modo producao: http://localhost:%PORT%
node dist\server.js
pause
