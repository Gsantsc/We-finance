# WeFinance 3.0.0 — documentação da versão

Data: 23/12/2026 · Ambiente: clone do Cleyton (https://wefinance-clone-cleyton.vercel.app)
Página da versão no app: https://wefinance-clone-cleyton.vercel.app/versao-3-0

A 3.0 junta as ideias já impostas/validadas no **Meu Controle Financeiro** com as ideias do **WeFinance** (casa/divisões, colaboração, isolamento entre casas, metas, limites, estrutura de assinatura). Comportamento de cálculos, faturas, cartões e lançamento segue o espelho do Meu Controle; o que não fazia sentido ou duplicava saiu da frente.

## Sininho

Seção **A pagar**: vencidos primeiro e próximos 7 dias reais, com Pagar agora. Seção separada **A receber**: receita fixa/salário atrasado ou recebendo em até 7 dias, com botão **Recebi** que credita a conta. **Depois**, a seção **✨ Novas atualizações · versão 3.0.0** com todas as melhorias abaixo. O badge conta pagar + receber; novidade não lida ganha um pontinho discreto.

## Tudo o que mudou

### Início prático no celular

Saldo disponível em destaque e tocável, cofrinho acima de Entrou/Saiu/Resultado, pendentes e faturas separados, pode gastar por dia, atalhos e últimos lançamentos agrupados por Hoje/Ontem/dia da semana.

### Abas com ícones e + Lançar central

Início, Extrato, Lançar, Contas e cartões e Mais com ícones lineares, troca de tela rápida com prefetch/cache e tela sem sambando nem zoom acidental (a pinça continua livre).

### Contas e cartões em cards

Cards compactos agrupados, + discreto que abre o lançamento por cima da tela já naquela conta/cartão e volta com o valor atualizado. No Início, carrossel de cartões abaixo de Faturas do cartão: Ver fatura abre as faturas por mês (A pagar/Pagos/Todas) com a composição completa.

### Detalhe sobreposto de tudo

Tocar em conta, cartão, cofrinho ou em qualquer linha do extrato abre a folha de detalhe por cima, explicando onde o valor entra nos números. Editar também abre sobreposto no local — nada volta para o topo da página.

### Cálculos espelho do Meu Controle

Disponível = contas sem cofrinho − pendentes − faturas; cofrinho fora do disponível e dentro do patrimônio; transferência e pagamento de fatura fora do resultado do mês; fatura completa sempre; compra no dia do fechamento cai na fatura seguinte; resto do parcelado nas primeiras parcelas.

### Start de controle (D0)

O passado anterior ao início do controle não suja o presente: saldo inicial é o da data de corte e resultado/pendentes/faturas/acerto só contam a partir dela. Lançamento futuro e fixa gerada não são importados — só o modelo, que o app gera sem duplicar.

### Sinal pelo tipo, sem digitar menos

Despesa, Receita, Transferência e Estorno são tipos visíveis no Lançar; salário e receita fixa entram positivos, estorno abate a despesa original e não vira receita comum. Todo lançamento em cartão entra na fatura — fixa de cartão não aparece solta no A pagar nem no sininho.

### Sininho só com o que vence

A pagar: vencidos primeiro e próximos 7 dias reais, com Pagar agora. A receber, separado: receita fixa e salário atrasados ou recebendo em até 7 dias, com botão Recebi que credita a conta. Novidades de versão vêm depois, como esta.

### Dividir e cobrar no WhatsApp

Ao lançar despesa dividida, sobe na hora o pop-up de cobrança: prévia editável, chave Pix liga/desliga (se não houver nenhuma, cadastra na hora no próprio pop-up, salva em Minha casa e a mensagem regenera) e envio direto para a conversa da pessoa. No Acerto dá para excluir o lançamento dividido e excluir o acerto/pagamento, com Desfazer.

### Transferência com prévia de saldos

Origem e destino mostram saldo atual → como ficará ao digitar, com alerta de saldo insuficiente. Seletores segregam Contas, Cartões de crédito e Cofrinhos em todos os formulários.

### Botão sem ação explica o porquê

Fatura já paga, já estornado, já lançado: tocar num botão sem ação abre um pop-up dizendo o motivo. Nenhum clique fica mudo.

### Valores na moeda escolhida

Todo campo de valor já nasce formatado na moeda e no idioma escolhidos, com máscara em centavos ao digitar e sem converter valores ao trocar a moeda. Idiomas PT/EN/ES nas telas principais e datas no padrão brasileiro.

### Cofrinho CDI de verdade

% do CDI com taxa oficial do Banco Central, crédito por dia útil líquido de IR regressivo por lote de aporte, IOF só como simulação de retirada antes de 30 dias e projeções líquidas. O % incide sobre a taxa anual do CDI e o dia útil é a raiz 252ª (fórmula anual/252 — multiplicar o % direto pela taxa do dia inflava o crédito); teto opcional da taxa promocional (ex.: até R$ 5.000 a 130%, excedente a 100% do CDI), alocado FIFO entre os lotes.

### Captura e importação completas

Frase e voz em linguagem natural com cartão de confirmação, Boleto/Cupom por câmera e QR só na página oficial da SEFAZ, OCR da foto do cupom no aparelho, importação OFX/CSV/XLSX com prévia e dedup, e restaurar backup JSON com prévia, sem apagar nem duplicar.

### Extrato, PDF e organização

Extrato em grade fixa compacta sem campo sobrepondo outro, agrupado por dia e decrescente; fatura completa no Extrato/PDF/CSV; PDF profissional de extrato/fatura com cabeçalho, cards, composição conferida, gráfico de categorias, segregação por contas/cartões, pagos/pendentes e dias, fontes embutidas e compartilhamento pelo celular; Mais agrupado com busca e ícones; Ajustes em grupos recolhidos com +; tema claro/escuro/automático; PIN/Face ID; tour de primeiro acesso; Adicionar app no fim do Mais e da barra lateral.

### Base WeFinance mantida

Casa e divisões (Casa/Pessoal/PJ), colaboração com convite, isolamento entre casas (RLS), metas, limites, regras de categorização, reparo assistido de importação e contador anônimo de ativação desligável seguem como estavam — a 3.0 junta as ideias do Meu Controle com as do WeFinance.

## Regras que mandam nos números

- Saldo disponível = contas (sem cofrinho) − pendentes do mês − faturas fechadas/abertas não pagas.
- Cofrinho fora do disponível, dentro do patrimônio; rendimento CDI líquido de IR por lote, IOF só na retirada antes de 30 dias.
- Transferência e pagamento de fatura fora do resultado do mês.
- Todo lançamento em cartão entra na fatura; fixa de cartão não aparece solta no A pagar/sininho.
- Sinal pelo tipo (receita/salário positivo, estorno abate despesa), sem digitar menos.
- Start de controle (D0): passado anterior ao corte não suja o presente; futuro/fixa gerada não é importado, só o modelo.
- Fatura sempre completa no Extrato/PDF/CSV; listas decrescentes agrupadas por dia; vencimentos do mais urgente primeiro.
- Valores formatados na moeda escolhida, sem converter; datas dd/mm/aaaa.

## Usuário de teste (Gabriel)

Casa separada **Casa de teste do Gabriel (3.0)**, 100% fictícia, criada pela migration `0040_usuario_teste_gabriel_3_0.sql` sem tocar em nenhuma casa real. O acesso é por **link de convite único e expirável** (migration `0041_convite_gabriel_3_0.sql`, só o hash do token no banco, válido até 30/12/2026 às 02h30): o Gabriel abre o link, define a própria senha e a senha temporária/atual deixa de valer na hora (sessões anteriores também caem). Nem o link nem senha alguma moram neste documento ou no repositório.

Massa de dados para testar todas as simulações: divisões Casa/Pessoal/PJ; contas corrente, carteira e PJ; cofrinho CDI 110% com lotes e rendimento; dois cartões com limite, fechamento/vencimento, fatura paga, fatura aberta, compra parcelada 6x e estorno; fixas de receita (salário), despesa em conta e despesa em cartão; transferência feita e programada com prévia de saldos; despesa dividida pendente e acertada, com contato de WhatsApp/Pix fictício para o Acerto; metas com aportes; limites por categoria; regra de categorização; lançamento importado (CSV) para conferir dedup; extrato/PDF gerável a partir dos dados.

## Roteiro rápido de aprovação

1. Entrar no celular e conferir o Início (disponível, cofrinho, entrou/saiu/resultado, faturas, cards de cartão).
2. Ver fatura por mês (A pagar/Pagos/Todas) e abrir conta/cartão/cofrinho por cima.
3. Lançar despesa, receita, transferência (prévia de saldos) e despesa dividida (pop-up WhatsApp).
4. Sininho: A pagar primeiro, A receber (salário/receita fixa) separado com Recebi, novidades 3.0 depois; pagar uma conta e marcar um recebimento pelo sininho.
5. Extrato agrupado por dia, editar em folha sobreposta, gerar PDF e importar CSV/OFX.
6. Acerto: cobrar no WhatsApp, marcar acertado, excluir lançamento/acerto com Desfazer.

- Cofrinho: cada crédito de rendimento pode ser ajustado pelo valor real creditado pelo banco, preservando calculado, diferença e Desfazer.

> Atualização consolidada de 23/12/2026 (desktop, fatura, PDF, pacotes 1 e 2, mapa de PRs): ver `docs/atualizacao-gabriel-2026-12-23.md`.
