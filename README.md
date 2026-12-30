# Calculadora de Obra

App MERN para mestre de obras e construtores calcularem materiais e montarem orçamentos — parede/muro, concreto, ferragem, colunas, fundação, vigas, laje, escada, telhado, instalações e mais — com orçamentos avulsos, por parte de obra e empreita, login por e-mail e senha, e envio do orçamento no WhatsApp com cópia para o profissional.

> **Aviso:** os resultados são uma estimativa de quantitativo, não dimensionamento estrutural. Muro de arrimo acima de 1,5 m exige projeto estrutural de engenheiro com ART. Nenhum preço de material vem embutido: todos os preços são digitados pelo usuário.

## O que tem

- **24 calculadoras** em `client/src/calculations.js`: parede, concreto, reboco, contrapiso, ferragem, colunas, fundação, vigas, laje, escada, piso, chapisco, pintura, telhado, gesso, azulejo, impermeabilização, fossa/caixa d'água, elétrica, hidráulica, madeira/escoramento, terraplanagem, mão de obra e muro de arrimo.
  - Parede/muro abate portas, janelas e portões e inclui colunas de canto/intermediárias, viga de amarração, baldrame e verga/contraverga.
  - Decimais com vírgula funcionam (`0,975` = 0,975 m³, não 975). Margem de perda ajustável de 5% a 10%.
- **Login:** cadastro com nome, e-mail, WhatsApp e senha (mínimo de 12 caracteres), ou entrada com Google. A sessão de 30 dias fica em cookie `HttpOnly`, `Secure` em produção e protegida contra CSRF; o JWT não é enviado ao JavaScript nem armazenado no navegador. Login, cadastro e recuperação têm limites de tentativas persistidos no MongoDB. Um novo IP gera aviso por e-mail quando SMTP está configurado.
- **Recuperação de senha:** link de uso único, válido por 30 minutos, enviado por SMTP. A solicitação não revela se o e-mail está cadastrado. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` e `MAIL_FROM` no backend; a porta 587 exige STARTTLS e a 465 usa TLS implícito. Sem SMTP, recuperação retorna indisponibilidade, mas login e cadastro continuam funcionando.
- **Modo Demonstração:** cada sessão recebe uma conta isolada, limitada a **15 orçamentos**. Usuários com conta própria não têm limite.
- **Painel Admin:** configuração opcional por `ADMIN_EMAIL` e `ADMIN_PASSWORD` no backend. O perfil Admin acessa o painel de gestão: métricas de uso, lista de logins/cadastros, obras e orçamentos, incluindo itens e totais. Pode criar e editar contas de usuário, redefinir suas senhas e desativar/reativar o acesso. Não acessa as telas operacionais nem pode criar, editar ou excluir obras e orçamentos; a API também bloqueia essas gravações.
- **Obras e orçamentos:** obra com endereço próprio e dados de cliente (incluindo endereço) e profissional; orçamento avulso, por parte/etapa de obra ou empreita (mão de obra por etapa, por m² ou valor fechado, com prazo). Modo "Mostrar ao cliente".
- **WhatsApp:** envio do orçamento com prévia do texto, só ao cliente, só ao profissional ou aos dois (cópia para o profissional).
- **PWA:** app shell e arquivos estáticos ficam disponíveis offline depois de carregados uma vez com conexão. Login, obras e orçamentos ainda dependem da API online.

## Estrutura

```
client/   React + Vite (porta 5173)
server/   Node + Express + Mongoose (porta 5000)
render.yaml
```

## Rodar local

```bash
# backend
cd server
cp .env.example .env   # preencha MONGODB_URI e SESSION_SECRET
npm install
npm start

