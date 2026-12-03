/* Plataforma de Prospecção Starlink — Bradel. SPA sem framework. */
"use strict";

const App = (() => {
  let B = null;            // bootstrap (listas, cores, mapa)
  let OUTLINES = {};       // contornos (uniao das microrregioes) por UF
  let GEOUF = {};          // geometria por estado (municipios + microrregioes), cache /api/geo/:uf
  let MAP = null;          // dados do mapa (/api/mapa)
  let DASH = null;         // dados do painel (/api/dashboard)
  let EMPRESAS = [];       // lista atual filtrada
  let cur = null;          // empresa aberta no drawer
  let editMode = false;
  let camposLiberados = new Set(); // campos protegidos (CNPJ/Razão social) desbloqueados nesta sessão do drawer
  let sel = null;          // "UF|microrregiao" selecionada no mapa
  let buscaTimer = null;
  let PROSPEC = [];        // resultados atuais da busca de prospecção (Google Places)
  let prospecReady = false; // filtros da aba Prospecção já montados?
  let HIST = [];           // histórico de pesquisas (metadados), por região
  let curPesquisa = null;  // id da pesquisa atualmente exibida nos resultados
  let PEND = [];           // pendentes da varredura automática (aguardando revisão)
  let pendFiltroResp = ""; // filtro por consultor aplicado na fila de pendentes ("" = todos)
  let FU = null;           // dados do follow-up carregados (/api/follow-up)
  let fuUF = "";           // filtro de estado aplicado no follow-up ("" = todos)
  let fuResp = null;       // filtro de responsável no follow-up (null=ainda não iniciado; ""=todos)
  let fuStatus = "";       // filtro de status ("" = todos)
  let fuOrigem = "";       // filtro de origem/fonte do contato (VSM, Formulário, etc; "" = todas)
  let fuVendeu = "";       // filtro "fez venda": "" todos, "1" sim, "0" não
  let fuFaixa = "";        // filtro de faixa de potencial/volume ("" = todas)
  let fuPend = "";         // filtro de pendência VSM: "" todas, "treinar", "contrato", "sem"
  let fuCnpj = "";         // filtro por CNPJ (aceita com ou sem pontuação; match por dígitos)
  let fuIdVsm = "";        // filtro por ID VSM (identificador exato)
  let fuRev = "";          // filtro por código REV (aceita "452", "rev-452", "REV452")
  let fuBusca = "";        // busca por nome da empresa no follow-up ("" = sem filtro)
  let ME = null;           // usuário logado (/api/me): { username, admin, must_change, responsavel }
  let MODAL_FECHAVEL = true; // o modal atual pode ser fechado? (1º acesso = não)
  // Filtros interativos do Dashboard (aba Painel). Cada categoria é multi-seleção
  // ([] = sem filtro = toda a operação). Combinam entre si: OR dentro da categoria,
  // AND entre categorias — tudo resolvido pelo backend (construirWhere) para que os
  // cards, os gráficos e o drill-down fiquem sempre sincronizados.
  let painelF = { origem: [], pendencia: [], status_vsm: [], status: [], responsavel: [] };
  let apMetric = "empresas"; // métrica ativa no painel de indicadores ao lado do mapa
  let gerPeriodo = "7d";     // preset de período na aba Gerencial (hoje/ontem/7d/30d/custom)
  let gerInicio = "";        // intervalo personalizado (YYYY-MM-DD)
  let gerFim = "";
  let gerUsers = [];         // colaboradores selecionados ([] = todos)
  let gerColabs = [];        // colaboradores disponíveis (/api/gerencial/colaboradores)
  let gerSync = null;        // status da sincronização da pasta de rede (/api/sync/status)
  let gerSyncRuns = [];      // histórico de execuções da sincronização (/api/sync/runs)

  // ==================== Persistência de navegação ====================
  // Mantém a aba/sub-aba e os filtros ao atualizar a página (F5/Ctrl+R/botão do
  // navegador). O hash da URL é a rota canônica (respeita links diretos e o
  // refresh); o localStorage guarda a última navegação da sessão, usado quando
  // não há hash (acesso à URL "pelada" / nova sessão).
  const NAV_TABS = ["mapa", "painel", "followup", "prospec", "produtividade", "rota", "gerencial", "concil"];
  const NAV_LS = "nav:v1";
  let navTab = "mapa";       // aba atualmente ativa (fonte do que persistimos)
  let navReady = false;      // só persiste depois que a restauração inicial terminou

  // Lê o estado salvo (pode ser null). Nunca lança.
  function navLer() {
    try { return JSON.parse(localStorage.getItem(NAV_LS) || "null"); }
    catch (e) { return null; }
  }

  // Aplica os filtros do Mapa (mesmo vocabulário de qs(), portanto reversível).
  // Aceita um URLSearchParams (do hash) ou o objeto {q, metric} salvo no LS.
  async function navAplicarMapa(st) {
    if (!st) return;
    const p = st instanceof URLSearchParams ? st : new URLSearchParams(st.q || "");
    const setV = (id, key) => { const el = $(id); if (el) el.value = p.get(key) || ""; };
    setV("f-uf", "uf");
    if (p.get("uf")) {  // carrega as microrregiões da UF antes de aplicar f-mr
      try {
        const lista = await (await fetch("/api/microrregioes?uf=" + encodeURIComponent(p.get("uf")))).json();
        $("f-mr").innerHTML = `<option value="">Todas</option>` +
          lista.map(o => `<option value="${esc(o.microrregiao)}">${esc(o.microrregiao)}</option>`).join("");
      } catch (e) { /* mantém as opções atuais */ }
    }
    setV("f-mr", "microrregiao"); setV("f-seg", "segmento"); setV("f-status", "status");
    setV("f-faixa", "faixa"); setV("f-pend", "pendencia"); setV("f-pendcad", "pendencia_cad");
    setV("f-vendeu", "vendeu"); setV("f-resp", "responsavel"); setV("f-canal", "canal");
    if ($("f-cred")) $("f-cred").checked = p.get("credenciado") === "1";
    if ($("f-pot")) $("f-pot").checked = p.get("potencial") === "1";
    if ($("f-tel")) $("f-tel").checked = p.get("telecom") === "1";
    if ($("busca")) $("busca").value = p.get("q") || "";
    if (!(st instanceof URLSearchParams) && st.metric) apMetric = st.metric;
  }

  // Restaura os filtros "escalares" das demais abas (Follow-up / Gerencial) a
  // partir do que foi salvo. Rodado antes de carregarMe(), então sobrepõe-se ao
  // default de carteira só quando o usuário de fato já tinha um filtro salvo.
  function navAplicarVars(st) {
    if (!st) return;
    const fu = st.followup || {};
    if ("resp" in fu) fuResp = fu.resp;      // "" = todos, null = ainda não iniciado
    if ("uf" in fu) fuUF = fu.uf || "";
    if ("status" in fu) fuStatus = fu.status || "";
    if ("origem" in fu) fuOrigem = fu.origem || "";
    if ("vendeu" in fu) fuVendeu = fu.vendeu || "";
    if ("faixa" in fu) fuFaixa = fu.faixa || "";
    if ("pend" in fu) fuPend = fu.pend || "";
    if ("busca" in fu) fuBusca = fu.busca || "";
    if ("cnpj" in fu) fuCnpj = fu.cnpj || "";
    if ("idvsm" in fu) fuIdVsm = fu.idvsm || "";
    if ("rev" in fu) fuRev = fu.rev || "";
    const g = st.gerencial || {};
    if (g.periodo) gerPeriodo = g.periodo;
    if ("inicio" in g) gerInicio = g.inicio || "";
    if ("fim" in g) gerFim = g.fim || "";
  }

  // Decide a rota inicial: hash (link direto/refresh) > última sessão (LS) > Mapa.
  function navResolver() {
    const h = (location.hash || "").replace(/^#/, "");
    if (h) {
      const [tab, query] = h.split("?");
      if (NAV_TABS.includes(tab)) {
        return { tab, mapa: tab === "mapa" && query ? new URLSearchParams(query) : null };
      }
    }
    const saved = navLer();
    if (saved && NAV_TABS.includes(saved.tab)) return { tab: saved.tab, mapa: saved.mapa || null };
    return { tab: "mapa", mapa: null };
  }

  // Persiste a navegação atual: localStorage (sessão) + hash (link/refresh).
  function navSalvar() {
    if (!navReady) return;  // evita clobber do hash durante a restauração inicial
    const st = {
      tab: navTab,
      mapa: { q: qs(), metric: apMetric },
      followup: { resp: fuResp, uf: fuUF, status: fuStatus, origem: fuOrigem, vendeu: fuVendeu, faixa: fuFaixa, pend: fuPend, busca: fuBusca, cnpj: fuCnpj, idvsm: fuIdVsm, rev: fuRev },
      gerencial: { periodo: gerPeriodo, inicio: gerInicio, fim: gerFim },
    };
    try { localStorage.setItem(NAV_LS, JSON.stringify(st)); } catch (e) { /* storage cheio/privado */ }
    let hash = "#" + navTab;
    if (navTab === "mapa") { const q = qs(); if (q) hash += "?" + q; }
    if (location.hash !== hash) {
      try { history.replaceState(null, "", hash); } catch (e) { location.hash = hash; }
    }
  }

  // Reage a alterações EXTERNAS do hash (ex.: usuário cola outra rota na barra).
  function navHashChange() {
    const tab = (location.hash || "").replace(/^#/, "").split("?")[0];
    if (NAV_TABS.includes(tab) && tab !== navTab) view(tab);
  }

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const hexCor = (cor) => (B && B.cor_hex[cor]) || "#9aa0ac";
  const corStatus = (st) => (B && B.status_cor[st]) || "cinza";
  const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

  // ---- Telefones (padrão BR único) — espelha a lógica do backend ----
  // Reduz a 10/11 dígitos, tirando separadores e o DDI 55 (colagem com +55).
  const telDigitos = (s) => { let d = String(s ?? "").replace(/\D/g, ""); if (d.length > 11 && d.startsWith("55")) d = d.slice(2); return d; };
  // Válido = fixo (10) ou celular (11 com 9 após o DDD). soCel exige celular (WhatsApp).
  const telValido = (d, soCel) => d.length === 11 ? d[2] === "9" : (d.length === 10 ? !soCel : false);
  // Exibição padrão: (DD) 9XXXX-XXXX ou (DD) XXXX-XXXX. Fora do padrão volta como veio.
  const fmtTel = (v) => { const s = String(v ?? "").trim(); const d = telDigitos(s); if (d.length === 11) return `(${d.slice(0,2)}) ${d.slice(2,7)}-${d.slice(7)}`; if (d.length === 10) return `(${d.slice(0,2)}) ${d.slice(2,6)}-${d.slice(6)}`; return s; };
  // Máscara progressiva (digitação/colagem em tempo real). Até 10 díg. usa 4+4; a partir do 11º, 5+4.
  const mascaraTel = (v) => {
    const d = telDigitos(v).slice(0, 11);
    if (!d) return "";
    const ddd = d.slice(0, 2);
    if (d.length <= 2) return `(${d}`;
    const r = d.slice(2), corte = d.length > 10 ? 5 : 4;
    return r.length <= corte ? `(${ddd}) ${r}` : `(${ddd}) ${r.slice(0, corte)}-${r.slice(corte)}`;
  };
  // Formata "2026-11-16 06:01:02" (ou ISO) para "16/11/2026 06:01". Sem hora, só a data.
  const fmtData = (s) => {
    if (!s) return "";
    const m = String(s).match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
    if (!m) return String(s);
    return `${m[3]}/${m[2]}/${m[1]}` + (m[4] ? ` ${m[4]}:${m[5]}` : "");
  };

  // -------- Flags informativas (tooltips de ajuda) --------
  // Ícone ⓘ reutilizável: use infoIco("explicação") ou infoIco("explicação","Título").
  // O texto fica em data-tip; o Tip (abaixo) renderiza a caixa flutuante por delegação,
  // então funciona também em conteúdo gerado dinamicamente (ficha, dashboard, etc.).
  const infoIco = (tip, title) =>
    `<span class="info" tabindex="0" role="button" aria-label="${esc(title ? title + ": " + tip : "Ajuda: " + tip)}"` +
    ` data-tip="${esc(tip)}"${title ? ` data-tip-title="${esc(title)}"` : ""}></span>`;

  // Controlador único da caixa de ajuda: hover/foco (desktop) e toque (mobile).
  const Tip = (() => {
    let box = null, cur = null, pinned = false;
    const ensure = () => {
      if (box) return box;
      box = document.createElement("div");
      box.className = "htip hidden";
      box.setAttribute("role", "tooltip");
      document.body.appendChild(box);
      return box;
    };
    const show = (el) => {
      if (!el) return;
      const b = ensure();
      const title = el.getAttribute("data-tip-title");
      const body = el.getAttribute("data-tip") || "";
      b.innerHTML = (title ? `<strong>${esc(title)}</strong>` : "") + `<span>${esc(body)}</span>`;
      b.classList.remove("hidden");
      place(el, b);
      cur = el;
    };
    // Posiciona abaixo do elemento; vira para cima se não couber, e nunca ultrapassa as bordas.
    const place = (el, b) => {
      const r = el.getBoundingClientRect();
      const bw = b.offsetWidth, bh = b.offsetHeight, gap = 9, m = 8;
      let above = false, top = r.bottom + gap;
      if (top + bh > innerHeight - m && r.top - gap - bh > m) { top = r.top - gap - bh; above = true; }
      let left = r.left + r.width / 2 - bw / 2;
      left = Math.max(m, Math.min(left, innerWidth - bw - m));
      b.style.left = left + "px";
      b.style.top = top + "px";
      b.classList.toggle("above", above);
      const ax = r.left + r.width / 2 - left;           // posição da seta relativa à caixa
      b.style.setProperty("--ax", Math.max(12, Math.min(ax, bw - 12)) + "px");
    };
    const hide = () => { if (box) box.classList.add("hidden"); cur = null; pinned = false; };
    const init = () => {
      document.addEventListener("pointerover", (e) => {
        if (e.pointerType === "touch") return;
        const el = e.target.closest("[data-tip]");
        if (el && el !== cur) show(el);
      });
      document.addEventListener("pointerout", (e) => {
        if (e.pointerType === "touch" || pinned) return;
        const el = e.target.closest("[data-tip]");
        if (el && el === cur && !el.contains(e.relatedTarget)) hide();
      });
      document.addEventListener("focusin", (e) => {
        const el = e.target.closest && e.target.closest("[data-tip]");
        if (el) show(el);
      });
      document.addEventListener("focusout", (e) => {
        const el = e.target.closest && e.target.closest("[data-tip]");
        if (el && el === cur) hide();
      });
      // Toque/clique no ícone ⓘ: alterna a explicação (não dispara o clique do elemento-pai).
      document.addEventListener("click", (e) => {
        const ico = e.target.closest(".info[data-tip]");
        if (ico) {
          e.preventDefault(); e.stopPropagation();
          if (cur === ico && pinned) hide();
          else { show(ico); pinned = true; }
          return;
        }
        if (pinned) hide();
      }, true);
      document.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
      window.addEventListener("scroll", hide, true);
      window.addEventListener("resize", hide);
    };
    return { init, hide };
  })();

  let MUNI_NORMS = []; // municípios conhecidos (normalizados), do mais longo p/ o mais curto

  // Campo de cidade com mais de um município vira "<1ª cidade> e região". Reconhece
  // separadores explícitos (vírgula, "/", ";", " e ") e também listas coladas por
  // espaço (ex.: "Imperatriz Açailândia São Francisco…"), achando a 1ª cidade conhecida.
  const cidadeCurta = (cidade) => {
    const raw = String(cidade ?? "").trim();
    if (!raw) return "";
    const partes = raw.split(/\s*[,;/]\s*|\s+e\s+/i).map(s => s.trim()).filter(Boolean);
    if (partes.length > 1) return `${partes[0]} e região`;
    // Lista de municípios separada por espaço: casa a 1ª cidade conhecida (prefixo).
    const nraw = norm(raw);
    if (MUNI_NORMS.length && nraw.includes(" ")) {
      for (const m of MUNI_NORMS) {           // ordenado do mais longo p/ o mais curto
        if (nraw === m) break;                // é exatamente uma cidade conhecida
        if (nraw.startsWith(m + " ")) {       // começa com cidade conhecida e há mais → colapsa
          const nw = m.split(" ").length;
          return raw.split(/\s+/).slice(0, nw).join(" ") + " e região";
        }
      }
    }
    return raw;
  };

  // -------- formulário de empresa (geração automática) --------
  const FORM = [
    { t: "Dados da empresa", f: [
      { k: "razao_social", l: "Razão social", req: 1, full: 1, lock: 1, tip: "Identidade cadastral do parceiro. Depois de preenchida e salva, fica protegida contra alteração acidental; só um administrador pode desbloquear para corrigir." },
      { k: "nome_fantasia", l: "Nome fantasia", full: 1 },
      { k: "cnpj", l: "CNPJ", lock: 1, tip: "Identidade legal do parceiro. Depois de preenchido e salvo, fica protegido contra alteração acidental; só um administrador pode desbloquear para corrigir." }, { k: "inscricao_estadual", l: "Inscrição estadual" },
      { k: "telefone_comercial", l: "Telefone comercial", tel: 1 }, { k: "whatsapp", l: "WhatsApp", tel: 1, cel: 1 },
      { k: "email_comercial", l: "E-mail comercial" }, { k: "site_instagram", l: "Site / Instagram" },
      { k: "endereco", l: "Endereço", full: 1 },
      { k: "cep", l: "CEP" }, { k: "cidade", l: "Cidade" },
      { k: "uf", l: "UF", type: "select", opts: "ufs" },
      { k: "microrregiao", l: "Microrregião (automática)", tip: "Preenchida automaticamente a partir da cidade e UF. Não precisa editar." },
      { k: "latitude", l: "Latitude", type: "num", tip: "Coordenada usada para posicionar a empresa no mapa. Costuma vir preenchida pela busca; deixe em branco se não souber." },
      { k: "longitude", l: "Longitude", type: "num", tip: "Coordenada usada para posicionar a empresa no mapa. Costuma vir preenchida pela busca; deixe em branco se não souber." },
    ]},
    { t: "Responsável na empresa", f: [
      { k: "resp_nome", l: "Nome", full: 1 },
      { k: "resp_cargo", l: "Cargo" }, { k: "resp_telefone", l: "Telefone direto", tel: 1 },
      { k: "resp_whatsapp", l: "WhatsApp", tel: 1, cel: 1 }, { k: "resp_email", l: "E-mail" },
    ]},
    { t: "Informações comerciais", f: [
      { k: "segmento", l: "Segmento", type: "select", opts: "segmentos", full: 1, tip: "Ramo de atividade da empresa. Ajuda a avaliar aderência à Starlink e a filtrar a base." },
      { k: "produtos", l: "Principais produtos", full: 1 },
      { k: "trabalha_telecom", l: "Trabalha com telecom/tecnologia?", type: "bool", tip: "Marque se a empresa já atua com internet, telecom ou tecnologia — perfil mais aderente para revender Starlink." },
      { k: "ja_starlink", l: "Já comercializa Starlink?", type: "bool", tip: "Marque se a empresa já revende Starlink hoje (por outro distribuidor ou canal)." },
      { k: "exp_antenas", l: "Experiência com antenas?", type: "bool", tip: "Marque se já tem experiência instalando antenas (parabólica, rádio, satélite)." },
      { k: "equipe_tecnica", l: "Possui equipe técnica?", type: "bool", tip: "Marque se a empresa tem equipe própria para instalação e suporte técnico." },
      { k: "loja_fisica", l: "Possui loja física?", type: "bool", tip: "Marque se a empresa tem ponto de venda físico aberto ao público." },
      { k: "possui_estoque", l: "Possui estoque?", type: "bool", tip: "Marque se a empresa mantém estoque de produtos (antenas/equipamentos)." },
      { k: "qtd_filiais", l: "Qtd. filiais", type: "num" },
      { k: "capacidade_vendas_mes", l: "Capacidade de vendas/mês", tip: "Estimativa de quantas antenas a empresa conseguiria vender por mês. Base para classificar o potencial." },
      { k: "interesse_parceiro", l: "Interesse em ser parceiro", type: "select", opts: "interesse", tip: "Nível de interesse que a empresa demonstrou em se tornar parceira Starlink." },
      { k: "origem_contato", l: "Origem do contato", type: "select", opts: "origens", adminOnly: 1, tip: "Fonte de aquisição / canal de entrada do lead (Formulário, VSM, indicação, evento…). Travado para o time comercial: só um administrador altera (o backend também bloqueia)." },
    ]},
    { t: "Classificação e gestão", f: [
      { k: "faixa_potencial", l: "Potencial (vendas/mês)", type: "select", opts: "faixas_potencial", tip: "Classifica a empresa por volume estimado de vendas/mês. A ficha pode sugerir uma faixa automaticamente." },
      { k: "ja_vendeu", l: "Já fez venda?", type: "bool", tip: "Marque quando a empresa fechar a primeira venda de antena." },
      { k: "status", l: "Status comercial", type: "select", opts: "status", tip: "Etapa atual no funil (aguardando contato → em atendimento → … → pronto para venda). Define a cor no mapa e na lista." },
      { k: "status_vivensis", l: "Status VSM", type: "select", opts: "status_vivensis", tip: "Situação de aprovação do parceiro no VSM: Aprovado / Reprovado / Impossibilitado de ser cadastrado / Pendente / Não cadastrado ainda. Materializado pela origem no sync (Formulário=coluna BF; VSM=Aprovado se na Capilaridade; Outros=Não cadastrado ainda)." },
      { k: "id_vsm", l: "ID VSM", type: "vsm", tip: "Identificador do parceiro no VSM/Vivensis. Depois de definido não pode mais ser alterado; fica em branco (e editável) enquanto a revenda ainda não tiver credenciamento." },
      { k: "canal", l: "Canal", type: "select", opts: "canais", tip: "Por onde a empresa opera ou realiza suas compras?" },
      { k: "responsavel", l: "Responsável interno", type: "select", opts: "responsaveis", tip: "Pessoa da equipe interna encarregada de acompanhar esta empresa." },
      { k: "prioridade", l: "Prioridade", type: "select", opts: "prioridades", tip: "Define a urgência de atenção (alta/média/baixa). Aparece como etiqueta no Follow-up." },
      { k: "motivo_perda", l: "Motivo de perda", type: "select", opts: "motivos_perda", tip: "Se o lead foi perdido, registre o porquê — ajuda a entender objeções e melhorar a abordagem." },
      { k: "proxima_acao", l: "Próxima ação", full: 1, tip: "O próximo passo combinado com a empresa. Aparece no Follow-up para você não esquecer." },
      { k: "proxima_acao_data", l: "Data da próxima ação", type: "date", tip: "Quando fazer a próxima ação. Define quando ela aparece no Follow-up (hoje, próximos dias ou vencida)." },
      { k: "data_ultimo_contato", l: "Data do último contato", type: "date", tip: "Data do contato mais recente. Sem contato há 14+ dias, a empresa entra em 'Parados' no Follow-up." },
      { k: "observacoes", l: "Observações", type: "textarea", full: 1 },
    ]},
  ];

  // ==================== INIT ====================
  async function init() {
    const t = localStorage.getItem("tema");
    if (t) document.documentElement.setAttribute("data-theme", t);
    Tip.init();
    B = await (await fetch("/api/bootstrap")).json();
    try { OUTLINES = await (await fetch("/static/state-outlines.json")).json(); } catch (e) { OUTLINES = {}; }
    montarFiltros();
    await carregarMunicipios();
    // Restaura a navegação ANTES do primeiro render: filtros escalares das demais
    // abas + filtros do Mapa (do hash, se link direto; senão do localStorage).
    const navSalvo = navLer();
    navAplicarVars(navSalvo);
    const navAlvo = navResolver();
    if (navSalvo && navSalvo.mapa && navSalvo.mapa.metric) apMetric = navSalvo.mapa.metric;
    await navAplicarMapa(navAlvo.mapa || (navSalvo && navSalvo.mapa) || null);
    await recarregar();
    window.addEventListener("scroll", hideTip, true);
    // Máscara de telefone em tempo real p/ qualquer input [data-mask=tel] (ficha,
    // filial e futuros formulários). Delegação: vale para campos criados dinamicamente.
    document.addEventListener("input", (ev) => {
      const el = ev.target;
      if (el && el.dataset && el.dataset.mask === "tel") el.value = mascaraTel(el.value);
    });
    // Fecha o menu do usuário ao clicar fora; ESC / clique no fundo fecham o modal.
    document.addEventListener("click", (ev) => {
      const um = $("usermenu"); if (um && !um.contains(ev.target)) fecharUserMenu();
      // Fecha o menu móvel ao tocar fora da barra superior.
      const tb = ev.target.closest && ev.target.closest(".topbar");
      if (!tb) fecharNav();
    });
    $("modal-ov").addEventListener("click", (ev) => { if (ev.target === $("modal-ov")) fecharModal(); });
    document.addEventListener("keydown", (ev) => { if (ev.key === "Escape") fecharModal(); });
    // Badge de pendências de follow-up (vencidas + hoje) na aba, sem abrir a aba.
    fetch("/api/follow-up").then(r => r.json()).then(atualizarBadgeFollowUp).catch(() => {});
    await carregarMe();  // chip do usuário + força definição de senha no 1º acesso
    // Com o usuário/permissões conhecidos, abre a aba restaurada (view() faz o
    // gating de acesso e, a partir daqui, navSalvar passa a sincronizar hash+LS).
    navReady = true;
    view(navAlvo.tab);
    window.addEventListener("hashchange", navHashChange);
  }

  // ==================== Usuário / sessão ====================
  async function carregarMe() {
    try { ME = await (await fetch("/api/me")).json(); } catch (e) { ME = null; }
    if (!ME || ME.erro) { ME = null; return; }
    const nome = ME.username || "";
    const papelRot = ME.admin ? " · admin" : (ME.papel === "consulta" ? " · consulta" : "");
    $("uname").textContent = nome + papelRot;
    $("uava").textContent = (nome[0] || "?");
    $("menu-usuarios").hidden = !ME.admin;
    if ($("menu-seguranca")) $("menu-seguranca").hidden = !ME.admin;
    if ($("menu-backup")) $("menu-backup").hidden = !ME.admin;
    // Gating por papel (RBAC): perfil Consulta não vê botões de escrita (o backend
    // bloqueia de qualquer forma — isto é só UX). Exportar/Modelo continuam (leitura).
    const consulta = ME.papel === "consulta";
    if ($("btn-novo")) $("btn-novo").hidden = consulta;
    // Import em massa: só bradel/jossy (o backend confirma via ME.pode_importar).
    if ($("btn-import")) $("btn-import").hidden = !ME.pode_importar;
    // Aba Gerencial: só aparece para quem tem permissão (admin sempre tem).
    const temGer = !!(ME.perm_gerencial || ME.admin);
    if ($("tab-gerencial")) $("tab-gerencial").hidden = !temGer;
    // Aba Conciliação: mesmo acesso do Gerencial (admin ou permissão gerencial).
    if ($("tab-concil")) $("tab-concil").hidden = !temGer;
    // Follow-up abre filtrado pela carteira do usuário (quem é geral vê tudo: "").
    if (fuResp === null) fuResp = ME.responsavel || "";
    if (ME.must_change) forcarPrimeiroAcesso();
  }
  function toggleUserMenu(ev) {
    if (ev) ev.stopPropagation();
    const pop = $("usermenu-pop"); const abrir = pop.hidden;
    pop.hidden = !abrir;
    $("userchip").setAttribute("aria-expanded", abrir ? "true" : "false");
  }
  function fecharUserMenu() {
    const p = $("usermenu-pop");
    if (p && !p.hidden) { p.hidden = true; $("userchip").setAttribute("aria-expanded", "false"); }
  }
  // ---- menu móvel (hamburguer) ----
  function navToggle(ev) {
    if (ev) ev.stopPropagation();
    const tb = document.querySelector(".topbar"); if (!tb) return;
    const abrir = !tb.classList.contains("nav-open");
    tb.classList.toggle("nav-open", abrir);
    const b = $("navtoggle"); if (b) b.setAttribute("aria-expanded", abrir ? "true" : "false");
  }
  function fecharNav() {
    const tb = document.querySelector(".topbar");
    if (tb && tb.classList.contains("nav-open")) {
      tb.classList.remove("nav-open");
      const b = $("navtoggle"); if (b) b.setAttribute("aria-expanded", "false");
    }
  }

  // ---- modal genérico ----
  function abrirModal(titulo, html, opts) {
    opts = opts || {};
    MODAL_FECHAVEL = opts.fechavel !== false;
    $("modal-tt").textContent = titulo;
    $("modal-b").innerHTML = html;
    $("modal-x").style.display = MODAL_FECHAVEL ? "" : "none";
    $("modal-ov").hidden = false;
    const f = $("modal-b").querySelector("input"); if (f) setTimeout(() => f.focus(), 40);
  }
  function fecharModal() { if (MODAL_FECHAVEL) $("modal-ov").hidden = true; }
  function modalErro(msg) {
    let e = $("modal-err");
    if (!e) { e = document.createElement("div"); e.id = "modal-err"; e.className = "modal-err"; $("modal-b").prepend(e); }
    e.textContent = msg;
  }

  // ---- trocar senha (voluntário) e 1º acesso (forçado) ----
  function abrirTrocarSenha() {
    fecharUserMenu();
    if (ME && ME.env) { toast("O admin do sistema troca a senha pela Cloudflare."); return; }
    abrirModal("Trocar minha senha", `
      <div class="fld"><label>Senha atual</label><input id="s-atual" type="password" autocomplete="current-password"></div>
      <div class="fld"><label>Nova senha (mín. 6)</label><input id="s-nova" type="password" autocomplete="new-password"></div>
      <div class="fld"><label>Confirmar nova senha</label><input id="s-nova2" type="password" autocomplete="new-password"></div>
      <button class="btn primary" style="width:100%" onclick="App.salvarSenha(false)">Salvar nova senha</button>`);
  }
  function forcarPrimeiroAcesso() {
    abrirModal("Defina sua senha", `
      <div class="modal-note">Primeiro acesso de <b>${esc(ME.username)}</b>. Crie uma senha pessoal para continuar — a partir de agora é com ela que você entra.</div>
      <div class="fld"><label>Nova senha (mín. 6)</label><input id="s-nova" type="password" autocomplete="new-password"></div>
      <div class="fld"><label>Confirmar nova senha</label><input id="s-nova2" type="password" autocomplete="new-password"></div>
      <button class="btn primary" style="width:100%" onclick="App.salvarSenha(true)">Salvar e entrar</button>`, { fechavel: false });
  }
  async function salvarSenha(primeiro) {
    const nova = $("s-nova").value, nova2 = $("s-nova2").value;
    const atual = (!primeiro && $("s-atual")) ? $("s-atual").value : "";
    if (nova.length < 6) { modalErro("A senha precisa ter ao menos 6 caracteres."); return; }
    if (nova !== nova2) { modalErro("As senhas não conferem."); return; }
    const r = await fetch("/api/me/senha", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ atual, nova }),
    });
    const js = await r.json().catch(() => ({}));
    if (!r.ok) { modalErro(js.erro || "Não foi possível trocar a senha."); return; }
    MODAL_FECHAVEL = true; $("modal-ov").hidden = true;
    if (ME) ME.must_change = false;
    toast("Senha atualizada.");
  }

  // ---- painel admin de usuários ----
  async function abrirUsuarios() {
    fecharUserMenu();
    abrirModal("Usuários da equipe", `<div class="modal-note">Carregando…</div>`);
    await recarregarUsuarios();
  }
  async function recarregarUsuarios() {
    let lista = [];
    try { const r = await fetch("/api/usuarios"); lista = r.ok ? await r.json() : []; } catch (e) {}
    const papelSel = (uname, cur) => `<select class="papel-sel" onchange="App.setPapel('${esc(uname)}', this.value)"
        data-tip="Papel (RBAC): Admin = tudo · Operador = cria/edita (não exclui empresa) · Consulta = só leitura.">
        ${["admin", "operador", "consulta"].map(p => `<option value="${p}" ${cur === p ? "selected" : ""}>${p[0].toUpperCase() + p.slice(1)}</option>`).join("")}
      </select>`;
    const itens = lista.map(u => `
      <li>
        <span class="uava" style="width:26px;height:26px">${esc((u.username || "?")[0])}</span>
        <span class="un">${esc(u.username)} ${u.must_change ? '<span class="pend">senha padrão</span>' : '<span class="okb">senha própria</span>'}</span>
        ${papelSel(u.username, u.papel || "operador")}
        <label class="ger-perm" data-tip="Libera o acesso à aba Gerencial (produtividade). Não altera as demais permissões.">
          <input type="checkbox" ${Number(u.perm_gerencial) ? "checked" : ""} onchange="App.toggleGerencial('${esc(u.username)}', this.checked)"> Gerencial
        </label>
        <button class="lnk" onclick="App.resetUsuario('${esc(u.username)}')" data-tip="Volta para a senha padrão: a pessoa redefine no próximo acesso.">resetar</button>
        <button class="lnk danger" onclick="App.delUsuario('${esc(u.username)}')">remover</button>
      </li>`).join("");
    $("modal-b").innerHTML = `
      <div class="modal-note">Para liberar alguém, informe o usuário (ex.: <b>leandro</b>) e o papel. A pessoa entra com esse usuário + a <b>senha padrão</b> e define a própria senha no 1º acesso.<br>
        <b>Admin</b>: tudo · <b>Operador</b>: cria e edita (não exclui empresa) · <b>Consulta</b>: somente leitura.</div>
      <div class="fld" style="display:flex;gap:8px;margin-bottom:14px">
        <input id="nu-user" placeholder="novo usuário (minúsculo)" autocapitalize="none" spellcheck="false" style="flex:1">
        <select id="nu-papel" style="flex:0 0 auto">
          <option value="operador">Operador</option>
          <option value="consulta">Consulta</option>
          <option value="admin">Admin</option>
        </select>
        <button class="btn primary" onclick="App.addUsuario()">Adicionar</button>
      </div>
      <ul class="userlist">${itens || '<li class="okb">Ninguém definiu senha ainda. Quem entrar pela 1ª vez (ou for liberado aqui) aparece nesta lista.</li>'}</ul>`;
  }
  async function addUsuario() {
    const username = ($("nu-user").value || "").trim().toLowerCase();
    const papel = ($("nu-papel") && $("nu-papel").value) || "operador";
    if (!username) { toast("Informe o usuário."); return; }
    const r = await fetch("/api/usuarios", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username, papel }),
    });
    const js = await r.json().catch(() => ({}));
    if (!r.ok) { toast(js.erro || "Não foi possível adicionar."); return; }
    toast("Usuário liberado: " + username);
    await recarregarUsuarios();
  }
  async function resetUsuario(username) {
    if (!confirm("Resetar a senha de " + username + "? A pessoa volta a entrar com a senha padrão.")) return;
    const r = await fetch("/api/usuarios/" + encodeURIComponent(username) + "/reset", { method: "POST" });
    if (!r.ok) { toast("Falha ao resetar."); return; }
    toast("Senha resetada."); await recarregarUsuarios();
  }
  async function delUsuario(username) {
    if (!confirm("Remover o usuário " + username + "?")) return;
    const r = await fetch("/api/usuarios/" + encodeURIComponent(username), { method: "DELETE" });
    if (!r.ok) { toast("Falha ao remover."); return; }
    toast("Usuário removido."); await recarregarUsuarios();
  }
  async function toggleGerencial(username, ativo) {
    const r = await fetch("/api/usuarios/" + encodeURIComponent(username) + "/gerencial", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ativo }),
    });
    if (!r.ok) { toast("Falha ao alterar acesso gerencial."); await recarregarUsuarios(); return; }
    toast(ativo ? "Acesso gerencial liberado: " + username : "Acesso gerencial removido: " + username);
  }
  async function setPapel(username, papel) {
    const r = await fetch("/api/usuarios/" + encodeURIComponent(username) + "/papel", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ papel }),
    });
    const js = await r.json().catch(() => ({}));
    if (!r.ok) { toast(js.erro || "Falha ao alterar o papel."); await recarregarUsuarios(); return; }
    toast("Papel de " + username + " alterado para " + papel + ".");
  }

  // ---- minhas sessões (qualquer usuário) ----
  function uaCurto(ua) {
    ua = ua || "";
    let os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad|iOS/.test(ua) ? "iOS" : /Mac/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
    let br = /Edg/.test(ua) ? "Edge" : /Chrome/.test(ua) ? "Chrome" : /Firefox/.test(ua) ? "Firefox" : /Safari/.test(ua) ? "Safari" : "";
    return [br, os].filter(Boolean).join(" · ") || "dispositivo";
  }
  async function abrirMinhasSessoes() {
    fecharUserMenu();
    abrirModal("Meus dispositivos / sessões", `<div class="modal-note">Carregando…</div>`);
    let lista = [];
    try { const r = await fetch("/api/me/sessoes"); lista = r.ok ? await r.json() : []; } catch (e) {}
    const itens = lista.map(s => `
      <li>
        <span class="un">${uaCurto(s.user_agent)} ${s.atual ? '<span class="okb">esta sessão</span>' : ''}</span>
        <span class="sess-meta">${esc(s.ip || "—")} · ativo ${esc(s.ultima_atividade || "")}</span>
      </li>`).join("");
    $("modal-b").innerHTML = `
      <div class="modal-note">Sessões abertas com o seu login. Se não reconhecer alguma, encerre as outras e troque sua senha.</div>
      <ul class="userlist sesslist">${itens || '<li class="okb">Nenhuma sessão ativa além desta.</li>'}</ul>
      <button class="btn primary" style="width:100%;margin-top:12px" onclick="App.logoutAll()">Encerrar todas as outras sessões</button>`;
  }
  async function logoutAll() {
    const r = await fetch("/api/me/logout-all", { method: "POST" });
    const js = await r.json().catch(() => ({}));
    if (!r.ok) { toast("Falha ao encerrar sessões."); return; }
    toast((js.encerradas || 0) + " sessão(ões) encerrada(s).");
    await abrirMinhasSessoes();
  }

  // ---- Segurança e auditoria (somente admin) ----
  let segTab = "sessoes";
  async function abrirSeguranca() {
    fecharUserMenu();
    segTab = "sessoes";
    abrirModal("Segurança e auditoria", `<div class="modal-note">Carregando…</div>`);
    await renderSeguranca();
  }
  async function segAba(t) { segTab = t; await renderSeguranca(); }
  async function renderSeguranca() {
    let resumo = {};
    try { resumo = await (await fetch("/api/seguranca/resumo")).json(); } catch (e) {}
    const kpis = `
      <div class="seg-kpis">
        <div class="seg-kpi"><b>${resumo.sessoes_ativas ?? "–"}</b><span>sessões ativas</span></div>
        <div class="seg-kpi"><b>${resumo.usuarios_online ?? "–"}</b><span>usuários online</span></div>
        <div class="seg-kpi"><b>${resumo.bloqueios_ativos ?? "–"}</b><span>logins bloqueados</span></div>
        <div class="seg-kpi"><b>${resumo.falhas_hoje ?? "–"}</b><span>falhas de login hoje</span></div>
      </div>`;
    const tabBtn = (id, lbl) => `<button class="seg-tabbtn ${segTab === id ? "on" : ""}" onclick="App.segAba('${id}')">${lbl}</button>`;
    const tabs = `<div class="seg-tabs">${tabBtn("sessoes", "Sessões ativas")}${tabBtn("acessos", "Histórico de acessos")}${tabBtn("tentativas", "Tentativas de login")}</div>`;
    $("modal-b").innerHTML = kpis + tabs + `<div id="seg-body"><div class="modal-note">Carregando…</div></div>`;
    try {
      if (segTab === "sessoes") await renderSegSessoes();
      else if (segTab === "acessos") await renderSegAcessos();
      else await renderSegTentativas();
    } catch (e) { $("seg-body").innerHTML = `<div class="modal-note">Não foi possível carregar.</div>`; }
  }
  async function renderSegSessoes() {
    const lista = await (await fetch("/api/seguranca/sessoes")).json();
    const itens = (lista || []).map(s => `
      <li>
        <span class="un">${esc(s.usuario)} ${s.atual ? '<span class="okb">você</span>' : ''}</span>
        <span class="sess-meta">${uaCurto(s.user_agent)} · ${esc(s.ip || "—")} · ativo ${esc(s.ultima_atividade || "")}</span>
        ${s.atual ? "" : `<button class="lnk danger" onclick="App.segRevogar('${esc(s.id)}')">encerrar</button>`}
      </li>`).join("");
    $("seg-body").innerHTML = `<ul class="userlist sesslist">${itens || '<li class="okb">Nenhuma sessão ativa.</li>'}</ul>`;
  }
  async function segRevogar(id) {
    const r = await fetch("/api/seguranca/sessoes/revogar", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }),
    });
    if (!r.ok) { toast("Falha ao encerrar a sessão."); return; }
    toast("Sessão encerrada."); await renderSegSessoes();
  }
  async function renderSegAcessos() {
    const lista = await (await fetch("/api/seguranca/acessos?limit=200")).json();
    const linhas = (lista || []).map(a => `
      <tr>
        <td>${esc((a.ts || "").slice(0, 19))}</td>
        <td>${esc(a.usuario || "—")}</td>
        <td>${esc(a.acao_label || a.acao)}</td>
        <td>${esc(a.valor_antes ? (a.valor_antes + " → " + (a.valor_depois || "")) : [a.campo, a.valor_depois].filter(Boolean).join(" → "))}</td>
        <td>${esc(a.ip || "")}</td>
      </tr>`).join("");
    $("seg-body").innerHTML = `<div class="seg-tablewrap"><table class="seg-table">
      <thead><tr><th>Quando</th><th>Usuário</th><th>Evento</th><th>Detalhe</th><th>IP</th></tr></thead>
      <tbody>${linhas || '<tr><td colspan="5">Sem registros.</td></tr>'}</tbody></table></div>`;
  }
  async function renderSegTentativas() {
    const lista = await (await fetch("/api/seguranca/tentativas")).json();
    const linhas = (lista || []).map(t => `
      <tr class="${t.bloqueado ? "bloq" : ""}">
        <td>${esc(t.usuario || "—")}</td>
        <td>${esc(t.ip || "")}</td>
        <td>${t.tentativas}</td>
        <td>${t.bloqueado ? "🔒 bloqueado até " + esc((t.bloqueado_ate || "").slice(11, 19)) : "—"}</td>
      </tr>`).join("");
    $("seg-body").innerHTML = `<div class="modal-note">Bloqueio automático após 5 falhas (15 min). Some ao expirar.</div>
      <div class="seg-tablewrap"><table class="seg-table">
      <thead><tr><th>Usuário</th><th>IP</th><th>Falhas</th><th>Situação</th></tr></thead>
      <tbody>${linhas || '<tr><td colspan="4">Nenhuma tentativa recente.</td></tr>'}</tbody></table></div>`;
  }

  // ---- painel admin de backup ----
  function fmtBytes(b) {
    b = Number(b || 0);
    if (!b) return "—";
    if (b >= 1048576) return (b / 1048576).toFixed(1) + " MB";
    return Math.max(1, Math.round(b / 1024)) + " KB";
  }
  async function abrirBackup() {
    fecharUserMenu();
    abrirModal("Backup dos dados", `<div class="modal-note">Carregando…</div>`);
    await renderBackup();
  }
  async function renderBackup() {
    let st = {};
    try { st = await (await fetch("/api/backup/status")).json(); } catch (e) {}
    const ultimo = st.stats && st.stats.ok
      ? `${esc(st.ultima || "")} · ${st.stats.linhas} linhas / ${st.stats.tabelas} tabelas`
      : (st.stats && st.stats.erro ? `⚠ falhou: ${esc(st.stats.erro)}` : "ainda não executado");
    $("modal-b").innerHTML = `
      <div class="modal-note">Backup completo <b>automático todos os dias à meia-noite</b> (horário de Brasília), sem precisar de ninguém conectado. Guardado ${esc(st.destino || "no próprio banco")}; mantém ${st.retencao_dias || 90} dias. <b>Baixe</b> um backup para guardar uma cópia fora do sistema.</div>
      <div class="seg-kpis">
        <div class="seg-kpi"><b>${st.total ?? "–"}</b><span>backups guardados</span></div>
        <div class="seg-kpi"><b>${fmtBytes(st.bytes_total)}</b><span>espaço usado</span></div>
        <div class="seg-kpi" style="flex:2"><b style="font-size:13px;line-height:1.3">${ultimo}</b><span>último backup</span></div>
      </div>
      <div style="margin:12px 0"><button class="btn primary" onclick="App.backupAgora(this)">Fazer backup agora</button></div>
      <div id="bk-body"><div class="modal-note">Carregando…</div></div>`;
    await renderBackupLista();
  }
  async function renderBackupLista() {
    let lista = [];
    try { lista = await (await fetch("/api/backup/list")).json(); } catch (e) {}
    const linhas = (lista || []).map(b => {
      const origem = b.origem === "auto" ? "automático"
        : (b.origem === "manual" ? "manual"
        : (b.origem === "pre-restauracao" ? "pré-restauração" : esc(b.origem)));
      const conteudo = b.status === "ok"
        ? `${b.linhas} linhas / ${b.tabelas} tab.`
        : `⚠ ${esc(b.erro || "erro")}`;
      const acoes = b.status === "ok"
        ? `<a class="lnk" href="/api/backup/download/${b.id}">baixar</a>
           <button class="lnk" onclick="App.backupRestaurar(${b.id},'${esc((b.criado_em || "").slice(0, 16))}')">restaurar</button>
           <button class="lnk danger" onclick="App.backupExcluir(${b.id})">excluir</button>`
        : `<button class="lnk danger" onclick="App.backupExcluir(${b.id})">excluir</button>`;
      return `<tr class="${b.status === "erro" ? "bloq" : ""}">
        <td>${esc((b.criado_em || "").slice(0, 16))}</td>
        <td>${origem}</td>
        <td>${conteudo}</td>
        <td>${fmtBytes(b.bytes)}</td>
        <td class="bk-acoes">${acoes}</td>
      </tr>`;
    }).join("");
    $("bk-body").innerHTML = `<div class="seg-tablewrap"><table class="seg-table">
      <thead><tr><th>Quando</th><th>Origem</th><th>Conteúdo</th><th>Tamanho</th><th></th></tr></thead>
      <tbody>${linhas || '<tr><td colspan="5">Nenhum backup ainda. Clique em “Fazer backup agora”.</td></tr>'}</tbody></table></div>`;
  }
  async function backupAgora(btn) {
    if (btn) { btn.disabled = true; btn.textContent = "Fazendo backup…"; }
    try {
      const r = await fetch("/api/backup/run", { method: "POST" });
      const js = await r.json().catch(() => ({}));
      if (!r.ok || !js.ok) toast(js.erro || "Falha no backup.");
      else toast("Backup concluído: " + js.linhas + " linhas.");
    } catch (e) { toast("Falha no backup."); }
    await renderBackup();
  }
  async function backupExcluir(id) {
    if (!confirm("Excluir este backup? Esta ação não pode ser desfeita.")) return;
    const r = await fetch("/api/backup/" + id, { method: "DELETE" });
    if (!r.ok) { toast("Falha ao excluir."); return; }
    toast("Backup excluído."); await renderBackup();
  }
  async function backupRestaurar(id, quando) {
    if (!confirm("RESTAURAR o backup de " + quando + "?\n\nIsto SUBSTITUI todos os dados atuais pelos desse backup. Um backup de segurança do estado atual é feito automaticamente antes. Você precisará entrar novamente depois.")) return;
    toast("Restaurando…");
    const r = await fetch("/api/backup/" + id + "/restaurar", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmar: true }),
    });
    const js = await r.json().catch(() => ({}));
    if (!r.ok || !js.ok) { toast(js.erro || "Falha ao restaurar."); return; }
    toast("Restaurado: " + js.linhas + " linhas. Entrando novamente…");
    setTimeout(() => { location.href = "/logout"; }, 1800);
  }

  // Carrega os municípios das UFs de atuação (p/ reconhecer a 1ª cidade em campos
  // com vários municípios). Guarda normalizado e ordenado do mais longo p/ o mais curto.
  async function carregarMunicipios() {
    try {
      const listas = await Promise.all(
        B.ufs.map(u => fetch("/api/municipios?uf=" + encodeURIComponent(u)).then(r => r.json()))
      );
      const set = new Set();
      listas.forEach(l => (l || []).forEach(m => { const n = norm(m.municipio); if (n) set.add(n); }));
      MUNI_NORMS = [...set].sort((a, b) => b.length - a.length);
    } catch (e) { MUNI_NORMS = []; }
  }

  function selOpts(lista, vazio) {
    return (vazio ? `<option value="">${vazio}</option>` : "") +
      lista.map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join("");
  }

  function montarFiltros() {
    $("f-uf").innerHTML = selOpts(B.ufs, "Todos os estados");
    $("f-mr").innerHTML = `<option value="">Todas</option>`;
    $("f-seg").innerHTML = selOpts(B.segmentos, "Todos");
    $("f-status").innerHTML = selOpts(B.status, "Todos");
    $("f-faixa").innerHTML = selOpts(B.faixas_potencial, "Todos");
    $("f-pend").innerHTML = selOpts(B.pendencias_vsm || [], "Todas");
    $("f-pendcad").innerHTML = selOpts(B.pendencias_cadastro || [], "Todas");
    $("f-resp").innerHTML = selOpts(B.responsaveis, "Todos");
    $("f-canal").innerHTML = selOpts(B.canais, "Todos");
    // f-uf usa onchange=App.ufMudou() no HTML; os demais recarregam direto
    ["f-mr", "f-seg", "f-status", "f-faixa", "f-pend", "f-pendcad", "f-vendeu", "f-resp", "f-canal"].forEach(id => $(id).addEventListener("change", recarregar));
    ["f-cred", "f-pot", "f-tel"].forEach(id => $(id).addEventListener("change", recarregar));
    $("legend").innerHTML = ["amarelo", "azul", "verde", "vermelho", "laranja"]
      .map(c => `<span><i style="background:${hexCor(c)}"></i>${esc(B.cor_label[c])}</span>`).join("") +
      infoIco("Cor de cada ponto no mapa = status comercial da empresa. Use os filtros à esquerda para isolar um status.", "Legenda de status");
  }

  async function ufMudou() {
    const uf = $("f-uf").value;
    const lista = uf ? await (await fetch("/api/microrregioes?uf=" + encodeURIComponent(uf))).json() : [];
    $("f-mr").innerHTML = `<option value="">Todas</option>` +
      lista.map(o => `<option value="${esc(o.microrregiao)}">${esc(o.microrregiao)}</option>`).join("");
    recarregar();
  }

  function qs() {
    const p = new URLSearchParams();
    const add = (id, key) => { const v = $(id).value; if (v) p.set(key, v); };
    add("f-uf", "uf"); add("f-mr", "microrregiao"); add("f-seg", "segmento");
    add("f-status", "status"); add("f-faixa", "faixa"); add("f-pend", "pendencia"); add("f-pendcad", "pendencia_cad"); add("f-vendeu", "vendeu");
    add("f-resp", "responsavel"); add("f-canal", "canal");
    if ($("f-cred").checked) p.set("credenciado", "1");
    if ($("f-pot").checked) p.set("potencial", "1");
    if ($("f-tel").checked) p.set("telecom", "1");
    const b = $("busca").value.trim(); if (b) p.set("q", b);
    return p.toString();
  }

  async function recarregar() {
    const q = qs();
    const uf = $("f-uf").value;
    const tasks = [
      fetch("/api/empresas?" + q).then(r => r.json()),
      fetch("/api/mapa?" + q).then(r => r.json()),
      // Dashboard com os MESMOS filtros: assim os KPIs do topo batem com a lista e a
      // apuração na tela do Mapa. A aba Painel busca a versão global (renderPainel).
      fetch("/api/dashboard?" + q).then(r => r.json()),
    ];
    // Carrega (uma vez) a geometria do estado filtrado para o mapa de detalhe.
    if (uf && !GEOUF[uf]) tasks.push(fetch("/api/geo/" + encodeURIComponent(uf)).then(r => r.json()).then(g => { GEOUF[uf] = g; }));
    const [emp, mp, dsh] = await Promise.all(tasks);
    EMPRESAS = emp; MAP = mp; DASH = dsh;
    renderMapa(); renderLista(); renderApuracao();
    // Se o Painel estiver aberto, repinta seus blocos com o escopo global.
    if (!$("view-painel").classList.contains("hidden")) renderPainel();
    // Mantém o Follow-up e seu badge em sincronia após qualquer salvamento,
    // sem bloquear a atualização do mapa/lista (fire-and-forget).
    sincronizarFollowUp();
    if (navTab === "mapa") navSalvar();  // reflete os filtros do Mapa no hash/LS
  }

  // Rebusca o follow-up em segundo plano: atualiza o badge sempre e re-renderiza
  // a lista só quando a aba está aberta. Chamado após salvar na ficha.
  async function sincronizarFollowUp() {
    let d;
    try { d = await (await fetch("/api/follow-up")).json(); }
    catch (e) { return; }
    FU = d;
    atualizarBadgeFollowUp(d);
    if (!$("view-followup").classList.contains("hidden")) renderFollowUp();
  }

  // ==================== NAVEGAÇÃO DO MAPA (pan / zoom) ====================
  // Controla zoom e deslocamento aplicando um transform ao grupo <g id="mapg">
  // dentro do SVG. O viewBox permanece fixo (= dimensões base), então as
  // coordenadas dos cliques, tooltips e drill-down continuam idênticas.
  const PZ = {
    svg: null, g: null, scale: 1, tx: 0, ty: 0, min: 1, max: 16,
    vb: { x: 0, y: 0, w: 0, h: 0 },
    pointers: new Map(), last: null, pinchDist: 0, moved: 0, wired: false, raf: 0,

    // (Re)conecta o controlador ao SVG após cada render. Reseta para a visão inicial.
    init(svg) {
      this.svg = svg;
      this.g = svg.querySelector("#mapg");
      const vb = (svg.getAttribute("viewBox") || "0 0 100 100").split(/[\s,]+/).map(Number);
      this.vb = { x: vb[0] || 0, y: vb[1] || 0, w: vb[2] || 100, h: vb[3] || 100 };
      this.scale = 1; this.tx = 0; this.ty = 0;
      this.pointers.clear(); this.last = null;
      this.apply();
      if (!this.wired) this.wire();
    },

    apply() {
      if (!this.g) return;
      this.g.setAttribute("transform", `translate(${this.tx.toFixed(2)} ${this.ty.toFixed(2)}) scale(${this.scale})`);
      this.svg.style.setProperty("--z", this.scale);
      // Rótulos crescem junto com o zoom (raiz da escala: legível sem explodir no zoom máx.)
      this.svg.style.setProperty("--lblz", Math.sqrt(this.scale));
    },

    clamp() {
      const minTx = this.vb.x + this.vb.w * (1 - this.scale);
      const minTy = this.vb.y + this.vb.h * (1 - this.scale);
      this.tx = Math.min(this.vb.x, Math.max(minTx, this.tx));
      this.ty = Math.min(this.vb.y, Math.max(minTy, this.ty));
    },

    // Converte coordenada de tela (clientX/Y) para o espaço do viewBox.
    toUser(cx, cy) {
      const m = this.svg.getScreenCTM();
      if (!m) return { x: 0, y: 0, k: 1 };
      const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
      return { x: p.x, y: p.y, k: m.a };
    },

    // Zoom mantendo fixo o ponto sob o cursor (clientX/Y de tela).
    zoomAt(factor, cx, cy) {
      const s2 = Math.min(this.max, Math.max(this.min, this.scale * factor));
      if (Math.abs(s2 - this.scale) < 1e-4) return;
      const u = this.toUser(cx, cy);
      const r = s2 / this.scale;
      this.tx = u.x - (u.x - this.tx) * r;
      this.ty = u.y - (u.y - this.ty) * r;
      this.scale = s2;
      this.clamp(); this.apply();
    },

    // Zoom pelos botões: aproxima/afasta a partir do centro do mapa.
    btnZoom(factor) {
      const r = this.svg.getBoundingClientRect();
      this.zoomAt(factor, r.left + r.width / 2, r.top + r.height / 2);
    },

    panBy(dxUser, dyUser) {
      this.tx += dxUser; this.ty += dyUser;
      this.clamp(); this.apply();
    },

    // Volta à visão inicial (enquadra todo o mapa).
    home() { this.scale = 1; this.tx = 0; this.ty = 0; this.apply(); },

    // Enquadra todos os marcadores cadastrados; sem marcadores, volta à visão inicial.
    fit() {
      const cs = this.g ? this.g.querySelectorAll("circle.mk") : [];
      if (!cs.length) { this.home(); return; }
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      cs.forEach(c => {
        const x = +c.getAttribute("cx"), y = +c.getAttribute("cy");
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      });
      const pad = Math.max(x1 - x0, y1 - y0) * 0.1 + 12;
      x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
      const bw = Math.max(1, x1 - x0), bh = Math.max(1, y1 - y0);
      this.scale = Math.min(this.max, Math.max(this.min, Math.min(this.vb.w / bw, this.vb.h / bh)));
      const bcx = (x0 + x1) / 2, bcy = (y0 + y1) / 2;
      this.tx = this.vb.x + this.vb.w / 2 - this.scale * bcx;
      this.ty = this.vb.y + this.vb.h / 2 - this.scale * bcy;
      this.clamp(); this.apply();
    },

    toggleFull() {
      const el = $("map-card") || document.querySelector(".map-card");
      if (!el) return;
      const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
      if (fsEl) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); }
      else { (el.requestFullscreen || el.webkitRequestFullscreen || (() => {})).call(el); }
    },

    // Liga os eventos uma única vez ao SVG (persistem entre re-renders) e aos botões.
    wire() {
      this.wired = true;
      const svg = this.svg;

      svg.addEventListener("wheel", (e) => {
        e.preventDefault();
        this.zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY);
      }, { passive: false });

      svg.addEventListener("pointerdown", (e) => {
        svg.setPointerCapture(e.pointerId);
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        this.moved = 0;
        if (this.pointers.size === 1) { this.last = { x: e.clientX, y: e.clientY }; svg.classList.add("panning"); }
        else if (this.pointers.size === 2) { this.pinchDist = this._dist(); this.last = null; }
      });

      svg.addEventListener("pointermove", (e) => {
        if (!this.pointers.has(e.pointerId)) return;
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this.pointers.size >= 2) {
          const d = this._dist(); if (!this.pinchDist) this.pinchDist = d;
          const mid = this._mid();
          this.zoomAt(d / this.pinchDist, mid.x, mid.y);
          this.pinchDist = d; this.moved += 10;
        } else if (this.last) {
          const u = this.toUser(0, 0), k = u.k || 1; // k = escala tela->user
          const dx = (e.clientX - this.last.x) / k, dy = (e.clientY - this.last.y) / k;
          this.moved += Math.abs(e.clientX - this.last.x) + Math.abs(e.clientY - this.last.y);
          this.last = { x: e.clientX, y: e.clientY };
          this.panBy(dx, dy);
        }
      });

      const up = (e) => {
        this.pointers.delete(e.pointerId);
        if (this.pointers.size === 1) { const p = [...this.pointers.values()][0]; this.last = { x: p.x, y: p.y }; this.pinchDist = 0; }
        if (this.pointers.size === 0) { this.last = null; this.pinchDist = 0; svg.classList.remove("panning"); }
      };
      svg.addEventListener("pointerup", up);
      svg.addEventListener("pointercancel", up);

      // Bloqueia o "click" que o navegador dispara ao final de um arraste (evita
      // selecionar região / abrir ficha sem querer depois de um pan).
      svg.addEventListener("click", (e) => {
        if (this.moved > 6) { e.stopPropagation(); e.preventDefault(); this.moved = 0; }
      }, true);

      const on = (id, fn) => { const b = $(id); if (b) b.addEventListener("click", fn); };
      on("mz-in", () => this.btnZoom(1.4));
      on("mz-out", () => this.btnZoom(1 / 1.4));
      on("mz-home", () => this.home());
      on("mz-fit", () => this.fit());
      on("mz-full", () => this.toggleFull());
    },

    _dist() {
      const p = [...this.pointers.values()];
      return Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
    },
    _mid() {
      const p = [...this.pointers.values()];
      return { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
    },
  };

  // ==================== MAPA ====================
  function heatLevel(c, max) {
    if (!c) return 0;
    if (max <= 6) return Math.min(6, c);
    return Math.min(6, Math.max(1, Math.round(c / max * 6)));
  }

  // Despacho: sem estado filtrado -> visão geral dos 4 estados; com um estado
  // filtrado -> "desce" para o mapa só daquele estado (microrregiões + municípios).
  function renderMapa() {
    const uf = $("f-uf").value;
    if (uf && GEOUF[uf]) renderMapaEstado(uf);
    else renderMapaOverview();
  }

  // Centroide poligonal a partir do atributo "d" (comandos M/L absolutos).
  function pathCentroid(d) {
    const nums = (d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
    const pts = [];
    for (let i = 0; i + 1 < nums.length; i += 2) pts.push([nums[i], nums[i + 1]]);
    const n = pts.length;
    if (!n) return [0, 0];
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < n; i++) {
      const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % n];
      const cr = x0 * y1 - x1 * y0; a += cr; cx += (x0 + x1) * cr; cy += (y0 + y1) * cr;
    }
    if (Math.abs(a) < 1e-9) return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n];
    a *= 0.5; return [cx / (6 * a), cy / (6 * a)];
  }

  function wireMapa(svg) {
    svg.querySelectorAll("path.rg").forEach(p => {
      p.addEventListener("mousemove", regiaoTip);
      p.addEventListener("mouseleave", hideTip);
      p.addEventListener("click", () => selecionarRegiao(p.dataset.key, p.dataset.uf, p.dataset.n));
    });
    svg.querySelectorAll("circle.mk").forEach(c => {
      c.addEventListener("mousemove", markerTip);
      c.addEventListener("mouseleave", hideTip);
      c.addEventListener("click", () => abrirFicha(+c.dataset.id));
    });
  }

  // Visão geral: 4 estados juntos, heatmap quente por microrregião + contornos de UF.
  function renderMapaOverview() {
    const { w, h } = B.map.dims;
    const regs = B.map.regions, agg = MAP.regioes, max = MAP.max;
    const selUF = sel ? sel.split("|")[0] : null;
    let paths = "";
    for (const r of regs) {
      const key = r.uf + "|" + r.n;
      const a = agg[key];
      const lvl = heatLevel(a ? a.count : 0, max);
      const on = sel === key ? " sel" : "";
      paths += `<path class="rg heat${lvl}${on}" d="${r.d}" data-key="${esc(key)}" data-uf="${r.uf}" data-n="${esc(r.n)}"></path>`;
    }
    const porUF = {};
    for (const r of regs) (porUF[r.uf] = porUF[r.uf] || []).push(r);
    let outlines = "", labels = "";
    for (const uf of Object.keys(porUF)) {
      const list = porUF[uf];
      const off = selUF && selUF !== uf ? " off" : "";
      const dUF = OUTLINES[uf];
      if (dUF) outlines += `<path class="state-outline${off}" d="${dUF}" data-uf="${uf}"></path>`;
      const cx = list.reduce((s, r) => s + (r.cx || 0), 0) / list.length;
      const cy = list.reduce((s, r) => s + (r.cy || 0), 0) / list.length;
      labels += `<text class="state-lbl${off}" x="${cx.toFixed(1)}" y="${cy.toFixed(1)}">${uf}</text>`;
    }
    let marks = "";
    for (const m of MAP.marcadores) {
      marks += `<circle class="mk" cx="${m.x}" cy="${m.y}" r="5" fill="${m.hex}" data-id="${m.id}"></circle>`;
    }
    const svg = $("mapa");
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.classList.toggle("dim", !!sel);
    svg.innerHTML = `<g id="mapg">${paths + outlines + labels + marks}</g>`;
    wireMapa(svg);
    PZ.init(svg);
  }

  // Detalhe de um estado: microrregiões com heatmap quente (escala relativa ao
  // estado), linhas finas dos municípios por dentro e rótulo (nome + nº empresas).
  function renderMapaEstado(uf) {
    const g = GEOUF[uf], agg = MAP.regioes;
    let max = 0;
    for (const r of g.regioes) { const a = agg[uf + "|" + r.n]; if (a && a.count > max) max = a.count; }
    let paths = "", munis = "", labels = "";
    for (const m of g.municipios) munis += `<path class="muni" d="${m.d}"></path>`;
    for (const r of g.regioes) {
      const key = uf + "|" + r.n;
      const a = agg[key];
      const c = a ? a.count : 0;
      const lvl = heatLevel(c, max);
      const on = sel === key ? " sel" : "";
      paths += `<path class="rg rg-state heat${lvl}${on}" d="${r.d}" data-key="${esc(key)}" data-uf="${uf}" data-n="${esc(r.n)}"></path>`;
      let lx = r.lx, ly = r.ly;
      if (lx == null || ly == null) { const ct = pathCentroid(r.d); lx = ct[0]; ly = ct[1]; }
      lx = (+lx).toFixed(1); ly = (+ly).toFixed(1);
      labels += `<text class="rg-lbl" x="${lx}" y="${ly}">${esc(r.n)}<tspan class="v" x="${lx}" dy="1.05em">${c}</tspan></text>`;
    }
    const svg = $("mapa");
    svg.setAttribute("viewBox", `0 0 ${g.w} ${g.h}`);
    svg.classList.toggle("dim", !!sel);
    svg.innerHTML = `<g id="mapg">${paths + munis + labels}</g>`;
    wireMapa(svg);
    PZ.init(svg);
  }

  function regiaoTip(e) {
    const key = e.target.dataset.key, a = MAP.regioes[key];
    const [uf, n] = key.split("|");
    let rows = `<div class="r"><span>Empresas</span><span class="num">${a ? a.count : 0}</span></div>`;
    if (a && a.credenciados) rows += `<div class="r"><span>Pronto p/ venda</span><span class="num">${a.credenciados}</span></div>`;
    showTip(e, `<strong>${esc(n)} · ${uf}</strong>${rows}<div class="r" style="margin-top:4px;font-size:11.5px">clique para filtrar</div>`);
  }
  function markerTip(e) {
    const id = +e.target.dataset.id, m = MAP.marcadores.find(x => x.id === id);
    if (!m) return;
    showTip(e, `<strong>${esc(m.nome)}</strong><div class="r"><span>${esc(m.municipio || "")} · ${m.uf}</span></div><div class="r"><span><span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${m.hex};margin-right:5px"></span>${esc(m.status)}</span></div>`);
  }
  function showTip(e, html) {
    const t = $("tip"); t.innerHTML = html; t.classList.remove("hidden");
    let x = e.clientX + 14, y = e.clientY + 14;
    const r = t.getBoundingClientRect();
    if (x + r.width > innerWidth) x = e.clientX - r.width - 14;
    if (y + r.height > innerHeight) y = e.clientY - r.height - 14;
    t.style.left = x + "px"; t.style.top = y + "px";
  }
  function hideTip() { $("tip").classList.add("hidden"); }

  function selecionarRegiao(key, uf, n) {
    if (sel === key) {
      sel = null; $("f-mr").value = "";
      $("map-ctx").textContent = "Concentração de empresas por microrregião · marcadores = empresas por status";
    } else {
      sel = key;
      if ($("f-uf").value !== uf) $("f-uf").value = uf;
      $("map-ctx").textContent = `Microrregião: ${n} · ${uf}`;
    }
    hideTip();
    fetch("/api/microrregioes?uf=" + encodeURIComponent(uf)).then(r => r.json()).then(lista => {
      $("f-mr").innerHTML = `<option value="">Todas</option>` +
        lista.map(o => `<option value="${esc(o.microrregiao)}">${esc(o.microrregiao)}</option>`).join("");
      $("f-mr").value = sel ? n : "";
      recarregar();
    });
  }

  // ==================== LISTA ====================
  function renderLista() {
    $("list-title").textContent = `Empresas (${EMPRESAS.length})`;
    if (!EMPRESAS.length) { $("lista").innerHTML = `<div class="empty">Nenhuma empresa para os filtros atuais.</div>`; return; }
    const rows = EMPRESAS.map(e => {
      const fx = e.faixa_potencial || "";
      const fxHex = (B && B.faixa_hex && B.faixa_hex[fx]) || "#9aa0ac";
      const fxCurta = fx ? fx.replace(" vendas/mês", "") : "—";
      const venda = e.ja_vendeu ? `<span class="tag-venda" title="Já fez venda">✓</span>` : "";
      const local = [cidadeCurta(e.cidade), e.uf].filter(Boolean).join(" · ") || "—";
      const tel = e.whatsapp || e.telefone_comercial || "";
      const seg = e.segmento || "—";
      const resp = e.responsavel || "—";
      return `
      <tr onclick="App.abrirFicha(${e.id})" onmouseenter="App.realce(${e.id},1)" onmouseleave="App.realce(${e.id},0)">
        <td class="c-nome">${esc(e.nome_fantasia || e.razao_social)} ${venda}</td>
        <td class="c-loc" title="${esc(e.cidade || "")}">${esc(local)}</td>
        <td class="c-seg">${esc(seg)}</td>
        <td><span class="pill-faixa sm" style="--pc:${fxHex}"><span class="d" style="background:${fxHex}"></span>${esc(fxCurta)}</span></td>
        <td><span class="badge"><span class="d" style="background:${e.cor_hex}"></span>${esc(e.status || "")}</span></td>
        <td class="c-tel">${tel ? esc(fmtTel(tel)) : '<span class="hint">—</span>'}</td>
        <td class="c-resp">${esc(resp)}</td>
        <td class="sp"></td>
      </tr>`;
    }).join("");
    $("lista").innerHTML = `<table class="tbl-emp"><thead><tr><th>Empresa</th><th>Cidade/UF</th><th>Segmento</th><th>Potencial</th><th>Status</th><th>Contato</th><th>Responsável</th><th class="sp"></th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  function realce(id, on) {
    const c = $("mapa").querySelector(`circle.mk[data-id="${id}"]`);
    if (c) c.classList.toggle("hot", !!on);
  }

  // ==================== PAINEL DE INDICADORES (apuração ao lado do mapa) ====================
  // Painel em tempo real inspirado na apuração eleitoral: um indicador geral de
  // destaque + cartões por estado, calculados a partir da base JÁ filtrada
  // (EMPRESAS) — então respeita e sincroniza com os filtros do mapa.
  const AP_METRICS = [
    { key: "empresas",    label: "Empresas",    tit: "TOTAL DE EMPRESAS PROSPECTADAS", cor: "azul" },
    { key: "contatadas",  label: "Contatadas",  tit: "EMPRESAS CONTATADAS",            cor: "amarelo" },
    { key: "qualificadas",label: "Qualificadas",tit: "OPORTUNIDADES QUALIFICADAS",     cor: "laranja" },
    { key: "vendas",      label: "Vendas",      tit: "VENDAS REALIZADAS",              cor: "verde" },
  ];

  // Vale 1 (ou 0) para uma empresa conforme a métrica selecionada.
  // contatadas = saiu de "Aguardando contato"; qualificadas = oportunidade ativa que
  // avançou (Em atendimento + Pronto para venda) — exclui as saídas Não interessado/
  // Sem retorno; vendas = já fez venda. Classifica por NOME do status (a cor é só visual).
  function apVale(e, metric) {
    const st = String(e.status || "").trim();
    switch (metric) {
      case "contatadas":   return st && st !== "Aguardando contato" ? 1 : 0;
      case "qualificadas": return (st === "Em atendimento" || st === "Pronto para venda") ? 1 : 0;
      case "vendas":       return e.ja_vendeu ? 1 : 0;
      default:             return 1; // empresas
    }
  }

  const apPct = (p) => String(Math.round(p * 10) / 10).replace(".", ",");

  // Empresa de origem VSM (import do portal Vivensis). Só essas contam no percentual
  // de cobertura do universo VSM — as demais origens aparecem como contagem ao lado.
  const isVsm = (e) => String(e.origem_contato || "").trim().toUpperCase().startsWith("VSM");
  // Empresa captada pelo FORMULÁRIO de credenciamento (origem = "Formulário"),
  // distinta de outras origens fora do VSM (prospecção, indicação, evento…).
  const isForm = (e) => String(e.origem_contato || "").trim().toLowerCase().startsWith("formul");

  function renderApuracao() {
    const box = $("apuracao");
    if (!box || !B) return;
    const metric = AP_METRICS.find(m => m.key === apMetric) || AP_METRICS[0];
    const ufs = B.ufs || [];
    const ufSel = $("f-uf") ? $("f-uf").value : "";
    const corHex = hexCor(metric.cor);

    // Universo VSM por estado (meta) — vem do dashboard (constante, não filtrado).
    const universo = {};
    (DASH && DASH.cobertura_vsm || []).forEach(c => { universo[c.uf] = c.universo; });
    const universoTotal = (DASH && DASH.universo_vsm_total) || 0;

    // Agrega a base filtrada por estado para a métrica ativa. Mantém um recorte só-VSM
    // (porUFVsm/totalVsm) usado apenas na métrica "Empresas" para a cobertura do universo.
    const porUF = {}; ufs.forEach(u => porUF[u] = 0);
    const porUFVsm = {}; ufs.forEach(u => porUFVsm[u] = 0);
    const porUFForm = {}; ufs.forEach(u => porUFForm[u] = 0); // só origem = Formulário
    let total = 0, totalVsm = 0, totalForm = 0;
    for (const e of EMPRESAS) {
      const v = apVale(e, metric.key);
      if (!v) continue;
      total += v;
      const u = String(e.uf || "").trim().toUpperCase();
      if (u in porUF) porUF[u] += v;
      if (isVsm(e)) {
        totalVsm += v;
        if (u in porUFVsm) porUFVsm[u] += v;
      }
      if (isForm(e)) {
        totalForm += v;
        if (u in porUFForm) porUFForm[u] += v;
      }
    }
    const base = EMPRESAS.length; // total de empresas no filtro atual
    const maxUF = Math.max(1, ...ufs.map(u => porUF[u]));

    // --- Indicador geral (hero) ---
    // Na métrica "Empresas" o número grande é o TOTAL de empresas prospectadas (todas
    // as origens); o subtítulo detalha a composição (VSM + outras) e a cobertura do
    // universo VSM, que por definição considera só as revendas de origem VSM.
    let sub = "", metaBar = "", bigNum = total;
    if (metric.key === "empresas") {
      bigNum = total;
      const outras = total - totalVsm;
      const compos = `<span>${totalVsm} VSM${outras > 0 ? ` + ${outras} de outras origens` : ""}</span>`;
      const pctMeta = universoTotal ? (totalVsm / universoTotal) * 100 : 0;
      sub = universoTotal
        ? `${compos}<span>· <b>${apPct(pctMeta)}%</b> do universo VSM (${totalVsm}/${universoTotal})</span>`
        : compos;
      metaBar = universoTotal
        ? `<div class="meta-track"><div class="meta-fill" style="width:${Math.min(100, pctMeta)}%"></div></div>` : "";
    } else {
      const pctShare = base ? (total / base) * 100 : 0;
      sub = `<span><b>${apPct(pctShare)}%</b> das ${base} empresas da seleção</span>`;
      metaBar = `<div class="meta-track"><div class="meta-fill" style="width:${Math.min(100, pctShare)}%;background:${corHex}"></div></div>`;
    }

    // --- Cartões por estado ---
    const cards = ufs.map(u => {
      const val = porUF[u];
      const nome = (B.uf_nomes && B.uf_nomes[u]) || u;
      let pct, barW, foot, topN = val;
      if (metric.key === "empresas") {
        // Número de destaque = total de empresas no estado (todas as origens).
        // % e barra = atingimento da meta estadual (cobertura do universo VSM, só VSM).
        const uni = universo[u] || 0;
        const valVsm = porUFVsm[u];
        const outras = val - valVsm;
        topN = val;
        pct = uni ? (valVsm / uni) * 100 : 0;
        barW = Math.min(100, pct);
        foot = `<span class="sm">${valVsm} VSM / ${uni || "—"}${outras > 0 ? ` · +${outras} outras` : ""}</span>`;
      } else {
        // % = participação no total da métrica; barra relativa ao estado líder
        pct = total ? (val / total) * 100 : 0;
        barW = (val / maxUF) * 100;
        foot = `<span class="sm">${apPct(pct)}% do total</span>`;
      }
      const on = ufSel === u ? " on" : "";
      return `<button type="button" class="apu-state${on}" onclick="App.apSelUF('${u}')"
          title="${esc(nome)} — clique para filtrar o mapa e a lista por este estado">
        <div class="top"><span class="uf">${esc(u)}</span><span class="n">${topN}</span></div>
        <div class="track"><div class="fill" style="width:${barW}%;background:${corHex}"></div></div>
        <div class="foot">${foot}<span class="pct" style="color:${corHex}">${apPct(pct)}%</span></div>
      </button>`;
    }).join("");

    // --- Bloco "Formulários" (empresas captadas pelo formulário de credenciamento) ---
    // Conta SÓ as empresas com origem = "Formulário" (não todas as não-VSM). Espelha
    // o cartão principal. Só faz sentido na métrica "Empresas".
    let formsSection = "";
    if (metric.key === "empresas") {
      const formsHex = hexCor("laranja"); // cor distinta do bloco VSM (azul)
      const maxForm = Math.max(1, ...ufs.map(u => porUFForm[u]));
      const formsCards = ufs
        .map(u => ({ u, n: porUFForm[u] }))
        .filter(x => x.n > 0)
        .sort((a, b) => b.n - a.n)
        .map(({ u, n }) => {
          const nome = (B.uf_nomes && B.uf_nomes[u]) || u;
          const pct = totalForm ? (n / totalForm) * 100 : 0;
          const barW = (n / maxForm) * 100;
          const on = ufSel === u ? " on" : "";
          return `<button type="button" class="apu-state${on}" onclick="App.apSelUF('${u}')"
              title="${esc(nome)} — empresas captadas por formulário neste estado; clique para filtrar o mapa e a lista">
            <div class="top"><span class="uf">${esc(u)}</span><span class="n">${n}</span></div>
            <div class="track"><div class="fill" style="width:${barW}%;background:${formsHex}"></div></div>
            <div class="foot"><span class="sm">${apPct(pct)}% do total</span><span class="pct" style="color:${formsHex}">${apPct(pct)}%</span></div>
          </button>`;
        }).join("");
      formsSection = `
        <div class="apu-hero" style="margin-top:14px;border-left:3px solid ${formsHex}">
          <div class="tt">TOTAL DE EMPRESAS DE FORMULÁRIOS</div>
          <div class="big" style="color:${formsHex}">${totalForm}</div>
          <div class="sub"><span>captadas pelo formulário de credenciamento</span></div>
        </div>
        <div>
          <div class="apu-sec-tt">Formulários por estado${infoIco("Empresas captadas pelo formulário de credenciamento (origem = Formulário), por estado. Clique num cartão para filtrar o mapa e a lista.", "Formulários por estado")}</div>
          ${totalForm ? `<div class="apu-states">${formsCards}</div>` : `<div class="apu-empty">Nenhuma empresa de formulários nos filtros atuais.</div>`}
        </div>`;
    }

    const chips = AP_METRICS.map(m =>
      `<button type="button" class="${m.key === apMetric ? "on" : ""}" onclick="App.apMetrica('${m.key}')">${esc(m.label)}</button>`
    ).join("");

    box.innerHTML = `
      <div class="hd">
        <h2>Apuração da prospecção${infoIco("Indicadores em tempo real da base filtrada ao lado. Alterne a métrica e clique num estado para filtrar o mapa e a lista.", "Apuração da prospecção")}</h2>
      </div>
      <div class="bd">
        <div class="apu-metrics" role="group" aria-label="Métrica">${chips}</div>
        <div class="apu-hero">
          <div class="tt">${esc(metric.tit)}</div>
          <div class="big">${bigNum}</div>
          <div class="sub">${sub}</div>
          ${metaBar}
        </div>
        <div>
          <div class="apu-sec-tt">Prospecção por estado${infoIco("Cada cartão mostra o valor da métrica no estado e a barra de desempenho. Na métrica 'Empresas', o percentual é a cobertura do universo VSM e considera só revendas de origem VSM (as outras origens aparecem como '+N outras', fora do percentual); nas demais métricas, é a participação no total.", "Prospecção por estado")}</div>
          ${total || base ? `<div class="apu-states">${cards}</div>` : `<div class="apu-empty">Nenhuma empresa para os filtros atuais.</div>`}
        </div>
        ${formsSection}
      </div>`;
  }

  // Alterna a métrica do painel sem refazer a busca (recalcula de EMPRESAS).
  function apMetrica(m) { apMetric = m; renderApuracao(); navSalvar(); }

  // Clique num estado do painel: filtra o mapa/lista por aquele estado (ou limpa
  // se já estava selecionado). Reaproveita o fluxo de ufMudou() para sincronizar.
  function apSelUF(uf) {
    const campo = $("f-uf");
    if (!campo) return;
    campo.value = campo.value === uf ? "" : uf; // alterna
    sel = null;                                  // zera microrregião selecionada
    const mr = $("f-mr"); if (mr) mr.value = "";
    $("map-ctx").textContent = "Concentração de empresas por microrregião · marcadores = empresas por status";
    ufMudou();
  }

  // ==================== PAINEL (dashboard) ====================
  function chart(dados, corFn, opts) {
    opts = opts || {};
    // Rótulos fora da escala: não entram no cálculo do máximo (ex.: "Sem classificação",
    // que é gigante e achataria as demais barras até sumirem). A barra deles satura em 100%.
    const foraDaEscala = opts.foraDaEscala || [];
    const base = dados.filter(d => !foraDaEscala.includes(d[0]));
    const max = Math.max(1, ...(base.length ? base : dados).map(d => d[1]));
    return `<div class="chart">` + dados.map(([lbl, v]) => {
      const pct = Math.min(100, Math.round(v / max * 100));
      // min-width garante que qualquer número > 0 continue visível mesmo sendo baixo.
      const estilo = v > 0 ? `width:${pct}%;min-width:10px;background:${corFn(lbl)}` : "width:0";
      return `<div class="row"><span class="lbl" title="${esc(lbl)}">${esc(lbl)}</span>
        <span class="track"><span class="fill" style="${estilo}"></span></span>
        <span class="val">${v}</span></div>`;
    }).join("") + `</div>`;
  }

  // Cobertura VSM: barra por estado com mapeadas / universo (revendas no portal Vivensis).
  function chartCobertura(cob) {
    if (!cob || !cob.length) return '<div class="empty">Sem universo VSM configurado.</div>';
    const corPct = p => p >= 80 ? hexCor("verde") : p >= 40 ? hexCor("amarelo") : hexCor("laranja");
    const fmtPct = p => String(p).replace(".", ",");
    return `<div class="chart cobertura">` + cob.map(c => {
      const nome = (B.uf_nomes && B.uf_nomes[c.uf]) || c.uf;
      return `<div class="row"><span class="lbl" title="${esc(nome)}">${esc(c.uf)}</span>
        <span class="track"><span class="fill" style="width:${Math.min(100, c.pct)}%;background:${corPct(c.pct)}"></span></span>
        <span class="val" title="${c.mapeadas} de ${c.universo} revendas do VSM mapeadas${c.outras > 0 ? ` · +${c.outras} de outras origens (não contam no %)` : ""}"><span class="num">${c.mapeadas} / ${c.universo}</span><span class="sep">|</span><span class="pct" style="color:${corPct(c.pct)}">${fmtPct(c.pct)}%</span></span></div>`;
    }).join("") + `</div>`;
  }

  // Origem formulários: barra por estado com as empresas captadas FORA do VSM
  // (origem ≠ "VSM Vivensis"), reaproveitando o `outras` de cada UF da cobertura.
  // Barra = volume relativo ao maior estado; indicadores = contagem | % do total.
  function chartOrigemForms(cob) {
    if (!cob || !cob.length) return '<div class="empty">Sem empresas de formulários ainda.</div>';
    const linhas = cob.map(c => ({ uf: c.uf, n: c.formulario || 0 }));
    const total = linhas.reduce((s, l) => s + l.n, 0);
    if (!total) return '<div class="empty">Sem empresas de formulários ainda.</div>';
    const max = Math.max(1, ...linhas.map(l => l.n));
    const cor = hexCor("azul");
    const fmtPct = p => String(p).replace(".", ",");
    return `<div class="chart cobertura">` + linhas.map(l => {
      const nome = (B.uf_nomes && B.uf_nomes[l.uf]) || l.uf;
      const share = total ? Math.round((1000.0 * l.n) / total) / 10 : 0;
      return `<div class="row"><span class="lbl" title="${esc(nome)}">${esc(l.uf)}</span>
        <span class="track"><span class="fill" style="width:${Math.round(l.n / max * 100)}%;background:${cor}"></span></span>
        <span class="val" title="${l.n} empresa(s) de formulários em ${esc(nome)} · ${fmtPct(share)}% do total captado por formulário"><span class="num">${l.n} empresa${l.n === 1 ? "" : "s"}</span><span class="sep">|</span><span class="pct" style="color:${cor}">${fmtPct(share)}%</span></span></div>`;
    }).join("") + `</div>`;
  }

  // Rotulo curto do mes "YYYY-MM" -> "abr/26".
  const MESES_ABREV = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
  function rotuloMes(ym) {
    const [y, m] = String(ym).split("-");
    return `${MESES_ABREV[(Number(m) || 1) - 1]}/${String(y).slice(2)}`;
  }

  // Gráfico de colunas verticais com duas séries (leads x credenciamentos) por mês.
  function chartMensal(serie) {
    if (!serie || !serie.length) return '<div class="empty">Sem datas suficientes para a evolução mensal.</div>';
    const max = Math.max(1, ...serie.map(s => Math.max(s.leads, s.creds)));
    const cols = serie.map(s => {
      const hl = Math.round(s.leads / max * 100), hc = Math.round(s.creds / max * 100);
      return `<div class="vcol">
        <div class="vbars">
          <span class="vbar lead" style="height:${hl}%" title="${s.leads} lead(s) em ${rotuloMes(s.mes)}"><em>${s.leads || ""}</em></span>
          <span class="vbar cred" style="height:${hc}%" title="${s.creds} credenciamento(s) em ${rotuloMes(s.mes)}"><em>${s.creds || ""}</em></span>
        </div>
        <div class="vlbl">${rotuloMes(s.mes)}</div>
      </div>`;
    }).join("");
    return `<div class="vchart">${cols}</div>
      <div class="vleg">
        <span><i style="background:${hexCor("azul")}"></i>Leads (novas empresas)</span>
        <span><i style="background:${hexCor("verde")}"></i>Credenciamentos</span>
      </div>
      <div class="chart-nota">
        <p><i style="background:${hexCor("azul")}"></i><b>Leads</b> — empresas <b>novas</b> que entraram na prospecção no mês (topo do funil). Ainda não são parceiras.</p>
        <p><i style="background:${hexCor("verde")}"></i><b>Credenciamentos</b> — empresas que <b>concluíram o cadastro no VSM</b> (ganharam o Nº Cad Vivensis). É a conversão em parceiro.</p>
        <p class="obs">Um credenciamento pode vir de um lead de meses anteriores, então as duas barras de um mesmo mês <b>não são o mesmo grupo</b> de empresas — a distância entre elas é o seu ritmo de conversão.</p>
      </div>`;
  }

  // Bloco de CONVERSÃO (abaixo da Evolução mensal): duas leituras estratégicas da
  // mesma série mensal — (1) ACUMULADO leads x credenciamentos (visão de funil: de
  // tudo que entrou, quanto já virou parceiro) e (2) CONVERSÃO MENSAL % (ritmo:
  // credenciamentos ÷ leads do mês; pode passar de 100% quando o mês fecha
  // credenciamentos originados de leads anteriores — sinalizado com destaque).
  function chartConversao(serie) {
    if (!serie || !serie.length) return '<div class="empty">Sem dados suficientes para a conversão.</div>';
    // Acumulados + conversão mensal % a partir da série.
    let accL = 0, accC = 0;
    const pts = serie.map(s => {
      accL += (s.leads || 0); accC += (s.creds || 0);
      return { mes: s.mes, l: accL, c: accC, leads: s.leads || 0, creds: s.creds || 0,
               pct: (s.leads > 0) ? Math.round(s.creds / s.leads * 100) : null };
    });
    const g = pts[pts.length - 1];
    const pctGeral = g.l ? Math.round(g.c / g.l * 100) : 0;
    return `
      <div class="conv-geral">
        <div class="v">${pctGeral}%</div>
        <div class="l">Conversão geral do período — <b>${g.c}</b> credenciamentos de <b>${g.l}</b> leads acumulados</div>
      </div>
      <div class="conv-sub">1) Acumulado — de tudo que entrou, quanto já virou parceiro</div>
      ${svgFunilAcumulado(pts)}
      <div class="vleg">
        <span><i class="area" style="background:${hexCor("azul")}"></i>Leads acumulados (área)</span>
        <span><i style="background:${hexCor("verde")}"></i>Credenciamentos acumulados (linha)</span>
      </div>
      <div class="conv-sub">2) Conversão mensal — credenciamentos ÷ leads de cada mês</div>
      ${svgConversaoRitmo(pts)}
      <div class="chart-nota"><p class="obs">A linha pontilhada marca <b>100%</b>. Quando a conversão ultrapassa 100%, o mês fechou mais credenciamentos do que leads novos — converteu leads de meses anteriores. Leitura de <b>ritmo</b>, não de funil.</p></div>`;
  }

  // Posições X de n pontos num eixo (centraliza quando só há 1 mês).
  function eixoX(n, pl, iw) { return i => (n <= 1 ? pl + iw / 2 : pl + iw * i / (n - 1)); }

  // Gráfico 1 (combi): ÁREA azul suave = leads acumulados (fundo) + LINHA verde com
  // marcadores = credenciamentos acumulados por cima. Transmite o funil "fechando".
  function svgFunilAcumulado(pts) {
    const W = 680, H = 210, pl = 12, pr = 12, pt = 24, pb = 26;
    const iw = W - pl - pr, ih = H - pt - pb, base = pt + ih, n = pts.length;
    const yMax = Math.max(1, ...pts.map(p => p.l)); // leads é sempre o teto (acumulado)
    const X = eixoX(n, pl, iw), Y = v => pt + ih * (1 - v / yMax);
    const azul = hexCor("azul"), verde = hexCor("verde");
    let area = `M ${X(0).toFixed(1)} ${base.toFixed(1)}`;
    pts.forEach((p, i) => area += ` L ${X(i).toFixed(1)} ${Y(p.l).toFixed(1)}`);
    area += ` L ${X(n - 1).toFixed(1)} ${base.toFixed(1)} Z`;
    const lineLead = pts.map((p, i) => `${i ? "L" : "M"} ${X(i).toFixed(1)} ${Y(p.l).toFixed(1)}`).join(" ");
    const lineCred = pts.map((p, i) => `${i ? "L" : "M"} ${X(i).toFixed(1)} ${Y(p.c).toFixed(1)}`).join(" ");
    let marks = "";
    pts.forEach((p, i) => {
      const x = X(i), yc = Y(p.c), yl = Y(p.l);
      const pct = p.l ? Math.round(p.c / p.l * 100) : 0;
      marks += `<circle class="svg-dot cred" cx="${x.toFixed(1)}" cy="${yc.toFixed(1)}" r="3.6"><title>${rotuloMes(p.mes)}: ${p.c} credenciamentos de ${p.l} leads acumulados (${pct}%)</title></circle>`;
      marks += `<text class="svg-val cred" x="${x.toFixed(1)}" y="${(yc - 8).toFixed(1)}">${p.c}</text>`;
      marks += `<text class="svg-val lead" x="${x.toFixed(1)}" y="${(yl - 7).toFixed(1)}">${p.l}</text>`;
      marks += `<text class="svg-xlbl" x="${x.toFixed(1)}" y="${(H - 8).toFixed(1)}">${rotuloMes(p.mes)}</text>`;
    });
    return `<svg class="svgchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Acumulado de leads e credenciamentos">
      <path d="${area}" fill="${azul}" opacity="0.15"/>
      <path d="${lineLead}" fill="none" stroke="${azul}" stroke-width="1.5" opacity="0.55" stroke-linejoin="round"/>
      <path d="${lineCred}" fill="none" stroke="${verde}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
      ${marks}
    </svg>`;
  }

  // Gráfico 2 (ritmo): LINHA única da conversão % por mês + linha de referência
  // pontilhada em 100%. Sem barras/hachura — o cruzamento dos 100% fica elegante.
  function svgConversaoRitmo(pts) {
    const W = 680, H = 210, pl = 12, pr = 28, pt = 26, pb = 26;
    const iw = W - pl - pr, ih = H - pt - pb, n = pts.length;
    const vals = pts.map(p => p.pct).filter(v => v != null);
    const yMax = Math.max(120, ...vals.map(v => Math.ceil(v / 20) * 20)); // teto com folga, passo 20
    const X = eixoX(n, pl, iw), Y = v => pt + ih * (1 - v / yMax);
    const verde = hexCor("verde");
    const y100 = Y(100);
    const ref = `<line class="svg-ref" x1="${pl}" y1="${y100.toFixed(1)}" x2="${(W - pr).toFixed(1)}" y2="${y100.toFixed(1)}"/>
      <text class="svg-reflbl" x="${(W - pr + 4).toFixed(1)}" y="${(y100 + 3).toFixed(1)}">100%</text>`;
    let d = "", started = false, marks = "";
    pts.forEach((p, i) => {
      const x = X(i);
      marks += `<text class="svg-xlbl" x="${x.toFixed(1)}" y="${(H - 8).toFixed(1)}">${rotuloMes(p.mes)}</text>`;
      if (p.pct == null) { started = false; return; } // sem leads: quebra a linha
      const y = Y(p.pct), over = p.pct > 100;
      d += `${started ? "L" : "M"} ${x.toFixed(1)} ${y.toFixed(1)} `;
      started = true;
      marks += `<circle class="svg-mark${over ? " over" : ""}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4"><title>${rotuloMes(p.mes)}: ${p.pct}% — ${p.creds} credenciamentos ÷ ${p.leads} leads do mês${over ? " (ritmo acima de 100%: converteu leads de meses anteriores)" : ""}</title></circle>`;
      marks += `<text class="svg-val conv" x="${x.toFixed(1)}" y="${(y - 10).toFixed(1)}">${p.pct}%</text>`;
    });
    return `<svg class="svgchart" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Conversão mensal em porcentagem">
      ${ref}
      <path d="${d.trim()}" fill="none" stroke="${verde}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
      ${marks}
    </svg>`;
  }

  // Monta a querystring do Dashboard a partir dos filtros ativos (painelF). `over`
  // (opcional) fixa UMA categoria num único valor — usado pelo clique num card, que
  // significa "dentro dos filtros atuais, só este valor desta categoria". As chaves
  // de painelF são exatamente os nomes dos params aceitos por construirWhere.
  function painelQS(over) {
    const f = {
      origem: painelF.origem.slice(), pendencia: painelF.pendencia.slice(),
      status_vsm: painelF.status_vsm.slice(), status: painelF.status.slice(),
      responsavel: painelF.responsavel.slice(),
    };
    if (over && over.cat) f[over.cat] = [over.val];
    const p = new URLSearchParams();
    for (const k of ["origem", "pendencia", "status_vsm", "status", "responsavel"]) {
      if (f[k] && f[k].length) p.set(k, f[k].join(","));
    }
    return p.toString();
  }

  // Alterna um valor numa categoria de filtro (multi-seleção) e repinta o Dashboard.
  function painelToggle(cat, val) {
    const arr = painelF[cat];
    if (!arr) return;
    const i = arr.indexOf(val);
    if (i >= 0) arr.splice(i, 1); else arr.push(val);
    renderPainel();
  }
  function painelLimpar() {
    painelF = { origem: [], pendencia: [], status_vsm: [], status: [], responsavel: [] };
    renderPainel();
  }

  // Barra de filtros do Dashboard: um grupo de "chips" multi-seleção por categoria.
  function painelToolbar() {
    const chip = (cat, val, label, color) => {
      const on = (painelF[cat] || []).includes(val);
      return `<button type="button" class="pf-chip${on ? " on" : ""}"${on && color ? ` style="--pc:${color}"` : ""}
                aria-pressed="${on}" onclick="App.painelToggle('${cat}','${esc(val)}')">${esc(label)}</button>`;
    };
    const grupo = (titulo, cat, items) =>
      `<div class="pf-grupo"><span class="pf-lbl">${esc(titulo)}</span>
         <div class="pf-chips">${items.map(it => chip(cat, it.v, it.t, it.c)).join("")}</div></div>`;
    const nAtivos = Object.values(painelF).reduce((s, a) => s + a.length, 0);
    const consultores = (B.responsaveis || []).map(r => ({ v: r, t: r }));
    return `<div class="card wide pf-card"><div class="bd">
      <div class="pf-bar">
        ${grupo("Origem", "origem", [{ v: "VSM", t: "VSM", c: hexCor("azul") }, { v: "Formulario", t: "Formulário", c: "var(--brand2)" }, { v: "Outros", t: "Outros", c: "var(--muted)" }])}
        ${grupo("Status Vivensis", "pendencia", [{ v: "Falta treinar", t: "Falta treinar", c: hexCor("azul") }, { v: "Falta assinar contrato", t: "Falta assinar contrato", c: hexCor("laranja") }, { v: "Falta treinar e assinar contrato", t: "Falta treinar e assinar contrato", c: hexCor("vermelho") }, { v: "Sem pendência", t: "Sem pendência", c: hexCor("verde") }, { v: "Não cadastrado Vivensis", t: "Não cadastrado Vivensis", c: hexCor("cinza") }, { v: "Sem classificação", t: "Sem classificação", c: hexCor("amarelo") }])}
        ${grupo("Status VSM", "status_vsm", [{ v: "aprovado", t: "Aprovado", c: hexCor("verde") }, { v: "reprovado", t: "Reprovado", c: hexCor("vermelho") }, { v: "impossibilitado", t: "Impossibilitado", c: hexCor("laranja") }, { v: "pendente", t: "Pendente", c: hexCor("amarelo") }, { v: "nao cadastrado ainda", t: "Não cadastrado ainda", c: hexCor("cinza") }])}
        ${grupo("Status comercial", "status", B.status.map(s => ({ v: s, t: s, c: hexCor(corStatus(s)) })))}
        ${grupo("Consultor", "responsavel", consultores)}
      </div>
      <div class="pf-foot">
        <span class="pf-info">${nAtivos ? `${nAtivos} filtro${nAtivos === 1 ? "" : "s"} ativo${nAtivos === 1 ? "" : "s"} — os indicadores abaixo refletem só a seleção.` : "Sem filtros — visão geral de toda a operação."}</span>
        <button type="button" class="pf-clear" onclick="App.painelLimpar()"${nAtivos ? "" : " disabled"}>Limpar filtros</button>
      </div>
    </div></div>`;
  }

  async function renderPainel() {
    // O Painel é sempre a VISÃO GERAL da base — busca o dashboard sem filtros
    // (o DASH em memória pode estar filtrado pela tela do Mapa), mantendo tudo
    // coerente nesta aba.
    let d = DASH;
    // Dashboard dinâmico: respeita os filtros interativos (painelF). Sem filtro, a
    // querystring é vazia e volta a visão geral de toda a operação.
    try { d = await (await fetch("/api/dashboard?" + painelQS())).json(); } catch { d = DASH; }
    if (!d) return;
    // Resumo geral em blocos (origem, status Vivensis, status VSM e status comercial).
    // Cada card é clicável: abre a lista dos registros que o compõem (mesma regra de
    // contagem no backend, via /api/empresas), JÁ com os filtros do Dashboard
    // aplicados. `cR` recebe a CATEGORIA e o VALOR do card: ao clicar, o drill usa os
    // filtros atuais com essa categoria fixada no valor do card (Total = sem fixar).
    const ps = d.por_status || {};
    const cR = (v, label, cat, val, color) =>
      `<div class="stat clic" tabindex="0" role="button" aria-label="${esc(label)}: ${v} — ver registros"
            onclick="App.drillResumo('${esc(label)}','${cat || ""}','${esc(val || "")}')"
            onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();this.click()}">
         <div class="v"${color ? ` style="color:${color}"` : ""}>${v}</div><div class="l">${esc(label)}</div></div>`;
    const blocoOrigem = [
      cR(d.total || 0, "Total", "", "", ""),
      cR(d.origem_vsm || 0, "VSM", "origem", "VSM", hexCor("azul")),
      cR(d.origem_formulario || 0, "Formulário", "origem", "Formulario", "var(--brand2)"),
      cR(d.origem_outros || 0, "Outros", "origem", "Outros", "var(--muted)"),
    ].join("");
    const blocoVivensis = [
      cR(d.pend_treinar || 0, "Falta treinar", "pendencia", "Falta treinar", hexCor("azul")),
      cR(d.pend_contrato || 0, "Falta assinar contrato", "pendencia", "Falta assinar contrato", hexCor("laranja")),
      cR(d.pend_treinar_contrato || 0, "Falta treinar e assinar contrato", "pendencia", "Falta treinar e assinar contrato", hexCor("vermelho")),
      cR(d.sem_pendencia || 0, "Sem pendência", "pendencia", "Sem pendência", hexCor("verde")),
      cR(d.pend_nao_cadastrado || 0, "Não cadastrado Vivensis", "pendencia", "Não cadastrado Vivensis", hexCor("cinza")),
      cR(d.pend_sem_classificacao || 0, "Sem classificação", "pendencia", "Sem classificação", hexCor("amarelo")),
    ].join("");
    const blocoVsm = [
      cR(d.vsm_aprovado || 0, "Aprovado", "status_vsm", "aprovado", hexCor("verde")),
      cR(d.vsm_reprovado || 0, "Reprovado", "status_vsm", "reprovado", hexCor("vermelho")),
      cR(d.vsm_impossibilitado || 0, "Impossibilitado", "status_vsm", "impossibilitado", hexCor("laranja")),
      cR(d.vsm_pendente || 0, "Pendente", "status_vsm", "pendente", hexCor("amarelo")),
      cR(d.vsm_nao_cadastrado || 0, "Não cadastrado ainda", "status_vsm", "nao cadastrado ainda", hexCor("cinza")),
    ].join("");
    const blocoComercial = B.status
      .map(s => cR(ps[s] || 0, s, "status", s, hexCor(corStatus(s))))
      .join("");
    const statusData = B.status.map(s => [s, d.por_status[s] || 0]).filter(x => x[1] > 0);
    const ufData = B.ufs.map(u => [u, d.por_uf[u] || 0]);
    // Vendas (soma de vendas_vsm) por estado (só UF com venda, maior→menor) e por
    // consultor (os 5 de EQUIPE_VENDAS, maior→menor; mantém quem está zerado).
    const vendaUf = (B.ufs.map(u => [u, (d.vendas_por_uf && d.vendas_por_uf[u]) || 0]))
      .filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    const vendaCons = Object.entries(d.vendas_por_consultor || {}).sort((a, b) => b[1] - a[1]);
    // Cards de venda (mesmo visual dos quadros de resumo, mas NÃO clicáveis: o número
    // é SOMA de vendas_vsm, não contagem de registros — não casaria com um drill).
    const vCard = (v, label, color) =>
      `<div class="stat"><div class="v"${color ? ` style="color:${color}"` : ""}>${v}</div><div class="l">${esc(label)}</div></div>`;
    const blocoVendaUf = vendaUf.map(([uf, v]) => vCard(v, uf, hexCor("verde"))).join("");
    const blocoVendaCons = vendaCons.map(([nome, v]) => vCard(v, nome, hexCor("azul"))).join("");
    // Totais exibidos no cabeçalho de cada quadro (soma das vendas mostradas).
    const totalVendaUf = vendaUf.reduce((s, x) => s + x[1], 0);
    const totalVendaCons = vendaCons.reduce((s, x) => s + x[1], 0);
    const segData = Object.entries(d.por_segmento);
    const faixaData = (B.faixas_potencial || []).map(f => [f, (d.por_faixa && d.por_faixa[f]) || 0]);
    if (d.sem_faixa) faixaData.push(["Sem classificação", d.sem_faixa]);
    $("view-painel").innerHTML = `
      ${painelToolbar()}
      <div class="resumo-quad">
        <div class="card quad"><div class="hd"><h2>Origem dos leads${infoIco("De onde vêm os leads mapeados. VSM = portal Vivensis (origem VSM); Formulário = cadastro de credenciamento; Outros = prospecção, indicação e demais origens. Clique num card para ver os registros.", "Origem dos leads")}</h2></div><div class="bd">
          <div class="statgrid">${blocoOrigem}</div>
        </div></div>
        <div class="card quad"><div class="hd"><h2>Status Vivensis${infoIco("Pendência de treino/contrato do parceiro. Origem VSM: lida da Capilaridade; origem Formulário: do consolidado Oficial (coluna BM). Cada ficha conta em um único balde (somam o total): 'Falta treinar', 'Falta assinar contrato' e 'Falta treinar e assinar contrato' são distintos; 'Sem pendência' = etapas concluídas; 'Não cadastrado Vivensis' = leads de outras origens (nem VSM nem Formulário); 'Sem classificação' = pendência ainda não conhecida (ex.: formulário aguardando o sync da coluna BM). Clique para ver os registros.", "Status Vivensis")}</h2></div><div class="bd">
          <div class="statgrid" style="grid-template-columns:repeat(3,1fr)">${blocoVivensis}</div>
        </div></div>
        <div class="card quad"><div class="hd"><h2>Status VSM${infoIco("Situação de aprovação no VSM, por origem: Formulário = coluna BF do consolidado Oficial (Aprovado/Reprovado/Impossibilitado/Pendente/Não cadastrado ainda); VSM = Aprovado quando consta na Capilaridade; Outras origens = Não cadastrado ainda. Clique para ver os registros.", "Status VSM")}</h2></div><div class="bd">
          <div class="statgrid" style="grid-template-columns:repeat(5,1fr)">${blocoVsm}</div>
        </div></div>
        <div class="card quad"><div class="hd"><h2>Status comercial${infoIco("Distribuição dos parceiros nas etapas de acompanhamento comercial (Follow-up). Clique num card para ver os registros.", "Status comercial")}</h2></div><div class="bd">
          <div class="statgrid" style="grid-template-columns:repeat(5,1fr)">${blocoComercial}</div>
        </div></div>
        <div class="card quad"><div class="hd"><h2>Venda por estado${infoIco("Soma das vendas Starlink concluídas (campo de vendas do portal VSM) das empresas de cada estado. Mostra só estados com ao menos uma venda, do maior para o menor.", "Venda por estado")}</h2><span class="hd-sum" style="color:${hexCor("verde")}"><small>total</small>${totalVendaUf}</span></div><div class="bd">
          ${blocoVendaUf ? `<div class="statgrid" style="grid-template-columns:repeat(4,1fr)">${blocoVendaUf}</div>` : '<div class="empty">Nenhuma venda registrada ainda.</div>'}
        </div></div>
        <div class="card quad"><div class="hd"><h2>Venda por consultor${infoIco("Soma das vendas Starlink concluídas (portal VSM) das empresas da carteira de cada consultor (Leandro, Ronaldo, Luis Carlos, Mateus e Sunamita). Demais responsáveis não entram neste recorte.", "Venda por consultor")}</h2><span class="hd-sum" style="color:${hexCor("azul")}"><small>total</small>${totalVendaCons}</span></div><div class="bd">
          ${blocoVendaCons ? `<div class="statgrid" style="grid-template-columns:repeat(5,1fr)">${blocoVendaCons}</div>` : '<div class="empty">Nenhuma venda registrada para estes consultores ainda.</div>'}
        </div></div>
      </div>
      <div class="card"><div class="hd"><h2>Por status comercial${infoIco("Distribuição das empresas por etapa do funil comercial.", "Por status comercial")}</h2></div><div class="bd">${statusData.length ? chart(statusData, l => hexCor(corStatus(l))) : '<div class="empty">Sem dados.</div>'}</div></div>
      <div class="card"><div class="hd"><h2>Distribuição por estado</h2></div><div class="bd">${chart(ufData, () => "var(--accent)")}</div></div>
      <div class="card"><div class="hd"><h2>Cobertura VSM por estado${infoIco("Quanto do universo de revendas do portal Vivensis/VSM já está mapeado na base, por estado. Barra = mapeadas ÷ universo conhecido.", "Cobertura VSM")}</h2></div><div class="bd">
        ${chartCobertura(d.cobertura_vsm)}
        <div class="l" style="opacity:.7;margin-top:8px">${d.mapeadas_vsm_total || 0} de ${d.universo_vsm_total || 0} revendas do VSM mapeadas.</div>
      </div></div>
      <div class="card"><div class="hd"><h2>Captação por formulário por estado${infoIco("Empresas captadas pelo formulário de credenciamento (origem = Formulário), por estado. Barra = volume relativo ao maior estado; % = participação no total captado por formulário.", "Captação por formulário")}</h2></div><div class="bd">
        ${chartOrigemForms(d.cobertura_vsm)}
        <div class="l" style="opacity:.7;margin-top:8px">${(d.cobertura_vsm || []).reduce((s, c) => s + (c.formulario || 0), 0)} empresas captadas pelo formulário de credenciamento (origem = Formulário).</div>
      </div></div>
      <div class="card"><div class="hd"><h2>Por potencial de vendas/mês${infoIco("Quantas empresas há em cada faixa de potencial de venda. 'Sem classificação' = ainda sem faixa definida.", "Por potencial")}</h2></div><div class="bd">${faixaData.some(x => x[1] > 0) ? chart(faixaData, l => (B.faixa_hex && B.faixa_hex[l]) || "var(--muted)", { foraDaEscala: ["Sem classificação"] }) : '<div class="empty">Nenhuma empresa classificada por potencial ainda.</div>'}</div></div>
      <div class="card"><div class="hd"><h2>Por segmento</h2></div><div class="bd">${segData.length ? chart(segData, () => "var(--brand2)") : '<div class="empty">Sem segmentos informados.</div>'}</div></div>
      <div class="card wide"><div class="hd"><h2>Evolução mensal${infoIco("Novas empresas (leads) adicionadas e credenciamentos no VSM concluídos a cada mês. Os credenciamentos vêm da planilha oficial (coluna \"Cadastro feito em:\") e são contados pelo mês do cadastro, não da importação.", "Evolução mensal")}</h2></div><div class="bd">${chartMensal(d.serie_mensal)}</div></div>
      <div class="card wide"><div class="hd"><h2>Conversão de leads em credenciamentos${infoIco("Duas leituras da mesma série: o ACUMULADO mostra, de tudo que entrou, quanto já virou parceiro (visão de funil); a CONVERSÃO MENSAL mostra o ritmo mês a mês (credenciamentos ÷ leads do mês).", "Conversão")}</h2></div><div class="bd">${chartConversao(d.serie_mensal)}</div></div>`;
  }

  // Drill-down de um card do Resumo geral: abre a lista dos registros que compõem
  // aquele número. Busca em /api/empresas com a MESMA querystring que o backend usa
  // para contar (construirWhere), então a contagem do card bate com o que abre.
  // `params` é a querystring (vazia = base inteira). Clicar numa linha fecha o modal
  // e abre a ficha (respeita permissão de carteira — o backend decide o que devolve).
  async function drillResumo(titulo, cat, val) {
    // Mantém os filtros do Dashboard e, se o card tem categoria, fixa-a no valor dele
    // (Total não tem categoria → usa só os filtros atuais). Mesma querystring que o
    // backend conta, então a lista bate com o número do card.
    const qs = painelQS(cat ? { cat, val } : null);
    abrirModal(titulo, `<div class="empty">Carregando registros…</div>`);
    let lista;
    try { lista = await (await fetch("/api/empresas?" + qs)).json(); }
    catch (e) { $("modal-b").innerHTML = `<div class="empty">Não foi possível carregar os registros.</div>`; return; }
    if (!Array.isArray(lista) || !lista.length) {
      $("modal-b").innerHTML = `<div class="empty">Nenhum registro para este indicador.</div>`;
      return;
    }
    const rows = lista.map(e => {
      const local = [cidadeCurta(e.cidade), e.uf].filter(Boolean).join(" · ") || "—";
      return `<tr onclick="App.fecharModal();App.abrirFicha(${e.id})">
        <td class="c-nome">${esc(e.nome_fantasia || e.razao_social || "—")}</td>
        <td class="c-loc" title="${esc(e.cidade || "")}">${esc(local)}</td>
        <td><span class="badge"><span class="d" style="background:${e.cor_hex}"></span>${esc(e.status || "")}</span></td>
        <td class="c-resp">${esc(e.responsavel || "—")}</td>
      </tr>`;
    }).join("");
    $("modal-tt").textContent = `${titulo} — ${lista.length} registro${lista.length === 1 ? "" : "s"}`;
    $("modal-b").innerHTML =
      `<div class="drill-wrap"><table class="tbl-emp drill"><thead><tr>
         <th>Empresa</th><th>Cidade/UF</th><th>Status</th><th>Responsável</th></tr></thead>
         <tbody>${rows}</tbody></table></div>`;
  }

  function view(v) {
    // Bloqueio de acesso à aba Gerencial (defesa em profundidade: estado/URL).
    if (v === "gerencial" && !(ME && (ME.perm_gerencial || ME.admin))) v = "mapa";
    // Conciliação: mesmo acesso do Gerencial (admin ou permissão gerencial).
    if (v === "concil" && !(ME && (ME.perm_gerencial || ME.admin))) v = "mapa";
    const views = { mapa: "view-mapa", painel: "view-painel", followup: "view-followup", prospec: "view-prospec", produtividade: "view-produtividade", rota: "view-rota", gerencial: "view-gerencial", concil: "view-concil" };
    Object.entries(views).forEach(([k, id]) => { const el = $(id); if (el) el.classList.toggle("hidden", k !== v); });
    ["mapa", "painel", "followup", "prospec", "produtividade", "rota", "gerencial", "concil"].forEach(k => { const t = $("tab-" + k); if (t) t.classList.toggle("on", k === v); });
    if (v === "painel") renderPainel();
    if (v === "followup") carregarFollowUp();
    if (v === "prospec") initProspec();
    if (v === "produtividade") renderProdutividade();
    if (v === "rota") renderRota();
    if (v === "gerencial") carregarGerencial();
    if (v === "concil") carregarConciliacao();
    fecharNav();  // fecha o menu móvel ao trocar de aba
    navTab = v; navSalvar();  // persiste a aba ativa (hash + localStorage)
  }

  // ==================== PRODUTIVIDADE DOS PARCEIROS ====================
  // Visao NATIVA, consolidada a partir da MESMA base das abas Mapa e Follow-up
  // (tabela empresas) — sem nova base, sem duplicar registros, sem fonte paralela.
  //   Produtivo (qualifica)  = ja_vendeu=1  -> IDÊNTICO ao filtro "Já fez venda?" do
  //                            Mapa e ao "Já venderam" do Dashboard (nenhuma divergência).
  //   Quantidade de vendas    = vendas_vsm   -> "Vendas Concluídas" (VSM/Capilaridade),
  //                            o único número de vendas efetivamente registrado por
  //                            parceiro na base. Pré-vendas/cadastros NÃO contam.
  // Fonte de dados: GET /api/empresas?vendeu=1 (mesmo endpoint/where do Mapa). Assim os
  // números batem sempre com as outras abas e se atualizam sozinhos a cada nova venda.
  // Deduplicação por ficha (empresas já é unificada por CNPJ/ID VSM — ver conciliação),
  // então cada parceiro entra UMA vez. O Power BI (funil pré-venda→habilitação) fica
  // como seção secundária, pois essas etapas ainda não existem na base.
  const PBI_PRODUTIVIDADE_URL = "https://app.powerbi.com/view?r=eyJrIjoiYjliNzQ2NDgtMGVkNy00NDg5LWEzMWQtNzEzMjdiZGNkODk0IiwidCI6IjdmZjk1OTlhLWY3NTItNDNlNC04YWRmLWFlZTQ1MTgyOWMxZCJ9";
  let prodMontado = false;   // shell montado uma vez (evita recarregar o iframe)
  let PROD = [];             // cache dos parceiros produtivos (fetch de /api/empresas?vendeu=1)
  let INST = [];             // cache instaladores SEM vendas (/api/empresas?instalou_sem_venda=1)
  let prodF = { uf: "", cidade: "", cons: "", q: "" };
  let instF = { uf: "", cidade: "", cons: "", q: "" };  // filtros próprios da relação de instaladores
  let prodSortKey = "vendas";  // vendas | instal | nome
  const prodNome = (e) => (e.nome_fantasia || e.razao_social || "(sem nome)");
  const prodVendas = (e) => Number(e.vendas_vsm) || 0;
  const prodInstal = (e) => Number(e.instalacoes_vsm) || 0;

  function renderProdutividade() {
    if (!prodMontado) { prodMontarShell(); prodMontado = true; }
    prodCarregar();  // re-busca a cada abertura => sempre reflete novas vendas
  }

  function prodMontarShell() {
    $("view-produtividade").innerHTML = `
      <div class="card wide">
        <div class="hd">
          <h2>Produtividade dos parceiros${infoIco("Parceiros que já realizaram ao menos uma venda efetivamente registrada. Mesma base do Mapa e do Follow-up (campo 'Já fez venda?'). A quantidade por parceiro é 'Vendas Concluídas' (VSM). Pré-vendas e cadastros não entram. Atualiza automaticamente conforme novas vendas são registradas.", "Produtividade dos parceiros")}</h2>
          <span class="map-ctx">Consolidado dos parceiros que <b>efetivamente venderam</b> · mesma fonte do Mapa e do Follow-up · quantidade = Vendas Concluídas (VSM)</span>
          <button class="btn" style="margin-left:auto;background:var(--soft);color:var(--brand)" onclick="App.prodExport()" data-tip="Baixa em Excel (CSV) a tabela de parceiros produtivos com os filtros atuais aplicados.">Exportar Excel</button>
        </div>
        <div class="bd">
          <div class="statgrid" id="prod-kpis"><div class="empty">Carregando…</div></div>
          <div class="statgrid prod-estados" id="prod-uf" title="Parceiros produtivos por estado — clique para filtrar a tabela"></div>
        </div>
      </div>

      <section class="card wide prod-tablecard">
        <div class="hd">
          <h2 id="prod-tt">Ranking de parceiros</h2>
          <div class="prod-filtros">
            <select id="prod-f-uf" onchange="App.prodFiltrar('uf')" title="Filtrar por estado"></select>
            <select id="prod-f-cidade" onchange="App.prodFiltrar()" title="Filtrar por cidade"></select>
            <select id="prod-f-cons" onchange="App.prodFiltrar()" title="Filtrar por consultor"></select>
            <input id="prod-f-q" type="search" placeholder="Buscar parceiro, CNPJ, ID VSM…" oninput="App.prodFiltrar()">
            <button class="lnk" onclick="App.prodLimpar()">limpar</button>
          </div>
        </div>
        <div class="bd" id="prod-tbl"><div class="empty">Carregando…</div></div>
      </section>

      <section class="card wide prod-tablecard" id="prod-inst-sec">
        <div class="hd">
          <h2 id="inst-tt">Instaladores sem vendas${infoIco("Parceiros que já instalaram pelo menos uma antena (Instalações Executadas/VSM) mas ainda não têm nenhuma venda concluída registrada. Mesma base e regras da aba Produtividade — recorte inverso ao ranking: já demonstraram capacidade operacional de instalação, mas ainda não converteram em venda própria. Parceiros sem qualquer movimentação não entram.", "Instaladores sem vendas")}</h2>
          <div class="prod-filtros">
            <select id="inst-f-uf" onchange="App.instFiltrar('uf')" title="Filtrar por estado"></select>
            <select id="inst-f-cidade" onchange="App.instFiltrar()" title="Filtrar por cidade"></select>
            <select id="inst-f-cons" onchange="App.instFiltrar()" title="Filtrar por consultor"></select>
            <input id="inst-f-q" type="search" placeholder="Buscar parceiro, CNPJ, ID VSM…" oninput="App.instFiltrar()">
            <button class="lnk" onclick="App.instLimpar()">limpar</button>
            <button class="btn" style="background:var(--soft);color:var(--brand)" onclick="App.instExport()" data-tip="Baixa em Excel (CSV) a relação de instaladores sem vendas com os filtros atuais aplicados.">Exportar Excel</button>
          </div>
        </div>
        <div class="bd" id="inst-tbl"><div class="empty">Carregando…</div></div>
      </section>

      <details class="card wide prod-pbi">
        <summary>Funil detalhado por etapa — Power BI (pré-venda → processamento → elegível → habilitação)${infoIco("Visão complementar do funil comercial, ao vivo do Power BI. Essas etapas (pré-venda no Vivensis, processamento e elegibilidade na Starlink, antenas habilitadas) ainda não existem na base do sistema — por isso vêm direto da origem. A visão nativa acima cobre as vendas efetivamente registradas.", "Funil Power BI")}</summary>
        <div class="bd">
          <span class="map-ctx" style="margin-bottom:10px">Fonte: relatório Power BI (dados Vivensis/Starlink), atualizado na origem · <a href="${PBI_PRODUTIVIDADE_URL}" target="_blank" rel="noopener noreferrer">abrir em nova aba ↗</a></span>
          <div class="pbi-wrap">
            <iframe title="Funil de produtividade — Power BI" src="${PBI_PRODUTIVIDADE_URL}" allowfullscreen loading="lazy" referrerpolicy="no-referrer"></iframe>
          </div>
        </div>
      </details>`;
  }

  async function prodCarregar() {
    // Dois recortes da MESMA base (tabela empresas), buscados em paralelo:
    //   vendeu=1            -> parceiros produtivos (ranking de vendas)
    //   instalou_sem_venda  -> instaladores com antena(s) e nenhuma venda concluída
    try {
      const [p, i] = await Promise.all([
        fetch("/api/empresas?vendeu=1").then(r => r.json()),
        fetch("/api/empresas?instalou_sem_venda=1").then(r => r.json()),
      ]);
      PROD = p; INST = i;
    } catch { PROD = []; INST = []; }
    if (!Array.isArray(PROD)) PROD = [];
    if (!Array.isArray(INST)) INST = [];
    // Popular selects de filtro (estado e consultor) a partir dos próprios produtivos.
    const ufs = [...new Set(PROD.map(e => (e.uf || "").toUpperCase()).filter(Boolean))].sort();
    const cons = [...new Set(PROD.map(e => e.responsavel).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
    const selUf = $("prod-f-uf"), selCo = $("prod-f-cons");
    if (selUf) selUf.innerHTML = `<option value="">Todos os estados</option>` + ufs.map(u => `<option value="${esc(u)}"${prodF.uf === u ? " selected" : ""}>${esc(u)}</option>`).join("");
    if (selCo) selCo.innerHTML = `<option value="">Todos os consultores</option>` + cons.map(x => `<option value="${esc(x)}"${prodF.cons === x ? " selected" : ""}>${esc(x)}</option>`).join("");
    prodPopularCidades();
    prodAplicar();
    instCarregar();
  }

  // Cidades dependem do estado selecionado (só as que têm parceiro produtivo).
  function prodPopularCidades() {
    const sel = $("prod-f-cidade"); if (!sel) return;
    const base = prodF.uf ? PROD.filter(e => (e.uf || "").toUpperCase() === prodF.uf) : PROD;
    const cidades = [...new Set(base.map(e => (e.cidade || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
    if (!cidades.includes(prodF.cidade)) prodF.cidade = "";
    sel.innerHTML = `<option value="">Todas as cidades</option>` + cidades.map(c => `<option value="${esc(c)}"${prodF.cidade === c ? " selected" : ""}>${esc(c)}</option>`).join("");
  }

  function prodFiltrar(origem) {
    prodF.uf = ($("prod-f-uf") || {}).value || "";
    prodF.cons = ($("prod-f-cons") || {}).value || "";
    prodF.q = (($("prod-f-q") || {}).value || "").trim().toLowerCase();
    if (origem === "uf") { prodF.cidade = ""; prodPopularCidades(); }
    prodF.cidade = ($("prod-f-cidade") || {}).value || "";
    prodAplicar();
  }

  function prodLimpar() {
    prodF = { uf: "", cidade: "", cons: "", q: "" };
    const u = $("prod-f-uf"), c = $("prod-f-cons"), q = $("prod-f-q");
    if (u) u.value = ""; if (c) c.value = ""; if (q) q.value = "";
    prodPopularCidades();
    prodAplicar();
  }

  // Clique num estado do painel de distribuição = alterna o filtro de UF.
  function prodUf(uf) {
    prodF.uf = (prodF.uf === uf ? "" : uf);
    prodF.cidade = "";
    const sel = $("prod-f-uf"); if (sel) sel.value = prodF.uf;
    prodPopularCidades();
    prodAplicar();
  }

  function prodSort(key) { prodSortKey = key; prodAplicar(); }

  // Aplica os filtros do ranking (estado/cidade/consultor/busca) a QUALQUER lista —
  // usado tanto nos parceiros produtivos (PROD) quanto nos instaladores sem venda
  // (INST), para o card "Antenas instaladas" somar a base inteira sob o mesmo recorte.
  function aplicarFiltrosProd(lista) {
    return lista.filter(e => {
      if (prodF.uf && (e.uf || "").toUpperCase() !== prodF.uf) return false;
      if (prodF.cidade && (e.cidade || "").trim() !== prodF.cidade) return false;
      if (prodF.cons && (e.responsavel || "") !== prodF.cons) return false;
      if (prodF.q) {
        const alvo = `${prodNome(e)} ${e.razao_social || ""} ${e.cnpj || ""} ${e.id_vsm || ""} ${e.cidade || ""}`.toLowerCase();
        if (!alvo.includes(prodF.q)) return false;
      }
      return true;
    });
  }
  function prodFiltrados() { return aplicarFiltrosProd(PROD); }

  function prodAplicar() {
    const lista = prodFiltrados();
    prodRenderKPIs(lista);
    prodRenderUF();          // distribuição por estado = SEMPRE o total (navegação)
    prodRenderTabela(lista);
  }

  function prodRenderKPIs(lista) {
    const nP = lista.length;
    const totV = lista.reduce((s, e) => s + prodVendas(e), 0);
    const media = nP ? (Math.round((totV / nP) * 10) / 10) : 0;
    // "Antenas instaladas" = TODAS as instalações da base (VSM), não só as de quem
    // vendeu. Soma dois grupos sob o mesmo filtro, sem dupla contagem (dedupe por id):
    //   instVend = instalações dos parceiros que venderam (ja_vendeu=1)
    //   instSemV = instalações de instaladores SEM venda própria (antena, zero venda)
    // Sem filtro: 1.331 (venderam) + 621 (sem venda) = 1.952 na base inteira.
    const instVend = lista.reduce((s, e) => s + prodInstal(e), 0);
    const vistos = new Set(lista.map(e => e.id));
    const instSemV = aplicarFiltrosProd(INST)
      .filter(e => !vistos.has(e.id))
      .reduce((s, e) => s + prodInstal(e), 0);
    const totI = instVend + instSemV;
    const stats = [
      ["Parceiros com vendas", nP, ""],
      ["Total de vendas", totV, hexCor("verde")],
      ["Média por parceiro", media, ""],
    ];
    const el = $("prod-kpis"); if (!el) return;
    const subInst = instSemV > 0
      ? `<div class="stat-sub" title="Antenas instaladas por parceiros que ainda não têm nenhuma venda concluída (VSM) — contadas aqui, mas fora do ranking de vendas.">${instSemV} de instaladores sem venda própria</div>`
      : "";
    const cardInst = `<div class="stat" title="Total de antenas instaladas (VSM) na base inteira: ${instVend} de parceiros que venderam + ${instSemV} de instaladores sem venda própria.">
      <div class="v" style="color:${hexCor("azul")}">${totI}</div>
      <div class="l">Antenas instaladas</div>${subInst}
    </div>`;
    el.innerHTML = stats.map(s => `<div class="stat"><div class="v"${s[2] ? ` style="color:${s[2]}"` : ""}>${s[1]}</div><div class="l">${esc(s[0])}</div></div>`).join("")
      + cardInst
      + prodInstKpiHTML()
      + prodPodiumHTML(lista);
  }

  // Card independente do ranking: total de instaladores sem vendas (base inteira,
  // não reage aos filtros do ranking). Clique rola até a relação detalhada.
  function prodInstKpiHTML() {
    return `<div class="stat prod-inst-kpi" onclick="App.instScroll()" title="Parceiros com antena(s) instalada(s) e nenhuma venda concluída — clique para ver a relação">
      <div class="v" style="color:${hexCor("amarelo")}">${INST.length}</div>
      <div class="l">Instaladores sem vendas</div>
    </div>`;
  }

  function prodPodiumHTML(lista) {
    const top3 = lista.slice().sort((a, b) => prodVendas(b) - prodVendas(a)).slice(0, 3);
    if (!top3.length || prodVendas(top3[0]) <= 0) return "";
    const medalhas = [
      { pos: "1º", rotulo: "Maior volume", grad: "linear-gradient(145deg,#f7d774,#caa02e)", anel: "#b8860b" },
      { pos: "2º", rotulo: "Vice-líder",   grad: "linear-gradient(145deg,#e4e7ec,#b4bac4)", anel: "#9aa0ac" },
      { pos: "3º", rotulo: "Terceiro",     grad: "linear-gradient(145deg,#e0a579,#b4703a)", anel: "#a66632" },
    ];
    return top3.map((e, i) => {
      const m = medalhas[i];
      const v = prodVendas(e);
      const nome = prodNome(e);
      const uf = (e.uf || "").toUpperCase();
      const cidade = (e.cidade || "").trim();
      const local = [cidade, uf].filter(Boolean).join(" · ");
      return `<div class="stat podium-card podium-${i + 1}" title="${esc(nome)}${local ? " — " + esc(local) : ""}">
        <span class="podium-medal" style="background:${m.grad};box-shadow:inset 0 0 0 2px ${m.anel}">${m.pos}</span>
        <div class="podium-info">
          <div class="podium-rotulo">${m.rotulo}</div>
          <div class="podium-nome" title="${esc(nome)}">${esc(nome)}</div>
          <div class="podium-sub">${v} venda${v === 1 ? "" : "s"}${local ? ` · ${esc(local)}` : ""}</div>
        </div>
      </div>`;
    }).join("");
  }

  function prodRenderUF() {
    const el = $("prod-uf"); if (!el) return;
    const porUf = {};
    for (const e of PROD) {
      const uf = (e.uf || "").toUpperCase(); if (!uf) continue;
      (porUf[uf] = porUf[uf] || { n: 0, v: 0 }).n += 1;
      porUf[uf].v += prodVendas(e);
    }
    const linhas = Object.entries(porUf).sort((a, b) => b[1].n - a[1].n);
    if (!linhas.length) { el.innerHTML = `<div class="empty">Sem parceiros com vendas.</div>`; return; }
    const maxN = Math.max(...linhas.map(x => x[1].n));
    el.innerHTML = linhas.map(([uf, o]) => {
      const pct = maxN ? Math.round((o.n / maxN) * 100) : 0;
      const on = prodF.uf === uf ? " on" : "";
      return `<button class="stat prod-ufcard${on}" onclick="App.prodUf('${esc(uf)}')" title="${o.n} parceiro(s) · ${o.v} venda(s) — clique para filtrar">
        <div class="pu-head"><span class="pu-uf">${esc(uf)}</span><span class="v">${o.n}</span></div>
        <div class="l">Parceiros produtivos</div>
        <span class="pu-bar"><i style="width:${pct}%"></i></span>
      </button>`;
    }).join("");
  }

  function prodRenderTabela(lista) {
    const el = $("prod-tbl"); if (!el) return;
    const ord = lista.slice().sort((a, b) => {
      if (prodSortKey === "nome") return prodNome(a).localeCompare(prodNome(b), "pt-BR");
      if (prodSortKey === "instal") return prodInstal(b) - prodInstal(a) || prodVendas(b) - prodVendas(a);
      return prodVendas(b) - prodVendas(a) || prodInstal(b) - prodInstal(a);
    });
    const tt = $("prod-tt");
    if (tt) tt.textContent = `Ranking de parceiros (${ord.length})${prodF.uf ? " · " + prodF.uf : ""}`;
    if (!ord.length) { el.innerHTML = `<div class="empty">Nenhum parceiro com vendas para os filtros atuais.</div>`; return; }
    const seta = (k) => prodSortKey === k ? ' <span class="pth-on">▾</span>' : "";
    const rows = ord.map((e, i) => {
      const conv = prodVendas(e) > 0 ? Math.round((prodInstal(e) / prodVendas(e)) * 100) : null;
      return `<tr onclick="App.abrirFicha(${e.id})" title="Abrir ficha de ${esc(prodNome(e))}">
        <td class="pt-rk">${i + 1}</td>
        <td class="pt-nome">${esc(prodNome(e))}</td>
        <td>${esc(e.id_vsm || "—")}</td>
        <td>${esc(e.cidade || "—")}</td>
        <td class="pt-uf">${esc((e.uf || "").toUpperCase() || "—")}</td>
        <td>${esc(e.responsavel || "—")}</td>
        <td class="pt-num pt-v">${prodVendas(e)}</td>
        <td class="pt-num">${prodInstal(e)}${conv != null ? ` <span class="pt-conv" title="Instalações ÷ vendas">(${conv}%)</span>` : ""}</td>
      </tr>`;
    }).join("");
    el.innerHTML = `<div class="prod-tblwrap"><table class="prod-table">
      <thead><tr>
        <th class="pt-rk">#</th>
        <th class="pt-sort" onclick="App.prodSort('nome')">Parceiro${seta("nome")}</th>
        <th>ID VSM</th><th>Cidade</th><th>UF</th><th>Consultor</th>
        <th class="pt-num pt-sort" onclick="App.prodSort('vendas')">Vendas${seta("vendas")}</th>
        <th class="pt-num pt-sort" onclick="App.prodSort('instal')">Instalações${seta("instal")}</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  }

  // CNPJ 00.000.000/0000-00 (só formata quando tem 14 dígitos; senão devolve como está).
  function prodFmtCnpj(v) {
    const d = String(v || "").replace(/\D/g, "");
    if (d.length !== 14) return v || "";
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  }

  // Export Excel-friendly: CSV com BOM (acentos corretos no Excel) e separador ';'.
  function prodExport() {
    const ord = prodFiltrados().slice().sort((a, b) => prodVendas(b) - prodVendas(a) || prodInstal(b) - prodInstal(a));
    if (!ord.length) { toast("Nada para exportar com os filtros atuais."); return; }
    const head = ["Parceiro", "CNPJ", "ID VSM", "Cidade", "UF", "Consultor", "Vendas (concluídas)", "Antenas instaladas"];
    const cell = (s) => `"${String(s == null ? "" : s).replace(/"/g, '""')}"`;
    const linhas = ord.map(e => [
      prodNome(e), prodFmtCnpj(e.cnpj), e.id_vsm || "", e.cidade || "", (e.uf || "").toUpperCase(),
      e.responsavel || "", prodVendas(e), prodInstal(e),
    ].map(cell).join(";"));
    const csv = "﻿" + [head.map(cell).join(";"), ...linhas].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "produtividade-parceiros.csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(`${ord.length} parceiro(s) exportado(s).`);
  }

  // -------------------- Instaladores sem vendas (relação) --------------------
  // Recorte independente do ranking: parceiros com instalações (VSM) e zero vendas
  // concluídas. Filtros próprios (estado/cidade/consultor/busca), mesmo padrão do
  // ranking. Reaproveita prodNome/prodInstal/prodVendas/prodFmtCnpj para consistência.
  function instCarregar() {
    const ufs = [...new Set(INST.map(e => (e.uf || "").toUpperCase()).filter(Boolean))].sort();
    const cons = [...new Set(INST.map(e => e.responsavel).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
    const selUf = $("inst-f-uf"), selCo = $("inst-f-cons");
    if (selUf) selUf.innerHTML = `<option value="">Todos os estados</option>` + ufs.map(u => `<option value="${esc(u)}"${instF.uf === u ? " selected" : ""}>${esc(u)}</option>`).join("");
    if (selCo) selCo.innerHTML = `<option value="">Todos os consultores</option>` + cons.map(x => `<option value="${esc(x)}"${instF.cons === x ? " selected" : ""}>${esc(x)}</option>`).join("");
    instPopularCidades();
    instRender();
  }

  // Cidades dependem do estado selecionado (só as que têm instalador sem venda).
  function instPopularCidades() {
    const sel = $("inst-f-cidade"); if (!sel) return;
    const base = instF.uf ? INST.filter(e => (e.uf || "").toUpperCase() === instF.uf) : INST;
    const cidades = [...new Set(base.map(e => (e.cidade || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR"));
    if (!cidades.includes(instF.cidade)) instF.cidade = "";
    sel.innerHTML = `<option value="">Todas as cidades</option>` + cidades.map(c => `<option value="${esc(c)}"${instF.cidade === c ? " selected" : ""}>${esc(c)}</option>`).join("");
  }

  function instFiltrar(origem) {
    instF.uf = ($("inst-f-uf") || {}).value || "";
    instF.cons = ($("inst-f-cons") || {}).value || "";
    instF.q = (($("inst-f-q") || {}).value || "").trim().toLowerCase();
    if (origem === "uf") { instF.cidade = ""; instPopularCidades(); }
    instF.cidade = ($("inst-f-cidade") || {}).value || "";
    instRender();
  }

  function instLimpar() {
    instF = { uf: "", cidade: "", cons: "", q: "" };
    const u = $("inst-f-uf"), c = $("inst-f-cons"), q = $("inst-f-q");
    if (u) u.value = ""; if (c) c.value = ""; if (q) q.value = "";
    instPopularCidades();
    instRender();
  }

  function instFiltrados() {
    return INST.filter(e => {
      if (instF.uf && (e.uf || "").toUpperCase() !== instF.uf) return false;
      if (instF.cidade && (e.cidade || "").trim() !== instF.cidade) return false;
      if (instF.cons && (e.responsavel || "") !== instF.cons) return false;
      if (instF.q) {
        const alvo = `${prodNome(e)} ${e.razao_social || ""} ${e.cnpj || ""} ${e.id_vsm || ""} ${e.cidade || ""}`.toLowerCase();
        if (!alvo.includes(instF.q)) return false;
      }
      return true;
    }).sort((a, b) => prodInstal(b) - prodInstal(a) || prodNome(a).localeCompare(prodNome(b), "pt-BR"));
  }

  function instScroll() {
    const sec = $("prod-inst-sec"); if (sec) sec.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  function instRender() {
    const el = $("inst-tbl"); if (!el) return;
    const ord = instFiltrados();
    // Atualiza a contagem no título preservando o ícone de ajuda (infoIco).
    const ttCont = $("inst-tt");
    if (ttCont) {
      const ico = ttCont.querySelector(".info");
      ttCont.innerHTML = `Instaladores sem vendas (${ord.length})${instF.uf ? " · " + esc(instF.uf) : ""}` + (ico ? ico.outerHTML : "");
    }
    if (!ord.length) {
      el.innerHTML = `<div class="empty">Nenhum instalador sem vendas para os filtros atuais.</div>`;
      return;
    }
    const rows = ord.map((e, i) => `<tr onclick="App.abrirFicha(${e.id})" title="Abrir ficha de ${esc(prodNome(e))}">
        <td class="pt-rk">${i + 1}</td>
        <td class="pt-nome">${esc(prodNome(e))}${e.razao_social && e.razao_social !== prodNome(e) ? `<div class="pt-cnpj">${esc(e.razao_social)}</div>` : ""}</td>
        <td>${esc(e.id_vsm || "—")}</td>
        <td>${esc(e.cidade || "—")}</td>
        <td class="pt-uf">${esc((e.uf || "").toUpperCase() || "—")}</td>
        <td>${esc(e.responsavel || "—")}</td>
        <td class="pt-num pt-i">${prodInstal(e)}</td>
        <td class="pt-num">${prodVendas(e)}</td>
      </tr>`).join("");
    el.innerHTML = `<div class="prod-tblwrap"><table class="prod-table">
      <thead><tr>
        <th class="pt-rk">#</th>
        <th>Parceiro / Razão social</th>
        <th>ID VSM</th><th>Cidade</th><th>UF</th><th>Consultor</th>
        <th class="pt-num">Instalações</th>
        <th class="pt-num">Vendas</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>`;
  }

  function instExport() {
    const ord = instFiltrados();
    if (!ord.length) { toast("Nada para exportar com os filtros atuais."); return; }
    const head = ["Parceiro", "Razão social", "ID VSM", "Cidade", "UF", "Consultor", "Antenas instaladas", "Vendas concluídas"];
    const cell = (s) => `"${String(s == null ? "" : s).replace(/"/g, '""')}"`;
    const linhas = ord.map(e => [
      prodNome(e), e.razao_social || "", e.id_vsm || "", e.cidade || "", (e.uf || "").toUpperCase(),
      e.responsavel || "", prodInstal(e), prodVendas(e),
    ].map(cell).join(";"));
    const csv = "﻿" + [head.map(cell).join(";"), ...linhas].join("\r\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "instaladores-sem-vendas.csv";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(`${ord.length} instalador(es) exportado(s).`);
  }

  // ==================== ROTA (operação de campo — credenciamentos) ====================
  // Painel de MONITORAMENTO dos 5 consultores durante a operação de campo. Um
  // credenciamento = ficha com ID VSM atribuído (ver /api/rota no backend); o dia
  // vem de data_cred ou da detecção no sync. NÃO cria cadastro nem toca no fluxo.
  // Tudo vem pronto de GET /api/rota; esta camada só desenha. A gestão (acesso
  // gerencial) configura o período (data de início + nº de dias úteis).
  let ROTA = null;             // último payload de /api/rota
  let rotaDiaAberto = null;    // dia (YYYY-MM-DD) expandido no acompanhamento diário

  const rInt = (n) => String(Math.round(Number(n) || 0));
  const rNum = (n) => String(Math.round((Number(n) || 0) * 10) / 10).replace(".", ",");  // 1 casa, vírgula
  const rPct = (n) => String(Math.round((Number(n) || 0) * 10) / 10).replace(".", ",") + "%";
  const rData = (iso) => { const m = String(iso || "").match(/(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ""; };
  const rPodeConfig = () => !!(ME && (ME.perm_gerencial || ME.admin));

  async function renderRota() {
    const box = $("view-rota");
    if (!ROTA) box.innerHTML = `<div class="card wide"><div class="bd"><div class="empty">Carregando operação…</div></div></div>`;
    try {
      ROTA = await (await fetch("/api/rota")).json();
    } catch (e) {
      box.innerHTML = `<div class="card wide"><div class="bd"><div class="empty">Não foi possível carregar o painel da operação.</div></div></div>`;
      return;
    }
    rotaPintar();
  }

  function rotaPintar() {
    const d = ROTA; if (!d) return;
    $("view-rota").innerHTML =
      rotaHeader(d) + rotaKpis(d) + rotaBarraGeral(d) + rotaPendencias(d) + rotaConsultores(d) + rotaPercursos(d) + rotaDiario(d);
  }

  // --- Cabeçalho: período + "DIA X DE N" + datas + config (gestão) ---
  function rotaHeader(d) {
    const c = d.config;
    const estado = !d.iniciada ? `<span class="rota-chip aguardando">Operação ainda não começou</span>`
      : d.encerrada ? `<span class="rota-chip encerrada">Operação encerrada</span>`
      : `<span class="rota-chip ativa">Em andamento</span>`;
    const diaBadge = d.iniciada
      ? `<div class="rota-diabadge"><b>DIA ${String(d.dia_atual).padStart(2, "0")}</b><span>de ${String(c.dias).padStart(2, "0")}</span></div>`
      : `<div class="rota-diabadge pre"><b>DIA 00</b><span>de ${String(c.dias).padStart(2, "0")}</span></div>`;
    const btnConfig = rPodeConfig()
      ? `<button class="btn ghost" onclick="App.rotaConfig()" data-tip="Define a data de início e o número de dias úteis da operação (10 a 12). A meta total recalcula sozinha.">Configurar período</button>`
      : "";
    return `
      <section class="card wide rota-head">
        <div class="rota-head-main">
          ${diaBadge}
          <div class="rota-head-info">
            <h2>Rota — operação de campo ${infoIco("Acompanhamento automático dos credenciamentos dos 5 consultores em campo. Um credenciamento = um formulário recebido na planilha oficial; o DIA vem do carimbo de data/hora (coluna A) e a CIDADE (coluna AC) é cruzada com o percurso de cada consultor (com aproximação geográfica). Atualiza sozinho nos horários em que a planilha é sincronizada. É um painel de monitoramento: não cria cadastros nem altera o fluxo.", "Rota")}</h2>
            <div class="rota-datas">
              <span>Início: <b>${rData(c.inicio)}</b></span>
              <span>Encerramento previsto: <b>${rData(c.fim)}</b></span>
              <span>Dias úteis concluídos: <b>${rInt(d.dias_concluidos)}</b></span>
              <span>Dias úteis restantes: <b>${rInt(d.dias_restantes)}</b></span>
              ${estado}
            </div>
          </div>
        </div>
        <div class="rota-head-acts">${btnConfig}</div>
      </section>`;
  }

  // --- KPIs principais (seção 3 do brief) ---
  function rotaKpis(d) {
    const cards = [
      { v: rInt(d.meta_total), l: "Meta total", h: `Credenciamentos esperados na operação (${d.config.dias} dias úteis × ${d.meta_dia_equipe}/dia).` },
      { v: rInt(d.realizados), l: "Realizados", h: "Formulários recebidos (pelo carimbo da coluna A) e atribuídos à equipe dentro do período. Não inclui pendências de conferência." },
      { v: rPct(d.progresso), l: "Progresso geral", h: "Percentual da meta total já concluído." },
      { v: rInt(d.faltam), l: "Faltam", h: "Quanto falta para atingir a meta total." },
      { v: rNum(d.media_diaria), l: "Média diária", h: "Média de credenciamentos por dia útil decorrido da operação." },
      { v: rInt(d.ritmo_esperado), l: "Ritmo esperado", h: "Quanto deveria ter sido realizado até hoje (dia atual × meta diária da equipe)." },
    ];
    const ritmoCls = d.realizados >= d.ritmo_esperado ? "acima" : "abaixo";
    return `<section class="card wide"><div class="bd"><div class="rota-kpis">${
      cards.map((k, i) => `
        <div class="rota-kpi${i === 5 ? " " + ritmoCls : ""}${i === 1 ? " destaque" : ""}">
          <div class="rk-v">${k.v}</div>
          <div class="rk-l">${esc(k.l)} ${infoIco(k.h, k.l)}</div>
        </div>`).join("")
    }</div></div></section>`;
  }

  // --- Barra de progresso geral (seção 4) — mostra excedente sem travar em 100% ---
  function rotaBarraGeral(d) {
    const pctVis = Math.min(100, d.progresso);
    const excedente = d.excedente > 0;
    return `
      <section class="card wide"><div class="bd rota-barra-wrap">
        <div class="rota-barra-top">
          <span class="rb-num"><b>${rInt(d.realizados)}</b> / ${rInt(d.meta_total)}</span>
          <span class="rb-pct${excedente ? " over" : ""}">${rPct(d.progresso)}${excedente ? " 🎯" : ""}</span>
          <span class="rb-falta">${excedente ? `+${rInt(d.excedente)} acima da meta` : `faltam ${rInt(d.faltam)}`}</span>
        </div>
        <div class="rota-barra${excedente ? " full" : ""}">
          <div class="rb-fill" style="width:${pctVis}%"></div>
          <div class="rb-ritmo" style="left:${Math.min(100, d.meta_total ? (d.ritmo_esperado / d.meta_total) * 100 : 0)}%" title="Ritmo esperado até hoje: ${rInt(d.ritmo_esperado)}"></div>
        </div>
        <div class="rota-barra-leg"><span><i class="rbl-fill"></i> realizado</span><span><i class="rbl-ritmo"></i> ritmo esperado hoje (${rInt(d.ritmo_esperado)})</span></div>
      </div></section>`;
  }

  // --- Cards de desempenho individual (seção 5) ---
  function rotaConsultores(d) {
    const cards = d.consultores.map((x, pos) => {
      const pctVis = Math.min(100, x.progresso);
      const cls = x.progresso >= 100 ? "ok" : x.progresso >= 60 ? "meio" : "baixo";
      const lider = pos === 0 && x.realizados > 0 ? `<span class="rota-lider" title="Maior número de credenciamentos">★ líder</span>` : "";
      return `
        <div class="rota-cons ${cls}">
          <div class="rc-top">
            <span class="rc-nome">${esc(x.nome)}</span>${lider}
          </div>
          <div class="rc-big"><b>${rInt(x.realizados)}</b><span>/ ${rInt(x.meta)}</span></div>
          <div class="rota-barra sm"><div class="rb-fill" style="width:${pctVis}%"></div></div>
          <div class="rc-sub">
            <span>${rPct(x.progresso)}</span>
            <span>faltam ${rInt(x.faltam)}</span>
            <span>média ${rNum(x.media_diaria)}/dia</span>
          </div>
        </div>`;
    }).join("");
    return `
      <section class="card wide">
        <div class="hd"><h2>Desempenho por consultor ${infoIco("Cada card mostra os credenciamentos do consultor, a meta individual do período, o percentual, quanto falta e a média diária. O crédito segue a CIDADE do credenciamento: conta para o consultor cujo percurso inclui a cidade; se a cidade estiver fora da rota, vai para o consultor da cidade de rota mais próxima (aproximação geográfica na mesma UF); se ainda assim não casar, vira pendência de conferência. Ordenados do maior para o menor — o topo é quem lidera.", "Desempenho por consultor")}</h2>
          <span class="map-ctx">Meta individual: ${rInt(d.meta_individual)} (${d.meta_individual_dia}/dia × ${d.config.dias} dias) · ordenado por credenciamentos</span>
        </div>
        <div class="bd"><div class="rota-cons-grid">${cards}</div></div>
      </section>`;
  }

  // --- Percurso planejado por consultor (1ª e 2ª semana) ---
  // Só visualização do roteiro de campo; destaca a semana corrente da operação.
  function rotaPercursos(d) {
    const percs = d.percursos || [];
    if (!percs.length) return "";
    const semAtual = d.semana_atual || 0; // 0 = antes de começar, 1 ou 2 = semana corrente
    const bloco = (p, n, label) => {
      if (!p) return "";
      const atual = semAtual === n;
      const chips = (p.cidades || []).map(c => `<span class="rp-cid">${esc(c)}</span>`).join("");
      return `
        <div class="rp-sem${atual ? " atual" : ""}">
          <div class="rp-sem-h">
            <span class="rp-sem-n">${label}${atual ? ` <b class="rp-agora">agora</b>` : ""}</span>
            <span class="rp-sem-reg">${esc(p.regiao)}</span>
          </div>
          <div class="rp-cids">${chips}</div>
        </div>`;
    };
    const cards = percs.map(p => {
      const total = (p.semana1 ? (p.semana1.cidades || []).length : 0) + (p.semana2 ? (p.semana2.cidades || []).length : 0);
      return `
        <div class="rota-perc">
          <div class="rp-top"><span class="rc-nome">${esc(p.nome)}</span><span class="rp-tot">${total} cidades</span></div>
          ${bloco(p.semana1, 1, "1ª semana")}
          ${bloco(p.semana2, 2, "2ª semana")}
        </div>`;
    }).join("");
    const ctx = semAtual ? `destaque: ${semAtual}ª semana (dia ${d.dia_atual} de ${d.config.dias})` : "operação ainda não começou";
    return `
      <section class="card wide">
        <div class="hd"><h2>Percurso planejado ${infoIco("Roteiro de campo de cada consultor: as cidades da 1ª e da 2ª semana da operação. É o planejamento das visitas — não altera a carteira nem conta credenciamentos. A semana corrente da operação aparece destacada.", "Percurso planejado")}</h2>
          <span class="map-ctx">${ctx}</span>
        </div>
        <div class="bd"><div class="rota-perc-grid">${cards}</div></div>
      </section>`;
  }

  // --- Acompanhamento diário (seções 6 e 7) — semáforo por dia + drill por consultor ---
  function rotaDiario(d) {
    const linhas = d.dias_linha.map(dl => {
      const semaf = dl.futuro ? "futuro" : dl.status; // atingido | parcial | nao | futuro
      const pctVis = Math.min(100, dl.progresso);
      const aberto = rotaDiaAberto === dl.dia;
      const drill = aberto ? `
        <div class="rota-dia-drill">
          ${dl.por_consultor.map(pc => `
            <div class="rdd-row"><span>${esc(pc.nome)}</span>
              <div class="rota-barra xs"><div class="rb-fill" style="width:${Math.min(100, d.meta_individual_dia ? (pc.total / d.meta_individual_dia) * 100 : 0)}%"></div></div>
              <b>${rInt(pc.total)}</b><span class="rdd-meta">/ ${d.meta_individual_dia}</span>
            </div>`).join("")}
        </div>` : "";
      return `
        <div class="rota-dia ${semaf}${dl.hoje ? " hoje" : ""}${aberto ? " aberto" : ""}">
          <button class="rota-dia-h" onclick="App.rotaToggleDia('${dl.dia}')" ${dl.futuro ? "disabled" : ""}>
            <span class="rd-dia">${esc(dl.label)}${dl.hoje ? " · hoje" : ""}</span>
            <span class="rd-data">${rData(dl.dia)}</span>
            <span class="rd-tot"><b>${rInt(dl.total)}</b> / ${rInt(dl.meta)}</span>
            <span class="rd-badge ${semaf}">${dl.futuro ? "—" : rPct(dl.progresso)}</span>
            <div class="rota-barra xs"><div class="rb-fill" style="width:${pctVis}%"></div></div>
            <span class="rd-car">${dl.futuro ? "" : (aberto ? "▲" : "▼")}</span>
          </button>
          ${drill}
        </div>`;
    }).join("");
    return `
      <section class="card wide">
        <div class="hd"><h2>Acompanhamento diário ${infoIco("Um bloco por dia útil da operação. A cor indica o atingimento da meta diária da equipe (25): verde = atingiu, amarelo = parcial, vermelho = não atingiu, cinza = dia ainda não chegou. Clique num dia para ver o desempenho de cada consultor naquele dia.", "Acompanhamento diário")}</h2>
          <span class="map-ctx">Meta diária da equipe: ${rInt(d.meta_dia_equipe)} · clique num dia para abrir o detalhe por consultor</span>
        </div>
        <div class="bd">
          <div class="rota-diario-leg">
            <span><i class="sem atingido"></i> meta atingida</span>
            <span><i class="sem parcial"></i> parcial</span>
            <span><i class="sem nao"></i> não atingida</span>
            <span><i class="sem futuro"></i> a realizar</span>
          </div>
          <div class="rota-diario">${linhas}</div>
        </div>
      </section>`;
  }

  function rotaToggleDia(dia) {
    rotaDiaAberto = (rotaDiaAberto === dia ? null : dia);
    rotaPintar();
  }

  // --- Fila de pendências de conferência (seção 5 do brief) ---
  // Credenciamentos cuja cidade não casou com percurso nem com a aproximação
  // geográfica. Não contam para ninguém até a gestão atribuir manualmente.
  function rotaPendencias(d) {
    const pend = d.pendentes || [];
    if (!pend.length) return "";
    const pode = rPodeConfig();
    const linhas = pend.map(p => {
      const acts = pode
        ? `<select class="rota-pend-sel" id="rpsel-${p.id}">
             <option value="">— escolher consultor —</option>
             ${(d.equipe || []).map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join("")}
           </select>
           <button class="btn sm primary" onclick="App.rotaAtribuirPendencia(${p.id})">Atribuir</button>`
        : `<span class="rota-pend-wait">aguardando conferência</span>`;
      return `
        <div class="rota-pend-row">
          <span class="rpc-dia">${rData(p.dia)}</span>
          <span class="rpc-cid">${esc(p.cidade || "—")}${p.uf ? " / " + esc(p.uf) : ""}</span>
          <span class="rpc-nome">${esc(p.nome || "")}</span>
          <span class="rpc-acts">${acts}</span>
        </div>`;
    }).join("");
    const aviso = pode
      ? "Confira a cidade e atribua ao consultor responsável pelo percurso. A atribuição é preservada nos próximos sincronismos."
      : "A gestão fará a conferência e a atribuição destes credenciamentos.";
    return `
      <section class="card wide rota-pend">
        <div class="hd">
          <h2>Pendências de conferência <span class="rota-pend-badge">${pend.length}</span> ${infoIco("Credenciamentos (formulários recebidos) cuja cidade não casou com nenhum percurso nem com a aproximação geográfica. Não entram no crédito de nenhum consultor até serem atribuídos manualmente. Depois de atribuídos, a escolha é respeitada a cada sincronismo da planilha.", "Pendências de conferência")}</h2>
          <span class="map-ctx">${aviso}</span>
        </div>
        <div class="bd"><div class="rota-pend-list">${linhas}</div></div>
      </section>`;
  }

  // Atribui manualmente uma pendência a um consultor (só gestão).
  async function rotaAtribuirPendencia(id) {
    const sel = $("rpsel-" + id);
    const consultor = sel ? sel.value : "";
    if (!consultor) { toast("Escolha o consultor."); return; }
    const r = await fetch(`/api/rota/pendencia/${id}/atribuir`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ consultor }),
    });
    const js = await r.json().catch(() => ({}));
    if (!r.ok) { toast(js.erro || "Falha ao atribuir."); return; }
    toast("Credenciamento atribuído a " + consultor + ".");
    renderRota();
  }

  // Configuração do período (data início + nº dias úteis) — modal, só gestão.
  function rotaConfig() {
    if (!rPodeConfig()) { toast("Apenas a gestão pode configurar o período."); return; }
    const c = (ROTA && ROTA.config) || { inicio: "", dias: 10 };
    abrirModal("Configurar período da operação", `
      <div class="rota-cfg">
        <label class="fld"><span>Data de início</span>
          <input type="date" id="rota-cfg-inicio" value="${esc(c.inicio)}">
        </label>
        <label class="fld"><span>Dias úteis (inclui sábados, exclui domingos)</span>
          <select id="rota-cfg-dias">
            ${[10, 11, 12].map(n => `<option value="${n}"${Number(c.dias) === n ? " selected" : ""}>${n} dias — meta ${n * 25}</option>`).join("")}
          </select>
        </label>
        <p class="rota-cfg-hint">A meta total é recalculada automaticamente (nº de dias úteis × 25). A operação conta apenas dias úteis (sábados incluídos, domingos fora) a partir da data de início.</p>
        <div class="modal-acts">
          <button class="btn ghost" onclick="App.fecharModal()">Cancelar</button>
          <button class="btn primary" onclick="App.rotaSalvarConfig()">Salvar</button>
        </div>
      </div>`);
  }

  async function rotaSalvarConfig() {
    const inicio = ($("rota-cfg-inicio") || {}).value || "";
    const dias = parseInt(($("rota-cfg-dias") || {}).value || "10", 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio)) { toast("Informe a data de início."); return; }
    const r = await fetch("/api/rota/config", {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ inicio, dias }),
    });
    const js = await r.json().catch(() => ({}));
    if (!r.ok) { toast(js.erro || "Falha ao salvar o período."); return; }
    toast("Período atualizado.");
    fecharModal();
    renderRota();
  }

  // ==================== GERENCIAL (produtividade comercial) ====================
  const GER_PRESETS = [
    { k: "hoje", l: "Hoje" }, { k: "ontem", l: "Ontem" },
    { k: "7d", l: "Últimos 7 dias" }, { k: "30d", l: "Últimos 30 dias" },
    { k: "custom", l: "Personalizado" },
  ];
  const GER_ACAO_LBL = {
    contato: "Registro de contato", status: "Mudança de status", faixa: "Faixa de potencial",
    empresa_edit: "Edição da ficha", empresa_nova: "Nova empresa",
    filial_nova: "Nova filial", filial_remove: "Filial removida",
    contato_remove: "Contato removido", empresa_remove: "Empresa removida",
    import: "Importação (sistema)",
  };

  // Data local (Brasília aproximada pelo fuso do navegador) em YYYY-MM-DD.
  function gerHoje(off) {
    const d = new Date();
    if (off) d.setDate(d.getDate() + off);
    return d.toISOString().slice(0, 10);
  }
  // Resolve o preset em {inicio, fim}.
  function gerIntervalo() {
    switch (gerPeriodo) {
      case "hoje": return { inicio: gerHoje(0), fim: gerHoje(0) };
      case "ontem": return { inicio: gerHoje(-1), fim: gerHoje(-1) };
      case "7d": return { inicio: gerHoje(-6), fim: gerHoje(0) };
      case "30d": return { inicio: gerHoje(-29), fim: gerHoje(0) };
      case "custom":
        return { inicio: gerInicio || gerHoje(-6), fim: gerFim || gerHoje(0) };
      default: return { inicio: gerHoje(-6), fim: gerHoje(0) };
    }
  }

  async function carregarGerencial() {
    // Carrega a lista de colaboradores uma vez (para o filtro).
    if (!gerColabs.length) {
      try { gerColabs = await (await fetch("/api/gerencial/colaboradores")).json(); }
      catch (e) { gerColabs = []; }
      if (!Array.isArray(gerColabs)) gerColabs = [];
    }
    // Status da sincronização da pasta de rede (indicador visual — carrega em paralelo).
    try {
      [gerSync, gerSyncRuns] = await Promise.all([
        fetch("/api/sync/status").then(r => r.ok ? r.json() : null),
        fetch("/api/sync/runs?limite=8").then(r => r.ok ? r.json() : []),
      ]);
      if (!Array.isArray(gerSyncRuns)) gerSyncRuns = [];
    } catch (e) { gerSync = null; gerSyncRuns = []; }
    await recarregarGerencial();
  }

  // ---- Card "Sincronização da pasta de rede" (aba Gerencial) ----
  const SYNC_BADGE = {
    ok: { cls: "sync-ok", txt: "Sincronizado" },
    sem_alteracao: { cls: "sync-neutro", txt: "Sem alteração" },
    falha: { cls: "sync-falha", txt: "Falha" },
  };
  function syncDataFmt(s) {
    if (!s) return "—";
    // "YYYY-MM-DD HH:MM:SS" (BRT) -> "DD/MM HH:MM".
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(s));
    return m ? `${m[3]}/${m[2]} ${m[4]}:${m[5]}` : esc(String(s));
  }
  function syncCardHTML() {
    if (!gerSync) return "";
    const b = SYNC_BADGE[gerSync.status] || { cls: "sync-neutro", txt: gerSync.status || "—" };
    const st = gerSync.stats || {};
    const alerta = !gerSync.token_configurado
      ? `<div class="sync-alerta">⚠ Token do agente não configurado no servidor (SYNC_TOKEN). Veja agente-sync/LEIA-ME.md.</div>` : "";
    const contadores = gerSync.stats ? `
      <div class="sync-nums">
        <span title="Arquivos encontrados na pasta">📁 ${Number(st.arquivos_encontrados) || 0}</span>
        <span title="Arquivos novos">＋ ${Number(st.novos) || 0}</span>
        <span title="Arquivos modificados">✎ ${Number(st.modificados) || 0}</span>
        <span title="Arquivos removidos">－ ${Number(st.removidos) || 0}</span>
        <span title="Arquivos sem alteração">= ${Number(st.inalterados) || 0}</span>
        ${st.master_mudou ? `<span class="sync-imp" title="Resultado da importação do arquivo-mestre">↻ ${Number(st.import_criados) || 0} criadas · ${Number(st.import_atualizados) || 0} atualizadas</span>` : ""}
      </div>` : "";
    const msg = st.mensagem ? `<div class="sync-msg">${esc(st.mensagem)}</div>` : "";
    const hist = gerSyncRuns.length ? `
      <details class="sync-hist"><summary>Histórico (${gerSyncRuns.length})</summary>
        <table class="sync-htab"><thead><tr><th>Quando</th><th>Origem</th><th>Status</th><th>Mensagem</th></tr></thead>
          <tbody>${gerSyncRuns.map(r => {
            const rb = SYNC_BADGE[r.status] || { cls: "sync-neutro", txt: r.status };
            return `<tr><td>${syncDataFmt(r.executado_em)}</td><td>${esc(r.origem || "")}</td>
              <td><span class="sync-badge ${rb.cls}">${esc(rb.txt)}</span></td><td>${esc(r.mensagem || "")}</td></tr>`;
          }).join("")}</tbody></table>
      </details>` : "";
    return `
      <div class="card wide sync-card">
        <div class="hd"><h2>Sincronização da pasta de rede${infoIco("Integração automática com U:\\\\Matriz\\\\Back office\\\\Dep. Um agente local lê a pasta às terças e sextas 12:00 (BRT) e reimporta o cadastro-mestre na base, só quando o arquivo muda, sem duplicar. O Worker na nuvem não acessa a pasta diretamente.", "Sincronização da pasta")}</h2></div>
        <div class="bd">
          ${alerta}
          <div class="sync-linha">
            <div class="sync-bloco"><div class="sync-lbl">Última sincronização</div>
              <div class="sync-val">${syncDataFmt(gerSync.ultima)} <span class="sync-badge ${b.cls}">${esc(b.txt)}</span></div></div>
            <div class="sync-bloco"><div class="sync-lbl">Próxima execução</div>
              <div class="sync-val">${syncDataFmt(gerSync.proxima)}</div></div>
          </div>
          ${contadores}${msg}${hist}
        </div>
      </div>`;
  }

  async function recarregarGerencial() {
    const box = $("view-gerencial");
    box.innerHTML = `<div class="card"><div class="bd"><div class="empty">Carregando produtividade…</div></div></div>`;
    const { inicio, fim } = gerIntervalo();
    const qs = new URLSearchParams({ inicio, fim });
    if (gerUsers.length) qs.set("usuarios", gerUsers.join(","));
    let d;
    try { d = await (await fetch("/api/gerencial/produtividade?" + qs.toString())).json(); }
    catch (e) { box.innerHTML = `<div class="card"><div class="bd"><div class="empty">Não foi possível carregar a produtividade.</div></div></div>`; return; }
    if (d && d.erro) { box.innerHTML = `<div class="card"><div class="bd"><div class="empty">${esc(d.erro)}</div></div></div>`; return; }
    renderGerencial(d);
  }

  function renderGerencial(d) {
    const box = $("view-gerencial");
    const dias = d.dias || [];
    const usuarios = d.usuarios || [];
    const totalEquipe = d.total_geral || 0;

    // ---------- Barra de filtros ----------
    const presets = GER_PRESETS.map(p =>
      `<button class="ger-chip${gerPeriodo === p.k ? " on" : ""}" onclick="App.gerPreset('${p.k}')">${esc(p.l)}</button>`).join("");
    const custom = gerPeriodo === "custom" ? `
      <div class="ger-custom">
        <label>De <input type="date" id="ger-ini" value="${esc(gerInicio || d.inicio)}" onchange="App.gerCustom()"></label>
        <label>Até <input type="date" id="ger-fim" value="${esc(gerFim || d.fim)}" onchange="App.gerCustom()"></label>
      </div>` : "";
    const colabOpts = gerColabs.map(u =>
      `<label class="ger-colab"><input type="checkbox" value="${esc(u)}" ${gerUsers.includes(u) ? "checked" : ""} onchange="App.gerToggleColab('${esc(u)}', this.checked)"> ${esc(u)}</label>`).join("");
    const filtro = `
      <div class="card ger-filtros">
        <div class="bd">
          <div class="ger-frow">
            <span class="ger-flbl">Período</span>
            <div class="ger-chips">${presets}</div>
          </div>
          ${custom}
          <div class="ger-frow">
            <span class="ger-flbl">Colaboradores</span>
            <div class="ger-colabs">
              <label class="ger-colab ger-all"><input type="checkbox" ${gerUsers.length === 0 ? "checked" : ""} onchange="App.gerTodosColab(this.checked)"> Todos</label>
              ${colabOpts || '<span class="ger-empty-inline">Nenhum colaborador com atividade.</span>'}
            </div>
          </div>
        </div>
      </div>`;

    // ---------- KPIs ----------
    const kpis = `
      <div class="card wide"><div class="bd">
        <div class="statgrid">
          <div class="stat"><div class="v">${totalEquipe}</div><div class="l">Total de atualizações (equipe)</div></div>
          <div class="stat"><div class="v">${d.n_colaboradores || 0}</div><div class="l">Colaboradores ativos</div></div>
          <div class="stat"><div class="v">${(d.media_diaria_por_colab != null ? d.media_diaria_por_colab : 0)}</div><div class="l">Média diária por colaborador</div></div>
          <div class="stat"><div class="v">${dias.length}</div><div class="l">Dias no período</div></div>
        </div>
      </div></div>`;

    if (!totalEquipe) {
      box.innerHTML = syncCardHTML() + filtro + kpis +
        `<div class="card wide"><div class="bd"><div class="empty">Nenhuma atualização registrada no período selecionado.</div></div></div>`;
      return;
    }

    // ---------- Tabela colaborador × dia ----------
    const thDias = dias.map(dd => `<th class="num">${esc(rotuloDia(dd))}</th>`).join("");
    const maxCel = Math.max(1, ...usuarios.flatMap(u => dias.map(dd => (d.matriz[u] && d.matriz[u][dd]) || 0)));
    const linhas = usuarios.map(u => {
      const cels = dias.map(dd => {
        const n = (d.matriz[u] && d.matriz[u][dd]) || 0;
        const int = n ? (0.12 + 0.6 * (n / maxCel)) : 0;
        const bg = n ? ` style="background:rgba(47,111,208,${int.toFixed(2)})"` : "";
        return `<td class="num ger-cel"${bg}>${n || ""}</td>`;
      }).join("");
      return `<tr><td class="ger-nome">${esc(u)}</td>${cels}<td class="num ger-tot">${d.totais_por_usuario[u] || 0}</td></tr>`;
    }).join("");
    const rodape = dias.map(dd => `<td class="num ger-tot">${d.totais_por_dia[dd] || 0}</td>`).join("");
    const tabela = `
      <div class="card wide"><div class="hd"><h2>Produtividade por colaborador${infoIco("Cada célula é a quantidade de atualizações que o colaborador fez naquele dia (horário de Brasília). Várias ações no MESMO parceiro num intervalo de até 10 min (ex.: mudar status + registrar contato + editar a ficha na mesma visita) contam como 1. Se voltar ao mesmo parceiro mais tarde no dia, conta de novo. O detalhe de cada ação fica na aba de atividades. A cor fica mais forte quanto maior o volume.", "Produtividade por colaborador")}</h2></div>
        <div class="bd ger-tablewrap">
          <table class="ger-table">
            <thead><tr><th>Colaborador</th>${thDias}<th class="num">Total</th></tr></thead>
            <tbody>${linhas}</tbody>
            <tfoot><tr><td class="ger-nome">Total da equipe</td>${rodape}<td class="num ger-tot">${totalEquipe}</td></tr></tfoot>
          </table>
        </div>
      </div>`;

    // ---------- Gráfico de produtividade diária ----------
    const serieDia = dias.map(dd => ({ dia: dd, n: d.totais_por_dia[dd] || 0 }));
    const grafDia = `
      <div class="card wide"><div class="hd"><h2>Produtividade diária (equipe)${infoIco("Total de atualizações de toda a equipe por dia no período.", "Produtividade diária")}</h2></div>
        <div class="bd">${chartDiario(serieDia)}</div></div>`;

    // ---------- Ranking ----------
    const grafRank = `
      <div class="card"><div class="hd"><h2>Ranking de colaboradores${infoIco("Total de atualizações de cada colaborador no período, do maior para o menor.", "Ranking")}</h2></div>
        <div class="bd">${chartRanking(d.ranking || [])}</div></div>`;

    box.innerHTML = syncCardHTML() + filtro + kpis +
      `<div class="ger-grid">${grafDia}${grafRank}</div>` + tabela +
      `<div class="card wide"><div class="hd"><h2>Histórico de atividades${infoIco("Cada ação registrada no período, com autor, data/hora e o que mudou. Rastreabilidade: uma linha por ação.", "Histórico de atividades")}</h2></div>
        <div class="bd" id="ger-ativ"><div class="empty">Carregando histórico…</div></div></div>`;
    carregarAtividades();
  }

  // Gráfico de barras verticais: produtividade diária (reusa o visual do .vchart).
  function chartDiario(serie) {
    if (!serie || !serie.length) return '<div class="empty">Sem dados.</div>';
    const max = Math.max(1, ...serie.map(s => s.n));
    const cols = serie.map(s => {
      const h = Math.round(s.n / max * 100);
      return `<div class="vcol">
        <div class="vbars"><span class="vbar lead" style="height:${h}%" title="${s.n} atualização(ões) em ${esc(rotuloDia(s.dia))}"><em>${s.n || ""}</em></span></div>
        <div class="vlbl">${esc(rotuloDia(s.dia))}</div>
      </div>`;
    }).join("");
    return `<div class="vchart">${cols}</div>`;
  }

  // Ranking: barras horizontais por colaborador.
  function chartRanking(ranking) {
    if (!ranking || !ranking.length) return '<div class="empty">Sem dados.</div>';
    const max = Math.max(1, ...ranking.map(r => r.total));
    return `<div class="ger-rank">` + ranking.map(r => {
      const w = Math.round(r.total / max * 100);
      return `<div class="ger-rank-row">
        <span class="ger-rank-nome">${esc(r.usuario)}</span>
        <span class="ger-rank-bar"><i style="width:${w}%"></i></span>
        <span class="ger-rank-val">${r.total}</span>
      </div>`;
    }).join("") + `</div>`;
  }

  async function carregarAtividades() {
    const alvo = $("ger-ativ");
    if (!alvo) return;
    const { inicio, fim } = gerIntervalo();
    const qs = new URLSearchParams({ inicio, fim, limit: "120" });
    if (gerUsers.length) qs.set("usuarios", gerUsers.join(","));
    let rows;
    try { rows = await (await fetch("/api/gerencial/atividades?" + qs.toString())).json(); }
    catch (e) { alvo.innerHTML = `<div class="empty">Não foi possível carregar o histórico.</div>`; return; }
    if (!Array.isArray(rows) || !rows.length) { alvo.innerHTML = `<div class="empty">Sem atividades no período.</div>`; return; }
    const linhas = rows.map(r => `
      <tr>
        <td class="nowrap">${esc(fmtData(r.ts))}</td>
        <td>${esc(r.usuario || "—")}</td>
        <td>${esc(GER_ACAO_LBL[r.acao] || r.acao)}${r.origem === "sistema" ? ' <span class="ger-tag-sis">sistema</span>' : ""}</td>
        <td>${esc(r.empresa_nome || (r.empresa_id ? "#" + r.empresa_id : "—"))}</td>
        <td>${esc(r.campo || "")}</td>
      </tr>`).join("");
    alvo.innerHTML = `
      <div class="ger-tablewrap">
        <table class="ger-table ger-ativ-table">
          <thead><tr><th>Data/hora</th><th>Colaborador</th><th>Ação</th><th>Empresa</th><th>Campo</th></tr></thead>
          <tbody>${linhas}</tbody>
        </table>
      </div>`;
  }

  // Rótulo curto de dia: "16/11". Ou "qua 16/11" quando o período é longo não é necessário.
  function rotuloDia(iso) {
    const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
    return m ? `${m[3]}/${m[2]}` : String(iso || "");
  }

  // ---- interações dos filtros ----
  function gerPreset(k) { gerPeriodo = k; recarregarGerencial(); navSalvar(); }
  function gerCustom() {
    const i = $("ger-ini"), f = $("ger-fim");
    if (i) gerInicio = i.value;
    if (f) gerFim = f.value;
    recarregarGerencial();
    navSalvar();
  }
  function gerToggleColab(u, on) {
    if (on) { if (!gerUsers.includes(u)) gerUsers.push(u); }
    else { gerUsers = gerUsers.filter(x => x !== u); }
    recarregarGerencial();
  }
  function gerTodosColab(on) {
    if (on) gerUsers = [];
    recarregarGerencial();
  }

  // ==================== FOLLOW-UP / MONITORAR ====================
  async function carregarFollowUp() {
    const box = $("fu-body");
    box.innerHTML = `<div class="empty">Carregando follow-up…</div>`;
    let d;
    try { d = await (await fetch("/api/follow-up")).json(); }
    catch (e) { box.innerHTML = `<div class="empty">Não foi possível carregar o follow-up.</div>`; return; }
    FU = d;
    atualizarBadgeFollowUp(d);
    renderFollowUp();
  }

  const FU_GRUPOS = [
    { k: "vencidas", tit: "Vencidas", cls: "fu-venc", desc: "ação com data no passado" },
    { k: "hoje_list", tit: "Para hoje", cls: "fu-hoje", desc: "ação marcada para hoje" },
    { k: "proximas", tit: "Próximos 7 dias", cls: "fu-prox", desc: "ação agendada em breve" },
    { k: "futuras", tit: "Agendamentos futuros (+7 dias)", cls: "fu-fut", desc: "ação agendada para depois de 7 dias" },
    { k: "parados", tit: "Parados", sub: "sem próxima ação agendada — agende o próximo passo", cls: "fu-parado", desc: "sem próxima ação marcada" },
  ];

  // Filtros do follow-up: um único handler, roteado pelo id do <select>.
  function fuFiltrar(id, v) {
    v = v || "";
    if (id === "fu-resp") fuResp = v || null;
    else if (id === "fu-uf") fuUF = v;
    else if (id === "fu-status") fuStatus = v;
    else if (id === "fu-origem") fuOrigem = v;
    else if (id === "fu-vendeu") fuVendeu = v;
    else if (id === "fu-faixa") fuFaixa = v;
    else if (id === "fu-pend") fuPend = v;
    renderFollowUpRows();
    navSalvar();
  }

  // Busca por nome: re-renderiza só a lista. A toolbar (e o próprio campo) não é
  // reconstruída, então o foco/cursor permanece naturalmente — sem gambiarra.
  function fuBuscar(v) {
    fuBusca = v || "";
    renderFollowUpRows();
    navSalvar();
  }

  // CNPJ e ID VSM são campos de digitação: re-renderizam só a lista (como a busca),
  // preservando foco/cursor. CNPJ casa por dígitos (ignora pontuação); ID VSM por
  // identificador exato.
  function fuBuscarCnpj(v) {
    fuCnpj = v || "";
    renderFollowUpRows();
    navSalvar();
  }
  function fuBuscarIdVsm(v) {
    fuIdVsm = v || "";
    renderFollowUpRows();
    navSalvar();
  }
  function fuBuscarRev(v) {
    fuRev = v || "";
    renderFollowUpRows();
    navSalvar();
  }

  function renderFollowUp() {
    const box = $("fu-body");
    const d = FU;
    if (!d) return;
    if (!d.total) {
      box.innerHTML = `<div class="empty">Tudo em dia 🎉 — nenhuma ação vencida ou pendente. Marque a "próxima ação" dos prospects na ficha para acompanhá-los aqui.</div>`;
      return;
    }
    // A toolbar é montada UMA vez por carga: as opções derivam só do FU, não do
    // estado dos filtros. As linhas vão num container separado (#fu-lista), que é
    // o único re-renderizado ao digitar na busca ou trocar um filtro — assim os
    // <select> não são reconstruídos e o campo de busca não perde foco/cursor.
    box.innerHTML = fuToolbar(d) + fuResumoLinha(d) + `<div id="fu-lista"></div>`;
    renderFollowUpRows();
  }

  // Linha de reconciliação: a base inteira (877) aparece aqui, junto do que está em
  // acompanhamento e do que foi encerrado. base_total = em acompanhamento + encerrados.
  function fuResumoLinha(d) {
    const base = d.base_total ?? d.total;
    const enc = d.encerrados || 0;
    const carteira = !!(ME && ME.responsavel && !ME.perm_gerencial && !ME.admin);
    return `<div class="fu-resumo" style="margin:2px 2px 12px;font-size:13px;opacity:.85">
      <strong>${base}</strong> ${carteira ? "na sua carteira" : "na base"}
      · <strong>${d.total}</strong> em acompanhamento
      · <strong>${enc}</strong> encerrados <span style="opacity:.7">(não interessado / sem retorno)</span></div>`;
  }

  // Monta a barra de filtros a partir dos valores presentes no follow-up.
  function fuToolbar(d) {
    const todos = FU_GRUPOS.flatMap(g => d[g.k] || []);
    const ufs = [...new Set(todos.map(x => x.uf).filter(Boolean))].sort();
    const resps = [...new Set(todos.map(x => x.responsavel).filter(Boolean).concat(fuResp ? [fuResp] : []))].sort();
    const statuses = [...new Set(todos.map(x => x.status).filter(Boolean).concat(fuStatus ? [fuStatus] : []))].sort();
    const faixas = [...new Set(todos.map(x => x.faixa_potencial).filter(Boolean).concat(fuFaixa ? [fuFaixa] : []))].sort();
    // Origens: agrupadas pela etiqueta padronizada (VSM, Formulário, Prospecção…).
    const origens = [...new Set(todos.map(x => { const o = origemInfo(x.origem_contato); return o ? o.label : ""; }).filter(Boolean).concat(fuOrigem ? [fuOrigem] : []))].sort();
    const sel = (id, label, val, opts) => `
        <label class="fu-filtro">${label}
          <select id="${id}" onchange="App.fuFiltrar('${id}', this.value)">
            <option value="">Todos</option>
            ${opts.map(o => { const v = typeof o === "string" ? o : o.v, t = typeof o === "string" ? o : o.t;
              return `<option value="${esc(v)}"${v === val ? " selected" : ""}>${esc(t)}</option>`; }).join("")}
          </select>
        </label>`;
    // Consultor de carteira (tem responsável e não é gerencial/admin) fica preso à
    // própria carteira — o backend já só envia a dele, então o seletor some.
    const fuTravado = !!(ME && ME.responsavel && !ME.perm_gerencial && !ME.admin);
    return `
      <div class="fu-toolbar">
        <label class="fu-filtro fu-busca-wrap">Buscar
          <input id="fu-busca" type="search" class="fu-busca" placeholder="Empresa, parceiro ou cidade…"
                 value="${esc(fuBusca)}" oninput="App.fuBuscar(this.value)" autocomplete="off">
        </label>
        ${fuTravado ? "" : sel("fu-resp", "Responsável", fuResp || "", resps)}
        ${sel("fu-uf", "Estado", fuUF, ufs)}
        ${sel("fu-status", "Status", fuStatus, statuses)}
        ${sel("fu-origem", "Origem", fuOrigem, origens)}
        ${sel("fu-vendeu", "Fez venda", fuVendeu, [{ v: "1", t: "Sim" }, { v: "0", t: "Não" }])}
        ${sel("fu-pend", "Pendência VSM", fuPend, [{ v: "treinar", t: "Falta treinar" }, { v: "contrato", t: "Falta assinar contrato" }, { v: "sem", t: "Sem pendência" }])}
        ${sel("fu-faixa", "Potencial", fuFaixa, faixas)}
        <label class="fu-filtro">CNPJ
          <input id="fu-cnpj" type="search" placeholder="Com ou sem pontuação"
                 value="${esc(fuCnpj)}" oninput="App.fuBuscarCnpj(this.value)" autocomplete="off">
        </label>
        <label class="fu-filtro">ID VSM
          <input id="fu-idvsm" type="search" placeholder="Identificador"
                 value="${esc(fuIdVsm)}" oninput="App.fuBuscarIdVsm(this.value)" autocomplete="off">
        </label>
        <label class="fu-filtro">Código REV
          <input id="fu-rev" type="search" placeholder="Ex.: 452 ou REV-452"
                 value="${esc(fuRev)}" oninput="App.fuBuscarRev(this.value)" autocomplete="off">
        </label>
      </div>`;
  }

  // Re-renderiza SÓ a lista (aplica busca + filtros). Não toca na toolbar.
  function renderFollowUpRows() {
    const wrap = $("fu-lista");
    const d = FU;
    if (!wrap || !d) return;
    const buscaN = norm(fuBusca);
    const passa = (x) => {
      if (buscaN) {
        // Busca casa com nome da empresa, razão social (parceiro) ou cidade.
        const alvo = norm([x.nome, x.razao_social, x.cidade].filter(Boolean).join(" "));
        if (!alvo.includes(buscaN)) return false;
      }
      if (fuResp && (x.responsavel || "") !== fuResp) return false;
      if (fuUF && (x.uf || "") !== fuUF) return false;
      if (fuStatus && (x.status || "") !== fuStatus) return false;
      if (fuFaixa && (x.faixa_potencial || "") !== fuFaixa) return false;
      if (fuVendeu === "1" && !(x.ja_vendeu === 1 || x.ja_vendeu === true)) return false;
      if (fuVendeu === "0" && (x.ja_vendeu === 1 || x.ja_vendeu === true)) return false;
      if (fuPend) {
        // pendencia_vsm pode ser "Falta treinar e assinar contrato" (soma as duas);
        // por isso o match é por trecho, não igualdade exata.
        const p = String(x.pendencia_vsm || "").toLowerCase();
        if (fuPend === "treinar" && !p.includes("treinar")) return false;
        if (fuPend === "contrato" && !(p.includes("contrato") || p.includes("assinar"))) return false;
        if (fuPend === "sem" && !(p.includes("sem pend"))) return false;
      }
      if (fuOrigem) { const o = origemInfo(x.origem_contato); if (!o || o.label !== fuOrigem) return false; }
      if (fuCnpj) {
        // CNPJ casa por dígitos: ignora pontos/barra/traço tanto do filtro quanto do
        // cadastro, então "12.345" acha "12345678000190".
        const alvo = String(x.cnpj || "").replace(/\D/g, "");
        const q = fuCnpj.replace(/\D/g, "");
        if (!q || !alvo.includes(q)) return false;
      }
      if (fuIdVsm) {
        // ID VSM: identificador exato (sem diferenciar maiúsculas/espaços nas pontas).
        if (String(x.id_vsm || "").trim().toLowerCase() !== fuIdVsm.trim().toLowerCase()) return false;
      }
      if (fuRev) {
        // Código REV: casa por trecho ignorando pontuação e o prefixo, então
        // "452", "rev-452" e "REV452" todos encontram "REV-452".
        const alvo = String(x.codigo || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        const q = fuRev.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (!q || !alvo.includes(q)) return false;
      }
      return true;
    };
    const corpo = FU_GRUPOS.map(g => {
      const lista = (d[g.k] || []).filter(passa);
      if (!lista.length) return "";
      return `
        <div class="fu-grupo ${g.cls}">
          <div class="fu-grupo-hd">
            <div class="fu-grupo-top"><h3>${g.tit}</h3><span class="fu-count">${lista.length}</span><span class="hint">${g.desc}</span></div>
            ${g.sub ? `<div class="fu-grupo-sub">${g.sub}</div>` : ""}
          </div>
          <div class="fu-rows">${lista.map(fuRow).join("")}</div>
        </div>`;
    }).join("");
    wrap.innerHTML = corpo || `<div class="empty">Nenhum prospect com os filtros aplicados.</div>`;
  }

  function atualizarBadgeFollowUp(d) {
    const el = $("tab-followup-badge");
    if (!el) return;
    const urgentes = (d.contagem && (d.contagem.vencidas + d.contagem.hoje)) || 0;
    if (urgentes > 0) { el.textContent = urgentes; el.hidden = false; }
    else { el.hidden = true; }
  }

  // Identificação visual por origem de aquisição. Cada origem tem uma cor fixa
  // e padronizada (classe CSS .fu-org.org-*). O match é por palavra-chave sobre
  // a origem normalizada, para que variações e NOVOS contatos caiam na cor certa
  // automaticamente. Laranja fica reservado ao "retorno no dia" (grupo Para hoje).
  function origemInfo(origem) {
    const n = String(origem || "").trim().toLowerCase();
    if (!n) return null; // sem origem cadastrada: não polui a lista
    if (n.includes("vsm"))                      return { cls: "org-vsm",    label: "VSM" };
    if (n.includes("formul"))                   return { cls: "org-form",   label: "Formulário" };
    if (n.includes("rota") || n.includes("visita") || n.includes("presenc")) return { cls: "org-rota", label: "Rota/visita" };
    if (n.includes("consultor") || n.includes("comercial")) return { cls: "org-prospc", label: "Prosp. consultor" };
    if (n.includes("prospec") || n.includes("sistema") || n.includes("automat") || n.includes("ativa")) return { cls: "org-prosp", label: "Prosp. sistema" };
    if (n.includes("indica"))                   return { cls: "org-indic",  label: "Indicação" };
    if (n.includes("evento"))                   return { cls: "org-evento", label: "Evento" };
    if (n.includes("inbound") || n.includes("site")) return { cls: "org-inbound", label: "Inbound" };
    if (n.includes("parceiro"))                 return { cls: "org-parc",   label: "Parceiro" };
    return { cls: "org-outro", label: origem }; // demais origens cadastradas
  }

  function origemBadge(origem) {
    const o = origemInfo(origem);
    if (!o) return "";
    return `<span class="fu-org ${o.cls}" title="Origem: ${esc(origem)}">${esc(o.label)}</span>`;
  }

  // Tag compacta de fundo suave (texto colorido sobre tinta clara da mesma cor).
  function tagSuave(txt, hex, title) {
    return `<span class="fu-tag-vsm" title="${esc(title || txt)}" style="color:${hex};background:${hex}1f;border:1px solid ${hex}3d">${esc(txt)}</span>`;
  }

  // Flag de PENDENCIA CADASTRAL (coluna BC do arquivo-mestre do formulario):
  // situacao atual do parceiro no cadastro, INDEPENDENTE da origem do contato.
  // Cor por flag (B.pendencia_cadastro_hex, vem do bootstrap); cinza se desconhecida.
  function corPendCad(flag) {
    const m = (B && B.pendencia_cadastro_hex) || {};
    return m[flag] || hexCor("cinza");
  }
  function pendCadTitle(flag, obs) {
    return "Situação do cadastro: " + (flag === "Outro" && obs ? obs : flag);
  }
  // Tag suave p/ a visualizacao externa de tags (cards do Follow-up).
  function pendCadTag(x) {
    const f = String((x && x.pendencia_cadastro) || "").trim();
    if (!f) return ""; // sem situacao preenchida (coluna BC vazia) -> sem flag
    return tagSuave(f, corPendCad(f), pendCadTitle(f, (x && x.pendencia_cadastro_obs) || ""));
  }
  // Pilula solida (destaque na ficha do parceiro).
  function pendCadPill(e) {
    const f = String((e && e.pendencia_cadastro) || "").trim();
    if (!f) return "";
    const obs = String((e && e.pendencia_cadastro_obs) || "").trim();
    const hex = corPendCad(f);
    const txt = f === "Outro" && obs ? `${f} · ${obs}` : f;
    return `<span class="pill-pendcad" title="${esc(pendCadTitle(f, obs))}" style="display:inline-flex;align-items:center;font-size:12.5px;font-weight:700;border-radius:20px;padding:4px 12px;white-space:nowrap;color:#fff;background:${hex}">${esc(txt)}</span>`;
  }

  // Tags VSM do card, a partir dos dados da Capilaridade-vsm + perfil comercial:
  //   1) Pendência (treino/contrato) — cor por classificação; neutra se vazia.
  //   2) Já fez venda (perfil comercial).
  //   3) Vendas concluídas (vendas_vsm) — só quando > 0.
  //   4) Instalações executadas (instalacoes_vsm) — só quando > 0.
  // Usa exatamente os dados já cadastrados na ficha (nada é calculado aqui).
  function tagsVSM(x) {
    const t = [];
    const p = String(x.pendencia_vsm || "").trim();
    if (p) t.push(tagSuave(p, corPendencia(p), "Pendência VSM: " + p));
    else   t.push(tagSuave("Sem classificação", hexCor("cinza"), "Pendência VSM não classificada"));

    const vendeu = x.ja_vendeu === 1 || x.ja_vendeu === true || x.ja_vendeu === "1";
    t.push(vendeu
      ? tagSuave("✓ Já fez venda", hexCor("verde"), "Já fez venda: Sim")
      : tagSuave("Sem venda", hexCor("cinza"), "Já fez venda: Não"));

    const v = Number(x.vendas_vsm) || 0;
    const i = Number(x.instalacoes_vsm) || 0;
    if (v > 0) t.push(tagSuave(`${v} ${v === 1 ? "venda" : "vendas"}`, "#0d8a74", `Vendas concluídas (VSM): ${v}`));
    if (i > 0) t.push(tagSuave(`${i} ${i === 1 ? "instalação" : "instalações"}`, "#5b4fd1", `Instalações executadas (VSM): ${i}`));
    return t.join("");
  }

  function fuRow(x) {
    const loc = [cidadeCurta(x.cidade), x.uf].filter(Boolean).join(" · ");
    const tel = x.whatsapp || x.telefone || "";
    const bits = [];
    if (x.dias_atraso != null) bits.push(`<span class="fu-tag atraso">${x.dias_atraso}d em atraso</span>`);
    else if (x.dias_para != null) bits.push(`<span class="fu-tag">em ${x.dias_para}d</span>`);
    else if (x.dias_sem_contato != null) bits.push(`<span class="fu-tag frio">${x.dias_sem_contato}d sem contato</span>`);
    else if (x.dias_sem_contato === null) bits.push(`<span class="fu-tag frio">nunca contatado</span>`);
    if (x.prioridade) bits.push(`<span class="fu-tag pri-${esc((x.prioridade||'').toLowerCase())}">${esc(x.prioridade)}</span>`);
    if (x.faixa_potencial) bits.push(`<span class="fu-tag">${esc(x.faixa_potencial)}</span>`);
    const acao = x.proxima_acao ? `<div class="fu-acao">▸ ${esc(x.proxima_acao)}</div>` : "";
    return `
      <div class="fu-row" onclick="App.abrirFicha(${x.id})">
        <div class="fu-main">
          <div class="fu-head"><b>${esc(x.nome)}</b>${origemBadge(x.origem_contato)}${pendCadTag(x)}${tagsVSM(x)}</div>
          <span class="fu-meta">${esc(loc)}${x.status ? " · " + esc(x.status) : ""}${x.responsavel ? " · " + esc(x.responsavel) : ""}</span>
          ${acao}
        </div>
        <div class="fu-side">
          ${bits.join("")}
          ${tel ? `<span class="fu-tel">${esc(fmtTel(tel))}</span>` : ""}
        </div>
      </div>`;
  }

  // ==================== PROSPECÇÃO (busca Google Places) ====================
  function initProspec() {
    if (!prospecReady) {
      $("p-uf").innerHTML = selOpts(B.ufs, "Todos os estados");
      $("p-hist-uf").innerHTML = `<option value="">Todas</option>` +
        B.ufs.map(u => `<option value="${esc(u)}">${esc(u)}</option>`).join("");
      if ($("p-pend-resp")) $("p-pend-resp").innerHTML = selOpts(B.responsaveis, "Todos os consultores");
      prospecReady = true;
      carregarCronStatus();
    }
    carregarPendentes();
    carregarHist();
  }

  async function carregarCronStatus() {
    try {
      const s = await (await fetch("/api/prospeccao/cron-status")).json();
      renderCronStatus(s);
    } catch (e) { /* silencioso */ }
  }

  function renderCronStatus(s) {
    const el = $("p-auto-txt");
    if (!el) return;
    if (!s.ativo) {
      el.innerHTML = `Varredura automática <b>inativa</b> — falta configurar a chave de busca (SERPER_API_KEY ou PLACES_API_KEY).`;
      return;
    }
    const partes = [`Varredura automática <b>diária</b> (${s.batch} cidades/dia)`];
    if (s.ultima) {
      const st = s.stats || {};
      partes.push(`última: ${esc(fmtData(s.ultima))}`);
      if (typeof st.pendentes === "number") partes.push(`${st.pendentes} pendente(s) p/ revisar, ${st.ja_na_base || 0} já na base`);
    } else {
      partes.push("ainda não executada");
    }
    if (s.total) partes.push(`cobertura: ${s.cursor || 0}/${s.total} cidades`);
    el.innerHTML = partes.join(" · ");
  }

  async function varreduraAgora() {
    const btn = $("p-runnow");
    btn.disabled = true; btn.textContent = "Rodando varredura…";
    try {
      const r = await fetch("/api/prospeccao/varredura", { method: "POST" });
      const js = await r.json();
      if (!r.ok || js.ok === false) { toast(js.erro || "Falha na varredura."); return; }
      toast(`Varredura: ${js.pendentes} novo(s) pendente(s) para revisar${js.ja_na_base ? ` · ${js.ja_na_base} já na base` : ""}.`);
      carregarCronStatus();
      carregarPendentes();
    } finally {
      btn.disabled = false; btn.textContent = "Rodar varredura agora";
    }
  }

  async function pUfMudou() {
    const uf = $("p-uf").value;
    if (!uf) {
      $("p-cidades").innerHTML = "";
      $("p-mr").innerHTML = `<option value="">Todas</option>`;
      return;
    }
    const [munis, mrs] = await Promise.all([
      fetch("/api/municipios?uf=" + encodeURIComponent(uf)).then(r => r.json()),
      fetch("/api/microrregioes?uf=" + encodeURIComponent(uf)).then(r => r.json()),
    ]);
    $("p-cidades").innerHTML = munis.map(m => `<option value="${esc(m.municipio)}">`).join("");
    $("p-mr").innerHTML = `<option value="">Todas</option>` +
      mrs.map(o => `<option value="${esc(o.microrregiao)}">${esc(o.microrregiao)}</option>`).join("");
  }

  function sugProspec(t) { $("p-termo").value = t; if ($("p-escopo")) $("p-escopo").value = "maps"; buscarProspec(); }
  function sugProspecSocial(t) { $("p-termo").value = t; if ($("p-escopo")) $("p-escopo").value = "social"; buscarProspec(); }

  async function buscarProspec() {
    const termo = $("p-termo").value.trim();
    const uf = $("p-uf").value, cidade = $("p-cidade").value.trim(), mr = $("p-mr").value;
    const escopo = $("p-escopo") ? $("p-escopo").value : "maps";
    if (!termo && !uf && !cidade) { toast("Informe um termo, cidade ou estado para buscar."); return; }
    const btn = $("p-buscar"); btn.disabled = true; btn.textContent = "Buscando…";
    $("p-saveall").style.display = "none";
    $("p-info").textContent = "";
    const ondeMsg = escopo === "social" ? "em redes sociais" : (escopo === "ambos" ? "no Google Maps e redes sociais" : "na web");
    $("p-lista").innerHTML = `<div class="empty">Buscando empresas ${ondeMsg}…</div>`;
    try {
      const p = new URLSearchParams();
      if (termo) p.set("termo", termo);
      if (uf) p.set("uf", uf);
      if (cidade) p.set("cidade", cidade);
      if (mr) p.set("microrregiao", mr);
      if (escopo) p.set("escopo", escopo);
      const r = await fetch("/api/busca-places?" + p.toString());
      const js = await r.json();
      if (!r.ok) {
        PROSPEC = [];
        $("p-lista").innerHTML = `<div class="empty">${esc(js.erro || "Falha na busca.")}</div>`;
        return;
      }
      PROSPEC = js.resultados || [];
      curPesquisa = js.pesquisa_id || null;
      renderProspecResults(js);
      carregarHist();
    } finally {
      btn.disabled = false; btn.textContent = "Buscar";
    }
  }

  function renderProspecResults(js) {
    renderMiniMapa();
    $("p-title").textContent = `Resultados (${PROSPEC.length})`;
    const novos = PROSPEC.filter(x => !x.ja_salvo).length;
    const info = [];
    if (js && js.excluidos) info.push(`${js.excluidos} grande(s) rede(s) excluída(s)`);
    if (novos) info.push(`${novos} novo(s) para salvar`);
    $("p-info").textContent = info.join(" · ");
    $("p-saveall").style.display = novos ? "" : "none";
    if (!PROSPEC.length) {
      $("p-lista").innerHTML = `<div class="empty">Nenhuma empresa encontrada para esta busca. Tente outro termo, cidade ou estado.</div>`;
      return;
    }
    $("p-lista").innerHTML = PROSPEC.map((x, i) => cardProspec(x, i)).join("");
  }

  function cardProspec(x, i) {
    const loc = [x.cidade, x.uf].filter(Boolean).join(" · ");
    const tel = x.telefone || "";
    const rede = x.rede || "";
    const linhas = [];
    if (tel) linhas.push(`<div class="pl"><span>${x.whatsapp ? "WhatsApp" : "Telefone"}</span><b>${esc(fmtTel(tel))}</b></div>`);
    if (rede && x.handle) linhas.push(`<div class="pl"><span>Perfil</span><b>${esc(x.handle)}</b></div>`);
    linhas.push(`<div class="pl"><span>CNPJ</span><b class="hint">a completar</b></div>`);
    if (x.endereco) linhas.push(`<div class="pl"><span>Endereço</span><b>${esc(x.endereco)}</b></div>`);
    if (loc) linhas.push(`<div class="pl"><span>Cidade/UF</span><b>${esc(loc)}</b></div>`);
    if (x.responsavel) linhas.push(`<div class="pl"><span>Consultor</span><b>${esc(x.responsavel)}</b></div>`);
    const links = [];
    if (rede) {
      links.push(`<a href="${esc(x.fonte || x.site)}" target="_blank" rel="noopener">Ver no ${esc(rede)}</a>`);
    } else {
      if (x.site) links.push(`<a href="${esc(x.site)}" target="_blank" rel="noopener">Site</a>`);
      if (x.fonte) links.push(`<a href="${esc(x.fonte)}" target="_blank" rel="noopener">Ver no Google Maps</a>`);
    }
    const acao = x.ja_salvo
      ? `<button class="btn" disabled style="background:var(--soft);color:var(--muted)">✓ Na fila de Pendentes</button>`
      : `<button class="btn primary" id="psave-${i}" onclick="App.salvarProspec(${i})">+ Salvar na base</button>`;
    const tipoBadge = rede
      ? `<span class="ptipo" style="background:#f3e8ff;color:#7c3aed">${esc(rede)}</span>`
      : (x.tipo ? `<span class="ptipo">${esc(x.tipo)}</span>` : "");
    return `
      <div class="pcard${x.ja_salvo ? " saved" : ""}" id="pcard-${i}">
        <div class="ph">
          <div class="pt">
            <b>${esc(x.nome)}</b>
            ${tipoBadge}
          </div>
          ${x.ja_salvo ? `<span class="badge-saved">na base</span>` : ""}
        </div>
        <div class="pkv">${linhas.join("")}</div>
        ${links.length ? `<div class="plinks">${links.join("")}</div>` : ""}
        <div class="pfoot">${acao}</div>
      </div>`;
  }

  async function salvarProspec(i) {
    const cand = PROSPEC[i];
    if (!cand || cand.ja_salvo) return;
    const btn = $("psave-" + i); if (btn) { btn.disabled = true; btn.textContent = "Enviando…"; }
    const r = await fetch("/api/prospeccao/salvar", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidatos: [cand] }),
    });
    const js = await r.json();
    if (!r.ok) { toast(js.erro || "Falha ao enviar."); if (btn) { btn.disabled = false; btn.textContent = "+ Salvar na base"; } return; }
    // Por precaução, a busca manual agora entra na FILA de Pendentes (não direto na
    // base). Só vira empresa/Follow-up após a aprovação em "Pendentes".
    cand.ja_salvo = true;
    if (js.enviados) toast("Enviado para a fila de Pendentes. Aprove em “Pendentes” para criar na base.");
    else if (js.ja_na_base) toast("Essa empresa já está na base (não reenfileirada).");
    else toast("Essa empresa já estava na fila de Pendentes.");
    renderProspecResults();
    carregarPendentes();
    recarregar();
  }

  async function salvarTodosProspec() {
    const novos = PROSPEC.filter(x => !x.ja_salvo);
    if (!novos.length) return;
    $("p-saveall").disabled = true;
    const r = await fetch("/api/prospeccao/salvar", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ candidatos: novos }),
    });
    const js = await r.json();
    $("p-saveall").disabled = false;
    if (!r.ok) { toast(js.erro || "Falha ao enviar."); return; }
    novos.forEach(x => { x.ja_salvo = true; });
    const extras = [];
    if (js.ja_na_base) extras.push(`${js.ja_na_base} já na base`);
    if (js.ja_pendentes) extras.push(`${js.ja_pendentes} já na fila`);
    toast(`${js.enviados || 0} enviada(s) para a fila de Pendentes${extras.length ? ` · ${extras.join(" · ")}` : ""}.`);
    renderProspecResults();
    carregarPendentes();
    recarregar();
  }

  // ==================== PROSPECÇÃO: pendentes da varredura ====================
  // A varredura automática não entra mais direto na base: joga os achados aqui,
  // numa fila de revisão. O usuário salva (vira empresa) ou descarta.
  async function carregarPendentes() {
    try { PEND = await (await fetch("/api/prospeccao/pendentes")).json(); }
    catch (e) { PEND = []; }
    if (!Array.isArray(PEND)) PEND = [];
    renderPendentes();
  }

  function filtrarPendentes() {
    pendFiltroResp = $("p-pend-resp") ? $("p-pend-resp").value : "";
    renderPendentes();
  }

  function renderPendentes() {
    const title = $("p-pend-title"), acts = $("p-pend-acts"), box = $("p-pend");
    if (!box) return;
    const lista = pendFiltroResp ? PEND.filter(p => (p.responsavel || "") === pendFiltroResp) : PEND;
    if (title) {
      title.textContent = pendFiltroResp
        ? `Pendentes da varredura (${lista.length} de ${PEND.length})`
        : `Pendentes da varredura (${PEND.length})`;
    }
    if (acts) acts.style.display = PEND.length ? "flex" : "none";
    if (!PEND.length) {
      box.innerHTML = `<div class="empty">Nenhum pendente. Rode a varredura (ou aguarde a diária) para encontrar novas empresas.</div>`;
      return;
    }
    if (!lista.length) {
      box.innerHTML = `<div class="empty">Nenhum pendente para o consultor <b>${esc(pendFiltroResp)}</b>. Limpe o filtro para ver todos.</div>`;
      return;
    }
    const rows = lista.map(p => {
      const local = [cidadeCurta(p.cidade), p.uf].filter(Boolean).join(" · ") || "—";
      const tel = p.whatsapp || p.telefone || "";
      const ehSocial = p.tipo === "Instagram" || p.tipo === "Facebook";
      const links = [];
      if (ehSocial) {
        links.push(`<a href="${esc(p.fonte || p.site)}" target="_blank" rel="noopener">${esc(p.tipo)}</a>`);
      } else {
        if (p.site) links.push(`<a href="${esc(p.site)}" target="_blank" rel="noopener">Site</a>`);
        if (p.fonte) links.push(`<a href="${esc(p.fonte)}" target="_blank" rel="noopener">Maps</a>`);
      }
      return `
      <tr>
        <td class="c-nome">${esc(p.nome)}${p.tipo ? `<br><span class="hint">${esc(p.tipo)}</span>` : ""}</td>
        <td class="c-loc" title="${esc(p.cidade || "")}">${esc(local)}${p.microrregiao ? `<br><span class="hint">${esc(p.microrregiao)}</span>` : ""}</td>
        <td class="c-cons">${p.responsavel ? `<span class="ptipo">${esc(p.responsavel)}</span>` : '<span class="hint">—</span>'}</td>
        <td class="c-tel">${tel ? esc(fmtTel(tel)) : '<span class="hint">—</span>'}</td>
        <td>${links.length ? links.join(" · ") : '<span class="hint">—</span>'}</td>
        <td class="c-resp">${esc(formatarData(p.encontrado_em))}</td>
        <td class="sp"></td>
        <td class="pend-row-acts">
          <button class="btn primary sm" onclick="App.salvarPendente(${p.id})">+ Salvar</button>
          <button class="btn ghost danger sm" onclick="App.descartarPendente(${p.id})">Descartar</button>
        </td>
      </tr>`;
    }).join("");
    box.innerHTML = `<table class="tbl-emp tbl-pend"><thead><tr><th>Empresa</th><th>Cidade/UF</th><th>Consultor</th><th>Contato</th><th>Links</th><th>Encontrada</th><th class="sp"></th><th>Ação</th></tr></thead><tbody>${rows}</tbody></table>`;
  }

  async function salvarPendente(id) {
    const r = await fetch("/api/prospeccao/pendentes/salvar", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [id] }),
    });
    const js = await r.json();
    if (!r.ok) { toast(js.erro || "Falha ao salvar."); return; }
    toast(js.criados ? "Empresa salva na base." : "Já estava na base (removida da fila).");
    await carregarPendentes();
    recarregar();
  }

  async function descartarPendente(id) {
    const r = await fetch("/api/prospeccao/pendentes/descartar", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [id] }),
    });
    if (!r.ok) { toast("Falha ao descartar."); return; }
    toast("Pendente descartado.");
    carregarPendentes();
  }

  async function salvarTodosPendentes() {
    if (!PEND.length) return;
    if (!confirm(`Salvar na base ${PEND.length} empresa(s) pendente(s)?`)) return;
    const r = await fetch("/api/prospeccao/pendentes/salvar", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ todos: true }),
    });
    const js = await r.json();
    if (!r.ok) { toast(js.erro || "Falha ao salvar."); return; }
    toast(`${js.criados} salva(s) na base${js.duplicados ? ` · ${js.duplicados} já existia(m)` : ""}.`);
    await carregarPendentes();
    recarregar();
  }

  async function descartarTodosPendentes() {
    if (!PEND.length) return;
    if (!confirm(`Descartar TODOS os ${PEND.length} pendentes? Não afeta quem já está na base.`)) return;
    const r = await fetch("/api/prospeccao/pendentes/descartar", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ todos: true }),
    });
    if (!r.ok) { toast("Falha ao descartar."); return; }
    toast("Fila de pendentes esvaziada.");
    carregarPendentes();
  }

  // ==================== PROSPECÇÃO: mini-mapa dos resultados ====================
  // Plota as lojas encontradas (lat/lng) num scatter geográfico que se ajusta
  // aos pontos. Verde = já na base; azul (accent) = novo. Clique → rola até o card.
  function renderMiniMapa() {
    const wrap = $("p-mapwrap"), svg = $("p-mapa"), vazio = $("p-map-empty");
    if (!wrap || !svg) return;
    if (!PROSPEC.length) { wrap.style.display = "none"; return; }
    wrap.style.display = "";
    const pts = PROSPEC
      .map((x, i) => ({ x, i, la: parseFloat(x.lat), ln: parseFloat(x.lng) }))
      .filter(o => isFinite(o.la) && isFinite(o.ln));
    if (!pts.length) { svg.innerHTML = ""; vazio.style.display = ""; return; }
    vazio.style.display = "none";

    let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
    pts.forEach(o => {
      if (o.ln < minLng) minLng = o.ln; if (o.ln > maxLng) maxLng = o.ln;
      if (o.la < minLat) minLat = o.la; if (o.la > maxLat) maxLat = o.la;
    });
    const W = 900, H = 420, pad = 36;
    const meanLat = (minLat + maxLat) / 2;
    const kx = Math.cos(meanLat * Math.PI / 180) || 1;          // corrige aspecto lng↔lat
    const spanLng = Math.max(maxLng - minLng, 0.02), spanLat = Math.max(maxLat - minLat, 0.02);
    const geoW = spanLng * kx, geoH = spanLat;
    const scale = Math.min((W - 2 * pad) / geoW, (H - 2 * pad) / geoH);
    const offX = (W - geoW * scale) / 2, offY = (H - geoH * scale) / 2;
    const proj = (ln, la) => [offX + (ln - minLng) * kx * scale, offY + (maxLat - la) * scale];

    const circles = pts.map(o => {
      const [cx, cy] = proj(o.ln, o.la);
      const fill = o.x.ja_salvo ? "var(--verde)" : "var(--accent)";
      return `<circle class="pmk" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="7" style="fill:${fill}" data-i="${o.i}"></circle>`;
    }).join("");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.innerHTML = `<g>${circles}</g>`;
    svg.querySelectorAll("circle.pmk").forEach(cir => {
      cir.addEventListener("mousemove", miniTip);
      cir.addEventListener("mouseleave", hideTip);
      cir.addEventListener("click", () => irParaCard(+cir.dataset.i));
    });
  }

  function miniTip(e) {
    const x = PROSPEC[+e.target.dataset.i]; if (!x) return;
    const loc = [x.cidade, x.uf].filter(Boolean).join(" · ");
    const tag = x.ja_salvo
      ? `<span style="color:var(--verde)">● já na base</span>`
      : `<span style="color:var(--accent)">● novo</span>`;
    showTip(e, `<strong>${esc(x.nome)}</strong>${loc ? `<div class="r"><span>${esc(loc)}</span></div>` : ""}<div class="r">${tag}</div>`);
  }

  function irParaCard(i) {
    const el = $("pcard-" + i);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    el.style.boxShadow = "0 0 0 2px var(--accent)";
    setTimeout(() => { el.style.boxShadow = ""; }, 1300);
  }

  // ==================== PROSPECÇÃO: histórico de pesquisas ====================
  function formatarData(s) {
    const m = String(s || "").match(/(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : (s || "");
  }

  async function carregarHist() {
    try { HIST = await (await fetch("/api/prospeccao/pesquisas")).json(); }
    catch (e) { HIST = []; }
    if (!Array.isArray(HIST)) HIST = [];
    renderHist();
  }

  function renderHist() {
    const el = $("p-hist"); if (!el) return;
    const filtro = ($("p-hist-uf") && $("p-hist-uf").value) || "";
    const list = filtro ? HIST.filter(h => (h.uf || "").toUpperCase() === filtro) : HIST;
    if (!list.length) {
      el.innerHTML = `<div class="empty">${HIST.length ? "Nenhuma pesquisa nesta região." : "As pesquisas realizadas aparecerão aqui."}</div>`;
      return;
    }
    const grupos = {};
    list.forEach(h => { const u = (h.uf || "").toUpperCase() || "—"; (grupos[u] = grupos[u] || []).push(h); });
    const ordem = [...B.ufs.filter(u => grupos[u]), ...Object.keys(grupos).filter(u => !B.ufs.includes(u))];
    el.innerHTML = ordem.map(u => {
      const items = grupos[u];
      const nome = (B.uf_nomes && B.uf_nomes[u]) || "";
      const titulo = u === "—" ? "Sem estado" : (nome && nome !== u ? `${u} · ${nome}` : u);
      return `<div class="hist-grp"><h4>${esc(titulo)}<span class="c">${items.length}</span></h4>${items.map(histItem).join("")}</div>`;
    }).join("");
  }

  function histItem(h) {
    const titulo = h.termo || h.text_query || "(busca geral)";
    const loc = [h.cidade, h.microrregiao].filter(Boolean).join(" · ");
    const sub = [loc, formatarData(h.atualizado_em)].filter(Boolean).join(" · ");
    return `
      <div class="hist-item">
        <div class="hi-main">
          <div class="hi-q">${h.uf ? `<span class="hi-uf">${esc(h.uf)}</span>` : ""}${esc(titulo)}</div>
          <div class="hi-sub">${esc(sub)}</div>
        </div>
        <div class="hi-stats">
          <span class="hi-pill">${h.total || 0} resultado(s)</span>
          ${h.novos ? `<span class="hi-pill novo">${h.novos} novo(s)</span>` : ""}
        </div>
        <div class="hi-acts">
          <button class="btn" style="background:var(--panel)" onclick="App.abrirPesquisa(${h.id})">Consultar</button>
          <button class="btn" style="background:var(--panel)" onclick="App.repesquisar(${h.id})">Pesquisar de novo</button>
          <button class="btn ghost danger" onclick="App.excluirPesquisa(${h.id})">Excluir</button>
        </div>
      </div>`;
  }

  // Consulta uma pesquisa anterior sem refazer a busca (carrega os resultados salvos).
  async function abrirPesquisa(id) {
    let p;
    try { p = await (await fetch("/api/prospeccao/pesquisas/" + id)).json(); }
    catch (e) { toast("Falha ao carregar a pesquisa."); return; }
    if (!p || p.erro) { toast("Pesquisa não encontrada."); return; }
    PROSPEC = p.resultados || [];
    curPesquisa = id;
    $("p-info").textContent = `Pesquisa salva em ${formatarData(p.atualizado_em)}`;
    renderProspecResults();
    $("p-mapwrap").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // Refaz a busca com os mesmos parâmetros (atualiza o registro no histórico).
  async function repesquisar(id) {
    const h = HIST.find(x => x.id === id); if (!h) return;
    $("p-termo").value = h.termo || "";
    $("p-uf").value = h.uf || "";
    await pUfMudou();
    $("p-cidade").value = h.cidade || "";
    $("p-mr").value = h.microrregiao || "";   // opção inexistente vira no-op (select fica em "Todas")
    buscarProspec();
  }

  async function excluirPesquisa(id) {
    if (!confirm("Excluir esta pesquisa do histórico? Os lojistas já salvos na base não são afetados.")) return;
    await fetch("/api/prospeccao/pesquisas/" + id, { method: "DELETE" });
    if (curPesquisa === id) curPesquisa = null;
    toast("Pesquisa excluída do histórico.");
    carregarHist();
  }

  // ==================== DRAWER: ficha / cadastro ====================
  function fieldHTML(f, val) {
    const id = "fld-" + f.k, cls = f.full ? "fld full" : "fld";
    const ico = f.tip ? " " + infoIco(f.tip, f.l) : "";   // ⓘ ao lado do rótulo quando houver explicação
    if (f.type === "bool")
      return `<div class="${cls}"><label>${f.l}${ico}</label><div class="chk"><input type="checkbox" id="${id}" ${val ? "checked" : ""}><span style="color:var(--muted);font-size:13px">Sim</span></div></div>`;
    if (f.type === "select") {
      const opts = `<option value=""></option>` + (B[f.opts] || []).map(o => `<option ${o === val ? "selected" : ""}>${esc(o)}</option>`).join("");
      // Campo restrito ao admin (ex.: Origem do contato): o time comercial vê o
      // valor mas não edita. Fica desabilitado — o `disabled` nem entra no submit,
      // então nada a limpar no salvar; o backend também preserva o valor atual.
      const admin = !!(ME && (ME.admin || ME.papel === "admin"));
      if (f.adminOnly && !admin) {
        return `<div class="${cls}"><label>${f.l}${ico} <span class="lock-ico" title="Só o administrador altera">🔒</span></label>
          <select id="${id}" disabled data-adminonly="1" title="Travado para o time comercial — só o administrador altera." style="background:var(--soft);color:var(--muted);cursor:not-allowed">${opts}</select></div>`;
      }
      return `<div class="${cls}"><label class="${f.req ? "req" : ""}">${f.l}${ico}</label><select id="${id}">${opts}</select></div>`;
    }
    if (f.type === "textarea")
      return `<div class="fld full"><label>${f.l}${ico}</label><textarea id="${id}" rows="3">${esc(val || "")}</textarea></div>`;
    if (f.type === "vsm") {
      const tem = val != null && String(val).trim() !== "";
      // Já definido → somente leitura (não pode alterar). Em branco → editável
      // (a revenda vai receber um ID VSM no futuro, ao ser credenciada).
      return tem
        ? `<div class="${cls}"><label>${f.l}${ico}</label><input type="text" id="${id}" value="${esc(val)}" readonly disabled title="Definido no credenciamento — não editável." style="background:var(--soft);color:var(--muted);cursor:not-allowed"></div>`
        : `<div class="${cls}"><label>${f.l}${ico}</label><input type="text" id="${id}" value="" placeholder="Em branco até o credenciamento"></div>`;
    }
    if (f.lock) {
      // Campo protegido (CNPJ / Razão social): depois de preenchido e vinculado a
      // uma ficha salva, fica somente-leitura. Só um admin pode desbloquear (com
      // confirmação explícita, registrada na auditoria). Enquanto em branco ou em
      // ficha nova, é editável normalmente (primeiro preenchimento).
      const temValor = val != null && String(val).trim() !== "";
      const existente = !!(cur && cur.id);
      const liberado = camposLiberados.has(f.k);
      if (existente && temValor && !liberado) {
        const admin = !!(ME && ME.papel === "admin");
        const acao = admin
          ? `<button type="button" class="lock-btn" onclick="App.desbloquearCampo('${f.k}')">Desbloquear edição</button>`
          : `<span class="lock-note">Somente administrador</span>`;
        return `<div class="${cls}"><label>${f.l}${ico} <span class="lock-ico" title="Campo protegido contra alteração acidental">🔒</span></label>
          <div class="lockrow"><input type="text" id="${id}" value="${esc(val)}" readonly data-lock="1" title="${admin ? "Protegido — use Desbloquear edição para corrigir." : "Protegido — apenas o administrador pode alterar."}">${acao}</div></div>`;
      }
      const aviso = liberado ? ` <span class="lock-open" title="Edição desbloqueada — a alteração será registrada">🔓 editável</span>` : "";
      return `<div class="${cls}"><label class="${f.req ? "req" : ""}">${f.l}${ico}${aviso}</label><input type="text" id="${id}" value="${esc(val ?? "")}"></div>`;
    }
    if (f.tel) {
      // Telefone: valor inicial já formatado, máscara em tempo real (data-mask) e
      // placeholder guiando o padrão BR. data-cel marca campos que exigem celular.
      const ph = f.cel ? "(62) 99999-9999" : "(62) 99999-9999 ou (62) 3333-4444";
      return `<div class="${cls}"><label class="${f.req ? "req" : ""}">${f.l}${ico}</label><input type="text" id="${id}" inputmode="tel" data-mask="tel"${f.cel ? ' data-cel="1"' : ""} placeholder="${ph}" value="${esc(fmtTel(val))}"></div>`;
    }
    const t = f.type === "num" ? "number" : f.type === "date" ? "date" : "text";
    return `<div class="${cls}"><label class="${f.req ? "req" : ""}">${f.l}${ico}</label><input type="${t}" id="${id}" value="${esc(val ?? "")}"></div>`;
  }

  function formHTML(e) {
    return FORM.map(sec => `<div class="sec"><h4>${sec.t}</h4><div class="grid2">${sec.f.map(f => fieldHTML(f, e ? e[f.k] : "")).join("")}</div></div>`).join("");
  }

  function kv(label, val) { return val ? `<dt>${esc(label)}</dt><dd>${esc(val)}</dd>` : ""; }

  // Paleta extra p/ classificações de pendência fora da lista conhecida —
  // garante que QUALQUER valor novo da planilha ganhe uma cor própria e estável
  // (determinística pelo texto), em vez de cair todo mundo em cinza.
  const PEND_EXTRA_HEX = ["#7b3fc4", "#0d8a74", "#c43f7b", "#1783b0", "#5b4fd1", "#b26a00"];
  function hashCor(s) {
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
    return PEND_EXTRA_HEX[Math.abs(h) % PEND_EXTRA_HEX.length];
  }

  // Cor do badge de pendência (planilha Capilaridade-vsm, coluna I).
  // Os 4 status conhecidos têm cor fixa; valores novos recebem cor automática.
  function corPendencia(p) {
    const s = String(p || "").trim();
    switch (s) {
      case "": return hexCor("cinza");
      case "Sem pendência": return hexCor("verde");
      case "Falta assinar contrato": return hexCor("laranja");
      case "Falta treinar": return hexCor("azul");
      case "Falta treinar e assinar contrato": return hexCor("vermelho");
      case "Não cadastrado Vivensis": return hexCor("cinza");
      default: return hashCor(s);
    }
  }

  // Bloco read-only com os dados do VSM (pendência + vendas + instalações).
  // Só aparece quando a empresa foi casada com a planilha de capilaridade.
  function capilaridadeVSM(e) {
    // "Não cadastrado Vivensis" e sentinela de origem Outros (Status Vivensis), nao
    // uma pendencia real da Capilaridade — nao faz o bloco de parceiro VSM aparecer.
    const pv = String(e.pendencia_vsm || "").trim();
    const temPend = !!pv && pv !== "Não cadastrado Vivensis";
    const v = Number(e.vendas_vsm) || 0;
    const i = Number(e.instalacoes_vsm) || 0;
    if (!temPend && !v && !i) return "";
    const badge = temPend
      ? `<span style="display:inline-flex;align-items:center;font-size:12.5px;font-weight:700;border-radius:20px;padding:4px 12px;white-space:nowrap;color:#fff;background:${corPendencia(e.pendencia_vsm)}">${esc(e.pendencia_vsm)}</span>`
      : "";
    return `<div class="sec"><h4>Capilaridade VSM${infoIco("Dados do parceiro no VSM (planilha Vivensis): pendência de treino/contrato, vendas concluídas e instalações executadas. Atualizado por importação — não editável aqui.", "Capilaridade VSM")}</h4>
      <dl class="kv">
        ${temPend ? `<dt>Pendência</dt><dd>${badge}</dd>` : ""}
        ${kv("Vendas concluídas", v)}${kv("Instalações executadas", i)}
      </dl></div>`;
  }

  // Pílula colorida da faixa de potencial (cor por faixa; cinza quando sem classificação).
  function faixaPill(faixa) {
    const hex = (B && B.faixa_hex && B.faixa_hex[faixa]) || "#9aa0ac";
    const txt = faixa || "Potencial não classificado";
    return `<span class="pill-faixa" style="--pc:${hex}"><span class="d" style="background:${hex}"></span>${esc(txt)}</span>`;
  }

  // Sugestao automatica de faixa de potencial (vem do backend em e.faixa_sugerida).
  // So aparece se houver sugestao e ela for diferente da faixa ja definida.
  function faixaSugeridaHTML(e) {
    const s = e && e.faixa_sugerida;
    if (!s || !s.faixa) return "";
    if (e.faixa_potencial === s.faixa) return ""; // ja esta classificado igual
    const motivos = (s.motivos || []).join(" · ");
    const jaTem = !!e.faixa_potencial;
    return `
      <div class="faixa-sug">
        <span class="fs-ico">💡</span>
        <div class="fs-txt">
          <b>Sugestão: ${esc(s.faixa)}</b>
          ${motivos ? `<span class="fs-mot">${esc(motivos)}</span>` : ""}
        </div>
        <button class="btn sm primary" onclick="App.aplicarFaixaSugerida()">${jaTem ? "Trocar" : "Usar"}</button>
      </div>`;
  }

  async function aplicarFaixaSugerida() {
    const s = cur && cur.faixa_sugerida;
    if (!cur || !cur.id || !s || !s.faixa) return;
    const r = await fetch("/api/empresas/" + cur.id + "/faixa", {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ faixa_potencial: s.faixa }),
    });
    if (!r.ok) { toast("Não foi possível aplicar a sugestão."); return; }
    toast("Potencial classificado: " + s.faixa);
    await recarregar();
    await abrirFicha(cur.id);
  }

  function viewHTML(e) {
    const chips = [];
    if (e.trabalha_telecom) chips.push("Telecom/tecnologia");
    if (e.ja_starlink) chips.push("Já vende Starlink");
    if (e.exp_antenas) chips.push("Experiência c/ antenas");
    if (e.equipe_tecnica) chips.push("Equipe técnica");
    if (e.loja_fisica) chips.push("Loja física");
    if (e.possui_estoque) chips.push("Possui estoque");
    const contatos = (e.contatos || []).map(c => {
      // Carimbo automático: quem registrou no sistema e o momento exato do registro.
      const carimbo = c.criado_por
        ? "registrado por " + esc(c.criado_por) + (c.criado_em ? " · " + esc(fmtData(c.criado_em)) : "")
        : (c.criado_em ? "registrado em " + esc(fmtData(c.criado_em)) : "");
      // Link "excluir" só para quem pode escrever (admin/operador). Remove o
      // registro do histórico (ex.: contato lançado por engano/teste). Audita no backend.
      const btnDel = (ME && ME.papel !== "consulta") ? `<button class="lnk danger" style="float:right;margin-left:8px" onclick="App.delContato(${c.id})">excluir</button>` : "";
      return `
      <div class="tl"><div class="m">${btnDel}${esc(fmtData(c.data) || c.data || "")} · ${esc(c.tipo || "")}${c.responsavel ? " · " + esc(c.responsavel) : ""}</div>
      <div class="x">${esc(c.resumo || "")}</div>
      ${c.proxima_acao ? `<div class="m">→ ${esc(c.proxima_acao)} ${c.proxima_acao_data ? "(" + esc(c.proxima_acao_data) + ")" : ""}</div>` : ""}
      ${carimbo ? `<div class="m" style="opacity:.72;font-size:11.5px">${carimbo}</div>` : ""}</div>`;
    }).join("");
    const filiais = (e.filiais || []).map(f => `
      <div class="filial"><span>${esc(f.nome || "Filial")} ${f.cidade ? "· " + esc(f.cidade) : ""} ${f.uf ? esc(f.uf) : ""}</span>
        <button class="lnk danger" onclick="App.delFilial(${f.id})">excluir</button></div>`).join("");
    return `
      <div class="statuspick" id="statuspick">${B.status.map(s =>
        `<button class="${s === e.status ? "on" : ""}" style="${s === e.status ? "color:" + hexCor(corStatus(s)) : ""}" onclick="App.setStatus('${esc(s)}')"><span class="d" style="background:${hexCor(corStatus(s))}"></span>${esc(s)}</button>`).join("")}
        ${infoIco("Clique em um status para mover a empresa de etapa no funil na hora. A cor dela muda no mapa e na lista.", "Status comercial")}</div>

      <div class="classbar">
        ${faixaPill(e.faixa_potencial)}
        <span class="pill-venda ${e.ja_vendeu ? "sim" : "nao"}">${e.ja_vendeu ? "✓ Já fez venda" : "Ainda não vendeu"}</span>
        ${pendCadPill(e)}
        ${infoIco("Resumo da classificação: a faixa de potencial de vendas/mês e se a empresa já fez a primeira venda. A flag de situação do cadastro (coluna BC da planilha) é independente da origem do contato.", "Classificação")}
      </div>
      ${faixaSugeridaHTML(e)}

      <div class="sec" style="margin-top:16px"><h4>Contato</h4>
        <dl class="kv">
          ${kv("CNPJ", e.cnpj)}${kv("Telefone", fmtTel(e.telefone_comercial))}${kv("WhatsApp", fmtTel(e.whatsapp))}
          ${kv("E-mail", e.email_comercial)}${kv("Site/Insta", e.site_instagram)}
          ${kv("Endereço", e.endereco)}${kv("Cidade", (e.cidade || "") + (e.uf ? " · " + e.uf : ""))}${kv("Microrregião", e.microrregiao)}
        </dl></div>

      <div class="sec"><h4>Responsável</h4><dl class="kv">
        ${kv("Nome", e.resp_nome)}${kv("Cargo", e.resp_cargo)}${kv("Telefone", fmtTel(e.resp_telefone))}${kv("E-mail", e.resp_email)}
      </dl></div>

      <div class="sec"><h4>Perfil comercial</h4>
        ${chips.length ? `<div class="chips">${chips.map(c => `<span class="chip">${esc(c)}</span>`).join("")}</div>` : ""}
        <dl class="kv" style="margin-top:8px">
          ${kv("Segmento", e.segmento)}${kv("Produtos", e.produtos)}${kv("Interesse", e.interesse_parceiro)}
          ${kv("Potencial", e.faixa_potencial)}${kv("Já fez venda?", e.ja_vendeu ? "Sim" : "Não")}
          ${kv("Capacidade/mês", e.capacidade_vendas_mes)}${kv("Filiais", e.qtd_filiais)}${kv("Origem", e.origem_contato)}
          ${kv("Canal", e.canal)}${kv("Responsável interno", e.responsavel)}${kv("Prioridade", e.prioridade)}
          ${kv("Status VSM", e.status_vivensis)}${kv("ID VSM", e.id_vsm)}
        </dl></div>

      ${capilaridadeVSM(e)}

      ${e.observacoes ? `<div class="sec"><h4>Observações</h4><div>${esc(e.observacoes)}</div></div>` : ""}

      <div class="sec"><h4>Filiais / unidades</h4>
        ${filiais || '<span class="hint">Nenhuma filial cadastrada.</span>'}
        <div class="grid2" style="margin-top:10px">
          <div class="fld"><input id="fil-nome" placeholder="Nome/identificação"></div>
          <div class="fld"><input id="fil-cidade" placeholder="Cidade"></div>
          <div class="fld"><input id="fil-uf" placeholder="UF" maxlength="2"></div>
          <div class="fld"><input id="fil-tel" inputmode="tel" data-mask="tel" placeholder="(62) 99999-9999"></div>
        </div>
        <button class="btn" style="margin-top:8px;background:var(--soft);color:var(--brand)" onclick="App.addFilial()">+ Adicionar filial</button>
      </div>

      <div class="sec"><h4>Histórico de contatos${infoIco("Registre cada ligação, visita ou mensagem. A 'próxima ação' informada aqui alimenta o Follow-up e a data do último contato.", "Histórico de contatos")}</h4>
        <div class="timeline">${contatos || '<span class="hint">Sem registros ainda.</span>'}</div>

        <button class="btn" id="ct-abrir" style="margin-top:12px;background:var(--soft);color:var(--brand)" onclick="App.novoContato()">+ Registrar contato</button>

        <div id="ct-form" style="display:none;margin-top:12px">
          <div class="grid2">
            <div class="fld"><label class="req">Tipo</label><select id="ct-tipo">${selOpts(B.tipos_contato, "")}</select></div>
            <div class="fld"><label class="req">Data</label><input type="date" id="ct-data"></div>
            <div class="fld"><label>Responsável</label><select id="ct-resp">${selOpts(B.responsaveis, "— eu (quem registra) —")}</select></div>
            <div class="fld"><label class="req">Próxima ação (data)</label><input type="date" id="ct-pad"></div>
            <div class="fld full"><label class="req">Resumo</label><input id="ct-resumo" placeholder="O que aconteceu neste contato"></div>
            <div class="fld full"><label class="req">Próxima ação</label><input id="ct-pa" placeholder="O que fazer a seguir"></div>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px">
            <button class="btn" style="background:var(--soft);color:var(--brand)" onclick="App.cancelarContato()">Cancelar</button>
            <button class="btn primary" id="ct-salvar" onclick="App.addContato()">Salvar atualização</button>
          </div>
        </div>
      </div>`;
  }

  // Desbloqueio de campo protegido (CNPJ / Razão social) — só admin, com
  // confirmação explícita. Libera o input in-place (sem re-render, p/ não perder
  // edições em andamento); ao salvar, o flag desbloquear_cadastro autoriza o
  // backend a gravar e registrar a alteração (quem, quando, antes/depois).
  function desbloquearCampo(k) {
    if (!(ME && ME.papel === "admin")) { toast("Apenas o administrador pode desbloquear este campo."); return; }
    const rotulo = k === "cnpj" ? "CNPJ" : "Razão social";
    const atualVal = (cur && cur[k] != null && String(cur[k]).trim() !== "") ? String(cur[k]) : "(vazio)";
    if (!confirm(
      "Desbloquear a edição de " + rotulo + "?\n\n" +
      "Valor atual: " + atualVal + "\n\n" +
      "Esta é uma correção cadastral sensível. A alteração ficará registrada na auditoria " +
      "(usuário, data, hora, valor anterior e novo). Deseja continuar?"
    )) return;
    camposLiberados.add(k);
    const el = $("fld-" + k);
    if (!el) return;
    el.readOnly = false;
    el.removeAttribute("data-lock");
    el.title = "Edição desbloqueada — a alteração será registrada.";
    const row = el.closest(".lockrow");
    const btn = row && row.querySelector(".lock-btn");
    if (btn) btn.outerHTML = '<span class="lock-open" title="Edição desbloqueada">🔓</span>';
    const lab = el.closest(".fld") && el.closest(".fld").querySelector("label .lock-ico");
    if (lab) lab.outerHTML = '<span class="lock-open" title="Edição desbloqueada">🔓</span>';
    el.focus();
    toast(rotulo + " desbloqueado. Edite e salve para registrar a correção.");
  }

  function renderDrawer() {
    camposLiberados = new Set(); // toda (re)renderização do drawer volta ao estado travado
    const e = cur;
    const nova = !e || !e.id;
    const nome = nova ? "Novo lojista" : (e.nome_fantasia || e.razao_social || "Empresa");
    const sub = nova ? "Preencha os dados e salve" :
      `${esc(e.codigo || "")}${e.cidade ? " · " + esc(e.cidade) : ""}${e.uf ? " · " + e.uf : ""}`;
    // Gating por papel (RBAC): consulta = somente leitura; excluir empresa = só admin.
    // O backend é a autoridade — isto é apenas UX (esconder o que não pode usar).
    const consulta = !!(ME && ME.papel === "consulta");
    const corpo = (!consulta && (editMode || nova)) ? formHTML(e) : viewHTML(e);
    let footer;
    if (consulta) {
      footer = `<span class="df-ro" style="color:var(--muted);font-size:13px">Perfil <b>Consulta</b> · somente leitura</span>`;
    } else if (editMode || nova) {
      footer = `<button class="btn primary" onclick="App.salvar()">Salvar</button>
         ${nova ? "" : `<button class="btn" style="background:var(--soft);color:var(--brand)" onclick="App.verFicha()">Cancelar</button>`}`;
    } else {
      footer = `<button class="btn primary" onclick="App.editarFicha()">Editar dados</button>`;
    }
    $("drawer").innerHTML = `
      <div class="dh">
        <div class="tt"><h3>${esc(nome)}</h3><div class="sub">${sub}</div></div>
        ${!nova ? `<span class="badge"><span class="d" style="background:${e.cor_hex}"></span>${esc(e.status || "")}</span>` : ""}
        <button class="btn" style="background:var(--soft);color:var(--brand)" onclick="App.fecharDrawer()">✕</button>
      </div>
      <div class="db">${corpo}</div>
      <div class="df">${footer}</div>`;
    $("overlay").classList.add("on");
    $("drawer").classList.add("on");
    // Só há campos editáveis quando a ficha está em modo de edição/cadastro.
    if (!consulta && (editMode || nova)) wireSegmentoAuto();
  }

  // Auto-atribuição do varejo (Sunamita): todo lojista de "Móveis e eletro" é,
  // por definição, do canal Varejo e da carteira da Sunamita. Ao
  // escolher esse segmento na ficha, preenchemos canal + responsável sozinhos —
  // elimina o esquecimento de marcar o canal (hoje manual). Não é destrutivo:
  // o responsável só é preenchido se estiver vazio, e os selects seguem editáveis.
  const SEG_VAREJO = "Móveis e eletro";
  const CANAL_VAREJO = "Varejo (ex.: Fujioka, Gazin...)";
  const RESP_VAREJO = "Sunamita";
  function temOpcao(sel, val) {
    return !!sel && Array.from(sel.options).some(o => o.value === val);
  }
  function wireSegmentoAuto() {
    const seg = $("fld-segmento");
    if (!seg) return;
    seg.addEventListener("change", () => {
      if (seg.value !== SEG_VAREJO) return;
      const canal = $("fld-canal"), resp = $("fld-responsavel");
      const mudou = [];
      // Canal é definicional do segmento → sempre alinha para Varejo.
      if (temOpcao(canal, CANAL_VAREJO) && canal.value !== CANAL_VAREJO) {
        canal.value = CANAL_VAREJO; mudou.push("canal Varejo");
      }
      // Responsável: só preenche se estiver vazio, para não tomar de alguém
      // que já esteja nomeado como responsável nesta ficha.
      if (temOpcao(resp, RESP_VAREJO) && !resp.value) {
        resp.value = RESP_VAREJO; mudou.push("responsável Sunamita");
      }
      if (mudou.length) toast("Móveis e eletro → " + mudou.join(" e ") + " (automático).");
    });
  }

  async function abrirFicha(id) {
    const r = await fetch("/api/empresas/" + id);
    const d = await r.json().catch(() => ({}));
    // Consultor tentando abrir ficha de outra carteira: o backend responde 403.
    if (!r.ok) { toast(d.erro || "Não foi possível abrir esta empresa."); return; }
    cur = d;
    editMode = false;
    renderDrawer();
  }
  function novaEmpresa() { cur = {}; editMode = true; renderDrawer(); }
  function editarFicha() { editMode = true; renderDrawer(); }
  function verFicha() { editMode = false; renderDrawer(); }
  function fecharDrawer() { $("overlay").classList.remove("on"); $("drawer").classList.remove("on"); cur = null; }

  function coletar() {
    const o = {};
    FORM.forEach(sec => sec.f.forEach(f => {
      const el = $("fld-" + f.k); if (!el) return;
      o[f.k] = f.type === "bool" ? el.checked : el.value;
    }));
    return o;
  }

  async function salvar() {
    const dados = coletar();
    if (!dados.razao_social && !dados.nome_fantasia) { toast("Informe a razão social ou o nome fantasia."); return; }
    // Telefones: bloqueia incompletos/inválidos. Legado inalterado (mesmo número já
    // gravado) não trava a edição de outros campos.
    const telErros = [];
    FORM.forEach(sec => sec.f.forEach(f => {
      if (!f.tel) return;
      const d = telDigitos(dados[f.k] || "");
      if (!d) return;
      if (telValido(d, !!f.cel)) return;
      if (cur && d === telDigitos(cur[f.k])) return; // legado inalterado
      telErros.push(f.l);
    }));
    if (telErros.length) { toast("Telefone inválido: " + telErros.join(", ") + ". Use DDD + número (celular com 9 dígitos)."); return; }
    // Só pede desbloqueio dos campos protegidos quando o admin realmente liberou um.
    if (camposLiberados.size) dados.desbloquear_cadastro = true;
    const nova = !cur || !cur.id;
    const url = nova ? "/api/empresas" : "/api/empresas/" + cur.id;
    const r = await fetch(url, { method: nova ? "POST" : "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(dados) });
    const js = await r.json();
    if (!r.ok) { toast(js.erro || "Erro ao salvar."); return; }
    toast(nova ? "Empresa cadastrada." : "Alterações salvas.");
    const id = nova ? js.id : cur.id;
    await recarregar();
    await abrirFicha(id);
  }

  async function setStatus(s) {
    const r = await fetch("/api/empresas/" + cur.id + "/status", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: s }) });
    if (!r.ok) { toast("Status inválido."); return; }
    toast("Status atualizado.");
    await recarregar();
    await abrirFicha(cur.id);
  }

  // Abre o formulário de novo contato (passo 1). O registro só é efetivado
  // ao clicar em "Salvar atualização" (App.addContato).
  function novoContato() {
    const f = $("ct-form"); if (f) f.style.display = "";
    const b = $("ct-abrir"); if (b) b.style.display = "none";
    const t = $("ct-tipo"); if (t) t.focus();
  }
  function cancelarContato() {
    const f = $("ct-form"); if (f) f.style.display = "none";
    const b = $("ct-abrir"); if (b) b.style.display = "";
    ["ct-tipo", "ct-data", "ct-resp", "ct-pad", "ct-resumo", "ct-pa"].forEach(id => {
      const el = $(id); if (!el) return;
      if (el.tagName === "SELECT") el.selectedIndex = 0; else el.value = "";
    });
  }
  async function addContato() {
    const btn = $("ct-salvar");
    const body = {
      tipo: $("ct-tipo").value, data: $("ct-data").value, responsavel: $("ct-resp").value,
      resumo: $("ct-resumo").value, proxima_acao: $("ct-pa").value, proxima_acao_data: $("ct-pad").value,
    };
    const faltando = [];
    if (!body.tipo) faltando.push("Tipo");
    if (!body.data) faltando.push("Data");
    if (!body.proxima_acao_data) faltando.push("Próxima ação (data)");
    if (!body.resumo.trim()) faltando.push("Resumo");
    if (!body.proxima_acao.trim()) faltando.push("Próxima ação");
    if (faltando.length) { toast("Preencha: " + faltando.join(", ") + "."); return; }
    if (btn) { btn.disabled = true; btn.textContent = "Salvando…"; }
    try {
      const r = await fetch("/api/empresas/" + cur.id + "/contatos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) {
        const js = await r.json().catch(() => ({}));
        toast(js.erro || "Não foi possível registrar o contato.");
        if (btn) { btn.disabled = false; btn.textContent = "Salvar atualização"; }
        return;
      }
      toast("Contato registrado.");
      // Mantém a ficha aberta: recarrega a base por baixo e re-renderiza a ficha,
      // que volta ao estado inicial (formulário fechado) já com o novo contato na timeline.
      await recarregar();
      await abrirFicha(cur.id);
    } catch (e) {
      toast("Não foi possível registrar o contato.");
      if (btn) { btn.disabled = false; btn.textContent = "Salvar atualização"; }
    }
  }
  async function delContato(id) {
    if (!confirm("Excluir este registro do histórico de contatos? Esta ação não pode ser desfeita.")) return;
    const r = await fetch("/api/contatos/" + id, { method: "DELETE" });
    if (!r.ok) { toast("Não foi possível excluir o registro."); return; }
    toast("Registro removido do histórico.");
    await recarregar();
    await abrirFicha(cur.id);
  }

  async function addFilial() {
    const body = { nome: $("fil-nome").value, cidade: $("fil-cidade").value, uf: $("fil-uf").value, telefone: $("fil-tel").value };
    if (!body.nome && !body.cidade) { toast("Informe ao menos o nome ou a cidade da filial."); return; }
    await fetch("/api/empresas/" + cur.id + "/filiais", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    toast("Filial adicionada.");
    await recarregar();
    await abrirFicha(cur.id);
  }
  async function delFilial(id) {
    await fetch("/api/filiais/" + id, { method: "DELETE" });
    await recarregar();
    await abrirFicha(cur.id);
  }

  async function excluir() {
    if (!confirm("Excluir esta empresa e todo o histórico? Esta ação não pode ser desfeita.")) return;
    await fetch("/api/empresas/" + cur.id, { method: "DELETE" });
    toast("Empresa excluída.");
    fecharDrawer();
    recarregar();
  }

  // ==================== Import / export ====================
  function exportar() { location.href = "/api/export.xlsx?" + qs(); }
  function modelo() { location.href = "/api/modelo.xlsx"; }
  function abrirImport() { $("fileimport").click(); }
  async function fazerImport(input) {
    if (!input.files.length) return;
    const fd = new FormData(); fd.append("arquivo", input.files[0]);
    toast("Importando…");
    const r = await fetch("/api/import", { method: "POST", body: fd });
    const js = await r.json();
    input.value = "";
    if (!r.ok) { toast(js.erro || "Falha na importação."); return; }
    toast(`Importação: ${js.criados} nova(s), ${js.atualizados} atualizada(s).`);
    recarregar();
  }

  // ==================== util ====================
  function limparFiltros() {
    ["f-uf", "f-mr", "f-seg", "f-status", "f-faixa", "f-vendeu", "f-resp", "f-canal"].forEach(id => $(id).value = "");
    ["f-cred", "f-pot", "f-tel"].forEach(id => $(id).checked = false);
    $("busca").value = ""; sel = null;
    $("map-ctx").textContent = "Concentração de empresas por microrregião · marcadores = empresas por status";
    recarregar();
  }
  function buscaDebounced() { clearTimeout(buscaTimer); buscaTimer = setTimeout(recarregar, 280); }
  function tema() {
    const atual = document.documentElement.getAttribute("data-theme");
    const novo = atual === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", novo);
    localStorage.setItem("tema", novo);
  }
  let toastTimer = null;
  function toast(msg) {
    const t = $("toast"); t.textContent = msg; t.classList.add("on");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("on"), 2600);
  }

  // ==================== CONCILIAÇÃO (fila de duplicatas) ====================
  const SINAL_ROT = {
    cnpj: "CNPJ igual", id_vsm: "ID VSM igual", nome: "nome parecido",
    nome_fantasia: "nome fantasia igual", telefone: "telefone igual",
    cidade: "mesma cidade", uf: "mesma UF", email: "e-mail igual",
  };
  function concilBadges(sinais) {
    return Object.keys(sinais || {}).filter(k => sinais[k])
      .map(k => `<span class="concil-sig">${esc(SINAL_ROT[k] || k)}</span>`).join("");
  }
  function concilFichaHTML(e, rotulo) {
    if (!e) return `<div class="concil-ficha vazia">ficha removida</div>`;
    const linha = (lb, v) => v ? `<div><span class="cl">${lb}:</span> ${esc(String(v))}</div>` : "";
    return `<div class="concil-ficha">
      <div class="concil-ficha-hd"><b>${rotulo}</b> · <a class="lnk" onclick="App.abrirFicha(${e.id})">#${e.id} ${esc(e.codigo || "")}</a></div>
      <div class="concil-ficha-nm">${esc(e.razao_social || e.nome_fantasia || "(sem nome)")}</div>
      ${linha("Fantasia", e.nome_fantasia && e.nome_fantasia !== e.razao_social ? e.nome_fantasia : "")}
      ${linha("CNPJ", e.cnpj)}
      ${linha("ID VSM", e.id_vsm)}
      ${linha("Cidade/UF", [e.cidade, e.uf].filter(Boolean).join("/"))}
      ${linha("Telefone", e.telefone_comercial || e.whatsapp)}
      ${linha("E-mail", e.email_comercial)}
      ${linha("Origem", e.origem_contato)}
      ${linha("Status", e.status)}
    </div>`;
  }
  async function carregarConciliacao() {
    const alvo = $("view-concil"); if (!alvo) return;
    alvo.innerHTML = `<section class="card"><div class="bd"><div class="empty">Carregando fila de conciliação…</div></div></section>`;
    let itens = [];
    try { const r = await fetch("/api/conciliacao"); itens = r.ok ? await r.json() : []; } catch (e) {}
    const cards = itens.map(it => {
      const conf = it.confianca === "alta" ? "alta" : "media";
      const a = it.empresa_a, b = it.empresa_b;
      return `<div class="concil-card conf-${conf}">
        <div class="concil-hd">
          <span class="concil-conf ${conf}">${conf === "alta" ? "Alta confiança" : "Revisar"}</span>
          <span class="concil-score">score ${Math.round(it.score)}</span>
          <span class="concil-origem">${it.origem_deteccao === "varredura" ? "varredura" : "import"}</span>
          <span class="concil-sigs">${concilBadges(it.sinais)}</span>
        </div>
        <div class="concil-par">
          ${concilFichaHTML(a, "Mestre sugerido")}
          <div class="concil-seta">←</div>
          ${concilFichaHTML(b, "Absorvido")}
        </div>
        <div class="concil-acoes">
          <button class="btn primary" onclick="App.concilAprovar(${it.id}, ${it.mestre_sugerido})">Fundir (manter #${it.mestre_sugerido})</button>
          <button class="btn ghost" onclick="App.concilAprovar(${it.id}, ${it.absorvido_sugerido})" data-tip="Inverte: mantém a outra ficha como mestre.">Inverter: manter #${it.absorvido_sugerido}</button>
          <button class="btn ghost danger" onclick="App.concilRejeitar(${it.id})" data-tip="Não são o mesmo parceiro: não volta a aparecer na fila.">Não é duplicata</button>
        </div>
      </div>`;
    }).join("");
    alvo.innerHTML = `
      <section class="card">
        <div class="hd">
          <h2>Conciliação de parceiros duplicados</h2>
          <span class="map-ctx">Pares prováveis de serem o mesmo parceiro (Formulário × VSM). Aprovar funde as duas fichas numa só, preservando histórico; rejeitar marca que são parceiros distintos.</span>
        </div>
        <div class="bd">
          <div class="concil-bar">
            <button class="btn ghost" onclick="App.concilVarredura()" data-tip="Varre a base atual em busca de duplicatas e preenche esta fila.">Rodar varredura na base</button>
            <span class="concil-count">${itens.length} ${itens.length === 1 ? "par pendente" : "pares pendentes"}</span>
          </div>
          <div class="concil-lista">${cards || '<div class="empty">Nenhum par pendente. Rode a varredura para procurar duplicatas na base.</div>'}</div>
        </div>
      </section>`;
  }
  async function concilAprovar(cid, masterId) {
    if (!confirm("Fundir as duas fichas numa só (mantendo #" + masterId + ")? A outra ficha é absorvida e removida; o histórico é preservado.")) return;
    const r = await fetch("/api/conciliacao/" + cid + "/aprovar", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ master_id: masterId }),
    });
    const js = await r.json().catch(() => ({}));
    if (!r.ok) { toast(js.erro || "Não foi possível fundir."); return; }
    toast("Fichas fundidas."); await carregarConciliacao(); recarregar();
  }
  async function concilRejeitar(cid) {
    const obs = prompt("Por que não são o mesmo parceiro? (opcional)") || "";
    const r = await fetch("/api/conciliacao/" + cid + "/rejeitar", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ obs }),
    });
    if (!r.ok) { const js = await r.json().catch(() => ({})); toast(js.erro || "Falha ao rejeitar."); return; }
    toast("Marcado como não-duplicata."); await carregarConciliacao();
  }
  async function concilVarredura() {
    toast("Varrendo a base…");
    const r = await fetch("/api/conciliacao/varredura", { method: "POST" });
    const js = await r.json().catch(() => ({}));
    if (!r.ok) { toast(js.erro || "Falha na varredura."); return; }
    toast((js.criados || 0) + " novo(s) par(es) encontrado(s)."); await carregarConciliacao();
  }

  return {
    init, view, ufMudou, limparFiltros, buscaDebounced, tema,
    abrirFicha, novaEmpresa, editarFicha, verFicha, fecharDrawer, salvar, setStatus, aplicarFaixaSugerida, desbloquearCampo,
    drillResumo, painelToggle, painelLimpar,
    novoContato, cancelarContato, addContato, delContato, addFilial, delFilial, excluir, realce,
    apMetrica, apSelUF,
    exportar, modelo, abrirImport, fazerImport,
    pUfMudou, sugProspec, sugProspecSocial, buscarProspec, salvarProspec, salvarTodosProspec,
    varreduraAgora, fuFiltrar, fuBuscar, fuBuscarCnpj, fuBuscarIdVsm, fuBuscarRev,
    salvarPendente, descartarPendente, salvarTodosPendentes, descartarTodosPendentes, filtrarPendentes,
    renderHist, abrirPesquisa, repesquisar, excluirPesquisa,
    navToggle,
    toggleUserMenu, abrirTrocarSenha, salvarSenha, abrirUsuarios, addUsuario, resetUsuario, delUsuario, fecharModal,
    toggleGerencial, gerPreset, gerCustom, gerToggleColab, gerTodosColab,
    setPapel, abrirMinhasSessoes, logoutAll, abrirSeguranca, segAba, segRevogar,
    abrirBackup, backupAgora, backupExcluir, backupRestaurar,
    carregarConciliacao, concilAprovar, concilRejeitar, concilVarredura,
    prodFiltrar, prodLimpar, prodUf, prodSort, prodExport,
    instFiltrar, instLimpar, instExport, instScroll,
    rotaToggleDia, rotaConfig, rotaSalvarConfig, rotaAtribuirPendencia,
  };
})();

document.addEventListener("DOMContentLoaded", App.init);
