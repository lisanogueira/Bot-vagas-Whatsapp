#!/usr/bin/env sh
set -eu

ENV_FILE=".env"
EXAMPLE_FILE=".env.example"

if [ ! -f "$EXAMPLE_FILE" ]; then
  echo "Nao encontrei $EXAMPLE_FILE. Rode este script dentro da pasta bot-vagas."
  exit 1
fi

if [ -f "$ENV_FILE" ]; then
  printf "%s ja existe. Sobrescrever? [s/N]: " "$ENV_FILE"
  read -r overwrite
  case "$overwrite" in
    s|S|sim|SIM) ;;
    *) echo "Mantive o .env atual."; exit 0 ;;
  esac
fi

cp "$EXAMPLE_FILE" "$ENV_FILE"

generate_secret() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 32
  else
    date "+%s%N" | sha256sum | awk '{print $1}'
  fi
}

set_var() {
  key="$1"
  value="$2"
  escaped_value=$(printf '%s' "$value" | sed 's/[\/&]/\\&/g')

  if grep -q "^$key=" "$ENV_FILE"; then
    sed -i.bak "s/^$key=.*/$key=$escaped_value/" "$ENV_FILE"
  else
    printf "\n%s=%s\n" "$key" "$value" >> "$ENV_FILE"
  fi
}

ask() {
  key="$1"
  prompt="$2"
  default_value="${3:-}"

  if [ -n "$default_value" ]; then
    printf "%s [%s]: " "$prompt" "$default_value"
  else
    printf "%s: " "$prompt"
  fi

  read -r answer
  if [ -z "$answer" ]; then
    answer="$default_value"
  fi

  set_var "$key" "$answer"
}

echo "Configurando .env do Bot de Vagas..."

ask "N8N_BASIC_AUTH_USER" "Usuario para acessar o n8n" "admin"
ask "N8N_BASIC_AUTH_PASSWORD" "Senha para acessar o n8n" "$(generate_secret)"
ask "N8N_ENCRYPTION_KEY" "Chave de criptografia do n8n" "$(generate_secret)"
ask "EVOLUTION_API_KEY" "API key global da Evolution API" "$(generate_secret)"
ask "POSTGRES_PASSWORD" "Senha do Postgres" "$(generate_secret)"
ask "EVOLUTION_INSTANCE_NAME" "Nome da instancia WhatsApp" "bot-vagas"
ask "WHATSAPP_GROUP_ID" "ID do grupo WhatsApp (pode deixar placeholder agora)" "120363000000000000@g.us"
ask "MAX_JOBS_PER_RUN" "Maximo de vagas por execucao" "5"

rm -f "$ENV_FILE.bak"

echo ""
echo "Pronto. Agora rode:"
echo "  docker compose up -d"

