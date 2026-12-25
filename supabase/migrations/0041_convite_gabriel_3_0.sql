-- 0041: convite unico e expiravel para o Gabriel definir a senha do
-- usuario de teste 3.0, sem expor senha temporaria.
-- O link em si NAO mora aqui: so o hash SHA-256 do token (mesmo formato
-- de createPasswordResetToken). Ao usar, consumePasswordResetToken queima
-- o token, troca o password_hash (a senha atual/temporaria deixa de valer),
-- limpa must_change_password e sobe session_version (sessoes caem).
-- Validade: ate 2026-12-30 02:30 America/Sao_Paulo (7 dias).

update public.password_reset_tokens
   set used_at = '2026-12-23T05:20:00.000Z'
 where user_id = 'v3-gabriel-user'
   and used_at is null
   and id <> 'v3-gabriel-convite-3-0';

insert into public.password_reset_tokens
  (id, user_id, token_hash, expires_at, created_at, requested_ip)
values
  ('v3-gabriel-convite-3-0', 'v3-gabriel-user',
   'a9f06fa79b6ad48c96c9c41c960a218268260291a69aff187653f6550f2bde74',
   '2026-12-30T05:30:00.000Z', '2026-12-23T05:20:00.000Z', null)
on conflict (id) do nothing;