# frontend (outro terminal)
cd client
cp .env.example .env   # ajuste VITE_API_URL; login Google é opcional
npm install
npm run dev
```

Para ativar o login Google localmente, informe o mesmo ID de cliente OAuth Web em `server/.env` (`GOOGLE_CLIENT_ID`) e `client/.env` (`VITE_GOOGLE_CLIENT_ID`).

## Como está configurado o banco

- **Banco:** MongoDB, acessado pelo back-end com **Mongoose** (`server/index.js`). Não há banco no front-end: o Static Site só faz chamadas HTTP para o back-end.
- **Conexão:** o back-end lê a string de conexão da variável de ambiente **`MONGODB_URI`** (com exatamente esse nome, em maiúsculas) e seleciona explicitamente o banco **`CalculoObras`**, mesmo que a URI não tenha o nome do banco no caminho. MongoDB cria o banco quando a aplicação grava o primeiro documento. Sem `MONGODB_URI` ou sem um `SESSION_SECRET` com pelo menos 32 caracteres, o servidor encerra a inicialização e o Render informa a configuração ausente.
- **Dados existentes:** apontar o app para `CalculoObras` não apaga o banco anterior; ele permanece no cluster, mas não será usado por esta versão do app. Exclua-o manualmente no Atlas somente depois de confirmar que não precisa dos dados e ter um backup.
- **Sessão:** o login usa senha derivada com `scrypt` e assina o JWT de 30 dias com **`SESSION_SECRET`**. O JWT é entregue apenas em cookie `HttpOnly`; gravações com cookie exigem token CSRF. Cada requisição autenticada confere a conta e a versão da sessão no banco; troca de senha, redefinição administrativa ou desativação invalida sessões existentes. Cada usuário só vê as suas obras, orçamentos e empreitas. O modo Demonstração cria uma conta isolada por sessão, limitada a 15 orçamentos.
- **Atualização de sessão:** após o deploy desta migração, sessões antigas mantidas em `localStorage` não são aceitas; a pessoa precisa entrar novamente uma vez para receber o cookie protegido.
- **Segurança do navegador:** o backend restringe CORS a `CLIENT_URL`, valida que as origens de produção são HTTPS, e envia cabeçalhos de segurança. O Blueprint do Static Site configura CSP, HSTS e cabeçalhos adicionais. O deploy padrão permite a origem Render `calculadora-de-obra-api.onrender.com`; ajuste a política CSP em `render.yaml` se usar outro domínio para a API.
- **Orçamentos:** orçamento e itens são gravados numa transação MongoDB; o servidor calcula os totais de cada item a partir de quantidade × preço unitário. O banco MongoDB precisa suportar transações (por exemplo, um cluster Atlas).
- **URLs:** o back-end lê **`CLIENT_URL`** (URL do front, usada no CORS). O front lê **`VITE_API_URL`** no momento do build (URL do back-end, **sem `/api` no final** — o código já acrescenta `/api` em cada chamada).

### O que conferir no Render

| Serviço | Onde | Variáveis |
|---|---|---|
| Web Service (back-end) | Dashboard do Render → serviço do back-end → **Environment** | `MONGODB_URI` (string do MongoDB), `SESSION_SECRET` (pelo menos 32 caracteres), `CLIENT_URL` (origem HTTPS do front), `GOOGLE_CLIENT_ID` (opcional; mesmo ID OAuth Web usado no front), `ADMIN_EMAIL` e `ADMIN_PASSWORD` (opcionais; configurar juntos para provisionar o Admin), `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` e `MAIL_FROM` (opcionais; configurar juntos para recuperação e alertas por e-mail), `ASAAS_API_KEY`, `ASAAS_ENV` e `ASAAS_WEBHOOK_TOKEN` (assinatura opcional; chave e token juntos) |
| Static Site (front) | Dashboard do Render → Static Site → **Environment** | `VITE_API_URL` (URL primária exibida pelo Web Service, sem `/api` no final), `VITE_GOOGLE_CLIENT_ID` (opcional; mesmo ID OAuth Web do backend) |

Use `MONGODB_URI`, não `mongo_uri` nem `MONGO_URI`; os nomes das variáveis diferenciam maiúsculas de minúsculas. Mantenha a URI e o segredo apenas nas variáveis do Render e no `.env` local, nunca no repositório. Se credenciais MongoDB que já foram compartilhadas ainda estiverem ativas, troque-as no Atlas e atualize a variável no Render.

Depois de mudar qualquer variável no Static Site, é preciso fazer **redeploy** (Manual Deploy → Deploy latest commit), porque o `VITE_API_URL` é embutido no build. No Web Service, mudar variável reinicia o serviço sozinho.

### Conta e painel Admin

1. No ambiente do **Web Service**, configure `ADMIN_EMAIL` e `ADMIN_PASSWORD` juntos. A senha deve ter entre 12 e 128 caracteres; mantenha os dois valores somente no Render ou no `.env` local, nunca no frontend ou no repositório.
2. No próximo boot, se o e-mail ainda não existir, o servidor cria a conta `Administrador` com o papel Admin. Se a conta já existir, o servidor atribui o papel Admin e define a senha para o valor de `ADMIN_PASSWORD`.
3. Entre com essa conta por e-mail/senha (ou Google, se já vinculado). O perfil Admin abre diretamente o painel de gestão, com métricas e listas paginadas de logins, obras e orçamentos/itens. Também pode criar/editar contas de usuário, redefinir senhas e desativar ou reativar acessos. O servidor valida o papel salvo no banco em cada rota administrativa; não é possível se tornar Admin enviando um campo no cadastro público. Admins e contas de demonstração não podem ser alterados pela gestão de contas.
4. Enquanto `ADMIN_EMAIL` e `ADMIN_PASSWORD` estiverem configurados, cada inicialização do backend reaplica essa senha à conta Admin. Depois de confirmar o acesso, remova as duas variáveis do ambiente; o papel Admin e a senha já definida permanecem no banco. Não use uma conta de demonstração como `ADMIN_EMAIL`.

Ao criar uma conta pelo painel, o Admin define uma senha inicial e deve compartilhá-la com a pessoa por um canal seguro; o sistema não envia e-mail. A redefinição administrativa define uma nova senha diretamente, armazena somente o hash e encerra as sessões anteriores. “Excluir cadastro” desativa o login e invalida as sessões, mas preserva obras e orçamentos históricos; o Admin pode reativar o acesso depois. Isso não é uma solicitação de exclusão/anonimização de dados pessoais.

O painel inclui as contas de demonstração nas métricas e listas, mas não permite alterá-las. As operações normais de obras e orçamentos continuam limitadas à conta autenticada. A recuperação por e-mail e os avisos de novo IP dependem da configuração SMTP completa. Não há upload de arquivos. A assinatura opcional pelo Asaas está descrita abaixo e não bloqueia os recursos atuais.

### Login com Google

1. No Google Cloud Console, configure a tela de consentimento OAuth e crie um cliente OAuth do tipo **Aplicativo da Web**.
2. Em **Origens JavaScript autorizadas**, adicione a URL pública exata do Static Site no Render e, para desenvolvimento, `http://localhost:5173`.
3. Copie o ID do cliente (não o segredo) para `GOOGLE_CLIENT_ID` no Web Service e `VITE_GOOGLE_CLIENT_ID` no Static Site. Os dois valores devem ser idênticos. O login usa o fluxo do Google Identity Services e o servidor verifica a credencial; não é necessário guardar `GOOGLE_CLIENT_SECRET`.
4. Faça redeploy do front e confirme que o botão “Continuar com Google” aparece na tela de login. Sem essas variáveis, o login por e-mail e senha continua disponível.

