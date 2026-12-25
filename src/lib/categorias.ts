// Categorias importadas em inglês viram português e mesclam com a
// categoria equivalente que a casa já tem (Health -> Saúde, sem duplicar
// lançamento). Cada categoria conhecida tem ícone próprio; as demais
// ganham um ícone estável derivado do nome, para não ficar tudo 💸.

export function normalizarNomeCategoria(nome: string): string {
  return nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

/** Inglês (importação/Pluggy/backup em outro idioma) -> português. */
export const CATEGORIA_EN_PARA_PT: Record<string, string> = {
  health: "Saúde",
  healthcare: "Saúde",
  food: "Alimentação",
  "food & drink": "Alimentação",
  "food and drink": "Alimentação",
  dining: "Alimentação",
  restaurant: "Alimentação",
  restaurants: "Alimentação",
  groceries: "Mercado",
  grocery: "Mercado",
  supermarket: "Mercado",
  transport: "Transporte",
  transportation: "Transporte",
  transit: "Transporte",
  travel: "Viagem",
  shopping: "Compras",
  housing: "Moradia",
  home: "Moradia",
  rent: "Moradia",
  education: "Educação",
  entertainment: "Lazer",
  leisure: "Lazer",
  salary: "Salário",
  income: "Receita",
  bills: "Contas",
  utilities: "Contas",
  subscriptions: "Assinaturas",
  subscription: "Assinaturas",
  clothing: "Vestuário",
  clothes: "Vestuário",
  pets: "Pets",
  pet: "Pets",
  gifts: "Presentes",
  gift: "Presentes",
  taxes: "Impostos",
  tax: "Impostos",
  insurance: "Seguro",
  pharmacy: "Farmácia",
  fuel: "Combustível",
  gas: "Combustível",
  fees: "Taxas",
  fee: "Taxas",
  investment: "Investimento",
  investments: "Investimento",
  other: "Outros",
  others: "Outros",
  refund: "Estorno",
  transfer: "Transferência",
  services: "Serviços",
  children: "Filhos",
  kids: "Filhos",
  beauty: "Beleza",
  sports: "Esporte",
  fitness: "Esporte",
  work: "Trabalho",
  business: "Negócio",
  personal: "Pessoal",
  family: "Família",
  car: "Carro",
  internet: "Internet",
  phone: "Telefone",
  streaming: "Assinaturas",
  market: "Mercado",
  bakery: "Alimentação",
  coffee: "Alimentação",
  delivery: "Alimentação",
};

/** Nome em português quando é uma categoria conhecida em inglês. */
export function nomeCategoriaPt(nome: string): string {
  const limpo = nome.trim();
  return CATEGORIA_EN_PARA_PT[normalizarNomeCategoria(limpo)] ?? limpo;
}

const ICONES: Record<string, string> = {
  saude: "🩺",
  alimentacao: "🍽️",
  mercado: "🛒",
  transporte: "🚗",
  viagem: "✈️",
  compras: "🛍️",
  moradia: "🏠",
  educacao: "🎓",
  lazer: "🎬",
  salario: "💰",
  receita: "💵",
  contas: "💡",
  assinaturas: "📺",
  vestuario: "👕",
  pets: "🐾",
  presentes: "🎁",
  impostos: "🧾",
  seguro: "🛡️",
  farmacia: "💊",
  combustivel: "⛽",
  taxas: "🏦",
  investimento: "📈",
  outros: "📦",
  estorno: "↩️",
  transferencia: "🔄",
  servicos: "🛠️",
  filhos: "🧸",
  beleza: "💅",
  esporte: "🏋️",
  trabalho: "💼",
  negocio: "🏢",
  pessoal: "🙂",
  familia: "👨‍👩‍👧",
  carro: "🚙",
  internet: "🌐",
  telefone: "📱",
  "vale alimentacao": "🍱",
  "vale refeicao": "🍴",
  cofrinho: "🐷",
  meta: "🎯",
  divida: "💳",
  emprestimo: "🤝",
  doacao: "❤️",
  igreja: "⛪",
  academia: "🏋️",
  escola: "🎒",
  curso: "📚",
  livro: "📖",
  jogo: "🎮",
  musica: "🎵",
  cinema: "🍿",
  bar: "🍺",
  cafe: "☕",
  padaria: "🥖",
  restaurante: "🍝",
  lanche: "🍔",
  pizza: "🍕",
  sorvete: "🍦",
  cerveja: "🍻",
  gasolina: "⛽",
  estacionamento: "🅿️",
  pedagio: "🛣️",
  onibus: "🚌",
  uber: "🚕",
  taxi: "🚕",
  voo: "✈️",
  hotel: "🏨",
  aluguel: "🔑",
  condominio: "🏢",
  energia: "⚡",
  luz: "💡",
  agua: "💧",
  gas: "🔥",
  celular: "📱",
  streaming: "📺",
  software: "💻",
  ferramenta: "🔧",
  reforma: "🧱",
  movel: "🛋️",
  eletrodomestico: "🔌",
  bebe: "👶",
  fralda: "🧷",
  aniversario: "🎂",
  casamento: "💍",
  dentista: "🦷",
  medico: "🩺",
  exame: "🔬",
  terapia: "🧠",
  veterinario: "🐶",
  racao: "🦴",
  barbearia: "💈",
  salao: "💇",
  unha: "💅",
  perfume: "🧴",
  presente: "🎁",
  pix: "⚡",
  cartao: "💳",
  fatura: "🧾",
  boleto: "🧾",
  financiamento: "🏠",
  consorcio: "🎟️",
  previdencia: "🌴",
  aposentadoria: "🌴",
  bonus: "🎉",
  comissao: "🤝",
  freelance: "🧑‍💻",
  venda: "🏷️",
  vendas: "🏷️",
  juros: "📊",
  multa: "🚨",
  manutencao: "🔧",
  limpeza: "🧹",
  jardim: "🌱",
  esporte2: "⚽",
  futebol: "⚽",
  bicicleta: "🚲",
  moto: "🏍️",
};

const ICONES_RESERVA = ["🌿", "⭐", "🎈", "🧩", "🎨", "🔖", "🌈", "🍀", "🎲", "🧭", "🪴", "🎁", "🧸", "🛎️", "📌", "🎯"];

/**
 * Ícone próprio da categoria: conhecido pelo nome (PT ou EN); os demais
 * recebem um ícone estável derivado do nome (sempre o mesmo para a
 * mesma categoria, diferente entre categorias na maioria dos casos).
 */
export function iconeCategoria(nome: string): string {
  const pt = nomeCategoriaPt(nome);
  const chave = normalizarNomeCategoria(pt);
  if (ICONES[chave]) return ICONES[chave];
  // Nome composto: "Saúde da família" pega o ícone de Saúde.
  const primeira = chave.split(" ")[0];
  if (ICONES[primeira]) return ICONES[primeira];
  let hash = 0;
  for (let i = 0; i < chave.length; i++) hash = (hash * 31 + chave.charCodeAt(i)) >>> 0;
  return ICONES_RESERVA[hash % ICONES_RESERVA.length];
}

/** Ícone genérico antigo: pode ser trocado pelo ícone próprio. */
export function iconeGenerico(icon: string | null | undefined): boolean {
  return !icon || icon === "💸" || icon === "🏷️";
}
