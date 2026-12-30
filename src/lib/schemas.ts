// Schemas de validacao (zod) usados pelas rotas de API.
// Ficam separados para as telas e as rotas falarem da mesma forma sobre
// o que e um valor valido.

import { z } from "zod";

export const entityTypeSchema = z.enum(["CASA", "PESSOAL", "PJ"]);
// Espelha o CHECK accounts_type_check (migracao 0003). Mexer aqui sem mexer la
// (ou o contrario) da erro so na hora do INSERT.
export const accountTypeSchema = z.enum([
  "CORRENTE",
  "POUPANCA",
  "CARTAO",
  "INVESTIMENTO",
  "DINHEIRO",
  "VALE_ALIMENTACAO", // VA
  "VALE_REFEICAO", // VR
  "OUTRO",
]);

const id = z.string().min(1, "obrigatorio");
const nome = z.string().trim().min(1, "obrigatorio").max(120, "muito longo");
const cor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "use o formato #rrggbb");
const valor = z
  .number({ error: "precisa ser um número" })
  .finite("precisa ser um número");
const valorNaoNegativo = valor.refine((v) => v >= 0, "não pode ser negativo");
const data = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), "data inválida");

// ---------- Cadastro ----------

// Senha compartilhada que o cadastro usava antes do Pacote 1: hoje ela e'
// PROIBIDA como senha nova (ninguem nasce mais com ela - cada pessoa recebe
// um link unico para definir a sua). O valor fica so para recusar a escolha.
export const SENHA_PROIBIDA = "Muda@123";

const email = z.string().trim().toLowerCase().email("email inválido");

// Senha forte: minimo 8, com letra maiuscula, minuscula e numero.
const senhaForte = z
  .string()
  .min(8, "mínimo 8 caracteres")
  .regex(/[a-z]/, "precisa de letra minúscula")
  .regex(/[A-Z]/, "precisa de letra maiúscula")
  .regex(/[0-9]/, "precisa de número");

// Conta "CASAL" cadastra duas pessoas de uma vez (cada uma recebe o SEU
// link unico para definir a senha); "UNICA" cadastra so o titular.
export const registerSchema = z
  .object({
    tipo: z.enum(["CASAL", "UNICA"]),
    name: nome,
    email,
    partnerName: nome.optional(),
    partnerEmail: email.optional(),
    // Quem chega por convite ENTRA numa casa existente em vez de criar uma.
    // Aceita os codigos antigos de 8 caracteres e os novos de 16.
    inviteCode: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-f0-9]{8}([a-f0-9]{8})?$/, "código de convite inválido")
      .optional(),
    // Senha definida na tela SO no caminho do convite: o link do dono e'
    // a credencial forte (uso unico, expira, aprovacao do dono), entao a
    // pessoa nao depende do email para nascer com senha. Sem convite, o
    // cadastro continua pelo link unico do email - senha aqui e' recusada
    // para nao existir meio-estado.
    password: senhaForte.optional(),
  })
  .superRefine((v, ctx) => {
    // Convite e cadastro de casal se contradizem: um entra numa casa que ja
    // existe, o outro cria uma nova com duas pessoas.
    if (v.inviteCode && v.tipo === "CASAL") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["inviteCode"],
        message: "quem entra por convite se cadastra sozinho",
      });
    }
    if (v.inviteCode && !v.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["password"],
        message: "defina sua senha para entrar pelo convite",
      });
    }
    if (!v.inviteCode && v.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["password"],
        message: "senha na tela só com convite; sem convite, pelo link do e-mail",
      });
    }
    if (v.tipo === "CASAL") {
      if (!v.partnerName)
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["partnerName"], message: "obrigatório para conta casal" });
      if (!v.partnerEmail)
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["partnerEmail"], message: "obrigatório para conta casal" });
      if (v.partnerEmail && v.partnerEmail === v.email)
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["partnerEmail"], message: "use um email diferente do titular" });
    }
  });

export const changePasswordSchema = z.object({
  newPassword: senhaForte,
  // SEG-03: trocar a senha exige a senha ATUAL (quem pegou a sessao
  // aberta nao troca a senha sem saber a antiga). Opcional no schema
  // porque o servidor dispensa so num caso: mustChangePassword (a
  // conta ainda nao tem senha propria - ver rota trocar-senha).
  currentPassword: z.string().min(1).max(200).optional(),
});

// ---------- Recuperacao de senha ----------

export const forgotPasswordSchema = z.object({ email });

export const reenviarConfirmacaoSchema = z.object({ email });

