-- 0024_renomeia_origens.sql — Atualiza o vocabulario de "Origem do contato".
--
-- Mudancas no dropdown (ver L.ORIGENS em listas.ts):
--   * "Inbound (site)"   -> REMOVIDO; substituido por "Prospecção comercial (consultor)".
--   * "Prospecção ativa" -> RENOMEADO para "Prospecção automática sistema".
--   * NOVA opcao "Rota/visita presencial".
--
-- Remapeia as linhas existentes para os novos rotulos para que a ficha (select
-- travado p/ admin) continue mostrando o valor correto e nao fique "orfã".
--   - "Prospecção ativa" era o default do cadastro manual e da varredura
--     automatica: segue como "Prospecção automática sistema" (continuacao 1:1 do
--     rotulo). Admin pode reclassificar manualmente leads de consultor na ficha.
--   - "Inbound (site)" (leads de site/redes) passa a ser trabalhado pelo time
--     comercial: vira "Prospecção comercial (consultor)".

UPDATE empresas SET origem_contato = 'Prospecção automática sistema'
  WHERE origem_contato = 'Prospecção ativa';

UPDATE empresas SET origem_contato = 'Prospecção comercial (consultor)'
  WHERE origem_contato = 'Inbound (site)';
