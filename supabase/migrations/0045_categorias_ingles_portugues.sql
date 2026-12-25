-- Categorias importadas em ingles mesclam na equivalente em portugues
-- (Health -> Saude, Food -> Alimentacao, Transport -> Transporte), sem
-- duplicar lancamento: tudo que apontava para a categoria em ingles
-- passa a apontar para a em portugues e a duplicada some. Sem
-- equivalente na casa/padrao, a categoria e' renomeada. Cada categoria
-- conhecida ganha icone proprio onde o icone era generico.
-- Idempotente: rodar de novo nao encontra mais nome em ingles.

do $$
declare
  par record;
  en record;
  destino_id text;
begin
  for par in
    select * from (values
      ('health','Saúde','🩺',null), ('healthcare','Saúde','🩺',null),
      ('food','Alimentação','🍽️',null), ('food & drink','Alimentação','🍽️',null),
      ('food and drink','Alimentação','🍽️',null), ('dining','Alimentação','🍽️',null),
      ('restaurant','Alimentação','🍽️',null), ('restaurants','Alimentação','🍽️',null),
      ('bakery','Alimentação','🍽️',null), ('coffee','Alimentação','🍽️',null),
      ('delivery','Alimentação','🍽️',null),
      ('groceries','Mercado','🛒',null), ('grocery','Mercado','🛒',null),
      ('supermarket','Mercado','🛒',null), ('market','Mercado','🛒',null),
      ('transport','Transporte','🚗',null), ('transportation','Transporte','🚗',null),
      ('transit','Transporte','🚗',null), ('travel','Viagem','✈️',null),
      ('shopping','Compras','🛍️',null), ('housing','Moradia','🏠',null),
      ('home','Moradia','🏠',null), ('rent','Moradia','🏠',null),
      ('education','Educação','🎓',null), ('entertainment','Lazer','🎬',null),
      ('leisure','Lazer','🎬',null), ('salary','Salário','💰','SALARIO'),
      ('income','Receita','💵',null), ('bills','Contas','💡',null),
      ('utilities','Contas','💡',null), ('subscriptions','Assinaturas','📺',null),
      ('subscription','Assinaturas','📺',null), ('streaming','Assinaturas','📺',null),
      ('clothing','Vestuário','👕',null), ('clothes','Vestuário','👕',null),
      ('pets','Pets','🐾',null), ('pet','Pets','🐾',null),
      ('gifts','Presentes','🎁',null), ('gift','Presentes','🎁',null),
      ('taxes','Impostos','🧾',null), ('tax','Impostos','🧾',null),
      ('insurance','Seguro','🛡️',null), ('pharmacy','Farmácia','💊',null),
      ('fuel','Combustível','⛽',null), ('gas','Combustível','⛽',null),
      ('fees','Taxas','🏦',null), ('fee','Taxas','🏦',null),
      ('investment','Investimento','📈','INVESTIMENTO'),
      ('investments','Investimento','📈','INVESTIMENTO'),
      ('other','Outros','📦',null), ('others','Outros','📦',null),
      ('refund','Estorno','↩️',null), ('transfer','Transferência','🔄',null),
      ('services','Serviços','🛠️',null), ('children','Filhos','🧸',null),
      ('kids','Filhos','🧸',null), ('beauty','Beleza','💅',null),
      ('sports','Esporte','🏋️',null), ('fitness','Esporte','🏋️',null),
      ('work','Trabalho','💼',null), ('business','Negócio','🏢',null),
      ('personal','Pessoal','🙂',null), ('family','Família','👨‍👩‍👧',null),
      ('car','Carro','🚙',null), ('internet','Internet','🌐',null),
      ('phone','Telefone','📱',null)
    ) as t(en, pt, icone, fatia)
  loop
    for en in
      select * from public.categories
       where public.sem_acento(name) = par.en
    loop
      -- Equivalente em portugues: a da mesma casa ganha da padrao.
      select id into destino_id
        from public.categories
       where public.sem_acento(name) = public.sem_acento(par.pt)
         and id <> en.id
         and (household_id is null or household_id = en.household_id)
       order by (household_id is not null) desc
       limit 1;

      if destino_id is not null then
        update public.transactions set category_id = destino_id where category_id = en.id;
        update public.bills set category_id = destino_id where category_id = en.id;
        update public.installment_plans set category_id = destino_id where category_id = en.id;
        update public.categorization_rules set category_id = destino_id where category_id = en.id;
        -- Orcamento: se ja existe o da categoria destino no mesmo
        -- mes/entidade, o da duplicada sai (unique); senao reaponta.
        delete from public.budgets b
         where b.category_id = en.id
           and exists (select 1 from public.budgets d
                        where d.category_id = destino_id
                          and d.entity_id = b.entity_id
                          and d.month = b.month and d.year = b.year);
        update public.budgets set category_id = destino_id where category_id = en.id;
        delete from public.categories where id = en.id;
      else
        update public.categories
           set name = par.pt,
               icon = case when icon is null or icon in ('💸','🏷️') then par.icone else icon end,
               painel_fatia = coalesce(painel_fatia, par.fatia)
         where id = en.id;
      end if;
      destino_id := null;
    end loop;
  end loop;
end $$;

-- Icone proprio nas categorias conhecidas que estavam com o generico.
update public.categories c
   set icon = m.icone
  from (values
    ('saude','🩺'), ('alimentacao','🍽️'), ('mercado','🛒'),
    ('transporte','🚗'), ('viagem','✈️'), ('compras','🛍️'),
    ('moradia','🏠'), ('educacao','🎓'), ('lazer','🎬'),
    ('salario','💰'), ('receita','💵'), ('contas','💡'),
    ('assinaturas','📺'), ('vestuario','👕'), ('pets','🐾'),
    ('presentes','🎁'), ('impostos','🧾'), ('seguro','🛡️'),
    ('farmacia','💊'), ('combustivel','⛽'), ('taxas','🏦'),
    ('investimento','📈'), ('outros','📦'), ('estorno','↩️'),
    ('transferencia','🔄'), ('servicos','🛠️'), ('filhos','🧸'),
    ('beleza','💅'), ('esporte','🏋️'), ('trabalho','💼'),
    ('negocio','🏢'), ('pessoal','🙂'), ('familia','👨‍👩‍👧'),
    ('carro','🚙'), ('internet','🌐'), ('telefone','📱'),
    ('vale alimentacao','🍱'), ('vale refeicao','🍴')
  ) as m(nome, icone)
 where public.sem_acento(c.name) = m.nome
   and (c.icon is null or c.icon in ('💸','🏷️'));
