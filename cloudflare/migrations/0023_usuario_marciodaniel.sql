-- 0023_usuario_marciodaniel.sql — Novo login "marciodaniel".
--
-- Acesso IGUAL a sunamita/elionay/alessandra: papel 'operador' (padrao, sem
-- perm_gerencial) e visibilidade da base inteira (consultor fora de RESP_POR_LOGIN,
-- incluido em LOGINS_GERAL no listas.ts). Nao entra na regra de microrregiao.
--
-- 1o acesso: must_change=1 => o login aceita a SENHA PADRAO (APP_DEFAULT_PASSWORD)
-- e obriga a trocar no primeiro login. Enquanto pendente, hash/salt sao
-- placeholders e NUNCA sao conferidos (ver autenticar() no index.ts).
--
-- INSERT OR IGNORE: reaplicar a migration nao mexe se o marciodaniel ja existir/ja trocou.

INSERT OR IGNORE INTO usuarios (username, senha_hash, salt, must_change) VALUES
  ('marciodaniel', 'pendente', 'pendente', 1);