O acesso Google aceita apenas e-mails verificados. Se já existir uma conta com o mesmo e-mail verificado, o login vincula essa identidade Google à conta existente; uma identidade Google diferente já vinculada resulta em conflito, sem substituir a associação.

### Preparação futura para Google Play

O app atual é web/PWA; configurar o login Google não publica automaticamente um aplicativo Android. Para uma publicação futura será preciso escolher um identificador Android (package name), decidir entre uma Trusted Web Activity (TWA) e um app nativo, preparar a política de privacidade e a ficha de segurança de dados, gerar os assets da loja e configurar a assinatura. O login Android poderá exigir configuração OAuth própria com o package name e as impressões digitais SHA-1 das chaves de assinatura. Esses dados ainda não foram inventados nem adicionados ao Render; devem ser definidos quando o formato do app Android e a conta Play Console estiverem prontos.

### Como diagnosticar

1. Abra `<URL-do-back-end>/api/health` no navegador. Se responder JSON com `status: "ok"` (e `db: "connected"` quando o MongoDB está ligado), o back-end está no ar e conectado.
2. Se `/api/health` retornar **Not Found** (página 404 do Render) ou a página do front: o back-end está fora do ar, ou a URL usada não é a do Web Service — confira o nome/URL do serviço no Render.
3. Se o front mostrar “A API não respondeu em JSON” ao entrar no modo Demonstração ou ao criar conta: a `VITE_API_URL` não está configurada (ou está errada) no Static Site, e o front chamou o próprio Static Site, que devolveu a página HTML em vez de JSON. Ajuste a variável e faça redeploy do Static Site.
4. Contas antigas sem senha não podem mais entrar com e-mail e WhatsApp. Os registros e e-mails existentes continuam no banco `CalculoObras` até que sejam removidos manualmente; faça e verifique um backup antes de limpar esse banco. Uma sessão antiga ainda autenticada pode definir senha pela tela. Para atualizar a API, faça redeploy do **Web Service** a partir do commit mais recente da branch `main`, confirme **Root Directory: `server`** e **Start Command: `npm start`**, e confira se `VITE_API_URL` aponta para esse serviço. O redeploy do Static Site sozinho não atualiza a API.