export const resetPasswordSchema = z.object({
  // O token do link e' 32 bytes em hex. Formato fixo, entao lixo e' recusado
  // antes de encostar no banco.
  token: z.string().regex(/^[a-f0-9]{64}$/, "link inválido"),
  newPassword: senhaForte,
});

// ---------- Entidades ----------

export const entityCreateSchema = z.object({
  name: nome,
  type: entityTypeSchema,
  ownerId: id.nullish(),
  color: cor.optional(),
});

export const entityUpdateSchema = z.object({
  id,
  name: nome.optional(),
  type: entityTypeSchema.optional(),
  ownerId: id.nullish(),
  color: cor.optional(),
  archived: z.boolean().optional(),
});

// ---------- Contas ----------

const diaDoMes = z.number().int().min(1, "dia de 1 a 31").max(31, "dia de 1 a 31");

export const accountCreateSchema = z.object({
  name: nome,
  type: accountTypeSchema,
  entityId: id.nullish(),
  balance: valor.optional(),
  institution: z.string().trim().max(120).nullish(),
  // Identidade de fatura (1.2.0): so cartao usa; o repo ignora no resto.
  cardLimit: valorNaoNegativo.nullish(),
  closingDay: diaDoMes.nullish(),
  dueDay: diaDoMes.nullish(),
  // NOVO-12: a conta entra no saldo disponivel? Ausente = padrao (entra).
  entraNoDisponivel: z.boolean().optional(),
});

export const ajustarSaldoSchema = z.object({
  accountId: z.string().min(1),
  novoSaldo: z.number(),
});

export const accountUpdateSchema = z.object({
  id,
  name: nome.optional(),
  type: accountTypeSchema.optional(),
  entityId: id.nullish(),
  balance: valor.optional(),
  archived: z.boolean().optional(),
  cardLimit: valorNaoNegativo.nullish(),
  closingDay: diaDoMes.nullish(),
  dueDay: diaDoMes.nullish(),
  // NOVO-12: idem accountCreateSchema - escolha por conta, salva na conta.
  entraNoDisponivel: z.boolean().optional(),
});

// ---------- Transacoes ----------

export const installmentModeSchema = z.enum(["split", "fixed"]);

// Divisao de um lancamento (1.1.0): participantes alem de quem lancou
// (2 a 4 pessoas no total). valor ausente = parte automatica (metade
// igual); valor presente = parte fixa combinada, em reais.
export const divisaoSchema = z.object({
  participantes: z
    .array(
      z.object({
        nome: nome,
        valor: valorNaoNegativo.nullish(),
        userId: id.nullish(),
      })
    )
    .min(1, "informe pelo menos uma pessoa")
    .max(3, "no máximo 4 pessoas no total"),
});

export const transactionCreateSchema = z.object({
  accountId: id,
  description: nome,
  // Zero/sub-centavo viraria lancamento de R$ 0,00 (receita, pelo sinal).
  amount: valor.refine((v) => Math.round(Math.abs(v) * 100) >= 1, "informe um valor maior que zero"),
  date: data,
  categoryId: id.nullish(),
  notes: z.string().trim().max(500).nullish(),
  divisao: divisaoSchema.nullish(),
  // Avulsa nasce paga (o dinheiro ja moveu). pago=false e' o boleto
  // ainda nao pago: nasce pendente no A pagar e debita ao marcar pago.
  pago: z.boolean().optional(),
  dueDate: data.nullish(),
  // >1 cria um parcelamento; ausente/1 = a vista. O "installmentMode" diz como
  // ler o "amount": "split" (compra em Nx) = amount e' o TOTAL, dividido nas n
  // parcelas; "fixed" (parcela fixa / emprestimo) = amount e' o valor de CADA
  // parcela e o total e' amount x n. Ausente = "fixed".
  installments: z.number().int().min(1).max(420).optional(),
  installmentMode: installmentModeSchema.optional(),
  // Só fazem sentido em empréstimo/financiamento; ficam no plano, não na parcela.
  // Juros em pontos-base para não guardar dinheiro/taxa em float: 1,99% a.m. = 199.
  interestRateBps: z.number().int().min(0).max(100000).nullish(),
  creditor: z.string().trim().max(120).nullish(),
}).superRefine((v, ctx) => {
  if (!v.installments || v.installments <= 1) return;
  // Parcelamento e' compra/divida (despesa): receita parcelada caia no
  // createInstallmentPurchase, que grava expense, e virava gasto.
  if (v.amount >= 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["installments"],
      message: "parcelado só vale para despesa",
    });
  }
  // Split com total menor que o numero de parcelas gera parcela de
  // R$ 0,00 (ex.: 0,02 em 3x -> 0,01/0,01/0,00).
  if ((v.installmentMode ?? "fixed") === "split" &&
      Math.round(Math.abs(v.amount) * 100) < v.installments) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["installments"],
      message: "valor pequeno demais para tantas parcelas",
    });
  }
});

