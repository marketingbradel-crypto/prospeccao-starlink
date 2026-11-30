-- 0026_renumera_rev_duplicados.sql — Da um codigo REV unico a cada ficha.
--
-- CONTEXTO: o codigo REV e gerado pelo app como REV-{MAX+1}. Uma versao ANTIGA
-- do import calculava esse numero com um "SELECT MAX(codigo)+1" POR LINHA, mas
-- como o lote ainda nao estava gravado, varias linhas novas seguidas liam o
-- mesmo MAX e recebiam o MESMO codigo. Resultado: ~40 codigos REV compartilhados
-- por 2-3 fichas DISTINTAS (id_vsm/CNPJ/cidade diferentes — nao sao duplicatas da
-- mesma empresa, sao parceiros diferentes). Ao filtrar por "Codigo REV" no
-- Follow-up, as duas fichas apareciam juntas e pareciam "duplicadas".
--
-- O bug ja esta corrigido no import atual (contador em memoria: importarRegistros
-- usa `proxNum` incrementado em memoria, nao mais 1 SELECT por linha). Esta
-- migration e a limpeza 1-vez do residuo antigo — ja aplicada em prod em
-- 2026-11-30 direto no D1; versionada aqui para o historico e para bancos
-- restaurados de backup anterior a essa data.
--
-- REGRA: em cada grupo de codigo repetido, a ficha de MENOR id mantem o codigo
-- original; as excedentes recebem codigos novos a partir do MAX global + 1.
-- IDEMPOTENTE: se nao houver codigo repetido, nada e selecionado e vira no-op.

-- 1) Congela o mapeamento (ficha excedente -> codigo novo) numa tabela temporaria.
--    A base (MAX atual) e o seq ficam estaveis porque aqui so LEMOS empresas;
--    assim o UPDATE seguinte nao sofre drift do MAX conforme grava.
CREATE TEMP TABLE _rev_remap AS
WITH dups AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY codigo ORDER BY id) AS rn
  FROM empresas
  WHERE codigo IN (
    SELECT codigo FROM empresas
    WHERE codigo LIKE 'REV-%'
    GROUP BY codigo HAVING COUNT(*) > 1
  )
),
extras AS (
  SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS seq
  FROM dups WHERE rn > 1
)
SELECT
  id,
  'REV-' || printf('%03d',
    (SELECT MAX(CAST(substr(codigo, 5) AS INTEGER)) FROM empresas WHERE codigo LIKE 'REV-%')
    + seq
  ) AS codigo_novo
FROM extras;

-- 2) Aplica os codigos novos (so a coluna codigo; carimba atualizado_em no
--    formato do app: "YYYY-MM-DD HH:MM:SS" em horario de Brasilia, UTC-3 fixo).
UPDATE empresas
SET codigo = (SELECT codigo_novo FROM _rev_remap WHERE _rev_remap.id = empresas.id),
    atualizado_em = strftime('%Y-%m-%d %H:%M:%S', 'now', '-3 hours')
WHERE id IN (SELECT id FROM _rev_remap);

DROP TABLE _rev_remap;
