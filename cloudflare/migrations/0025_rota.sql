-- Aba ROTA — log de DETECCAO de credenciamentos para o painel de produtividade
-- da operacao de campo. E uma CAMADA DE MONITORAMENTO: so le o fluxo existente,
-- NAO altera nenhuma coluna de `empresas` nem o fluxo de credenciamento.
--
-- Cada parceiro credenciado (id_vsm atribuido) aparece UMA unica vez (id_vsm
-- UNIQUE => cada credenciamento conta 1x). O "dia" do credenciamento sai de
-- empresas.data_cred quando a planilha traz; senao de `detectado_em` — o dia em
-- que o sync viu o id_vsm pela primeira vez (modelo: "ao consultar a tabela
-- mestre diariamente, percebe quais sao os novos cadastrados daquele dia").
--
-- O POVOAMENTO (backfill inicial + manutencao) e feito em TypeScript
-- (sincronizarLogRota em src/index.ts), para normalizar o id_vsm com a MESMA
-- funcao normIdVsm usada no resto do sistema. Aqui so criamos a estrutura.
CREATE TABLE IF NOT EXISTS rota_credenciamentos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    id_vsm TEXT UNIQUE,         -- id_vsm NORMALIZADO (so digitos) — chave de dedup
    empresa_id INTEGER,         -- ficha correspondente em empresas (para join/atualizacao)
    responsavel TEXT,           -- consultor no momento da deteccao (fallback; o painel usa o atual)
    uf TEXT,
    cidade TEXT,
    microrregiao TEXT,
    nome TEXT,
    data_cred TEXT,             -- data do credenciamento vinda da planilha (pode ser vazia)
    detectado_em TEXT,          -- YYYY-MM-DD: dia em que o id_vsm foi visto pela 1a vez
    criado_em TEXT
);
CREATE INDEX IF NOT EXISTS idx_rotacred_resp ON rota_credenciamentos(responsavel);
CREATE INDEX IF NOT EXISTS idx_rotacred_det ON rota_credenciamentos(detectado_em);
CREATE INDEX IF NOT EXISTS idx_rotacred_emp ON rota_credenciamentos(empresa_id);
