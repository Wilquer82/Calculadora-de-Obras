# Calculadora de Obra

App MERN para mestre de obras e construtores calcularem materiais e montarem orçamentos — parede/muro, concreto, ferragem, colunas, fundação, vigas, laje, escada, telhado, instalações e mais — com orçamentos avulsos, por parte de obra e empreita, login por nome, e-mail e WhatsApp, e envio do orçamento no WhatsApp com cópia para o profissional.

> **Aviso:** os resultados são uma estimativa de quantitativo, não dimensionamento estrutural. Muro de arrimo acima de 1,5 m exige projeto estrutural de engenheiro com ART. Nenhum preço de material vem embutido: todos os preços são digitados pelo usuário.

## O que tem

- **24 calculadoras** em `client/src/calculations.js`: parede, concreto, reboco, contrapiso, ferragem, colunas, fundação, vigas, laje, escada, piso, chapisco, pintura, telhado, gesso, azulejo, impermeabilização, fossa/caixa d'água, elétrica, hidráulica, madeira/escoramento, terraplanagem, mão de obra e muro de arrimo.
  - Parede/muro abate portas, janelas e portões e inclui colunas de canto/intermediárias, viga de amarração, baldrame e verga/contraverga.
  - Decimais com vírgula funcionam (`0,975` = 0,975 m³, não 975). Margem de perda ajustável de 5% a 10%.
- **Login sem senha:** cadastro e entrada com nome, e-mail e WhatsApp; sessão JWT de 30 dias. Cada usuário só vê as suas obras, orçamentos e empreitas.
- **Modo Demonstração:** entra sem cadastro, numa conta de demonstração, limitado a **15 orçamentos** (o back-end recusa o 16º com aviso em pt-BR e o front-end mostra o contador “X de 15 orçamentos” e desabilita o botão de salvar ao atingir o limite). Usuários com conta própria não têm limite.
- **Obras e orçamentos:** obra com cliente e profissional; orçamento avulso, por parte/etapa de obra ou empreita (mão de obra por etapa, por m² ou valor fechado, com prazo). Modo "Mostrar ao cliente".
- **WhatsApp:** envio do orçamento com prévia do texto, só ao cliente, só ao profissional ou aos dois (cópia para o profissional).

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
npm install
npm run dev
```

## Como está configurado o banco

- **Banco:** MongoDB, acessado pelo back-end com **Mongoose** (`server/index.js`). Não há banco no front-end: o Static Site só faz chamadas HTTP para o back-end.
- **Conexão:** o back-end lê a string de conexão da variável de ambiente **`MONGODB_URI`** (Render ou MongoDB Atlas) e seleciona explicitamente o banco **`CalculoObras`**, mesmo que a URI não tenha o nome do banco no caminho. MongoDB cria o banco quando a aplicação grava o primeiro documento. Sem `MONGODB_URI`, o servidor não conecta e nenhuma rota de login, demonstração, obra ou orçamento funciona.
- **Dados existentes:** apontar o app para `CalculoObras` não apaga o banco anterior; ele permanece no cluster, mas não será usado por esta versão do app. Exclua-o manualmente no Atlas somente depois de confirmar que não precisa dos dados e ter um backup.
- **Sessão:** o login é sem senha (nome, e-mail e WhatsApp) e gera um JWT de 30 dias, assinado com **`SESSION_SECRET`**. Cada usuário só vê as suas obras, orçamentos e empreitas. O modo Demonstração usa uma conta compartilhada (`demo@calculadora-de-obra.local`, `isDemo: true`), limitada a 15 orçamentos.
- **URLs:** o back-end lê **`CLIENT_URL`** (URL do front, usada no CORS). O front lê **`VITE_API_URL`** no momento do build (URL do back-end, **sem `/api` no final** — o código já acrescenta `/api` em cada chamada).

### O que conferir no Render

| Serviço | Onde | Variáveis |
|---|---|---|
| Web Service (back-end) | Dashboard do Render → serviço do back-end → **Environment** | `MONGODB_URI` (string do MongoDB), `SESSION_SECRET` (segredo longo), `CLIENT_URL` (URL do front, ex.: `https://calculadora-de-obras.onrender.com`) |
| Static Site (front) | Dashboard do Render → Static Site → **Environment** | `VITE_API_URL` (URL do back-end, ex.: `https://calculadora-de-obra-api.onrender.com`, sem `/api` no final) |

Depois de mudar qualquer variável no Static Site, é preciso fazer **redeploy** (Manual Deploy → Deploy latest commit), porque o `VITE_API_URL` é embutido no build. No Web Service, mudar variável reinicia o serviço sozinho.

### Como diagnosticar

1. Abra `<URL-do-back-end>/api/health` no navegador. Se responder JSON com `status: "ok"` (e `db: "connected"` quando o MongoDB está ligado), o back-end está no ar e conectado.
2. Se `/api/health` retornar **Not Found** (página 404 do Render) ou a página do front: o back-end está fora do ar, ou a URL usada não é a do Web Service — confira o nome/URL do serviço no Render.
3. Se o front mostrar “A API não respondeu em JSON” ao entrar no modo Demonstração ou ao criar conta: a `VITE_API_URL` não está configurada (ou está errada) no Static Site, e o front chamou o próprio Static Site, que devolveu a página HTML em vez de JSON. Ajuste a variável e faça redeploy do Static Site.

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
  - `SESSION_SECRET` — um segredo longo e aleatório
  - `CLIENT_URL` — URL do frontend no Render (ex.: `https://calculadora-de-obra.onrender.com`)
  - `PORT` — o Render define sozinho; o servidor já lê `process.env.PORT`

### 3. Frontend — Static Site
- **Repository:** `Wilquer82/Calculadora-de-Obras`, **Root Directory:** `client`
- **Build Command:** `npm install && npm run build`
- **Publish Directory:** `dist`
- Variável de ambiente (no build):
  - `VITE_API_URL` — URL do backend no Render (ex.: `https://calculadora-de-obra-api.onrender.com`, sem `/api` no final)

Ou use o `render.yaml` na raiz (Blueprint): no Render, **New → Blueprint**, aponte para este repositório e preencha `MONGODB_URI` e `SESSION_SECRET`. Depois ajuste `CLIENT_URL` no web service e `VITE_API_URL` no static site com as URLs geradas.

### 4. Conferir
1. Abra o frontend, cadastre-se com nome, e-mail e WhatsApp e entre.
2. Faça um cálculo de parede e adicione ao orçamento.
3. Envie o orçamento no WhatsApp (cliente e profissional).

## API (resumo)

- `POST /api/auth/register` `{name, email, whatsapp}` → `{token, user}`
- `POST /api/auth/login` `{email, whatsapp}` → `{token, user}`
- `GET /api/auth/me` (Bearer)
- `GET/POST /api/obras`, `GET/PUT/DELETE /api/obras/:id`
- `GET/POST /api/budgets`, `GET/PUT/DELETE /api/budgets/:id`
- `POST /api/budgets/:id/items`, `DELETE /api/budgets/:id/items/:itemId`
- `GET /api/health`
