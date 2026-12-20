# We Finance

Aplicação de controle financeiro para o casal — feita para organizar, no mesmo
lugar, as contas **da Casa**, as **Pessoais** de cada um e as **PJ** de cada um.
Puxa saldos e extratos automaticamente via **Open Finance** (Pluggy / Meu Pluggy)
e também aceita lançamentos manuais.

Hospedada na Vercel com banco Postgres gerenciado (Supabase) — acessível do PC
e do celular de qualquer lugar, com login.

> **Nota:** as seções abaixo ainda descrevem a versão anterior (local, SQLite).
> Uma revisão completa do README está pendente após a migração para Supabase/Vercel.

---

## Índice

1. [Como funciona a organização (Casa / Pessoal / PJ)](#1-como-funciona-a-organização)
2. [O que você precisa antes de começar](#2-o-que-você-precisa-antes-de-começar)
3. [Passo A — Conectar os bancos no Meu Pluggy](#3-passo-a--conectar-os-bancos-no-meu-pluggy)
4. [Passo B — Pegar as credenciais no Dashboard Pluggy](#4-passo-b--pegar-as-credenciais-no-dashboard-pluggy)
5. [Passo C — Configurar o arquivo .env](#5-passo-c--configurar-o-env)
6. [Passo D — Rodar o app](#6-passo-d--rodar-o-app)
7. [Passo E — Primeiro uso](#7-passo-e--primeiro-uso)
8. [Acessar de outros aparelhos na rede de casa](#8-acessar-de-outros-aparelhos-na-rede-de-casa)
9. [Backup dos dados](#9-backup-dos-dados)
10. [Segurança](#10-segurança)
11. [O que já está pronto e o que vem nas próximas fases](#11-roadmap)
12. [Solução de problemas](#12-solução-de-problemas)

---

## Como os números são calculados

Duas fórmulas sustentam o painel. Se um número parecer errado, é aqui que se confere.

### Patrimônio líquido

```
Patrimônio líquido = ATIVOS − PASSIVOS

ATIVOS   = saldos positivos das contas (corrente, poupança, dinheiro, VA, VR)
         + saldos positivos das contas de investimento

PASSIVOS = saldos NEGATIVOS de conta (fatura de cartão, cheque especial)
         + saldo devedor dos parcelamentos
         + contas fixas do mês ainda em aberto
```

**Saldo devedor de um parcelamento = valor da parcela × parcelas que ainda não
venceram.** Não é o valor original do empréstimo (isso ignora tudo que já foi
amortizado) nem o total de parcelas (a que já venceu não é mais compromisso
futuro — ou foi paga, ou virou atraso, mas saiu do passivo).

Conta com saldo negativo é **passivo**, não ativo negativo. Somar tudo num balde
só daria o mesmo líquido, mas esconderia o tamanho da dívida: quem tem R$ 10.000
na conta e R$ 9.000 de fatura não tem simplesmente "R$ 1.000" — tem R$ 10.000 de
ativo e R$ 9.000 de dívida, e isso muda a leitura.

Código: [`src/lib/patrimonio.ts`](src/lib/patrimonio.ts) (função pura, sem I/O) e
[`tests/unit/patrimonio.test.ts`](tests/unit/patrimonio.test.ts). O card do painel
abre com o detalhamento item a item, para dar para auditar sem sair da tela.

### Resumo do mês

```
Sobra = ENTROU − SAIU − GUARDADO

ENTROU   = salário + VA + VR + investimentos + outras entradas   (= todas as receitas)
SAIU     = parcelas + contas fixas em aberto + outros gastos
GUARDADO = aportes em metas
```

O resumo só conta o que foi **lançado** no mês. Saldo parado em conta não aparece
ali — ele está no patrimônio. Investimento fica dentro de "entrou", e não em
"guardado": aportes lançados como receita numa conta de investimento contam como
entrada. Já **transferir** dinheiro entre contas (ver abaixo) não entra em
"entrou" nem em "saiu" — é só o dinheiro mudando de lugar.

Código: `resumoDoMes` em [`src/lib/rules.ts`](src/lib/rules.ts).

### Dividir gastos e acerto do mês (1.1.0)

Ao lançar um gasto (ou receita), dá para **dividir com 1 a 3 pessoas** — membros
da casa ou gente de fora, por nome. Sem valor fixo, a parte é automática (divide
igualmente, com os centavos de resto ficando com quem lançou); com valor fixo, a
pessoa fica com aquele valor e o resto divide entre os demais.

A divisão **não muda o lançamento nem a fatura**: ela só alimenta o acerto. Em
compra parcelada, divide-se o valor de **cada parcela** (uma TV de R$ 300 em 2x
dividida com uma pessoa gera R$ 75 de acerto em cada mês).

Na tela **Dividir gastos** fica o **acerto do mês**: por pessoa, quanto há a
receber e a pagar, os itens com total e parte, o botão "Marcar como acertado" e
uma mensagem de WhatsApp editável (item, data, total, parte, saldo do mês, chave
Pix opcional cadastrada em **Minha casa** e link de acompanhamento). Nada é
enviado sem a pessoa confirmar no WhatsApp.

Código: [`src/lib/divisao.ts`](src/lib/divisao.ts) (regras puras) e
[`tests/unit/divisao.test.ts`](tests/unit/divisao.test.ts).

### Transferências entre contas (1.1.0)

Transferir é mover dinheiro de uma conta para outra — inclusive para
investimento/reserva (CDI, cofrinho) e entre as divisões Casa/Pessoal/PJ.
Tecnicamente são **dois lançamentos ligados** (`type = 'transfer'`, um de saída
e um de entrada), e é o tipo que garante a neutralidade: todas as somas do
painel filtram `income`/`expense`, então transferência nunca infla receita,
despesa, limite ou sobra. Ela aparece no extrato das duas contas e ajusta os
saldos das contas manuais (conta da Pluggy segue com o saldo do banco).

Dá para **programar** a transferência para antes do vencimento de uma conta a
pagar (ex.: sair do CDI um dia antes do débito) — ela executa na data e, até
lá, nenhum saldo muda. Editar ou apagar uma transferência ajusta os dois lados
juntos, nunca um lado só.

### Cartões: fatura, cartões visuais e estorno (1.2.0)

Cada cartão de crédito guarda **limite, dia de fechamento e dia de
vencimento** (em Contas e cartões). Com isso o app monta as **faturas**
(aberta, fechada, vencida, parcial, paga e futuras): compra feita **depois do
fechamento cai na fatura seguinte**, e cada parcela do parcelamento entra na
fatura do seu mês. A fatura é sempre **derivada dos lançamentos** (nunca
gravada), pelas regras puras de [`src/lib/cartao.ts`](src/lib/cartao.ts) — as
mesmas que a prévia do lançamento usa, então o que a tela promete é o que o
servidor grava.

O cartão aparece **visual** no Início e em Contas e cartões: frente com
limite disponível, fatura atual e barra de uso do limite (com texto, nunca só
cor); tocar vira e mostra fechamento, vencimento e faturas futuras. Em Contas
e cartões, cada fatura lista suas compras e tem **Pagar fatura** (escolhe a
conta de origem; o pagamento é uma transferência, porque a compra já contou
como gasto na competência — pagar não gasta de novo). A fatura também entra
na tela **A pagar** como um item único no mês do vencimento, e o sino avisa
fatura vencida ou vencendo em até 3 dias.

**Estorno** é o crédito que o banco devolve no cartão (compra cancelada, por
exemplo): ele fica **ligado à compra original**, reduz a fatura dela (mesmo
que o estorno chegue depois; crédito excedente abate as faturas seguintes),
aparece identificado no extrato e **nunca conta como receita** — é um tipo
próprio (`type = 'estorno'`) que as views subtraem da despesa. Estorno
parcial é permitido até o valor da compra; se a compra era dividida, o
acerto do mês é recalculado proporcionalmente (e apagar o estorno devolve o
acerto ao combinado original).

### Captura rápida: frase, voz, câmera e OFX (1.3.0)

O "+ Lançar" ganhou três atalhos que preenchem o lançamento por você — sempre
com uma **prévia editável** ("Entendi ✓") e nada gravado sem confirmação:

- **Frase/voz:** escreva ou fale como no dia a dia ("pastel 13,50 ontem no
  cartão dividido com Ana"). O interpretador
  ([`src/lib/frase.ts`](src/lib/frase.ts)) entende valor (inclusive por
  extenso), descrição, data relativa (hoje/ontem/anteontem, dia do mês),
  conta/cartão, parcelas ("em 3x" = total; "3x de 100" = cada parcela),
  divisão com pessoa (metade automática ou parte fixa), transferência entre
  contas e conta fixa ("todo mês, vence dia 10"). O que a frase não diz, a
  prévia pede — o app não chuta em silêncio. A voz usa o reconhecimento do
  próprio navegador (Web Speech API); onde ele não existe, digitar a frase
  funciona igual.
- **Câmera:** boleto (código de barras ou linha digitável → valor e
  vencimento, com dígitos verificadores conferidos em
  [`src/lib/boleto.ts`](src/lib/boleto.ts)), carnê (parcelas lidas em
  sequência; iguais e mensais viram um parcelamento só) e cupom fiscal
  NFC-e pelo QR ([`src/lib/nfce.ts`](src/lib/nfce.ts): chave de acesso,
  valor do QR e, quando a rede permite, o valor total consultado na SEFAZ).
  A leitura usa o `BarcodeDetector` do navegador ou a biblioteca ZXing no
  próprio aparelho; enviar uma foto ou colar os números sempre funciona
  como plano B. Boleto não pago entra no **A pagar** com o vencimento lido.
- **OFX no Importar extrato:** além do CSV, o extrato OFX do banco entra
  estruturado, com **deduplicação por FITID** (o identificador único do
  lançamento no banco): importar o mesmo arquivo duas vezes não duplica
  nada. A prévia marca os duplicados (já importados ou repetidos no
  arquivo) antes de confirmar, usando a rota de prévia
  `/api/transacoes/importar/preview` — que não grava nada. Categorias por
  palavra-chave reaproveitam as regras de categorização existentes.

### Sobra de verdade, extrato em PDF e primeiros passos (1.4.0)

- **Sobra de verdade (Início):** responde "posso gastar?" com a conta
  visível ([`src/lib/saldo.ts`](src/lib/saldo.ts)):
  saldo nas contas − contas e parcelas a pagar até o fim do mês −
  faturas fechadas não pagas − fatura aberta (reserva do que já foi
  comprado). Gasto avulso já debitado do saldo não entra de novo (não
  subtrai duas vezes) e compra de cartão com fatura configurada entra
  pela fatura, nunca solta. "Pode gastar por dia" reparte a sobra
  pelos dias que faltam no mês. Abaixo, o que vence nos próximos 7
  dias e a projeção dos próximos meses só com compromissos já
  conhecidos (contas fixas e parcelas) — nenhuma receita inventada.
- **Gerar extrato em PDF** (tela "O que você quer extratar?",
  `/gerar-extrato`): escopos **Geral do período · Fatura específica ·
  Conta · Cartão · Divisão (Casa/Pessoal/PJ)**, período com atalhos
  Este mês / Mês anterior / Tudo ou datas livres, filtros **Tipo,
  Natureza (conta fixa/parcela/avulso/transferência/estorno), Status,
  Categoria** e busca por descrição ou categoria. A prévia e o arquivo
  saem dos mesmos itens e totais ([`src/lib/extrato.ts`](src/lib/extrato.ts),
  rota `/api/extrato/exportar`), então o total do PDF confere com a
  tela. Transferências e estornos aparecem identificados e são
  **neutros** nos totais de receita/gasto. O PDF da fatura traz
  fechamento, vencimento, total, pago e falta pagar. Saídas: PDF
  (gerado no servidor por [`src/lib/pdf.ts`](src/lib/pdf.ts), sem
  serviço externo), CSV para planilha e abrir para imprimir. Em
  Contas e cartões, cada fatura tem o atalho **PDF da fatura**.
- **Primeiros passos:** casa nova (sem conta ou sem lançamento) vê um
  guia curto no Início — criar conta, cadastrar cartão, lançar o
  primeiro gasto, convidar a pessoa e definir limites — com "Pular" em
  cada passo e "Não mostrar de novo". O progresso vem dos dados, não
  de cliques; casa que já usa a ferramenta nunca vê o guia. A escolha
  fica em `households.setup_completed_at` / `setup_dismissed_at`
  (migration `0021`).

### Rodada de correção da Fase 1 (teste geral)

O teste geral da Fase 1 (294 verificações de ponta a ponta) achou 13
pontos; esta rodada corrige os 10 acionáveis (a observação de RLS em 8
tabelas fica para a fase de segurança do Plano de Ação 2):

- **Câmera e voz liberadas:** o `Permissions-Policy` bloqueava
  câmera/microfone até na própria origem; agora `camera=(self),
  microphone=(self)`.
- **Tela de gerar extrato:** corrigido o contrato com `/api/cartoes`
  (a página esperava um array e a rota devolve `{ cartoes }`).
- **Importação move o saldo:** OFX/CSV agora aplicam o delta de saldo
  como qualquer lançamento (dedup continua sem mover; conta Pluggy
  segue o saldo do banco).
- **Apagar o pagamento reabre a fatura:** apagar a transferência do
  pagamento remove o registro em `card_payments`; editar o valor do
  pagamento acompanha a fatura e não passa do restante.
- **Cartão nasce configurado:** criar cartão pela tela grava limite,
  fechamento e vencimento (antes só editando depois).
- **`paid_at` é o fato "o dinheiro moveu":** lançamento avulso nasce
  pago (já debitou) e não vira "atrasado"; boleto lido e não pago nasce
  pendente com vencimento; marcar conta fixa, parcela ou boleto como
  pago **debita o saldo** (desmarcar devolve). Editar/apagar só ajusta
  o saldo de quem já moveu dinheiro, e compra com estorno ganha a mesma
  trava no A pagar que já tinha no Extrato. A migration `0022` faz o
  backfill dos avulsos manuais antigos.
- **Cadastro resiliente a e-mail:** se o envio da confirmação falhar, a
  conta é criada e a resposta é de sucesso, com **"Reenviar e-mail de
  confirmação"** na tela de entrada (`/api/auth/reenviar-confirmacao`,
  resposta sempre genérica e com rate limit).
- **Transação autocontida:** leituras dentro de transação usam o
  cliente da transação (sem deadlock em pool pequeno).
- **Patrimônio e totais:** a parcela do mês corrente ainda não paga
  conta como dívida (`v_installment_debt` na `0022`) e o total de
  transferências do extrato conta um lado só do par.

### Dinheiro

Valores são **centavos inteiros** no banco (`bigint`), nunca `float`. O sinal não
existe no armazenamento: `amount_cents` é sempre positivo e o sentido vem de
`transactions.type` (`income` / `expense` / `transfer` / `estorno`; em
transferência, a direção vem de `transfer_direction`). O sinal é aplicado uma
única vez, na exibição — ver [`src/lib/dinheiro.ts`](src/lib/dinheiro.ts).

---

## 1. Como funciona a organização

Tudo gira em torno de **Entidades**. Uma entidade é um "livro" onde as contas
ficam agrupadas. Existem três tipos:

- **Casa** — o que é compartilhado entre vocês dois (conta conjunta, cartão da casa…).
- **Pessoal** — de cada um individualmente (uma entidade Pessoal para você, outra para sua esposa).
- **PJ** — a empresa de cada um (um PJ para você, outro para ela, quantos precisar).

O seed inicial já cria: `Casa`, `Pessoal - <você>`, `Pessoal - <esposa>` e `PJ - <você>`.
Você pode criar/editar quantas entidades quiser na tela **Entidades**.

Cada **Conta** bancária (corrente, poupança, cartão, investimento, dinheiro em
espécie) pertence a uma entidade. Quando o app sincroniza com a Pluggy, as contas
chegam **sem entidade definida** — você classifica cada uma como Casa, Pessoal ou
PJ na tela **Contas**. Assim uma mesma conexão de banco pode ter contas separadas
por finalidade.

---

## 2. O que você precisa antes de começar

- **Node.js 22 ou superior** instalado (o app usa o SQLite embutido do Node 22).
  Baixe em https://nodejs.org (versão LTS). Confira com: `node -v`.
- **OU Docker** instalado (alternativa que não exige Node na máquina).
- Contas bancárias que participam do Open Finance (praticamente todos os bancos).
- ~15 minutos para o cadastro inicial na Pluggy.

> **Por que Pluggy?** O "Meu Pluggy" oferece a API de Open Finance **gratuita para
> uso pessoal**, sem prazo de expiração e sem limite de contas próprias, e é
> regulada pelo Banco Central. É o jeito de ter Open Finance de verdade sem custo.

---

## 3. Passo A — Conectar os bancos no Meu Pluggy

1. Acesse **https://meu.pluggy.ai** e crie uma conta (e-mail + senha).
2. Clique em **"Conectar Minha Conta"** e adicione cada banco que quer acompanhar
   (pessoais e PJ). Você faz o login/consentimento no próprio banco — só vocês
   conseguem fazer essa parte.
3. Repita para cada banco/conta (seus, da esposa, das empresas).

## 4. Passo B — Pegar as credenciais no Dashboard Pluggy

1. Acesse **https://dashboard.pluggy.ai** e crie uma conta.
2. Crie **uma Application** (uma só já basta para tudo).
3. Copie o **Client ID** e o **Client Secret** dessa Application.
4. Ainda no Dashboard, dentro da Application, escolha o conector **"Meu Pluggy"**,
   faça login com a conta do Meu Pluggy e **autorize cada conta** que você conectou
   no Passo A. (Sempre que conectar um banco novo no Meu Pluggy, repita este passo
   para vinculá-lo aqui.)

> O Dashboard mostra um "teste de 15 dias", mas isso vale só para recursos
> comerciais. Para uso pessoal via Meu Pluggy, **continua gratuito sem prazo**.

## 5. Passo C — Configurar o .env

Na pasta do projeto, copie o arquivo de exemplo e preencha:

```bash
cp .env.example .env
```

Abra o `.env` e preencha:

- `NEXTAUTH_SECRET` — uma chave aleatória. Gere com:
  ```bash
  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
  ```
- `PLUGGY_CLIENT_ID` e `PLUGGY_CLIENT_SECRET` — do Passo B.
- `USER1_*` e `USER2_*` — nome, e-mail e **senha** de cada um de vocês (é o login do app).
- `NEXTAUTH_URL` — deixe `http://localhost:3000` por enquanto (veja a seção 8 para acesso em rede).

## 6. Passo D — Rodar o app

### Opção 1 — Com Node (recomendada para o dia a dia)

```bash
npm install       # instala as dependências (uma vez)
npm run seed      # cria os usuários, entidades e categorias iniciais
npm run build     # gera a versão de produção
npm run start     # sobe o app em http://localhost:3000
```

Depois da primeira vez, para usar de novo basta `npm run start`.
Para desenvolver com recarga automática: `npm run dev`.

### Opção 2 — Com Docker (não precisa de Node instalado)

```bash
docker compose up -d --build
```

O app sobe em `http://localhost:3000`. O banco fica salvo na pasta `./data`
(mapeada para dentro do contêiner), então seus dados sobrevivem a reinícios.
Para parar: `docker compose down`.

## 7. Passo E — Primeiro uso

1. Abra `http://localhost:3000` e faça **login** com um dos usuários do `.env`.
2. Clique em **"Sincronizar com Pluggy"** no Painel. As contas e transações são
   puxadas para o banco local.
3. Vá em **Contas**: as contas sincronizadas aparecem num aviso amarelo
   ("sem entidade definida"). Classifique cada uma como Casa, Pessoal ou PJ.
4. Pronto — o Painel passa a mostrar o **patrimônio total** e o saldo agrupado por
   Casa / Pessoal / PJ, além das últimas transações.
5. Precisa lançar algo que não vem do banco (dinheiro em espécie, um acerto)?
   Use **Nova conta manual** e **Nova transação**.

> **Como os saldos se comportam**
> - **Conta manual** (carteira, dinheiro em espécie): o saldo é atualizado sozinho
>   a cada lançamento — você põe o saldo inicial e depois só registra as transações.
> - **Conta da Pluggy**: o saldo vem do próprio banco a cada sincronização; os
>   lançamentos não mexem nele.
> - **Cartão de crédito**: a Pluggy devolve a fatura como valor devido. O app
>   guarda esse valor **negativo**, para a dívida diminuir o patrimônio em vez de
>   aumentar.
> - O **patrimônio total** do Painel soma só o que está dentro de alguma entidade.
>   Conta ainda sem classificação aparece num aviso e fica fora do total.

> Dica: clique em "Sincronizar" quando quiser atualizar os dados. Dá para
> automatizar isso depois.

---

## 8. Acessar de outros aparelhos e instalar como app

O app funciona de três formas com o **mesmo código**: janela própria no PC, site
no navegador e ícone (tela cheia) no celular. Para o PC e o iPhone dá para usar
em `http` simples; o **Android** exige `https`, e é por isso que existe o passo
dos certificados.

### Jeito rápido (só ver no navegador de outro aparelho, sem instalar)

1. Descubra o **IP local**: no Windows, `ipconfig` (procure "Endereço IPv4").
2. No `.env`, troque `NEXTAUTH_URL` para esse IP, ex:
   `NEXTAUTH_URL="http://192.168.0.10:3000"`
3. Rode aceitando conexões da rede:
   ```bash
   npm run build
   npx next start -H 0.0.0.0 -p 3000
   ```
4. Nos outros aparelhos, acesse `http://192.168.0.10:3000`.

> Se não abrir, provavelmente é o **firewall** bloqueando a porta — libere-a para
> a rede local.

### Instalar como app de verdade (ícone no PC e no celular, com https)

Isso deixa o app com ícone próprio, abrindo em janela/tela cheia, e permite a
instalação no Android. Passo a passo completo, com as pegadinhas de cada aparelho:

**➡️ [docs/INSTALAR-COMO-APP.md](docs/INSTALAR-COMO-APP.md)**

Em resumo, uma vez só:

```bash
npm run build            # versão final
npm run certificados     # cria os certificados do https local (pasta certs/)
npm run start:https      # sobe o app em https://SEU-IP:3443
```

E, opcionalmente, para o servidor subir sozinho junto com o Windows:

```powershell
.\scripts\inicializacao.ps1 -Acao instalar
```

> Ao usar https, **todos** os aparelhos (inclusive o PC) acessam pelo mesmo
> endereço (`https://SEU-IP:3443`) e o `.env` fica com
> `NEXTAUTH_URL="https://SEU-IP:3443"`. O guia explica por quê.

---

## 9. Backup dos dados

Os dados vivem no **Postgres do Supabase** (produção e staging — ver
"Ambientes" no fim deste README), não mais num arquivo local. O backup
de produção é o do próprio Supabase (painel do projeto → Database →
Backups), complementado por `pg_dump` antes de qualquer migration
arriscada.

O procedimento completo — backup, restauração, conferência dos
números ao centavo e rollback das migrations — está em
[`docs/backup-restauracao.md`](docs/backup-restauracao.md). O ciclo
backup → dano → restauração é provado em banco descartável, sem tocar
o banco real:

```bash
npm run testar:backup
```

---

## 10. Segurança

O desenho de segurança da Versão 2.1.0 (Fatia 2) está detalhado em
[`docs/seguranca-fatia2.md`](docs/seguranca-fatia2.md). Resumo:

- **Sessões revogáveis:** trocar/resetar a senha ou remover um membro
  da casa derruba as sessões antigas na hora (o token de 7 dias não é
  mais irrevogável). Trocar a senha pede entrar de novo com a nova.
- **Convite com validade:** o link de convite da casa vale **7 dias**;
  regenerar invalida o anterior na hora. A tela Minha casa mostra a
  data de validade.
- **Rate limit global:** tentativas de login/cadastro/reenvio são
  limitadas no Postgres (valem para todas as instâncias): 5 falhas de
  login por e-mail a cada 15 min, 20 por IP, e tetos próprios nos
  demais caminhos. Login certo não consome tentativa.
- **Seed sem senha fraca:** `npm run seed` exige `USER1_PASSWORD` /
  `USER2_PASSWORD` fortes no `.env` (12+ caracteres) e falha alto sem
  elas — não existe senha padrão de seed.
- **CSP em report-only:** o navegador relata violações em
  `/api/csp-report` sem bloquear nada ainda; a promoção a bloqueio
  segue o passo a passo do doc de segurança.
- **Regras de categorização protegidas:** regex perigosa (ReDoS) é
  recusada na criação/edição com mensagem amigável, e a execução tem
  limite real de tempo/tamanho.
- **Categorias por casa:** cada casa tem as suas categorias além das
  padrão; renomear nunca muda os números do painel (a fatia
  salário/VA/VR/investimento é uma coluna, não o nome).

E as regras de sempre:

- Dado financeiro é sensível, **mesmo rodando local**. Use **senhas fortes** no
  login (campos `USER*_PASSWORD` do `.env`).
- **Nunca** compartilhe nem versione o arquivo `.env` — ele contém o
  `PLUGGY_CLIENT_SECRET` e as senhas. O `.gitignore` já ignora `.env` e `data/`.
- As senhas dos usuários são guardadas com **hash bcrypt** (não em texto puro).
- Mantenha o app acessível só na **rede local**. Não exponha a porta 3000 para a
  internet sem uma camada extra de proteção (VPN, proxy com autenticação etc.).
- Pelo Open Finance você pode **revogar** o acesso da Pluggy a qualquer conta
  quando quiser, direto no seu banco ou no Meu Pluggy.
- **Isolamento entre casas em duas travas (2.1.0):** a aplicação filtra tudo
  por casa e responde 404 para recurso de outra casa (matriz cross-household
  em `tests/api/matriz-isolamento.test.ts`, que quebra o CI se uma rota nova
  nascer fora dela), e o banco tem RLS com políticas por casa e role própria
  (`wefinance_app`, migration `0023`). O desenho, a decisão de role e o passo
  de promoção estão em [`docs/seguranca-rls.md`](docs/seguranca-rls.md); o gate
  de isolamento no banco é `npm run verificar:rls` (banco descartável).

---

## 11. Roadmap

**Versões da unificação (WeFinance absorvendo o Meu Controle Financeiro):**
- **1.0.0 — Base sólida:** lockfile corrigido (`npm ci` verde) e migration `0001`
  com o schema base validado contra o Supabase real.
- **1.1.0 — Dividir gastos + transferências + menus novos:** divisão por parcela
  com acerto do mês e mensagem de WhatsApp, transferências neutras entre contas
  (com programação antes do vencimento) e menus em linguagem do dia a dia
  (Início, Extrato, A pagar, Dividir gastos, Limites, Metas; "+ Lançar" fixo).
  As rotas antigas redirecionam para as novas.
- **1.2.0 — Cartões:** fatura detalhada (fechamento/vencimento/limite
  disponível, compra após o fechamento na fatura seguinte), cartões visuais
  no Início e em Contas e cartões (tocar para virar), pagamento de fatura
  como transferência e estorno neutro ligado à compra (parcial permitido,
  acerto recalculado). Migration `0020`.
- **1.3.0 — Captura rápida:** frase/voz com prévia "Entendi ✓" editável
  (valor, data relativa, parcelas, divisão, transferência, conta fixa),
  câmera para boleto/carnê/cupom NFC-e (com foto e colar código como plano
  B) e importação OFX com dedup por FITID e prévia de duplicados. Sem
  migration nova (o `import_batches` já aceitava o formato `ofx`).
- **1.4.0 — Sobra de verdade + extrato em PDF + primeiros passos:** saldo
  comprometido no Início ("posso gastar?", pode gastar por dia, vencendo
  em 7 dias e projeção sem receita inventada), extrato em PDF/CSV com
  escopos (geral, fatura, conta, cartão, divisão) e filtros, e o guia de
  primeiros passos para casa nova. Migration `0021`. **Fecha o Plano de
  Ação 1 (Fase 1)**; depois vêm a validação completa e o Plano de Ação 2
  (Meu Controle como staging, WeFinance como produção, testes de
  segurança).
- **Correção da Fase 1 — rodada do teste geral:** câmera/voz liberadas
  no `Permissions-Policy`, tela de extrato corrigida, importação movendo
  o saldo, apagar pagamento reabrindo a fatura, cartão nascendo
  configurado, `paid_at` como fato do dinheiro movido (avulso nasce
  pago; marcar fixo/parcela/boleto debita), cadastro com reenvio de
  confirmação e transação sem deadlock de pool. Migration `0022`
  (backfill + parcela do mês corrente no patrimônio).
- **2.0.0 — Ambientes (Fase 2):** Meu Controle como staging, WeFinance
  como produção, colaboração recíproca no GitHub (ver "Ambientes" no
  fim deste README).
- **2.1.0 — Segurança:** Fatia 1 (RLS/isolamento entre casas, PR
  próprio) e **Fatia 2**: sessões revogáveis (troca/reset de senha e
  remoção de membro derrubam sessões antigas), convite de casa com
  validade de 7 dias, rate limit global no Postgres, seed sem senha
  fraca, CSP em report-only com coletor de violações, regras de
  categorização protegidas contra ReDoS, categorias por casa com a
  fatia do painel desacoplada do nome, sync Pluggy com travas
  anti-cross-household testado com respostas gravadas, backup/
  restauração provados em banco descartável e indexes medidos (o
  painel caiu de ~400 ms para ~5 ms com 60 mil lançamentos).
  Migrations `0024`–`0026`. Detalhes em
  [`docs/seguranca-fatia2.md`](docs/seguranca-fatia2.md) e
  [`docs/backup-restauracao.md`](docs/backup-restauracao.md).
- **2.2.0 — Ajustes decididos:** **Fatia 1 (importação):** modelo
  baixável CSV/XLSX (data DD/MM/YYYY, valor com sinal, tipos
  Transferência e Pagamento de fatura), arquivo multi-conta, prévia
  com sinal/tipo por linha e detecção de pares que sugere converter —
  transferência interna não soma no resultado e pagamento de fatura
  não vira despesa nova. Migration `0028`. **Fatia 2 (reparo
  assistido):** tela "Reparar importações" (`/reparar`) que detecta os
  pares que já entraram errados (transferência como receita+despesa,
  pagamento de fatura como despesa, duplicado de pagamento já
  registrado), mostra o antes/depois de cada mês e converte item a
  item com confirmação — saldos preservados, snapshot com Desfazer,
  recusado não volta a ser sugerido, dividido/estorno vai para
  revisão manual. Migration `0029`. **Fatia 3a (trava do "apagar
  dados"):** apagar a casa deixou de ser um DELETE em 3 toques — o
  modal próprio mostra as contagens reais da casa, baixar o backup
  JSON é passo obrigatório (vale 60 minutos), a confirmação forte é
  nome da casa + senha conferidos no servidor (erro genérico, rate
  limit) e só quem criou a casa apaga. Depois de apagar, a casa some
  do app e fica 30 dias restaurável na tela de entrada (snapshot em
  `casas_apagadas` + `households.deleted_at`); expirada a graça, o
  purge oportunista elimina de vez (LGPD). As exclusões do dia a dia
  (lançamento, transferência, conta fixa, meta, aporte, conta,
  divisão, orçamento, regra, divisão de gasto) gravam retrato em
  `exclusoes_restauraveis` e ganham "Apagado · Desfazer" — zero
  `confirm()`/`prompt()` no produto (o diálogo de parcela em A pagar
  tem as três saídas explícitas e Guardar em Metas virou modal).
  Migration `0030`. Prova descartável: `scripts/prova-3a-repo.ts`
  (gates + repo real, 48 verificações). **Fatia 3b (saldo com
  composição + régua):** cada conta separa saldo inicial de atual e
  mostra a composição (inicial + entrou − saiu + ajustes = atual);
  "Ajustar saldo" vira lançamento `ajuste` identificado, fora de
  todo total. Correções da régua Família Exemplo: resultado do mês
  só com a minha parte (splits abatidos) e sem pendentes; cofrinho
  (INVESTIMENTO) fora do saldo disponível e dentro do patrimônio;
  compra de cartão configurado nunca aparece solta no A pagar (só a
  fatura, no mês do vencimento); lançamento manual com data futura
  nasce pendente; "Sobra" virou "Resultado do mês" e "Sobra de
  verdade" virou "Saldo disponível", cada um com a conta explicada.
  A régua é gate permanente: `npm run testar:regua`
  (`scripts/regua-familia-exemplo.mts`). Migration `0031`.

**Pronto agora (Fase 1):**
- Login individual para você e sua esposa.
- Organização Casa / Pessoal / PJ com entidades ilimitadas.
- Sincronização automática de contas e transações via Pluggy (Open Finance).
- Classificação das contas sincronizadas por entidade.
- Contas e transações manuais.
- Painel com patrimônio total, saldo por entidade e últimas transações.
- Categorias (as suas + as que a Pluggy sugere entram sozinhas no sync).

**Já modelado no banco, telas nas próximas fases:**
- **Fase 2:** Orçamento por categoria (tabela `budgets`) e Metas de economia (`goals`).
- **Fase 3:** Contas a pagar / lembretes de vencimento (`bills`).
- **Fase 4:** Relatórios e gráficos (evolução patrimonial, comparativo mensal).

As telas dessas seções já existem no menu, marcadas como "próxima etapa".

---

## 12. Solução de problemas

**`npm run seed` ou o app reclama de SQLite / "node:sqlite"**
Você está num Node antigo. Instale o **Node 22.5+** (`node -v` para conferir).
Os comandos `dev`, `build`, `start` e `seed` checam a versão antes de rodar e
avisam com essa mensagem — se aparecer, é isso mesmo.

**A sincronização retorna erro de credenciais**
Confira `PLUGGY_CLIENT_ID` / `PLUGGY_CLIENT_SECRET` no `.env` e se você vinculou as
contas à Application no Dashboard (Passo B, item 4).

**Sincronizou mas nenhuma conta aparece**
Verifique no **Meu Pluggy** se os bancos estão conectados e, no **Dashboard**, se
foram autorizados dentro da sua Application. Cada banco novo precisa ser vinculado lá.

**Os nomes dos campos da Pluggy mudaram**
A integração fica em `src/lib/pluggy.ts`, com comentários indicando onde ajustar
caso a API mude algum nome de campo. Rode uma sincronização e cheque o console.

**Esqueci a senha de login**
Edite a senha no `.env` (`USER1_PASSWORD` / `USER2_PASSWORD`) e rode `npm run seed`
de novo — ele atualiza os usuários existentes.

---

## Estrutura do projeto (para quem quiser mexer no código)

```
nossas-financas/
├─ src/
│  ├─ app/                 # páginas e rotas de API (Next.js App Router)
│  │  ├─ api/              # /entidades /contas /transacoes /categorias /sync /auth
│  │  ├─ dashboard/        # painel geral
│  │  ├─ contas/           # contas + classificação por entidade
│  │  ├─ transacoes/       # lançamentos
│  │  ├─ entidades/        # Casa / Pessoal / PJ
│  │  └─ (orcamentos, metas, contas-a-pagar)  # próximas fases
│  ├─ lib/
│  │  ├─ db.ts             # SQLite embutido + criação das tabelas
│  │  ├─ repo.ts           # funções de acesso ao banco
│  │  ├─ auth.ts           # NextAuth (login por e-mail/senha)
│  │  ├─ api.ts            # sessão + validação + erro padronizado das rotas
│  │  ├─ schemas.ts        # regras de validação (zod) dos corpos de requisição
│  │  ├─ http.ts           # cliente das telas (mostra o erro que a API devolve)
│  │  └─ pluggy.ts         # integração Open Finance
│  ├─ components/          # navbar, banner de erro, registro do service worker
│  └─ app/globals.css      # ajustes de PWA (tela cheia, notch do iPhone)
├─ public/                 # manifest, ícones e service worker do app instalável
├─ docs/INSTALAR-COMO-APP.md  # guia passo a passo de instalar no PC e celular
├─ scripts/seed.ts         # usuários, entidades e categorias iniciais
├─ scripts/check-node.mjs  # avisa se o Node for anterior ao 22.5
├─ scripts/gerar-icones.mjs        # gera os ícones do app (npm run icones)
├─ scripts/gerar-certificados.mjs  # certificados do https local (npm run certificados)
├─ scripts/servidor-https.mjs      # sobe o app em https (npm run start:https)
├─ scripts/inicializacao.ps1       # liga/desliga o start automático no Windows
├─ scripts/win/            # lançadores usados pelo start automático
├─ certs/                  # certificados gerados (ignorado pelo git)
├─ (banco)                 # %LOCALAPPDATA%\nossas-financas\app.db no Windows,
│                          # ./data/app.db nos demais — faça backup dele (seção 9)
├─ Dockerfile / docker-compose.yml
└─ .env                    # suas credenciais (NÃO compartilhar)
```

**Stack:** Next.js 15 + React 18, NextAuth (login local), SQLite embutido do
Node 22 (sem dependências nativas), Tailwind CSS. Tudo offline-first.

---

## Ambientes: staging × produção (Fase 2 · Versão 2.0.0)

A operação roda em dois ambientes separados — staging para testar sem
risco (banco próprio, dados 100% fictícios) e produção intocada até a
promoção aprovada. O desenho completo, as variáveis por ambiente e o
ritual de promoção estão em [`docs/ambientes.md`](docs/ambientes.md);
o `vercel.json` versionado fixa framework e comandos de build.

- **Seed de staging:** `ALLOW_STAGING_SEED=1 npm run seed:staging`
  carrega os dados fictícios de `supabase/seed/staging_seed.sql`
  (idempotente; o runner recusa a URL de produção).
- **Gate de migrations/seed:** `npm run verificar:migrations` prova,
  num banco descartável, que a cadeia de migrations sobe do zero e o
  seed reaplica sem duplicar — o mesmo gate roda no CI a cada PR,
  junto da auditoria de dependências (falha só em severidade
  alta/crítica) e do gate de segredos.

<!-- gates de CI rodam em todo PR para main (test, audit, secret-scan, migrations). -->