// ---------- Categorias (2.1.0: padrao global + por casa) ----------

// Em qual fatia da entrada a categoria conta no painel. E a coluna
// painel_fatia (nao o nome) que decide o numero: renomear a categoria
// nao move dinheiro de fatia em silencio.
export const painelFatiaSchema = z.enum(["SALARIO", "VA", "VR", "INVESTIMENTO"]);

export const categoryCreateSchema = z.object({
  name: nome,
  icon: z.string().trim().min(1).max(8).optional(),
  isIncome: z.boolean().optional(),
  painelFatia: painelFatiaSchema.nullish(),
});

export const categoryUpdateSchema = z.object({
  id,
  name: nome.optional(),
  icon: z.string().trim().min(1).max(8).optional(),
  isIncome: z.boolean().optional(),
  painelFatia: painelFatiaSchema.nullish(),
});

// ---------- Regras de categorizacao ----------

export const ruleUpdateSchema = z.object({
  id,
  matchType: z.enum(["contains", "starts_with", "regex"]).optional(),
  pattern: z.string().trim().min(1, "informe o texto").max(200).optional(),
  categoryId: id.optional(),
  priority: z.number().int().min(0).max(1000).optional(),
  active: z.boolean().optional(),
});

export const ruleCreateSchema = z.object({
  matchType: z.enum(["contains", "starts_with", "regex"]),
  pattern: z.string().trim().min(1, "informe o texto").max(200),
  categoryId: id,
  priority: z.number().int().min(0).max(1000).optional(),
});

export const transactionUpdateSchema = z.object({
  id,
  accountId: id.optional(),
  description: nome.optional(),
  amount: valor.optional(),
  date: data.optional(),
  categoryId: id.nullish(),
  notes: z.string().trim().max(500).nullish(),
});

// ---------- Cartoes: estorno e pagamento de fatura (1.2.0) ----------

// Pelo menos 1 centavo: 0,001 arredondava para R$ 0,00 no banco.
const valorPositivoEstrito = valor.refine(
  (v) => Math.round(v * 100) >= 1,
  "informe um valor maior que zero"
);

// Sem amount/date = estorno AUTOMATICO em 1 toque (valor integral,
// data de hoje, retrato para o Desfazer). Com amount+date = caminho
// legado de valor/data digitados (importacao/voz/clientes antigos).
export const estornoCreateSchema = z.object({
  transactionId: id,
  amount: valorPositivoEstrito.optional(),
  date: data.optional(),
  description: z.string().trim().max(120).nullish(),
  // NOVO-07: no estorno automatico de uma parcela, "compra" estorna
  // todas as parcelas ainda nao estornadas da compra; ausente/"parcela"
  // mantem o comportamento de sempre (so aquela parcela).
  escopo: z.enum(["parcela", "compra"]).optional(),
});

export const pagarFaturaSchema = z.object({
  accountId: id,
  fromAccountId: id,
  faturaMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "mês da fatura inválido (AAAA-MM)"),
  amount: valorPositivoEstrito,
  date: data,
});

const mes = z.number().int().min(1, "mês de 1 a 12").max(12, "mês de 1 a 12");
const ano = z.number().int().min(2000).max(2100);
const valorPositivo = valor.refine((v) => v >= 0, "não pode ser negativo");

// ---------- Orcamentos (budgets) ----------

export const budgetUpsertSchema = z.object({
  // Com id, e' EDICAO daquele limite: trocar divisao/categoria MOVE o
  // limite (nao duplica). Sem id, cria (ou atualiza o mesmo destino).
  id: id.optional(),
  entityId: id,
  categoryId: id,
  month: mes,
  year: ano,
  amount: valorPositivo,
});

// ---------- Metas (goals) ----------

export const goalCreateSchema = z.object({
  entityId: id,
  name: nome,
  targetAmount: valorPositivo,
  currentAmount: valorPositivo.optional(),
  monthlyAmount: valorPositivo.optional(),
  targetDate: data.nullish(),
});

