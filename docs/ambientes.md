# Ambientes — staging × produção (Fase 2 · Versão 2.0.0)

Este documento registra como os dois ambientes do WeFinance se
organizam. Ele é a fonte da verdade da configuração de deploy junto do
`vercel.json` versionado: um ambiente novo nasce só do repositório mais
as variáveis guardadas no cofre seguro — nunca de valores colados em
chat, documento ou vídeo.

## O desenho

```text
  PR (branch) ──► CI ──► STAGING: app candidato + Supabase de staging
                         + dados 100% fictícios (seed versionado)
                                        │ QA + vídeo + OK
                                        ▼
  merge na main ───────► PRODUÇÃO: app + Supabase real + dados reais
```

| | Staging | Produção |
|---|---|---|
| Papel | testar sem risco | usuários reais |
| Código | branch/PR candidato | `main` |
| Banco | projeto Supabase próprio (`wefinance-staging`, sa-east-1) | projeto Supabase real (`nossas-financas`, sa-east-1) |
| Dados | seed fictício versionado (`supabase/seed/staging_seed.sql`) | dados reais — nunca copiados para staging |
| Endereço | endereço próprio do ambiente Preview/staging da Vercel (a decisão D9 sobre o domínio do Meu Controle segue com os sócios; até lá, staging não usa o domínio de produção nem o do Meu Controle) | https://we-finance-flame.vercel.app |
| E-mail | desligado ou caixas de teste dos sócios | provedor real |
| Pluggy | credenciais/itens de teste | credenciais reais (validação na 2.1.0) |

Regras que não mudam:

- **Nenhuma credencial de produção existe em staging, e vice-versa.**
  Cada ambiente tem suas próprias variáveis, com valores guardados no
  cofre seguro e cadastrados no painel da Vercel por ambiente.
- **Staging é descartável por desenho:** pode ser apagado e recriado
  do zero (migrations + seed) sem perda. O gate de migrations do CI
  prova essa recriação a cada PR.
- **Produção só muda no passo de promoção** (ritual abaixo), com
  migrations aditivas já provadas em staging e em banco descartável.

## Variáveis por ambiente (nomes — valores nunca neste documento)

As variáveis são as do `.env.example`. Cada ambiente cadastra as suas:

| Variável | Staging | Produção |
|---|---|---|
| `DATABASE_URL` | projeto `wefinance-staging` (pooler de transação, porta 6543) | projeto real (pooler de transação, porta 6543) |
| `NEXTAUTH_SECRET` | valor próprio de staging | valor próprio de produção |
| `NEXTAUTH_URL` | endereço do staging | https://we-finance-flame.vercel.app |
| `PLUGGY_CLIENT_ID` / `PLUGGY_CLIENT_SECRET` / `PLUGGY_ITEM_IDS` | itens de teste/sandbox | itens reais |
| `PLUGGY_SYNC_EMAILS` | sócios (teste) | donos das contas conectadas |
| `RESEND_API_KEY` / `EMAIL_FROM` | vazio ou caixa de teste | provedor real |
| `ALLOWED_SIGNUP_EMAILS` | sócios/testadores | **vazia = cadastro aberto (venda)**; com lista = só beta fechado — ver `.env.example` (VENDA-03) |
| `ALLOW_STAGING_SEED` | `1` só na hora de rodar o seed | **nunca definida** |
| `SEED_STAGING_PASSWORD` | senha dos usuários fictícios | **nunca definida** |

Na Vercel, cadastre cada variável no ambiente certo (Production ×
Preview) — variável de produção nunca entra no Preview. O
`vercel.json` versionado fixa framework e comandos (`npm ci` +
`npm run build`); o restante da configuração vive no painel e está
descrito aqui.

## Montar (ou remontar) o staging do zero

1. Criar o projeto Supabase `wefinance-staging` (região sa-east-1) e
   guardar a `DATABASE_URL` dele **no cofre seguro**.
2. Aplicar a cadeia completa de migrations no banco novo:
   `npm run migrar -- --dry` (confere o que falta) e `npm run migrar`.
3. Carregar os dados fictícios: `ALLOW_STAGING_SEED=1 npm run seed:staging`
   (o runner recusa a URL de produção e exige a confirmação explícita;
   rodar de novo restaura os números de referência sem duplicar).
4. Na Vercel, garantir o ambiente Preview/staging apontando para esse
   banco, com as variáveis da tabela acima.
5. Conferir: login com um usuário fictício do seed, telas principais
   respondendo e o gate `migrations` do CI verde no PR.

## Ritual de promoção staging → produção (cada versão)

1. Branch da versão → PR → CI verde (testes, auditoria de
   dependências, gate de segredos e gate de migrations/seed).
2. Deploy no staging; QA completo em staging com o roteiro da versão.
3. **Vídeo de registro da rodada** gravado em staging.
4. OK de Gabriel sobre o PR validado → merge na `main`.
5. Migrations da versão aplicadas em produção pelo runner oficial
   (`npm run migrar`, com `--dry` antes), sempre aditivas.
6. QA pós-merge na `main` + smoke test em produção com vídeo curto.
7. Relatório do marco para Gabriel com a versão pronta para o Clayton
   e documento de status atualizado.

Se qualquer passo falhar, a promoção para: produção continua na
versão anterior e a correção entra como nova rodada com vídeo.

## Gates de CI (`.github/workflows/ci.yml`)

| Job | O que trava |
|---|---|
| `test` | typecheck, suíte completa com cobertura e build (Node 22) |
| `audit` | vulnerabilidade de dependência **alta ou crítica** (`npm audit --audit-level=high`); severidades menores são reportadas sem travar |
| `secret-scan` | segredo no código ou no histórico (gitleaks; placeholders fictícios permitidos por regex em `.gitleaks.toml`) |
| `migrations` | cadeia de migrations quebrada, seed não idempotente, número central divergente ou app sem responder contra o banco semeado |

## Pendências registradas (decisões dos sócios)

- **D9 (domínio do staging):** até os sócios decidirem o destino do
  app antigo do Meu Controle, o staging usa endereço próprio do
  ambiente Preview/staging. Se D9 for aprovada, o domínio
  usemeucontrole.app passa a apontar para o staging e esta página é
  atualizada na mesma mudança.
- **Conta/time da Vercel:** a produção está identificada e saudável;
  o mapa do painel (conta/time e variáveis por ambiente) é confirmado
  na montagem do staging, sem tocar nas variáveis de produção.
- **Plano da conta Supabase:** a viabilidade do segundo projeto foi
  confirmada somente leitura em 18/12/2026 (1 projeto ativo hoje;
  limite oficial do plano gratuito: 2 projetos ativos — fonte:
  documentação de billing do Supabase). Confirmar o plano real no
  dashboard na hora de criar: no gratuito, o staging ocupa a 2ª vaga
  e pode pausar após 1 semana de inatividade; no Pro, o segundo
  projeto custa o compute dele.
