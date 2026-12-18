-- Versao 1.4.0 - configuracao guiada (primeiros passos da casa).
--
-- Duas colunas aditivas em households guardam o destino do assistente
-- de primeiros passos:
--
-- 1) setup_completed_at: a casa terminou o passo a passo.
-- 2) setup_dismissed_at: a casa dispensou o assistente ("nao mostrar
--    de novo").
--
-- Com qualquer uma das duas preenchida, o assistente nao aparece
-- mais. Casas que ja tem dados nao veem o assistente de qualquer
-- forma (a regra de exibicao mora na aplicacao, em repo.ts) - estas
-- colunas so registram a escolha de quem viu.

alter table public.households
  add column if not exists setup_completed_at text;
alter table public.households
  add column if not exists setup_dismissed_at text;
