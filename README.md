# Bot de vagas tech para WhatsApp

Projeto self-hosted e gratuito em software para buscar vagas de tecnologia em feeds RSS/Atom publicos e enviar um resumo em um grupo do WhatsApp a cada 2 horas, usando n8n + Evolution API.

## O que vem pronto

- `docker-compose.yml` com n8n, Evolution API, Postgres e Redis.
- `.env.example` com todos os segredos fora do Compose.
- Workflow n8n importavel em `workflows/vagas-workflow.json`.
- Deduplicacao persistente por `link`/`guid` via static data do n8n.
- Filtro por: desenvolvedor, developer, backend, frontend, fullstack, dados, devops e engenheiro de software.
- Uma mensagem agregada por execucao, para evitar spam.

## Fontes de vagas

O workflow usa feeds publicos RSS/Atom de comunidades brasileiras:

- Backend BR: `https://github.com/backend-br/vagas/issues.atom`
- Front-end BR: `https://github.com/frontendbr/vagas/issues.atom`
- DevOps Brasil: `https://github.com/DevOps-Brasil/Vagas/issues.atom`
- React Brasil: `https://github.com/react-brasil/vagas/issues.atom`
- Android Dev BR: `https://github.com/androiddevbr/vagas/issues.atom`
- Brasil PHP: `https://github.com/brasil-php/vagas/issues.atom`
- BHjobs TI: `https://www.bhjobs.com.br/rss/informatica-ti-internet-telecomunicacoes/`

## Aviso sobre custo zero

O software aqui e gratuito/open source. Hospedagem gratuita muda com frequencia. Em 7 de junho de 2026:

- Railway nao executa `docker-compose.yml` diretamente; voce mapeia cada service para um servico Railway.
- Railway Free tem credito mensal pequeno e limites de servicos/volumes. Monitore Billing para nao passar do gratuito.
- Render Free tem web services gratuitos, mas servicos dormem por inatividade e banco Postgres gratuito expira depois de um periodo. Para WhatsApp conectado 24/7, isso pode quebrar a sessao.

Para uso real sem PC ligado, Railway costuma ser o caminho mais simples, mas valide o free tier no painel antes de deixar rodando.

## Rodando localmente

1. Entre na pasta:

```bash
cd bot-vagas
```

2. Gere o `.env`:

```bash
chmod +x setup.sh
./setup.sh
```

Se estiver no Windows, rode pelo Git Bash ou WSL. Tambem da para copiar manualmente:

```bash
cp .env.example .env
```

3. Suba os servicos:

```bash
docker compose up -d
```

4. Abra:

- n8n: `http://localhost:5678`
- Evolution API: `http://localhost:8080`

No primeiro acesso ao n8n, crie o usuario owner. As variaveis `N8N_BASIC_AUTH_*` ficam no Compose como camada extra quando suportada pela versao em uso.

## Criando e conectando a instancia WhatsApp

Use um numero secundario, separado do seu numero pessoal.

1. Crie a instancia:

```bash
curl -X POST "http://localhost:8080/instance/create" \
  -H "apikey: SUA_EVOLUTION_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "instanceName": "bot-vagas",
    "integration": "WHATSAPP-BAILEYS",
    "qrcode": true,
    "groupsIgnore": false,
    "alwaysOnline": false,
    "readMessages": false,
    "readStatus": false,
    "syncFullHistory": false
  }'
```

2. Pegue o QR Code:

```bash
curl -X GET "http://localhost:8080/instance/connect/bot-vagas" \
  -H "apikey: SUA_EVOLUTION_API_KEY"
```

Print esperado: JSON com `base64` iniciando em `data:image/png;base64,...` ou `pairingCode`. Se vier `base64`, abra esse data URI no navegador e escaneie no WhatsApp em **Aparelhos conectados > Conectar aparelho**. Se usar pareamento por codigo, chame o endpoint com `?number=55DDDNUMERO`.

3. Confira o estado:

```bash
curl -X GET "http://localhost:8080/instance/connectionState/bot-vagas" \
  -H "apikey: SUA_EVOLUTION_API_KEY"
```

## Obtendo o ID do grupo WhatsApp

Depois que o bot estiver no grupo:

```bash
curl -X GET "http://localhost:8080/group/fetchAllGroups/bot-vagas?getParticipants=false" \
  -H "apikey: SUA_EVOLUTION_API_KEY"
```

Copie o campo `id`, que termina com `@g.us`, por exemplo:

```text
120363295648424210@g.us
```

Coloque esse valor em `WHATSAPP_GROUP_ID` no `.env` e reinicie o n8n:

```bash
docker compose restart n8n
```

## Importando o workflow no n8n

1. Abra o n8n.
2. Clique em **Workflows**.
3. Clique em **Import from File**.
4. Selecione `workflows/vagas-workflow-v2.json`.
5. Abra o node **Enviar no grupo WhatsApp** e confira se ele usa:
   - `EVOLUTION_API_BASE_URL`
   - `EVOLUTION_API_KEY`
   - `EVOLUTION_INSTANCE_NAME`
   - `WHATSAPP_GROUP_ID`
6. Clique em **Execute workflow** para testar.
7. Se chegar mensagem no grupo, ative o toggle **Active**.

Print esperado: canvas do n8n com os nodes `A cada 2 horas`, `Buscar, filtrar e formatar vagas`, `Tem vagas novas?` e `Enviar no grupo WhatsApp`.