## Assinatura opcional pelo Asaas

Planos aprovados, sempre definidos no servidor (o navegador envia só o `planId`):

| Plano | Valor | Ciclo Asaas |
|---|---:|---|
| Mensal | R$ 19,90 | `MONTHLY` |
| Semestral | R$ 99,90 | `SEMIANNUALLY` |
| Anual | R$ 159,90 | `YEARLY` |

Fluxo: conta autenticada (demo não contrata) → backend cria/reusa o cliente Asaas → cria Checkout recorrente de cartão (`POST /v3/checkouts`, `chargeTypes: ["RECURRENT"]`) → usuário paga na página do Asaas → webhook autenticado confirma e grava plano/status/período no usuário. O retorno `successUrl` **não** confirma pagamento. Cancelar na aba Assinatura chama `DELETE /v3/subscriptions/{id}` somente para a assinatura da própria conta e interrompe novas cobranças, preservando o período já pago registrado.

**Limitação deliberada:** nesta etapa a assinatura é opcional e **não bloqueia nenhum recurso atual**. Não há gate por plano; qualquer bloqueio futuro exige decisão expressa e comunicação prévia.

### Configurar Render + Asaas

1. **Sandbox primeiro:** crie conta/chave separadas no Sandbox Asaas. No Web Service do Render (backend), configure `ASAAS_ENV=sandbox`, `ASAAS_API_KEY` da chave Sandbox e `ASAAS_WEBHOOK_TOKEN` com um segredo próprio de pelo menos 16 caracteres. Nunca use a chave da API como token do webhook e nunca coloque esses valores no front, no Git ou no chat.
2. No Asaas (mesmo ambiente da chave), cadastre o webhook para `https://<URL-do-backend>/api/billing/webhook`, com o mesmo valor de `ASAAS_WEBHOOK_TOKEN` como token de autenticação (`authToken`; o Asaas o envia no header `asaas-access-token`). Selecione ao menos: `CHECKOUT_PAID`, `CHECKOUT_CANCELED`, `CHECKOUT_EXPIRED`, `SUBSCRIPTION_CREATED`, `SUBSCRIPTION_UPDATED`, `SUBSCRIPTION_INACTIVATED`, `SUBSCRIPTION_DELETED`, `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED`, `PAYMENT_OVERDUE`, `PAYMENT_REFUNDED`, `PAYMENT_CHARGEBACK_REQUESTED` e `PAYMENT_CHARGEBACK_DISPUTE`. Prefira envio sequencial quando disponível; o endpoint é idempotente pelo `id` do evento.
3. Confira `CLIENT_URL` no backend com a origem HTTPS exata do front (usada nos callbacks do checkout) e `VITE_API_URL` no Static Site. Faça deploy do backend e do front a partir do mesmo commit aprovado.
4. Teste no Sandbox com conta comum: assinar cada plano confere valor/ciclo, pagar, aguardar webhook, conferir status/período, reenviar o mesmo evento (não pode duplicar efeito), cancelar e conferir que novas cobranças param. Só então troque para `ASAAS_ENV=production`, chave de produção e webhook de produção — Sandbox e produção têm contas, chaves e webhooks separados.
5. **SMTP continua necessário antes de vender:** configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` e `MAIL_FROM` no backend e teste “esqueci a senha” ponta a ponta. Sem SMTP completo, a recuperação retorna 503; cliente pagante sem recuperar senha vira suporte/reembolso.

Sem `ASAAS_API_KEY` + `ASAAS_WEBHOOK_TOKEN`, o app continua funcionando e a tela informa que a contratação não está configurada; checkout responde 503. Se só um dos dois estiver presente, o backend recusa iniciar para não vender sem confirmação por webhook.


## Deploy no Render (conta da Fox Tail)

### 1. Banco de dados
No Render, crie um **MongoDB** (ou use um cluster no MongoDB Atlas) e copie a string de conexão.

### 2. Backend — Web Service
- **Repository:** `Wilquer82/Calculadora-de-Obras`, **Root Directory:** `server`
- **Build Command:** `npm install`
- **Start Command:** `npm start`
- **Environment:** `Node`
- Variáveis de ambiente:
  - `MONGODB_URI` — string de conexão do MongoDB
  - `SESSION_SECRET` — segredo aleatório de pelo menos 32 caracteres (no Blueprint, pode ser gerado pelo Render)
  - `CLIENT_URL` — URL primária do Static Site no Render
  - `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` e `MAIL_FROM` — configure todos para habilitar recuperação de senha e avisos de novo IP (opcional)
  - `ASAAS_API_KEY`, `ASAAS_ENV` (`sandbox` ou `production`) e `ASAAS_WEBHOOK_TOKEN` — assinatura opcional; chave e token juntos, somente no backend
  - `PORT` — o Render define sozinho; o servidor já lê `process.env.PORT`

### 3. Frontend — Static Site
- **Repository:** `Wilquer82/Calculadora-de-Obras`, **Root Directory:** `client`
- **Build Command:** `npm install && npm run build`
- **Publish Directory:** `dist`
- Variável de ambiente (no build):
  - `VITE_API_URL` — URL primária do Web Service no Render, sem `/api` no final

Ou use o `render.yaml` na raiz (Blueprint): no Render, **New → Blueprint**, aponte para este repositório e preencha `MONGODB_URI` e `SESSION_SECRET`. Depois ajuste `CLIENT_URL` no web service e `VITE_API_URL` no static site com as URLs geradas.

### 4. Conferir
1. Abra o frontend e cadastre-se com nome, e-mail, WhatsApp e senha.
2. Faça um cálculo de parede e adicione ao orçamento.
3. Envie o orçamento no WhatsApp (cliente e profissional).
4. No diretório `client`, execute `npm test` para verificar os casos cobertos das fórmulas.

## API (resumo)

- Login, cadastro e login com Google definem um cookie de sessão `HttpOnly` e retornam `{user}`; não retornam nem aceitam JWT Bearer. As chamadas do navegador incluem o cookie. Requisições autenticadas `POST`, `PUT`, `PATCH` e `DELETE` também exigem `X-CSRF-Token`, obtido em `GET /api/auth/csrf`.
- `POST /api/auth/register` `{name, email, whatsapp, password}` → `{user}`
- `POST /api/auth/login` `{email, password}` → `{user}`
- `POST /api/auth/google` `{credential}` → `{user}` (requer `GOOGLE_CLIENT_ID`)
- `POST /api/auth/demo` → `{user}` e cookie de sessão de demonstração
- `GET /api/auth/csrf`, `GET /api/auth/me` (cookie de sessão)
- `POST /api/auth/logout` (cookie de sessão + CSRF)
- `POST /api/auth/password-reset` `{email}` e `POST /api/auth/password-reset/confirm` `{token, password}` (a confirmação usa link de uso único com expiração)
- `PUT /api/auth/password` `{password}` (cookie de sessão + CSRF) → define a senha da conta autenticada
- `GET /api/admin/overview` (cookie de sessão Admin) → contagens de contas, obras e orçamentos, incluindo demonstrações
- `GET /api/admin/users?page=1&limit=20`, `GET /api/admin/obras?page=1&limit=20`, `GET /api/admin/budgets?page=1&limit=20` (cookie de sessão Admin; `limit` máximo 50)
- `POST /api/admin/users` `{name, email, whatsapp, password}`, `PUT /api/admin/users/:id` `{name, email, whatsapp}`, `PUT /api/admin/users/:id/password` `{password}`, `PATCH /api/admin/users/:id/status` `{isActive}`, `DELETE /api/admin/users/:id` (cookie de sessão Admin + CSRF; exclusão lógica/desativação, mantendo dados históricos)
- `GET /api/admin/budgets/:id` (cookie de sessão Admin) → orçamento, itens e totais
- `GET/POST /api/obras`, `GET/PUT/DELETE /api/obras/:id`
- `GET/POST /api/budgets`, `GET/PUT/DELETE /api/budgets/:id`
- `POST /api/budgets/:id/items`, `DELETE /api/budgets/:id/items/:itemId`
- `GET /api/billing/plans` → planos, `optional: true`, `configured`
- `GET /api/billing/subscription` (cookie) → status/plano/período da própria conta
- `POST /api/billing/checkout` `{planId}` (cookie + CSRF) → `{checkoutUrl}` do Asaas; preço vem do servidor
- `POST /api/billing/cancel` (cookie + CSRF) → cancela só a assinatura da própria conta
- `POST /api/billing/webhook` (header `asaas-access-token`) → confirmação idempotente do Asaas
- `GET /api/health`
