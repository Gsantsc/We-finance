# Backup e restauração — procedimento e prova

## O que está provado

O ciclo completo **backup → dano → restauração → conferência ao
centavo** roda num banco descartável com um comando:

```bash
DATABASE_URL=postgresql://...descartavel... npm run testar:backup
```

O script (`scripts/testar-backup.mjs`) aplica migrations + seed,
grava um backup lógico (JSON de todas as tabelas), apaga
lançamentos/divisões/metas e zera saldos, restaura do backup e
confere **todas as contagens e os números centrais** (saldos, receita
e despesa do mês, salário do painel, acerto, fatura) idênticos aos de
antes do dano. Ele recusa a URL de produção.

## Produção (Supabase): quem faz, por onde, o que conferir

Quem executa: Gabriel (dono do projeto Supabase), com o Muse
acompanhando e conferindo os números. Nenhuma restauração de produção
acontece sem OK explícito dele.

1. **Antes de qualquer migration em produção**: conferir no painel do
   Supabase (Database → Backups) que existe backup recente do projeto
   `nossas-financas`. O plano gratuito guarda backups diários; o
   ponto de restauração mais recente é o de ontem — para uma
   migration, o ritual abaixo cobre o risco.
2. **Backup lógico manual (recomendado antes de migration)**:
   ```bash
   pg_dump "$DATABASE_URL_PRODUCAO" --format=custom --file=backup-AAAAMMDD.dump
   ```
   Guardar o arquivo fora do Supabase (máquina do Gabriel + cópia).
3. **Restaurar**: criar um projeto Supabase novo (ou usar o recurso
   de restore do painel), restaurar com
   `pg_restore --clean --if-exists -d "$DATABASE_URL_DESTINO" backup-AAAAMMDD.dump`,
   apontar um deploy de preview para o banco restaurado e conferir
   **antes** de trocar produção: contagens por tabela, saldos das
   contas, receita/despesa do mês corrente e o acerto — os mesmos
   números que `npm run testar:backup` confere no descartável.
4. **Depois da restauração**: reaplicar migrations pendentes pelo
   ritual de promoção (`docs/ambientes.md`), rodar o smoke test e só
   então apontar produção.

## Rollback de migration aditiva

As migrations desta fase são aditivas (colunas/tabelas/índices novos,
view recriada). Rollback não apaga dado de usuário:

- **0024**: `DROP TABLE rate_limit_buckets; ALTER TABLE users DROP
  COLUMN session_version; ALTER TABLE households DROP COLUMN
  invite_expires_at;` (sessões voltam a ser irrevogáveis até a
  correção — tratar como incidente, não como estado final).
- **0025**: restaurar a `v_monthly_overview` da 0020 (lógica por
  nome), `ALTER TABLE categories DROP COLUMN painel_fatia, DROP
  COLUMN household_id;` e recriar a unicidade por nome
  (`categories_name_key`) — **atenção**: se alguma casa já criou
  categoria própria com nome repetido entre casas, a unicidade
  global falha; nesse caso o rollback exige renomear as duplicadas
  antes (o script de rollback deve listar as colisões primeiro).
- **0026** (quando existir): remover os índices/CHECKs criados;
  índice removido não toca dado.

Em todos os casos: backup lógico antes (passo 2 acima), rollback em
staging primeiro, conferência de números ao centavo, e só então
produção.
