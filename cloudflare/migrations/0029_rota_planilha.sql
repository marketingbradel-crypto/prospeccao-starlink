-- Aba ROTA — nova fonte: a PLANILHA-MESTRE (nao mais `empresas`/id_vsm).
-- Decisao da operacao (2026-12-01): um credenciamento de campo = FORMULARIO
-- RECEBIDO (coluna A "Carimbo de data/hora" da planilha), no dia do carimbo;
-- a cidade (coluna AC) cruza com a rota de cada consultor; o que nao casa vai
-- pra fila de pendencia (conferencia manual).
--
-- A tabela antiga (0025) guardava id_vsm + data_cred/detectado_em e foi povoada
-- por backfill + 18 lancamentos manuais (ROTAMANUAL-*). A Luisa optou por
-- SUBSTITUIR os manuais pela automacao: como tudo e 100% re-derivavel da planilha
-- a cada sync, recriamos a tabela do zero com o novo schema. Nenhum dado de
-- `empresas` e tocado (so monitoramento; atende §7 do pedido).
DROP TABLE IF EXISTS rota_credenciamentos;

CREATE TABLE rota_credenciamentos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    form_key TEXT UNIQUE,       -- chave estavel por formulario: norm(carimbo)|cnpj (ou |nome) — dedup
    carimbo TEXT,               -- coluna A cru ("DD/MM/YYYY HH:MM:SS")
    dia TEXT,                   -- YYYY-MM-DD derivado do carimbo — O DIA do credenciamento
    cidade TEXT,                -- coluna AC ("Cidade(s) de cobertura") cru
    uf TEXT,                    -- coluna AY
    nome TEXT,                  -- coluna E (Nome Fantasia) / Razao Social
    cnpj TEXT,                  -- coluna F
    id_vsm TEXT,                -- coluna BC (Nº Cad Vivensis) — so referencia
    consultor TEXT,             -- consultor atribuido (NULL = pendente)
    origem_atribuicao TEXT,     -- 'percurso' | 'geo' | 'manual' | NULL (pendente)
    pendente INTEGER DEFAULT 0, -- 1 = precisa de conferencia manual
    detectado_em TEXT,          -- YYYY-MM-DD: dia em que o sync viu a linha pela 1a vez
    criado_em TEXT
);
CREATE INDEX idx_rotacred_dia ON rota_credenciamentos(dia);
CREATE INDEX idx_rotacred_consultor ON rota_credenciamentos(consultor);
CREATE INDEX idx_rotacred_pendente ON rota_credenciamentos(pendente);
