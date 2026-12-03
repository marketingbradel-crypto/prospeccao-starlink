// Enumeracoes e regras de classificacao comercial.
// Portado de app/listas.py (compartilhado pela API).

// UFs de atuacao da Bradel (Starlink)
export const UFS = ["PA", "TO", "MA", "GO"];

// Universo VSM (portal Vivensis): total de revendas Starlink existentes por estado.
// Referencia para medir cobertura (quanto do universo ja foi mapeado no painel).
// Atualizar conforme nova extracao do VSM. Fonte: VSM, informado em 2026-11-13.
export const UNIVERSO_VSM: Record<string, number> = {
  GO: 220,
  MA: 170,
  PA: 287,
  TO: 120,
};

// Classificacao comercial — pipeline principal (5 etapas).
// Simplificado em 2026-12-01: removidos "Preencher o VSM", "Em treinamento",
// "Parceiro" e "Contrato assinado" (ver migration 0028). Ordem = progressao no
// funil: contato -> atendimento -> pronto para venda; e as duas saidas
// (perdido/sem retorno).
// "Pronto para venda" e o estagio de CONVERSAO (ver metrica credenciados no index.ts).
export const STATUS = [
  "Aguardando contato",
  "Em atendimento",
  "Pronto para venda",
  "Não interessado",
  "Sem retorno",
];

// STATUS VSM (aprovacao do parceiro no portal Vivensis) — campo status_vivensis.
// Dominio redefinido em 2026-12-02 (decisao da usuaria). Resolvido pela ORIGEM:
//   Formulario -> coluna BF ("Status Vivensis (auto)") do consolidado Oficial;
//   VSM        -> "Aprovado" quando consta na Capilaridade-vsm;
//   Outros     -> "Não cadastrado ainda".
// (valores legados "Sem/Em credenciamento"/"Credenciada"/"APROVADO" sao
// normalizados para este dominio no backfill 0030 e nos imports.)
export const STATUS_VIVENSIS = [
  "Aprovado",
  "Reprovado",
  "Impossibilitado de ser cadastrado",
  "Pendente",
  "Não cadastrado ainda",
];

// STATUS VIVENSIS (pendencia de treino/contrato) — campo pendencia_vsm. Resolvido
// pela ORIGEM: VSM -> Capilaridade-vsm col I; Formulario -> consolidado Oficial
// Sheet1 col BM (mesmo dominio); Outros -> "Não cadastrado Vivensis" (sentinela).
export const PENDENCIAS_VSM = [
  "Sem pendência",
  "Falta assinar contrato",
  "Falta treinar",
  "Falta treinar e assinar contrato",
  "Não cadastrado Vivensis",
  // Pendencia ainda nao conhecida (campo vazio) — ex.: lead de Formulario cujo valor
  // da coluna BM ainda nao materializou no sync. Balde honesto no Dashboard; some
  // sozinho quando o valor real chega.
  "Sem classificação",
];

// --------------------------------------------------------------------------
// Pendencia CADASTRAL — situacao atual do parceiro no cadastro Vivensis, lida da
// coluna BC ("Situacao do cadastro (auto)") do arquivo-mestre do FORMULARIO.
// NAO confundir com a ORIGEM do contato (de onde o parceiro veio) nem com
// PENDENCIAS_VSM (treino/contrato). Somente leitura; atualizada a cada sync.
// --------------------------------------------------------------------------
export const PENDENCIAS_CADASTRO = [
  "Chave PIX",
  "Inapto CNAE",
  "Cadastro VSM",
  "Pronto",
  "Não cadastrado ainda",
  "Outro",
];

// Cor por flag (fundo solido + texto branco nas badges da ficha; tom suave nas
// tags do Follow-up). Cores distintas para leitura rapida da situacao.
export const PENDENCIA_CADASTRO_HEX: Record<string, string> = {
  "Chave PIX": "#2f6fd0",            // azul
  "Inapto CNAE": "#cc3a26",          // vermelho
  "Cadastro VSM": "#e8b800",         // amarelo (pendencia de cadastro no VSM)
  "Pronto": "#2e9e5b",               // verde (regularizado)
  "Não cadastrado ainda": "#9a948a", // cinza
  "Outro": "#7b3fc4",                // roxo (nao previsto — conferir texto original)
};

