# Relatório de divergência — WeFinance: clone do Cleyton × produção do Gabriel

**Data:** 2026-12-25 (America/Sao_Paulo)
**Escopo:** fork `CleytonMartins/We-finance` (clone, https://wefinance-clone-cleyton.vercel.app) × upstream `Gsantsc/We-finance` (produção, https://we-finance-flame.vercel.app)
**Autorização:** Cleyton, 2026-12-25 — "Pode processar e executar o código do WeFinance".
**Regra respeitada:** nada foi pushado/mergeado no upstream do Gabriel; lá tudo continua por PR de branch separada para code review dele.

---

## 1. Estado final (depois desta rodada)

| Item | Valor |
|---|---|
| Fork `origin/main` | `cfe82b6` |
| Upstream `main` | `136ea49` (F5c, PR #55) |
| Divergência | **140 commits à frente, 0 atrás** — o fork contém 100% do upstream |
| Diff total fork × upstream | 219 arquivos, +27.056 / −4.268 linhas |
| Testes | **860/860 verdes** (74 arquivos → suíte completa) |
| Typecheck | `tsc --noEmit` limpo |
| Build | `next build` OK |
| Deploy Vercel (clone) | status `success` no commit `cfe82b6`; site ao vivo respondendo 200 em `/` e `/login` |
| Rollback | branch `backup/pre-reupload-2026-12-25` e tag `rollback-2026-12-25-pre-reupload`, ambas verificadas apontando para `295651f` (main do fork antes desta rodada). Para voltar: `git reset --hard rollback-2026-12-25-pre-reupload` na main + push, ou redeploy do commit no Vercel. |

## 2. O que o Gabriel mergeou e foi integrado nesta rodada

Antes da rodada o fork estava **136 à frente / 3 atrás**. Os 3 commits do upstream foram integrados, e um quarto chegou durante o trabalho:

| Commit upstream | Conteúdo | Como entrou no fork |
|---|---|---|
| `015fffc` PR #23 | `.gitignore` cobre `.env.*` | Merge direto, sem conflito |
| `5aa0cbb` PR #53 (F5a) | Esqueletos de carregamento com a forma da tela | Ver §3 |
| `a79c63f` PR #54 (F5b) | Início em uma resposta (acerto junto no payload) | Ver §3 |
| `136ea49` PR #55 (F5c) | Selo ✓ Salvo + atualização otimista (mergeado durante esta rodada) | Ver §3 |

Commits novos na main do fork nesta rodada:
- `902d8a6` — Merge upstream (#23, F5a #53, F5b #54)
- `11b59a7` — Sininho: seções compactas com +/− (commit local `d8549a2` que estava parado na branch `sino-secoes-compactas`)
- `b15f75b` — fix de tipagem do porte F5b
- `cfe82b6` — Merge upstream F5c (#55)

## 3. Conflitos e como cada um foi resolvido (detalhado)

O merge encontrou conflito em 13 arquivos no total (9 na F5a/F5b, 4 na F5c). Padrão: as páginas do fork foram reescritas na paridade 3.0, enquanto o upstream mexeu nas páginas antigas. Resolução por arquivo:

### F5a (esqueletos) — páginas preservadas do fork
`contas`, `dashboard`, `dividir`, `entidades`, `gerar-extrato`, `novo`, `orcamentos`, `regras` (8 arquivos): ficou a versão do fork. Motivo: o fork já cobre o problema da F5a (piscar vazio / texto solto durante a carga) com o componente `EstadoLista` e os estados de erro-que-nunca-vira-vazio dos Pacotes 1–2, e o `gerar-extrato` do fork é só um redirect para o Extrato unificado. Entraram integrais do upstream: `src/lib/carregamento.ts`, as melhorias de `src/components/Skeleton.tsx` e os testes `carregamento.test.ts`. **Divergência residual consciente:** os esqueletos com a forma exata de cada tela antiga (SkeletonContas, SkeletonAcerto etc.) não foram portados para as páginas novas do fork — o comportamento (nada de vazio piscando) está coberto, a forma visual do esqueleto é a do fork.

### F5b (acerto no payload) — portada de verdade
- `src/lib/divisao.ts`: merge automático — `acertoDoDashboard` e `resumoAcertoDoMes` entraram.
- `src/lib/repo.ts` (conflito): versão do fork preservada + porte manual — `dashboardMonth` agora chama `acertoDoDashboard(() => acertoDoMes(...))` na mesma onda paralela e devolve `acerto` e `acertoErro` no payload.
- `src/app/inicio/page.tsx`: removida a segunda chamada a `/api/dividir`; o card do acerto lê `dados.acerto`; se `acertoErro`, aparece o banner "Não deu para carregar o acerto do mês agora…" com botão **Tentar de novo** (limpa o cache do mês e revalida) — erro nunca some em silêncio.
- Teste do upstream `tests/api/dashboard-acerto.test.ts` entrou e passa (3 testes).

### F5c (selo ✓ Salvo) — núcleo integral, otimista parcial
- Entraram integrais: `src/lib/salvo.ts`, `src/components/SeloSalvo.tsx`, e o disparo central em `src/lib/http.ts` (POST/PATCH confirmados mostram o selo; DELETE não, pois tem o "Apagado · Desfazer").
- `NavBar.tsx` (conflito): versão do fork + `<SeloSalvo />` montado ao lado do `<AvisoDesfazer />`.
- Páginas `contas-a-pagar`, `contas`, `transacoes` (conflito): versão do fork. **Divergência residual consciente:** a atualização otimista item a item das páginas antigas do upstream não foi portada — as páginas do fork têm fluxos próprios de salvamento com confirmação e Desfazer. O selo ✓ Salvo, que é a parte visível e central da F5c, funciona em todas as telas via `http.ts`.

### Sininho compacto
- `SinoNotificacoes.tsx`: único conflito era o import — unidos `useRef`/`useSession` (cache do sino por usuário+casa, Pacote 1) com `ReactNode` (seções compactas). Nenhuma das duas funcionalidades foi perdida.

## 4. O que só existe no fork (divergência principal — a 3.0)

140 commits: paridade com o Meu Controle Financeiro + modernização, já documentados em `docs/versao-3.0.md` e `docs/paridade-meu-controle.md` no repositório. Resumo por área:

- **Cálculos/regras:** D0/início de controle, salário positivo pelo tipo, fixa de cartão na fatura, fatura completa derivada, cofrinho fora do disponível, CDI anual/252 com teto configurável e ajuste pelo valor real do banco.
- **Migrations só do fork:** 14 (fork tem 46, upstream 32; nenhuma migration do upstream falta no fork):
  `0033_cofrinho_cdi`, `0035_pessoas_divisao_contato`, `0036_paridade_calculos`, `0037_reconciliacao_clone` (⚠️ tem UPDATE em massa — revisão cuidadosa na integração), `0038_inicio_controle_salario`, `0039_receita_fixa_sinal_tipo`, `0040_usuario_teste_gabriel_3_0` (⚠️ só-do-clone: usuário de teste), `0041_convite_gabriel_3_0` (⚠️ só-do-clone: convite desse usuário), `0042_cofrinho_teto_cdi`, `0043_teto_ml_pago_cdi_5000` (⚠️ só-do-clone: teto específico da conta do Cleyton), `0044_cofrinho_ajuste_rendimento_real`, `0045_categorias_ingles_portugues`, `0046_recorrencia_parcelas_pagas_antes`, `0047_pacote1_confianca`.
  → **0040, 0041 e 0043 não devem ir para a produção do Gabriel como estão.**
- **Telas/UX:** Início espelho prático, Dashboard de visões interativas com rótulos/tooltips, Extrato unificado com exportação em 4 modos (fatura sempre completa), detalhe em folha sobreposta, cards de cartão com flip e gráfico por categoria, menu único "A pagar / Fixos e Recorrentes", sininho em 4 seções com A receber, Pacotes 1–2 (confiança e achar/conferir), PDF com prévia no app, logo/ícone We.

## 5. Situação no GitHub do Gabriel (sem tocar)

- Mergeados por ele: #23, #53 (F5a), #54 (F5b), #55 (F5c).
- **30 PRs draft abertos** aguardando o veredito dele: #22 (a base 3.0) e #24–#52 (as fatias da 3.0 + documentação consolidada no #49).
- A produção dele (we-finance-flame) segue **sem a 3.0** — só com as Fatias 5a/5b/5c dele.

## 6. Pendências e próximos passos sugeridos

1. Gabriel revisar/mergear os PRs draft #22–#52 (a ordem sugerida está no PR #49).
2. Na integração para a produção dele, remover/não aplicar as migrations 0040, 0041 e 0043 e revisar a 0037 com cuidado.
3. Divergências residuais conscientes (§3) para decidir com o Gabriel: esqueletos com forma exata da F5a nas páginas novas e atualização otimista página a página da F5c.
4. QA pós-merge no clone pelo Cleyton (iPhone instalado + computador): sininho compacto, selo ✓ Salvo ao salvar um lançamento, card do acerto no Início.

## 7. Adendo 2026-12-25 (tarde) — régua Família Exemplo: regra da paridade MANTIDA

O gate `migrations` falhava só na régua Família Exemplo, em 2 regras. **Decisão do Cleyton: manter a regra da paridade Meu Controle nos dois pontos.** A régua (`scripts/regua-familia-exemplo.mts`) foi atualizada e **nenhum código de regra mudou**:

1. **Fixa pendente entra na despesa do mês** — régua: despesa 4.660 → **5.030**, resultado 4.340 → **3.970** (Luz 250 + Internet 120 pendentes contam no mês; é o comportamento do Meu Controle).
2. **Compra no dia do fechamento vai para a fatura seguinte** — régua: fatura que vence em jan 1.050 → **850**, com nova sonda `faturaSeguinteDiaFechamento` = **200** na fatura seguinte (Streaming de 15/12, fechamento dia 15).

O commit da régua entrou no PR #22 e foi cascateado por toda a pilha até a ponta (#52) e para a main do fork; com isso o gate **migrations fica verde** em toda a pilha.