Nota: o workflow original `vagas-workflow.json` usava o node `RSS Feed Read`. Em alguns ambientes Docker, o GitHub retorna `406` nos feeds `.atom`, o que quebra esse node. O `vagas-workflow-v2.json` usa a API publica do GitHub para as comunidades brasileiras e RSS real da BHjobs, com tratamento de erro por fonte.

## Deploy no Railway

Railway nao roda Compose diretamente; ele traduz a ideia de Compose para servicos separados.

1. Crie um projeto:
   - Print esperado: dashboard Railway com botao **New Project**.
   - Clique em **New Project > Empty Project**.

2. Adicione bancos:
   - Clique em **+ New > Database > Postgres**.
   - Clique em **+ New > Database > Redis** se o seu plano/limite permitir.
   - Print esperado: cards `Postgres` e `Redis` no canvas.

3. Adicione o n8n:
   - Clique em **+ New > Docker Image**.
   - Imagem: `docker.n8n.io/n8nio/n8n:latest`.
   - Em **Settings > Volumes**, monte `/home/node/.n8n`.
   - Em **Settings > Networking**, clique em **Generate Domain**.
   - Em **Variables**, configure:

```text
N8N_PORT=${{PORT}}
N8N_PROTOCOL=https
N8N_HOST=${{RAILWAY_PUBLIC_DOMAIN}}
WEBHOOK_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}/
N8N_EDITOR_BASE_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}/
GENERIC_TIMEZONE=America/Sao_Paulo
TZ=America/Sao_Paulo
N8N_ENCRYPTION_KEY=<gere uma chave forte>
N8N_BASIC_AUTH_ACTIVE=true
N8N_BASIC_AUTH_USER=admin
N8N_BASIC_AUTH_PASSWORD=<senha forte>
N8N_BLOCK_ENV_ACCESS_IN_NODE=false
EVOLUTION_API_BASE_URL=https://<dominio-da-evolution>
EVOLUTION_API_KEY=<mesma chave da Evolution>
EVOLUTION_INSTANCE_NAME=bot-vagas
WHATSAPP_GROUP_ID=<id-do-grupo@g.us>
MAX_JOBS_PER_RUN=5
```

4. Adicione a Evolution API:
   - Clique em **+ New > Docker Image**.
   - Imagem: `evoapicloud/evolution-api:latest`.
   - Em **Settings > Volumes**, monte `/evolution/instances`.
   - Em **Settings > Networking**, clique em **Generate Domain**.
   - Em **Variables**, configure:

```text
SERVER_URL=https://${{RAILWAY_PUBLIC_DOMAIN}}
AUTHENTICATION_API_KEY=<chave forte>
DATABASE_ENABLED=true
DATABASE_PROVIDER=postgresql
DATABASE_CONNECTION_URI=${{Postgres.DATABASE_URL}}?schema=public
DATABASE_CONNECTION_CLIENT_NAME=bot_vagas
DATABASE_SAVE_DATA_INSTANCE=true
DATABASE_SAVE_DATA_NEW_MESSAGE=false
DATABASE_SAVE_MESSAGE_UPDATE=false
DATABASE_SAVE_DATA_CONTACTS=true
DATABASE_SAVE_DATA_CHATS=true
CACHE_REDIS_ENABLED=true
CACHE_REDIS_URI=${{Redis.REDIS_URL}}
CACHE_REDIS_PREFIX_KEY=bot_vagas
CACHE_REDIS_SAVE_INSTANCES=false
CACHE_LOCAL_ENABLED=false
RABBITMQ_ENABLED=false
S3_ENABLED=false
OPENAI_ENABLED=false
TYPEBOT_ENABLED=false
CHATWOOT_ENABLED=false
```

Se o Redis gratuito nao couber no limite da sua conta, use temporariamente:

```text
CACHE_REDIS_ENABLED=false
CACHE_LOCAL_ENABLED=true
```

5. Verifique logs:
   - Print esperado: deploy verde nos cards `n8n` e `evolution-api`.
   - Abra a URL publica da Evolution e do n8n.

6. Conecte o WhatsApp:
   - Use os mesmos comandos de QR Code trocando `http://localhost:8080` pela URL publica da Evolution.

7. Importe e ative o workflow:
   - Use o passo de importacao do n8n acima.

## Boas praticas para evitar ban

- Use um numero secundario, nunca seu numero pessoal.
- Coloque o numero em um grupo pequeno primeiro e teste por alguns dias.
- Nao envie mais de 20 mensagens por dia. Este workflow agenda 1 mensagem a cada 2 horas, no maximo 12/dia.
- Nao mencione todos, nao envie midia pesada e nao dispare mensagens privadas em massa.
- Mantenha `MAX_JOBS_PER_RUN` baixo, entre 3 e 5.
- Se o numero cair em verificacao ou bloqueio, pare o bot e reduza a frequencia.

## Referencias

- Evolution API - enviar texto: https://doc.evolution-api.com/v2/api-reference/message-controller/send-text
- Evolution API - criar/conectar instancia: https://doc.evolution-api.com/v2/api-reference/instance-controller/create-instance-basic
- Evolution API - listar grupos: https://doc.evolution-api.com/v2/api-reference/group-controller/fetch-all-groups
- Evolution Foundation - imagem Docker atual: https://github.com/evolution-foundation/evolution-api
- n8n Docker: https://docs.n8n.io/hosting/installation/docker/
- Railway Docker Compose guide: https://docs.railway.com/guides/docker-compose
- Railway Free Trial: https://docs.railway.com/pricing/free-trial
