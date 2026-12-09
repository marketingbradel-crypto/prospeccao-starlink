-- 0032_usuario_espelho_plataforma.sql — Novo login "espelho-plataforma" (somente leitura).
--
-- Papel 'consulta' (RBAC: só leitura; qualquer escrita => 403) + perm_gerencial=1.
-- O perm_gerencial é o que faz carteiraDoFiltro() retornar "" (sem filtro), então
-- este login enxerga TODAS as carteiras — e não só a de um consultor — mesmo sendo
-- 'consulta'. Sem perm_gerencial, uma cópia/espelho da plataforma sairia incompleta.
--
-- 1o acesso: must_change=1 => o login aceita a SENHA PADRAO (APP_DEFAULT_PASSWORD)
-- e obriga a trocar no primeiro login. Enquanto pendente, hash/salt sao
-- placeholders e NUNCA sao conferidos (ver autenticar() no index.ts).
--
-- INSERT OR IGNORE: reaplicar a migration nao mexe se o login ja existir/ja trocou.

INSERT OR IGNORE INTO usuarios (username, senha_hash, salt, must_change, papel, perm_gerencial)
VALUES ('espelho-plataforma', 'pendente', 'pendente', 1, 'consulta', 1);