// Classifica o texto bruto da coluna BC numa das flags previstas, SEM nunca
// inferir pela origem do contato. Regras (brief):
//  - vazio / nao identificado -> "" (sem flag; NUNCA vira "Pronto").
//  - "Chave pix" -> Chave PIX; "Inapto CNAE" -> Inapto CNAE; "Pronto" -> Pronto.
//  - "Cadastrado no VSM" (qualquer texto com cadastr + vsm) -> Cadastro VSM.
//  - texto que diga explicitamente "nao cadastrado" -> Nao cadastrado ainda.
//  - qualquer outro texto nao previsto (ex.: "credenciamento de SC") -> Outro,
//    preservando o original em `obs` para conferencia.
export function classificarPendenciaCadastro(raw: any): { flag: string; obs: string } {
  const orig = String(raw ?? "").trim();
  if (!orig) return { flag: "", obs: "" };
  const n = norm(orig).replace(/\s+/g, " ");
  if (n.includes("chave") && n.includes("pix")) return { flag: "Chave PIX", obs: "" };
  if (n.includes("inapto")) return { flag: "Inapto CNAE", obs: "" };
  if (n.includes("cadastr") && n.includes("vsm")) return { flag: "Cadastro VSM", obs: "" };
  if (n === "pronto") return { flag: "Pronto", obs: "" };
  if (n.includes("nao cadastr")) return { flag: "Não cadastrado ainda", obs: "" };
  return { flag: "Outro", obs: orig };
}

// Canal comercial — por onde a empresa opera / realiza suas compras.
// NÃO renomear valores antigos ("Telecom", "Varejo (mercantil)") em massa: as
// fichas históricas preservam o que já foi gravado (ver migration: nenhuma).
export const CANAIS = ["Varejo (ex.: Fujioka, Gazin...)", "Alaide", "Bradel", "Outro meio"];

// Responsaveis (equipe de prospeccao)
export const RESPONSAVEIS = ["Leandro", "Ronaldo", "Luis Carlos", "Mateus", "Sunamita", "Elionay", "Alessandra", "Marcio Daniel"];

// Equipe da operacao de campo da aba ROTA (5 consultores). Sao valores de
// empresas.responsavel. O painel ROTA soma os credenciamentos (id_vsm atribuido)
// destes 5 na janela da operacao; a meta coletiva = len * META_DIA_CONSULTOR * dias.
export const EQUIPE_ROTA = ["Ronaldo", "Leandro", "Mateus", "Luis Carlos", "Marcio Daniel"];
// Consultores considerados nos quadros "Venda por consultor" do Dashboard. Sao
// valores de empresas.responsavel; soma de vendas_vsm da carteira de cada um.
export const EQUIPE_VENDAS = ["Leandro", "Ronaldo", "Luis Carlos", "Mateus", "Sunamita"];
// Meta diaria de credenciamentos por consultor (individual). Coletiva = 5 x isto.
export const META_DIA_CONSULTOR = 5;

