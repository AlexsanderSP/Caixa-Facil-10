#!/usr/bin/env bash
set -euo pipefail

echo "=== Empacotando CaixaFácil Standalone (Linux / macOS) ==="
npm run build

rm -rf release
mkdir -p release
cp -R dist release/dist
cp package.json release/package.json
cp .env.example release/.env.example

cat << 'EOF' > release/iniciar-caixafacil.sh
#!/usr/bin/env bash
set -euo pipefail
export NODE_ENV=production
export PORT=3000
if [ ! -d node_modules ]; then
  npm install --omit=dev
fi
echo "Iniciando CaixaFácil em http://localhost:3000"
node dist/server.js
EOF

chmod +x release/iniciar-caixafacil.sh
echo "Pacote gerado com sucesso na pasta release/"
