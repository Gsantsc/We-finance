-- Clone do Cleyton: a campanha deste cofrinho especifico rende
-- 130% do CDI somente ate R$ 5.000; o excedente rende 100%.
-- Atualiza apenas a configuracao existente da conta ML Pago CDI
-- (aceita tambem o nome por extenso) a 130% e nao toca em nenhum
-- outro cofrinho. Idempotente: reaplicar mantem os mesmos valores.

update public.cofrinho_config as cfg
set teto_cents = 500000,
    pct_cdi_acima_teto = 100,
    updated_at = to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
from public.accounts as conta
where conta.id = cfg.account_id
  and conta.household_id = cfg.household_id
  and lower(trim(conta.name)) in ('ml pago cdi', 'mercado pago cdi')
  and cfg.pct_cdi = 130
  and conta.archived = false;