// Percurso PLANEJADO de cada consultor na operacao de campo (aba ROTA). Cada
// consultor cobre uma regiao na 1a semana e outra na 2a semana; `regiao` e o
// titulo dado pela operacao e `cidades` sao os municipios a visitar. E so
// planejamento/visualizacao: NAO altera a atribuicao de carteira nem os
// credenciamentos (que vem de empresas.responsavel + id_vsm). Chaves = nomes
// exatos de EQUIPE_ROTA. Semana 1 = 1os dias uteis; semana 2 = o restante.
export type PercursoSemana = { regiao: string; cidades: string[] };
export const PERCURSOS_ROTA: Record<string, { semana1: PercursoSemana; semana2: PercursoSemana }> = {
  "Luis Carlos": {
    semana1: { regiao: "Breves", cidades: ["Breves", "Portel", "Curralinho", "Gurupá"] },
    semana2: { regiao: "Altamira", cidades: ["Altamira", "Brasil Novo", "Medicilândia", "Uruará", "Senador José Porfírio"] },
  },
  "Marcio Daniel": {
    semana1: { regiao: "Santarém", cidades: ["Santarém", "Prainha", "Alenquer", "Monte Alegre"] },
    semana2: { regiao: "Itaituba / Oriximiná", cidades: ["Itaituba", "Oriximiná", "Óbidos", "Juruti"] },
  },
  "Leandro": {
    semana1: { regiao: "Marabá, Tucuruí e Parauapebas", cidades: ["Marabá", "Itupiranga", "Jacundá", "Tucuruí", "Goianésia do Pará", "Novo Repartimento", "Pacajá", "Parauapebas", "Canaã dos Carajás", "Eldorado dos Carajás"] },
    semana2: { regiao: "Goiás", cidades: ["Rio Verde", "Jataí", "Mineiros", "Anápolis"] },
  },
  "Mateus": {
    semana1: { regiao: "Redenção, Tucumã e Xinguara", cidades: ["Redenção", "Ourilândia do Norte", "Tucumã", "São Félix do Xingu", "Xinguara", "Conceição do Araguaia", "Colmeia", "Guaraí"] },
    semana2: { regiao: "Paraíso, Gurupi, Porto Nacional e Palmas", cidades: ["Paraíso do Tocantins", "Formoso do Araguaia", "Lagoa da Confusão", "Gurupi", "Porto Nacional", "Palmas"] },
  },
  "Ronaldo": {
    semana1: { regiao: "Imperatriz", cidades: ["Imperatriz", "Balsas", "Araguaína", "Açailândia"] },
    semana2: { regiao: "Norte e Litoral", cidades: ["Itapecuru Mirim", "Chapadinha", "São Luís", "Barreirinhas", "Tutóia"] },
  },
};

// Indice cidade-normalizada -> consultor dono do PERCURSO (independe da semana).
// Construido sob demanda a partir de PERCURSOS_ROTA. O painel ROTA usa isto para
// creditar o credenciamento a quem foi a campo naquela cidade, sobrepondo-se a
// carteira (empresas.responsavel); cidade fora de qualquer percurso cai no
// fallback de carteira (ver /api/rota).
// Apelidos/grafias variantes de cidades de percurso -> consultor dono. Resolve
// credenciamentos cuja cidade veio escrita diferente da forma canonica do percurso
// (abreviada, sem conectivo "do/de", etc.), que de outra forma cairiam na fila de
// pendencias. Chave = cidade normalizada (sem acento/espaco/pontuacao).
//   - "São Félix do Xingu" (Mateus): no formulario aparece como "SÃO FELIX XINGU"
//     (sem o "do") e "SAO FELIX" (abreviado). No contexto desta operacao (PA),
//     "São Félix" isolado = São Félix do Xingu.
const APELIDOS_PERCURSO: Record<string, string> = {
  saofelixxingu: "Mateus",
  saofelix: "Mateus",
};

let _cidadePercursoIdx: Record<string, string> | null = null;
function cidadePercursoIdx(): Record<string, string> {
  if (_cidadePercursoIdx) return _cidadePercursoIdx;
  const m: Record<string, string> = {};
  for (const consultor of Object.keys(PERCURSOS_ROTA)) {
    const p = PERCURSOS_ROTA[consultor];
    for (const sem of [p.semana1, p.semana2]) {
      for (const cid of sem.cidades) {
        const k = norm(cid).replace(/[^a-z0-9]/g, "");
        if (k && !m[k]) m[k] = consultor; // primeiro vence (nao ha cidade repetida entre percursos)
      }
    }
  }
  for (const [k, consultor] of Object.entries(APELIDOS_PERCURSO)) {
    if (k && !m[k]) m[k] = consultor; // apelidos nao sobrescrevem cidade real
  }
  _cidadePercursoIdx = m;
  return m;
}
// Consultor responsavel por uma cidade pelo PERCURSO da operacao, ou "" se a
// cidade nao esta em nenhum percurso.
export function consultorPorPercurso(cidade?: string | null): string {
  const k = norm(cidade || "").replace(/[^a-z0-9]/g, "");
  return k ? (cidadePercursoIdx()[k] || "") : "";
}

