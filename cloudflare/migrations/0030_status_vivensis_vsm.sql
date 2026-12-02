-- Redefinicao do Status Vivensis (pendencia_vsm) e do Status VSM (status_vivensis)
-- pela ORIGEM do lead (decisao da usuaria 2026-12-02). Ver index.ts
-- (linhaParaEmpresa / importarVivensis / montarEmpresa) e listas.ts (dominios novos).
--
-- Regras:
--   STATUS VSM (status_vivensis): Aprovado / Reprovado / Impossibilitado de ser
--     cadastrado / Pendente / Nao cadastrado ainda.
--       - Formulario -> coluna BF ("Status Vivensis (auto)") do consolidado Oficial.
--       - VSM        -> "Aprovado" quando consta na Capilaridade-vsm.
--       - Outros     -> "Nao cadastrado ainda".
--   STATUS VIVENSIS (pendencia_vsm): Sem pendencia / Falta treinar / Falta assinar
--     contrato / Falta treinar e assinar contrato / Nao cadastrado Vivensis.
--       - VSM        -> Capilaridade-vsm col I (ja materializado; mantido).
--       - Formulario -> consolidado Oficial Sheet1 col BM (materializa no 1o sync).
--       - Outros     -> "Nao cadastrado Vivensis".
--
-- Este backfill acerta AGORA origem/Outros e os de VSM (sinais ja no banco). Os
-- valores de FORMULARIO vindos de BM/BF materializam no proximo sync do consolidado
-- (import por cabecalho). NAO apaga fichas nem historico.

-- ---------------------------------------------------------------------------
-- 1) STATUS VSM (status_vivensis)
-- ---------------------------------------------------------------------------

-- 1a) Origem VSM: "Aprovado" se consta na Capilaridade (tem sinais vsm: pendencia/
--     vendas/instalacoes preenchidos pelo import da Capilaridade), senao "Nao
--     cadastrado ainda".
UPDATE empresas
SET status_vivensis = CASE
  WHEN (vendas_vsm IS NOT NULL
        OR instalacoes_vsm IS NOT NULL
        OR (pendencia_vsm IS NOT NULL AND TRIM(pendencia_vsm) <> ''))
    THEN 'Aprovado'
  ELSE 'Não cadastrado ainda'
END
WHERE UPPER(COALESCE(origem_contato,'')) LIKE 'VSM%';

-- 1b) Origem Outros (nem VSM nem Formulario): "Nao cadastrado ainda".
UPDATE empresas
SET status_vivensis = 'Não cadastrado ainda'
WHERE NOT (UPPER(COALESCE(origem_contato,'')) LIKE 'VSM%')
  AND NOT (LOWER(COALESCE(origem_contato,'')) LIKE 'formul%');

-- 1c) Origem Formulario: normaliza o valor atual ao novo dominio (o BF refina no
--     proximo sync). Valores legados (APROVADO/REPROVADO/Em-Sem credenciamento/
--     Credenciada/vazio) caem num dos 5 baldes.
UPDATE empresas
SET status_vivensis = CASE
  WHEN UPPER(COALESCE(status_vivensis,'')) LIKE 'APROV%'
    OR UPPER(COALESCE(status_vivensis,'')) = 'CREDENCIADA' THEN 'Aprovado'
  WHEN UPPER(COALESCE(status_vivensis,'')) LIKE 'REPROV%' THEN 'Reprovado'
  WHEN LOWER(COALESCE(status_vivensis,'')) LIKE '%impossibilitado%' THEN 'Impossibilitado de ser cadastrado'
  WHEN LOWER(COALESCE(status_vivensis,'')) LIKE '%pendente%' THEN 'Pendente'
  ELSE 'Não cadastrado ainda'
END
WHERE LOWER(COALESCE(origem_contato,'')) LIKE 'formul%';

-- ---------------------------------------------------------------------------
-- 2) STATUS VIVENSIS (pendencia_vsm)
-- ---------------------------------------------------------------------------

-- 2a) Origem Outros: sentinela "Nao cadastrado Vivensis".
UPDATE empresas
SET pendencia_vsm = 'Não cadastrado Vivensis'
WHERE NOT (UPPER(COALESCE(origem_contato,'')) LIKE 'VSM%')
  AND NOT (LOWER(COALESCE(origem_contato,'')) LIKE 'formul%');

-- 2b) VSM (Capilaridade col I) e Formulario (BM) permanecem — materializados pelo
--     import/sync. Sem UPDATE aqui.