export const goalUpdateSchema = z.object({
  id,
  // Divisao da meta: sem este campo o zod descartava a troca em silencio
  // e a tela parecia salvar sem salvar (Pacote 1).
  entityId: id.optional(),
  name: nome.optional(),
  targetAmount: valorPositivo.optional(),
  currentAmount: valorPositivo.optional(),
  monthlyAmount: valorPositivo.optional(),
  // deposito soma ao valor atual (pode ser negativo para corrigir).
  deposito: valor.optional(),
  targetDate: data.nullish(),
});

// ---------- Bens do patrimonio (assets) ----------

// Espelha o CHECK assets.kind (migracao 0052).
export const assetKindSchema = z.enum(["IMOVEL", "VEICULO", "OUTRO"]);

export const assetCreateSchema = z.object({
  entityId: id,
  name: nome,
  kind: assetKindSchema,
  // Valor atual do bem (o que ele vale hoje), em reais.
  value: valorNaoNegativo,
  // Saldo devedor do financiamento: opcional. Ausente/null = bem
  // quitado, sem divida no patrimonio.
  debt: valorNaoNegativo.nullish(),
});

export const assetUpdateSchema = z.object({
  id,
  entityId: id.optional(),
  name: nome.optional(),
  kind: assetKindSchema.optional(),
  value: valorNaoNegativo.optional(),
  // null explicito = quitou (limpa a divida); ausente = nao mexe.
  debt: valorNaoNegativo.nullish(),
});

// Aporte de meta: valor pode ser negativo (retirada/correcao), mas nunca zero.
export const goalContributionCreateSchema = z.object({
  goalId: id,
  amount: valor.refine((v) => v !== 0, "informe um valor diferente de zero"),
  date: data,
  note: z.string().trim().max(200).nullish(),
});

// ---------- Import de extrato (CSV e OFX) ----------

const importRowSchema = z.object({
  date: data,
  description: z.string().trim().min(1, "descrição vazia").max(300),
  amount: valor.refine((v) => v !== 0, "valor zero"),
  categoryName: z.string().trim().max(120).nullish(),
  // OFX: identificador único do lançamento no banco. É ele que impede
  // importar o mesmo extrato duas vezes (dedup por FITID).
  fitid: z.string().trim().min(1).max(120).nullish(),
  // Modelo de importação (2.2.0): tipo explícito, conta por linha,
  // destino (transferência/fatura), pago/pendente, parcela e divisão.
  // Sem tipo, o sinal decide no servidor (negativo = despesa).
  tipo: z.enum(["receita", "despesa", "transferencia", "pagamento_fatura"]).optional(),
  contaNome: z.string().trim().max(120).nullish(),
  contaDestinoNome: z.string().trim().max(120).nullish(),
  faturaMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "mês da fatura inválido (use AAAA-MM)").nullish(),
  pago: z.boolean().optional(),
  parcela: z.object({
    atual: z.number().int().min(1).max(420),
    total: z.number().int().min(2).max(420),
  }).nullish(),
  divisaoNome: z.string().trim().max(120).nullish(),
});

export const importSchema = z.object({
  // Ausente = arquivo multi-conta do modelo (cada linha resolve a sua).
  accountId: id.optional(),
  filename: z.string().trim().max(200).nullish(),
  format: z.enum(["csv", "ofx", "xlsx"]).optional(),
  rows: z.array(importRowSchema).min(1, "nenhuma linha para importar").max(5000, "no máximo 5000 linhas por vez"),
});

// ---------- Pagamento de uma conta a pagar ----------

export const pagamentoSchema = z.object({
  id,
  pago: z.boolean(),
  // Data do pagamento; ausente = hoje. Só faz sentido quando pago = true.
  data: data.nullish(),
  // Divisao aplicada NO ATO de marcar recebida (receita recorrente,
  // D-F4c): o acerto nao nasce de dinheiro que ainda nao entrou.
  divisao: divisaoSchema.nullish(),
});

// Editar/apagar uma parcela: a pessoa precisa dizer se a mudança vale só para
// aquele mês ou para o resto do parcelamento. Sem escolher, corrigir o valor de
// um empréstimo exigiria repetir a edição 47 vezes.
export const escopoParcelaSchema = z.enum(["so_esta", "esta_e_futuras", "todas"]);

export const editarLancamentoSchema = z.object({
  id,
  escopo: escopoParcelaSchema.optional(),
  description: nome.optional(),
  amount: valor.optional(),
  dueDate: data.optional(),
  categoryId: id.nullish(),
});

// ---------- Contas a pagar (bills) ----------

const mesChave = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "mês inválido (use AAAA-MM)");


const dia = z.number().int().min(1, "dia de 1 a 31").max(31, "dia de 1 a 31");

