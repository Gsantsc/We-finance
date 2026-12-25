-- 0047: Pacote 1 Confianca.
--
-- 1) Fim da senha temporaria compartilhada: quem ainda esta com
--    must_change_password=true (nunca definiu a propria senha) perde o
--    hash antigo - que era o MESMO para todo mundo e exibido na tela de
--    cadastro/login. O password_hash vira um marcador invalido (nenhuma
--    senha confere) e as sessoes caem. A pessoa entra pelo link unico de
--    definir senha (password_reset_tokens: hash, expiracao, uso unico -
--    padrao da 0041) via "Esqueci minha senha" ou reenvio do convite.
--    Quem ja definiu a senha (must_change_password=false) NAO e tocado -
--    inclusive o usuario de teste que ja trocou a dele. Se o convite do
--    Gabriel (0041) ainda nao foi usado, ele continua valendo: consumir o
--    token substitui o marcador pela senha que ele escolher.
update public.users
   set password_hash = '!sem-senha-definida',
       session_version = session_version + 1
 where must_change_password = true;

-- Links antigos de confirmacao so verificavam o email e caiam no login
-- com a senha compartilhada: morrem aqui. O reenvio agora manda o convite
-- de definir senha.
delete from public.email_verification_tokens;

-- 2) Interruptor real do contador anonimo (Minha casa > Privacidade):
--    persistido por casa, ligado por padrao (comportamento atual).
alter table public.households
  add column if not exists contador_anonimo_ativo boolean not null default true;
