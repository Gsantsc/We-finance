# Dependência `xlsx` (SheetJS): fonte oficial fora do npm

Decisão registrada em 19/12/2026 (Versão 2.2.0, Fatia 1 — PR #14).

## Contexto

O pacote `xlsx` do registro público do npm está congelado na **0.18.5**
(março/2022) e carrega dois advisories **high** sem correção no registro:

- **GHSA-4r6h-8v6p-xvw6** (CVE-2023-30533, CVSS 7.8) — prototype pollution
  ao ler planilha construída; corrigido na 0.19.3.
- **GHSA-5pgg-2g8v-p4x9** (CVE-2024-22363, CVSS 7.5) — ReDoS; corrigido
  na 0.20.2.

A SheetJS parou de publicar no npm e distribui as versões mantidas pelo
CDN oficial (`cdn.sheetjs.com`), que a documentação oficial aponta como a
fonte autoritativa. O gate de CI `audit` (`npm audit --audit-level=high`)
falhava no PR #14 só por causa dessa dependência.

## Decisão

Instalar o SheetJS **0.20.3 pelo tarball oficial**:

```json
"xlsx": "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz"
```

- Mesma API e mesmo nome de pacote: **zero mudança de código** (`import
  * as XLSX from "xlsx"` continua igual).
- O `package-lock.json` fixa `resolved` (URL do CDN) e `integrity`
  (sha512), então `npm ci` baixa exatamente os bytes auditados e falha
  se o conteúdo mudar.
- A 0.20.3 não tem dependências próprias: saem da árvore `adler-32`,
  `cfb`, `codepage`, `crc-32`, `ssf`, `wmf` e `word`.
- O gate de audit **não foi enfraquecido**: continua
  `npm audit --audit-level=high`, sem exceção nem `--force`.

## Governança (o que muda no dia a dia)

- **Dependabot não acompanha dependência por URL.** A atualização do
  SheetJS vira revisão manual: a cada versão do WeFinance, conferir se
  há release nova em <https://docs.sheetjs.com/docs/getting-started/installation/nodejs/>
  e, havendo, repetir o ritual abaixo.
- **Nunca rodar `npm i xlsx` / `npm i xlsx@latest`**: isso volta para a
  0.18.5 vulnerável do registro. Para atualizar, trocar a URL no
  `package.json` e regenerar o lockfile com `npm install`.
- **Disponibilidade do CDN**: builds (CI e Vercel) baixam o tarball de
  `cdn.sheetjs.com`. Se o CDN sair do ar, o build falha — o app em
  produção não é afetado (o pacote já vai no bundle). Plano B, se um
  dia o CDN virar problema: vendorar o tarball no repo
  (`vendor/xlsx-0.20.3.tgz` + `file:vendor/...`), como a própria
  SheetJS recomenda para estabilidade.
- **Ritual de atualização**: trocar URL → `npm install` → conferir o
  `integrity` novo no lock → `npm audit --audit-level=high` limpo →
  suíte completa + typecheck + build → round-trip XLSX (modelo gerado
  relê com os exemplos; cenário de dezembro fecha nos números dourados)
  → vídeo de registro da rodada.

## Evidência da troca (19/12/2026, validação local)

- Audit antes: 2 high (os dois GHSAs acima, só no `xlsx@0.18.5`).
- Audit depois: **0 high, 0 critical** (restam 5 moderate pré-existentes
  em dev-dependencies, fora do gate).
- Suíte: 541/541 testes; typecheck e build verdes.
- Round-trip: modelo relê com 6 exemplos e 0 erros; dezembro fictício
  fecha em Entrou R$ 16.422,49 / Saiu R$ 17.036,18 / −R$ 613,69, com
  transferências (R$ 13.023,84) e pagamento de fatura (R$ 6.297,33)
  neutros; arquivos gerados com a 0.18.5 continuam legíveis.