// Fixa: o tipo (despesa/receita) define o sinal, o valor e' magnitude.
// Salario digitado/importado negativo entra positivo como receita;
// recusar o sinal so fazia a pessoa lancar de novo do outro jeito.
const valorMagnitude = valor
  .refine((v) => v !== 0, "informe um valor diferente de zero")
  .transform((v) => Math.abs(v));

export const billCreateSchema = z.object({
  entityId: id,
  name: nome,
  amount: valorMagnitude,
  dueDay: dia,
  recurring: z.boolean().optional(),
  // Fatia 4: molde unico com tipo (D-F4a). A origem e obrigatoria no
  // formulario novo (D-F4b); no schema ela e opcional para nao quebrar
  // clientes antigos - molde sem origem cai no fallback com aviso.
  tipo: z.enum(["despesa", "receita"]).optional(),
  accountId: id.nullish(),
  categoryId: id.nullish(),
  inicio: mesChave.nullish(),
  fim: mesChave.nullish(),
  ativa: z.boolean().optional(),
});

export const billUpdateSchema = z.object({
  id,
  name: nome.optional(),
  amount: valorMagnitude.optional(),
  dueDay: dia.optional(),
  recurring: z.boolean().optional(),
  tipo: z.enum(["despesa", "receita"]).optional(),
  accountId: id.nullish(),
  categoryId: id.nullish(),
  inicio: mesChave.nullish(),
  fim: mesChave.nullish(),
  // ativa=false pausa; voltar a true retoma com guard anti-retroativo.
  ativa: z.boolean().optional(),
  // pagar=true marca como pago agora; pagar=false desmarca.
  pagar: z.boolean().optional(),
});

// ---------- Divisao, acerto e transferencias (1.1.0) ----------

export const acertoMarcarSchema = z
  .object({
    ids: z.array(id).min(1).max(500).optional(),
    pessoa: nome.optional(),
    month: mesChave.optional(),
    acertado: z.boolean(),
  })
  .refine((v) => Boolean(v.ids?.length) || Boolean(v.pessoa && v.month), {
    message: "informe os itens ou a pessoa e o mês",
  });

export const transferCreateSchema = z
  .object({
    fromAccountId: id,
    toAccountId: id,
    amount: valorPositivoEstrito,
    description: z.string().trim().max(120).nullish(),
    date: data,
    // Presente = programada para esta data (nao executa agora se futura).
    scheduledDate: data.nullish(),
    billId: id.nullish(),
  })
  .refine((v) => v.fromAccountId !== v.toAccountId, {
    message: "escolha duas contas diferentes",
    path: ["toAccountId"],
  });

export const transferUpdateSchema = z.object({
  groupId: id,
  amount: valorPositivoEstrito.optional(),
  date: data.optional(),
  description: z.string().trim().max(120).optional(),
});

export const pixKeySchema = z.object({
  pixKey: z.string().trim().max(140).nullish(),
});

// Contato da pessoa da divisao: telefone (WhatsApp do acerto) e Pix
// dela. Telefone aceita a mascara que a pessoa digitar; a normalizacao
// para digitos+DDI acontece na lib (pessoasContato).
export const contatoPessoaSchema = z.object({
  nome: nome,
  telefone: z
    .string()
    .trim()
    .max(30)
    .regex(/^[+()\-.\s\d]*$/, "telefone inválido")
    .nullish(),
  pixKey: z.string().trim().max(140).nullish(),
});

// Reparo assistido (2.2.0 Fatia 2): aplicar/recusar/desfazer item a item.
export const reparoAplicarSchema = z.object({
  tipo: z.enum(["transferencia", "pagamento_fatura", "duplicado"]),
  chave: z.string().trim().min(1).max(300),
  saidaId: id,
  entradaId: id.nullish(),
  cartaoId: id.nullish(),
  mesFatura: z.string().regex(/^\d{4}-\d{2}$/, "mes da fatura invalido").nullish(),
});

export const reparoRecusarSchema = z.object({
  chave: z.string().trim().min(1).max(300),
});

export const reparoDesfazerSchema = z.object({
  conversaoId: id,
});

// Trava do "apagar dados" (2.2.0 Fatia 3a): confirmacao forte com o
// nome exato da casa + a senha de quem apaga (conferida no servidor).
export const apagarCasaSchema = z.object({
  nomeCasa: z.string().trim().min(1).max(120),
  senha: z.string().min(1).max(200),
});

export const restaurarCasaSchema = z.object({
  senha: z.string().min(1).max(200),
});
