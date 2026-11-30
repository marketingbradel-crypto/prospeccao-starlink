-- 0027_unifica_formulario.sql — Unifica a origem do contato "Formulário".
--
-- A lista oficial (L.ORIGENS em listas.ts) usa apenas "Formulário". Fichas
-- antigas ainda carregavam o rótulo legado "Formulário de credenciamento", que o
-- normalizador do import (normalizaOrigem, index.ts) já converteria — mas só roda
-- na importação, então as fichas já gravadas ficavam com o valor órfão e
-- reapareciam na fila de conciliação com origem "divergente".
--
-- Padroniza de vez: "Formulário de credenciamento" -> "Formulário".
-- (Funcionalmente já eram equivalentes: as contagens usam startsWith("formul").)

UPDATE empresas SET origem_contato = 'Formulário'
  WHERE origem_contato = 'Formulário de credenciamento';
