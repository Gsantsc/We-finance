# Paridade Meu Controle Financeiro × WeFinance (clone do Cleyton)

Critério: comportamento de cálculos, faturas, cartões e lançamento iguais ao
validado no Meu Controle, mantendo as ideias do WeFinance (casa/divisões,
colaboração, RLS, Pluggy futuro, assinatura). Produção/Gabriel intocados.

## Já existia no WeFinance (conferido em código + testes)
- Resultado do mês sem transferência/pagamento de fatura; saldo disponível
  sem cofrinho; fatura derivada com fechamento/vencimento, parcial, estorno
  ligado à compra; parcelado pela fatura com prévia; divisão/Acerto WhatsApp
  com Pix; voz/frase pt-BR; boleto/carnê/cupom QR + SEFAZ; OFX/CSV/XLSX com
  dedup; PDF/CSV fatura completa; fixas idempotentes; desfazer exclusões;
  listas decrescentes; RLS/isolamento; setup guiado.

## Aplicado nesta rodada (branch paridade-meu-controle)
1. Lançar com 4 tipos visíveis (Despesa, Receita, Transferência, Estorno),
   sem títulos numerados, data, já pago só em conta, à vista/parcelado com
   prévia de faturas, dividir logo abaixo do parcelado, chips de categoria,
   valores rápidos, resumo "Confira:" e últimos lançamentos com busca 50/100/200.
2. Contas/Cartões: cards de conta e + discreto em conta e cartão abrindo
   folha de lançamento por cima; ao salvar, volta com valor atualizado.
3. Sininho: vencidos primeiro, próximos 7 dias, pagar agora, novidades depois.
4. Desktop: sidebar com todos os menus abertos e recolhível; Adicionar app
   por último no Mais/sidebar (Android/iPhone/computador); tema claro/escuro/auto.
5. Minha casa/Ajustes em grupos recolhidos com +; PIN e Face ID locais; tour.
6. Início: Entrou/Saiu/Resultado tocáveis para composição no extrato do mês.
7. Cartão: filtro A pagar/Pagos/Todas + mês, fatura completa com itens.
8. Exclusão de parcelado/recorrente com escopo somente esta / esta e
   próximas / todas, com desfazer pelo retrato existente.
9. Cofrinho CDI: rendimento líquido de IR regressivo, IOF só na retirada
   antes de 30 dias (lib + testes com o cenário validado R$ 5.007,55/130%).
10. OCR da foto do cupom no aparelho quando não há código legível.
11. Idioma/moeda de exibição sem converter valores; contador anônimo
    agregado desligável + página de privacidade.
12. Cofrinho CDI persistido (migration 0033): %CDI, lotes de aporte e
    créditos diários no banco, com trava anti-duplicação por
    conta+lote+dia. Ao abrir Início/Contas sincroniza: credita dia útil
    já decorrido, líquido de IR regressivo por lote, IOF só como
    estimativa de retirada antes de 30 dias. Taxa oficial do BCB
    (SGS 12); dia sem taxa publicada entra provisório pela última
    oficial e reconcilia quando ela sai (feriado estorna). Taxa manual
    opcional manda; sem taxa nenhuma, nada credita (nunca inventa).
    Crédito é lançamento de ajuste: move saldo/patrimônio, fora de
    receita/resultado e do saldo disponível.
13. Restaurar backup do JSON exportado (Minha casa › Seus dados):
    validação do arquivo, prévia com contagens por seção
    (criar/já existe/ignorado com motivo), confirmação explícita e
    restauração em transação que nunca apaga nem sobrescreve.
    Idempotente: mesma casa preserva ids; outra casa remapeia ids de
    forma determinística (restaurar 2× não duplica). Membros do backup
    não viram login; vínculo Pluggy não volta (conta volta manual).
    Export agora inclui categorias da casa, contatos das pessoas e
    tabelas do cofrinho, e a restauração os traz de volta.
14. i18n EN/ES das telas principais (dicionário tipado, 287 chaves,
    pt-BR fonte idêntico): navegação, Início, Lançar (4 tipos),
    Contas/Cartões, Extrato e Minha casa/Ajustes — títulos, botões,
    rótulos e mensagens principais. Moeda/idioma sem converter valores.
15. Telefone e Pix por pessoa da divisão (migration 0035): cadastro no
    Acerto (botão "Telefone e Pix" por pessoa); o WhatsApp abre direto
    na conversa dela e o Pix da mensagem é o certo conforme quem deve
    (o meu quando ela deve, o dela quando eu devo).
16. Conferido e já existia: patrimônio líquido com composição, gráfico
    de evolução, gastos por categoria e ajuste de saldo neutro
    (lançamento de ajuste fora de receita/despesa).
17. Salário pelo tipo + D0 (migration 0038): receita/salário é positivo
    mesmo se a origem gravou negativo (importação com modelo, categoria
    Salário sem tipo, fixa receita e reimportação do backup corrigem
    tipo/valor já gravados; categoria Salário ganha a fatia do painel).
    A trava D0 (`db.inicio` do Meu Controle) vira
    `households.inicio_controle`: saldo inicial é o saldo na data de
    corte e saldo/resultado/pendentes/faturas/acerto só contam
    competência >= D0 (views `v_transaction_scope`/`v_contas_a_pagar`
    e consultas de fatura/saldo comprometido); fixa antiga só gera a
    partir do D0 e fixa encerrada antes dele nasce pausada.

## Restante honesto
- Data de corte D0 configurável na tela (mudar o D0 depois de importar):
  não há UI; o D0 vem do backup do Meu Controle (ou do export
  WeFinance) e é aplicado nas leituras. Lançamento manual pré-D0
  continua no extrato (histórico), fora de saldo/resultado/pendente/
  fatura.
- i18n: parágrafos longos de ajuda, subcomponentes (captura rápida,
  cartão visual, sino, tour, cofrinho, restaurar backup) e telas fora
  das principais (A pagar, Dividir, Metas, login etc.) seguem pt-BR;
  datas dd/mm/aaaa e nomes de conta/categoria são dados do usuário.
- Migrations 0033/0035 e a restauração de backup foram provadas por
  typecheck, testes unitários/de rota e build, mas NÃO em banco real
  nesta rodada (sem Postgres local): antes de considerar fechado,
  aplicar em banco descartável (verificar-migrations/verificar-rls) e
  exportar→restaurar conferindo contagens/saldos e a 2ª restauração.
- Cofrinho: lote inicial nasce na configuração (idade de aportes
  anteriores não é reconstruída, nada rende retroativo à config).
- Push real e Open Finance/Pluggy: etapas futuras com receita, como decidido.