// Lista achatada de todas as cidades de rota com o consultor dono (ambas as
// semanas). Usada na aba ROTA para a atribuicao fuzzy (typo na cidade) e para a
// aproximacao geografica (cidade fora da rota -> consultor da cidade de rota mais
// proxima na mesma UF). Ver atribuirConsultorRota em index.ts.
export function listaPercursoCidades(): { consultor: string; cidade: string }[] {
  const out: { consultor: string; cidade: string }[] = [];
  for (const consultor of Object.keys(PERCURSOS_ROTA)) {
    const p = PERCURSOS_ROTA[consultor];
    for (const sem of [p.semana1, p.semana2]) {
      for (const cid of sem.cidades) out.push({ consultor, cidade: cid });
    }
  }
  return out;
}

// Mapa login (username) -> responsavel (carteira). Define quem, ao entrar, ja abre
// o Follow-up filtrado pela propria carteira E fica restrito a ela (backend trava).
// So estes 4 consultores sao restritos; todo o resto ve a base inteira (ver
// LOGINS_GERAL abaixo). Sunamita cobre varejo em todos os estados -> geral.
const RESP_POR_LOGIN: Record<string, string> = {
  leandro: "Leandro",
  ronaldo: "Ronaldo",
  mateus: "Mateus",
  luiscarlos: "Luis Carlos",
};

// Logins que enxergam a carteira de todo mundo (base inteira). Lista explicita
// para nao depender de "ausencia" no mapa acima: bradel (admin), jossy, romulo,
// sunamita, elionay, alessandra, kaua, marciodaniel. Admin e quem tem acesso
// gerencial tambem veem tudo (checado no backend), independente desta lista.
const LOGINS_GERAL = new Set<string>([
  "bradel", "jossy", "romulo", "sunamita", "elionay", "alessandra", "kaua", "marciodaniel",
]);

// Responsavel (carteira) de um login, ou "" quando o login ve tudo (geral).
export function responsavelDoLogin(username?: string | null): string {
  return RESP_POR_LOGIN[(username || "").trim().toLowerCase()] || "";
}

// True quando o login enxerga a base inteira (consta em LOGINS_GERAL).
export function loginVeTudo(username?: string | null): boolean {
  return LOGINS_GERAL.has((username || "").trim().toLowerCase());
}

// --------------------------------------------------------------------------
// Regra geral de atribuicao de responsavel (equipe de prospeccao) por territorio.
// Base: por UF. Excecoes: certas microrregioes ficam com outro responsavel.
// Aplicada automaticamente quando a empresa entra/edita SEM responsavel definido
// (ver montarEmpresa em index.ts) e no backfill da migration 0008_responsaveis.
// Manter em sincronia com 0008_responsaveis.sql.
// --------------------------------------------------------------------------

// Padrao por estado
const RESP_POR_UF: Record<string, string> = {
  PA: "Luis Carlos",
  MA: "Ronaldo",
  TO: "Mateus",
  GO: "Leandro",
};

// Excecoes por microrregiao (chave normalizada -> responsavel). Tem prioridade
// sobre o padrao por UF. As chaves sao o microrregiao sem acento/espaco/pontuacao.
const RESP_POR_MICRORREGIAO: Record<string, string> = {
  // Microrregioes do PA que ficam com Leandro
  tucurui: "Leandro",
  parauapebas: "Leandro",
  maraba: "Leandro",
  paragominas: "Leandro",
  // Microrregioes do PA que ficam com Mateus
  redencao: "Mateus",
  tucumasaofelixdoxingu: "Mateus", // "Tucumã–São Félix do Xingu"
  xinguara: "Mateus",
  // Microrregioes do TO que ficam com Ronaldo
  araguaina: "Ronaldo",
  araguatins: "Ronaldo",
  tocantinopolis: "Ronaldo",
};

// Chave do mapa de excecoes: sem acento, minuscula, so letras/numeros.
function chaveRegiao(s: string): string {
  return norm(s || "").replace(/[^a-z0-9]/g, "");
}

// Responsavel pela regra geral. Retorna "" quando nao ha regra (UF fora de PA/MA/TO/GO).
export function responsavelPara(uf?: string | null, microrregiao?: string | null): string {
  const mr = chaveRegiao(microrregiao || "");
  if (mr && RESP_POR_MICRORREGIAO[mr]) return RESP_POR_MICRORREGIAO[mr];
  const u = (uf || "").trim().toUpperCase();
  return RESP_POR_UF[u] || "";
}

