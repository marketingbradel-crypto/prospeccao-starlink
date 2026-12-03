-- Reafirma a sentinela "Não cadastrado Vivensis" (Status Vivensis / pendencia_vsm)
-- para TODA ficha de origem Outros (nem VSM nem Formulario). A regra 0030 ja definia
-- isso, mas o import da Capilaridade-vsm sobrescrevia pendencia_vsm em qualquer ficha
-- que desse match por nome+cidade, "vazando" pendencia para leads de origem Outros.
-- O guard por origem foi adicionado no index.ts (importarVivensis) e no montarEmpresa;
-- este UPDATE corrige as fichas que ja ficaram fora da regra (2 "Sem pendência" + 1
-- "Falta treinar e assinar contrato" na auditoria de 2026-12-02).
UPDATE empresas
SET pendencia_vsm = 'Não cadastrado Vivensis',
    atualizado_em = datetime('now')
WHERE NOT (UPPER(COALESCE(origem_contato,'')) LIKE 'VSM%')
  AND NOT (LOWER(COALESCE(origem_contato,'')) LIKE 'formul%')
  AND COALESCE(TRIM(pendencia_vsm),'') <> 'Não cadastrado Vivensis';
