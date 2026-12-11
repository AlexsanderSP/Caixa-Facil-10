#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "=== Inicializando CaixaFácil ==="

if ! command -v node >/dev/null 2>&1; then
  echo "Erro: Node.js não encontrado. Instale o Node.js 20 ou superior."
  exit 1
fi

NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Aviso: Recomendado Node.js 20+ (versão atual: $(node -v))."
fi

if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  cp .env.example .env
  echo "Arquivo .env criado a partir de .env.example."
fi

if [ ! -d "node_modules" ]; then
  echo "Instalando dependências..."
  npm install
fi

MODE="${1:-dev}"
export PORT="${PORT:-3000}"

if [ "$MODE" = "--prod" ] || [ "$MODE" = "prod" ]; then
  echo "Compilando aplicação para produção..."
  npm run build
  export NODE_ENV=production
  echo "Iniciando CaixaFácil em modo produção: http://localhost:${PORT}"
  exec node dist/server.js
else
  echo "Iniciando CaixaFácil em modo desenvolvimento: http://localhost:${PORT}"
  exec npm run dev
fi