// Origem do lead / contato. "Formulário" e "VSM" marcam a fonte de aquisição
// (credenciamento x portal Vivensis); as demais, o canal de entrada do lead.
// Campo travado para o time comercial (só admin edita) — ver index.ts (PUT).
export const ORIGENS = ["Indicação", "Evento", "Prospecção comercial (consultor)", "Prospecção automática sistema", "Formulário", "VSM", "Rota/visita presencial"];

// Prioridade comercial
export const PRIORIDADES = ["Alta", "Média", "Baixa"];

// Segmento de atuacao da empresa
export const SEGMENTOS = [
  "Telecom / Provedor (ISP)",
  "Loja de informática / eletrônicos",
  "Material de construção",
  "Agropecuária / Rural",
  "Energia solar",
  "Segurança eletrônica",
  "Assistência técnica",
  "Supermercado / Varejo",
  "Móveis e eletro",
  "Outro",
];

// Interesse em se tornar parceiro credenciado
export const INTERESSE = ["Sim", "Talvez", "A avaliar", "Não"];

// Faixa de potencial — capacidade ESTIMADA de vendas/mes (preenchida no contato).
// Classifica o tamanho do parceiro/prospect independente de ja ter vendido.
export const FAIXAS_POTENCIAL = [
  "10+ vendas/mês",
  "20+ vendas/mês",
  "30+ vendas/mês",
  "40+ vendas/mês",
  "50+ vendas/mês",
  "60+ vendas/mês",
  "70+ vendas/mês",
  "80+ vendas/mês",
  "90+ vendas/mês",
  "100+ vendas/mês",
];

// Cor por faixa (escala quente, do menor para o maior potencial) — usada nos chips e no painel.
export const FAIXA_HEX: Record<string, string> = {
  "10+ vendas/mês": "#a9c7e8",
  "20+ vendas/mês": "#8fb4e0",
  "30+ vendas/mês": "#6f9ad8",
  "40+ vendas/mês": "#5b8fd0",
  "50+ vendas/mês": "#e8c84a",
  "60+ vendas/mês": "#e8b800",
  "70+ vendas/mês": "#e89a1f",
  "80+ vendas/mês": "#e8811f",
  "90+ vendas/mês": "#db5a24",
  "100+ vendas/mês": "#cc3a26",
};

// Motivos de perda
export const MOTIVOS_PERDA = ["Preço", "Sem interesse", "Concorrência", "Sem perfil", "Não respondeu", "Outro"];

// Tipos de interacao no historico de contatos
export const TIPOS_CONTATO = ["Ligação", "WhatsApp", "E-mail", "Visita", "Reunião", "Outro"];

// Etapa legada do funil (planilha) — mantida para compatibilidade/importacao
export const ETAPAS_FUNIL = [
  "Lead identificado", "Primeiro contato", "Apresentação", "Interesse confirmado",
  "Revenda cadastrada", "Primeira venda", "Revenda ativa", "Perdida/Descartada",
];

// ---- Cores do mapa/bolinhas por status (legenda) ----
// A partir de 2026-12-01 cada status tem uma cor DISTINTA (a cor e so visual,
// NAO encoda mais "posicao no funil" — qualquer logica de negocio classifica por
// NOME do status, nunca por cor):
//   amarelo = Aguardando contato (pendente/a fazer); azul = Em atendimento;
//   verde = Pronto para venda (conversao); vermelho = Nao interessado;
//   laranja = Sem retorno.
// (cinza ficou so como fallback de status desconhecido em corDoStatus.)
export const STATUS_COR: Record<string, string> = {
  "Aguardando contato": "amarelo",
  "Em atendimento": "azul",
  "Pronto para venda": "verde",
  "Não interessado": "vermelho",
  "Sem retorno": "laranja",
};

export const COR_HEX: Record<string, string> = {
  verde: "#2e9e5b",
  azul: "#2f6fd0",
  amarelo: "#e8b800",
  laranja: "#e8811f",
  vermelho: "#cc3a26",
  cinza: "#9a948a",
};

