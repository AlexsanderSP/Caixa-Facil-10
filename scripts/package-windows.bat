@echo off
setlocal enabledelayedexpansion
echo === Empacotando CaixaFacil Standalone (Windows) ===

call npm run build
if errorlevel 1 (
  echo Falha na compilacao do CaixaFacil.
  exit /b 1
)

if exist release rmdir /s /q release
mkdir release
xcopy /E /I /Y dist release\dist
copy /Y package.json release\package.json
copy /Y .env.example release\.env.example

echo @echo off > release\iniciar-caixafacil.bat
echo set NODE_ENV=production >> release\iniciar-caixafacil.bat
echo set PORT=3000 >> release\iniciar-caixafacil.bat
echo echo Instalando dependencias de producao se necessario... >> release\iniciar-caixafacil.bat
echo if not exist node_modules call npm install --omit=dev >> release\iniciar-caixafacil.bat
echo echo Iniciando CaixaFacil em http://localhost:3000 >> release\iniciar-caixafacil.bat
echo node dist\server.js >> release\iniciar-caixafacil.bat
echo pause >> release\iniciar-caixafacil.bat

echo Pacote gerado com sucesso na pasta release\
