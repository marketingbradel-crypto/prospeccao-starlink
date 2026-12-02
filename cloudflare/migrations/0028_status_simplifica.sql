-- Simplificacao do pipeline de status comercial (2026-12-01).
-- Reduz de 9 para 5 status mantidos na aba Follow Up:
--   Aguardando contato, Em atendimento, Pronto para venda, Nao interessado, Sem retorno.
-- Remove da lista: "Preencher o VSM", "Em treinamento", "Contrato assinado" e "Parceiro".
--
-- NAO apaga nenhuma ficha nem historico de contatos — apenas reclassifica o campo
-- status das fichas que estavam nos status removidos (decisao da usuaria 2026-12-01):
--   Preencher o VSM    -> Em atendimento   (estavam em andamento no funil)
--   Em treinamento     -> Em atendimento
--   Contrato assinado  -> Em atendimento
--   Parceiro           -> Pronto para venda (etapa mais avancada antes de ser removida)
UPDATE empresas SET status = 'Em atendimento'
  WHERE status IN ('Preencher o VSM', 'Em treinamento', 'Contrato assinado');

UPDATE empresas SET status = 'Pronto para venda'
  WHERE status = 'Parceiro';

-- Rede de seguranca: qualquer status vazio/nulo ou fora da nova lista volta ao inicio do funil.
UPDATE empresas
SET status = 'Aguardando contato'
WHERE status IS NULL
   OR TRIM(status) = ''
   OR status NOT IN (
     'Aguardando contato', 'Em atendimento', 'Pronto para venda',
     'Não interessado', 'Sem retorno'
   );
