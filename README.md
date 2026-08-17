# JobZap

App local para encontrar vagas de entrada, conectar uma conta do WhatsApp via QR Code, selecionar grupos e enviar apenas vagas novas.

## Como rodar

```bash
npm install
npm run install:browser
npm run dev
```

Abra `http://localhost:3000`, clique em `Conectar`, leia o QR Code com o WhatsApp e atualize a lista de grupos.

Se a porta `3000` ja estiver ocupada, o app tenta automaticamente as proximas portas e mostra a URL no terminal.

Por seguranca, o servidor escuta apenas em `127.0.0.1` por padrao. Assim, cada pessoa roda o JobZap no proprio computador e acessa pelo navegador local, sem expor o painel para outras pessoas da rede.

## Fluxo

1. Conecte o WhatsApp.
2. Selecione um ou mais grupos.
3. Escolha os canais de vagas.
4. Busque vagas e revise a previa.
5. Envie para os grupos selecionados.

O bot salva o historico local em `data/sent-jobs.json` e nao reenvia a mesma vaga para o mesmo grupo.

A sessao do WhatsApp fica fora do repositorio por padrao, em `AppData/Local/JobZap/wwebjs_auth` no Windows. Isso evita que o OneDrive trave arquivos internos do Chromium e tambem impede vazamento acidental da sessao.

## Fontes

As fontes ficam em `config/sources.json`. O projeto usa APIs e RSS publicos quando disponiveis:

- Remotive API/RSS
- Remote OK JSON feed
- Arbeitnow Job Board API
- The Muse Jobs API
- We Work Remotely RSS
- Remotely RSS
- Real Work From Anywhere RSS
- Himalayas RSS
- Gupy API oficial, quando `GUPY_API_TOKEN` estiver configurado

LinkedIn, Gupy Portal, Remotar, ProgramaThor e Vagas.com tambem aparecem como atalhos de busca manual na interface, usando os filtros preenchidos. O LinkedIn nao oferece uma API publica aberta para busca geral de vagas; a API oficial de vagas exige acesso de parceiro autorizado.

Para adicionar outra fonte RSS, copie um item existente com `"type": "rss"` e troque `id`, `name`, `endpoint` e `homepage`.

## Filtros de localizacao

Use os campos `Pais`, `Estado/UF`, `Cidade` e `Modalidade` para filtrar a varredura e montar os atalhos de busca BR. A Gupy aceita `addressState` na API oficial, mas exige token Bearer.

## Filtro para iniciantes

A varredura pontua vagas por palavras como `junior`, `júnior`, `estagio`, `trainee`, `entry level`, `intern`, `aprendiz`, `assistente` e similares. Termos como `senior`, `lead`, `staff`, `manager` e `pleno` reduzem o score.

Use o campo `Palavras extras` na interface para ajustar a busca do seu publico.

## Segurança para compartilhar

Arquivos locais sensiveis ficam fora do git:

- `.wwebjs_auth/` e `.wwebjs_cache/`
- `auth_info_baileys/`, `session/`, `sessions/`
- `.env`
- `creds.json`, `store.json`, QR codes
- bancos locais, logs, exports e downloads

Antes de subir o repositorio:

```bash
npm run security:check
git status --short --ignored
```

Nunca publique dados de grupos, telefones, mensagens, sessoes do WhatsApp ou variaveis reais de ambiente. Se precisar mostrar configuracao, use `.env.example`.

Para compartilhar o projeto com outras pessoas, deixe que cada uma clone o repositorio, rode `npm install` e conecte o proprio WhatsApp pelo QR Code local. Nao envie sua pasta de sessao, `data/`, `.env`, logs ou qualquer arquivo gerado depois de rodar o app.

Evite configurar `HOST=0.0.0.0`. Isso expõe o painel na rede local; como as rotas do app controlam conexao, grupos e envio de mensagens do WhatsApp, use esse modo apenas atras de autenticacao, VPN ou outro controle de acesso.

## Observacoes

Este app usa WhatsApp Web por automacao local para permitir envio em grupos. Para uso publico ou em escala, respeite as regras do WhatsApp, evite spam e envie mensagens apenas para grupos que aceitaram receber as vagas.
