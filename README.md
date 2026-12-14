# Chess Arbiter — Gestão de Torneios e Mesas de Xadrez

Sistema web responsivo para arbitragem de torneios de xadrez em tempo real, com importação oficial do **Chess-Results** e planilhas **Excel (.xlsx)**, distribuição de mesas por árbitro, lançamento rápido de resultados em campo, painel de conferência ao vivo (**Lista**, **Mapa de Mesas** e **Showroom**) e histórico auditável.

## Funcionalidades

- **Autenticação e Controle de Acesso (RBAC)**: Login com Google ou E-mail/Senha via Firebase Authentication, com perfis de **Administrador**, **Árbitro Principal** e **Árbitro**.
- **Cadastro de Árbitros**: Pré-cadastro por e-mail Gmail/Google ou criação direta de credenciais; ao acessar com o Google cadastrado, o vínculo da conta é realizado automaticamente.
- **Gestão de Torneios**: Importação automática de metadados e lista de jogadores via URL do Chess-Results (`tnrXXXX.aspx`) ou via planilha Excel (`.xlsx`), além de cadastro manual.
- **Sincronização de Rodadas e Distribuição de Mesas**: Sincronização idempotente de emparceiramentos preservando resultados já lançados e atribuição individual ou por faixa de mesas (`ex.: 1 a 10`).
- **Mesas do Árbitro (Mobile-First)**: Lançamento rápido de resultados (`1 - 0`, `½ - ½`, `0 - 1`, `WO 1-0`, `WO 0-1`, `2× WO`), busca por mesa/jogador e filtro de pendências.
- **Painel de Conferência (Tempo Real)**: Acompanhamento ao vivo com KPIs, visualização em **Tabela (Desktop) / Cards (Mobile)**, **Mapa de Mesas** colorido por status e modo **Showroom** com placar em carrossel automático a cada 5 segundos.
- **Histórico e Exportação**: Log auditável de alterações de resultado com exportação para Excel (`.xlsx`) e limpeza controlada para administradores/árbitros principais.

## Arquitetura do Projeto

```text
├── api/                         # Funções Serverless para Vercel (/api/*)
│   ├── health.ts                # GET  /api/health
│   └── chess-results/
│       ├── import.ts            # POST /api/chess-results/import
│       └── pairings.ts          # POST /api/chess-results/pairings
├── lib/
│   └── chessResults.ts          # Lógica compartilhada de validação e scraping do Chess-Results
├── src/
│   ├── components/              # Views e componentes da interface React
│   ├── lib/firebase.ts          # Inicialização do Firebase (com suporte a env vars VITE_FIREBASE_*)
│   ├── types.ts                 # Tipagens TypeScript do domínio
│   └── utils/                   # Utilitários de Excel e formatação
├── server.ts                    # Servidor Express para desenvolvimento local (npm run dev)
├── vercel.json                  # Configuração de build Vite + rewrites SPA da Vercel
├── firestore.rules              # Regras de segurança do Cloud Firestore
├── firebase-applet-config.json  # Configuração padrão do projeto Firebase
└── .env.example                 # Modelo de variáveis de ambiente opcionais
```

## Desenvolvimento Local

1. Instale as dependências:
   ```bash
   npm install
   ```
2. Inicie o servidor de desenvolvimento (Frontend Vite + API Express na porta `3000`):
   ```bash
   npm run dev
   ```
3. Para validar tipagem e build de produção:
   ```bash
   npm run lint
   npm run build
   ```

## Deploy no GitHub + Vercel

### 1. Publicar no GitHub
Envie o repositório completo para o GitHub (incluindo `api/`, `lib/`, `src/`, `vercel.json`, `package.json`, `tsconfig.json`, `vite.config.ts` e `firebase-applet-config.json`).

### 2. Importar o Projeto na Vercel
1. Acesse [vercel.com](https://vercel.com) e clique em **Add New → Project**.
2. Conecte sua conta do GitHub e selecione o repositório do **Chess Arbiter**.
3. A Vercel reconhecerá automaticamente o `vercel.json` e o preset **Vite**:
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
4. As rotas `/api/health`, `/api/chess-results/import` e `/api/chess-results/pairings` serão publicadas automaticamente como **Vercel Serverless Functions**.
5. *(Opcional)* Caso deseje apontar para outro projeto Firebase sem editar `firebase-applet-config.json`, adicione em **Settings → Environment Variables** na Vercel as variáveis listadas em `.env.example` (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_FIRESTORE_DATABASE_ID`).
6. Clique em **Deploy**.

### 3. Configurar Domínio Autorizado no Firebase (Obrigatório após o deploy)
Para que o login com **Google** e **E-mail/Senha** funcione no domínio publicado pela Vercel:
1. Abra o [Firebase Console](https://console.firebase.google.com/) e selecione o seu projeto.
2. Vá em **Authentication → Settings → Authorized domains** (Domínios autorizados).
3. Clique em **Add domain** e adicione o domínio gerado pela Vercel (ex.: `seu-projeto.vercel.app` e, se usar domínio próprio, adicione-o também).
4. Em **Authentication → Sign-in method**, certifique-se de que **Google** e **E-mail/Senha** estejam ativados.

### 4. Regras de Segurança do Firestore
As regras de acesso estão versionadas em `firestore.rules`. Caso utilize um novo projeto Firebase, aplique o conteúdo de `firestore.rules` na aba **Firestore Database → Rules** (ou via Firebase CLI com `firebase deploy --only firestore:rules`).