// Legenda 1:1 — cada cor corresponde a exatamente um status (ver STATUS_COR).
export const COR_LABEL: Record<string, string> = {
  amarelo: "Aguardando contato",
  azul: "Em atendimento",
  verde: "Pronto para venda",
  vermelho: "Não interessado",
  laranja: "Sem retorno",
};

export function corDoStatus(status: string): string {
  return STATUS_COR[(status || "").trim()] ?? "cinza";
}

// --------------------------------------------------------------------------
// Pre-classificacao automatica da FAIXA DE POTENCIAL a partir dos sinais ja
// preenchidos na ficha. E apenas uma SUGESTAO (o vendedor confirma/ajusta) —
// nunca sobrescreve a faixa definida manualmente. Transparente: devolve os
// "motivos" para o usuario entender de onde veio a sugestao.
// --------------------------------------------------------------------------
function ehVerdadeiro(v: any): boolean {
  return v === 1 || v === "1" || v === true;
}

// Extrai o primeiro numero de um texto de capacidade ("30 a 50" -> 30; "ate 100" -> 100).
export function parseCapacidade(txt: any): number | null {
  const m = /(\d+)/.exec(String(txt ?? ""));
  return m ? parseInt(m[1], 10) : null;
}

// Faixa pela quantidade de vendas, de 10 em 10: 10-19 -> "10+", 20-29 -> "20+", ... teto 100+.
// Abaixo de 10 usa "10+" como piso (apenas para sugestao; vendas < 10 nao recebem faixa nos dados).
function faixaPorNumero(n: number): string {
  const dezena = Math.min(100, Math.max(10, Math.floor(n / 10) * 10));
  return `${dezena}+ vendas/mês`;
}

export function sugerirFaixa(
  e: Record<string, any>
): { faixa: string; score: number; motivos: string[] } | null {
  const motivos: string[] = [];
  let score = 0;
  const seg = String(e.segmento || "");

  if (/telecom|provedor|isp/i.test(seg)) { score += 3; motivos.push("provedor / telecom"); }
  else if (/inform|eletr[oô]nic/i.test(seg)) { score += 1; motivos.push("loja de informática"); }
  else if (/solar/i.test(seg)) { score += 1; motivos.push("energia solar"); }
  else if (/seguran/i.test(seg)) { score += 1; motivos.push("segurança eletrônica"); }

  if (ehVerdadeiro(e.trabalha_telecom)) { score += 2; motivos.push("trabalha com telecom"); }
  if (ehVerdadeiro(e.equipe_tecnica)) { score += 1; motivos.push("equipe técnica"); }
  if (ehVerdadeiro(e.exp_antenas)) { score += 1; motivos.push("experiência com antenas"); }
  if (ehVerdadeiro(e.ja_starlink)) { score += 1; motivos.push("já vende Starlink"); }
  if (ehVerdadeiro(e.loja_fisica)) { score += 1; motivos.push("loja física"); }

  const filiais = parseInt(String(e.qtd_filiais ?? "0"), 10) || 0;
  if (filiais >= 3) { score += 3; motivos.push(`${filiais} filiais`); }
  else if (filiais === 2) { score += 2; motivos.push("2 filiais"); }
  else if (filiais === 1) { score += 1; motivos.push("1 filial"); }

  const cap = parseCapacidade(e.capacidade_vendas_mes);
  let faixa: string;
  if (cap != null) {
    faixa = faixaPorNumero(cap);
    motivos.unshift(`capacidade informada: ${cap}/mês`);
  } else {
    faixa = score >= 8 ? "100+ vendas/mês"
          : score >= 6 ? "80+ vendas/mês"
          : score >= 4 ? "50+ vendas/mês"
          : score >= 2 ? "30+ vendas/mês"
          : "10+ vendas/mês";
  }

  if (!motivos.length) return null; // sem sinais suficientes para sugerir
  return { faixa, score, motivos };
}

// Normaliza string: remove acentos, minuscula, trim (equivalente a listas.norm no Python).
export function norm(s: string): string {
  return (s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim()
    .toLowerCase();
}
