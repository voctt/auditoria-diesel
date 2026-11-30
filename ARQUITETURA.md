# ARQUITETURA — auditoria-diesel

SPA estática (HTML/CSS/JS puro, sem build) + ingestão Python. Firestore via REST. API KMM (Worker Cloudflare).

## 1. Mapa de Manutenção (Quais arquivos pedir)

| Tela / Fluxo / Problema | Arquivos Obrigatórios | Arquivos de Apoio (HTML/CSS/Dados) |
|---|---|---|
| Login / bloqueio / sessão Firebase | login.js | login.css, index.html |
| Painel Principal / KPIs / filtros / prioridade / termômetro | painel.js | index.html, style.css, cidades.js |
| Mapa UF / choropleth / roteirizador / geocodificação | mapa.js | index.html, style.css, cidades.js |
| Matrizes gerenciais / Gaps and Islands / insights | matrizes.js | index.html, style.css |
| Auditoria comercial / aderência / saving / conformidade | auditoria.js | index.html, style.css, tratativas.js |
| Tratativas / Rolodex / modal de acordo | tratativas.js | index.html, style.css |
| Fechamento executivo / dossiê / pareceres | fechamento.js | index.html, style.css, tratativas.js |
| Script ANP (XLSX → Firestore) | atualizar_anp.py | sem front; credenciais FIREBASE_SERVICE_ACCOUNT |
| Layout / tema / cards / tabelas | style.css | index.html |
| Layout da tela de login | login.css | login.js |
| Catálogo de cidades / coordenadas | cidades.js | mapa.js, painel.js |

Regra: pedir o par obrigatório + index.html quando houver mudança de IDs, onclick ou seções.

## 2. Estado Global e Dependências Cruzadas

Ordem de carregamento (index.html):
1. CSS: login.css, style.css
2. CDN: Bootstrap 5.3 bundle, ApexCharts, Leaflet 1.9.4, Leaflet Routing Machine 3.2.12
3. cidades.js
4. matrizes.js
5. mapa.js
6. auditoria.js
7. fechamento.js
8. Fim do body, nesta ordem: tratativas.js, login.js, painel.js

Globais (nomeVariavel -> quem cria/atualiza | quem lê):
- baseCidadesBrasil -> cidades.js | mapa.js, painel.js (listaCidades)
- baseRegistrosMensais -> painel.js (carregarDados) | painel.js, auditoria.js, matrizes.js, mapa.js, fechamento.js, tratativas.js
- dadosAnpBaseGlobal -> painel.js (buscarDadosAnpFirestore) | matrizes.js (obterBaseAnpOficial)
- anpRevenda / anpDistribuicao -> painel.js | mapa.js, auditoria.js, fechamento.js, matrizes.js
- referencia_anp_brasil / referencia_antt -> painel.js | painel.js (atualizarCardAnpBrasil)
- modoAtual -> painel.js (alternarModoOperacao) | painel.js, auditoria.js, matrizes.js, fechamento.js
- ufFiltrada / postoFiltrado / redeFiltrada -> painel.js; mapa.js (clique UF) | painel.js
- mapaTratativasCadastradas -> tratativas.js (carregarTodasTratativasFirestore, abrirModalTratativa) | painel.js, auditoria.js, fechamento.js, mapa.js
- postoAtivoTratativa / listaHistoricoAtiva / indiceRolodexAtivo -> tratativas.js | tratativas.js
- utilizadorAutenticado -> login.js | tratativas.js (Bearer idToken e RBAC), fechamento.js
- competenciaFechamentoAtiva -> fechamento.js | fechamento.js
- cacheGeocodificacao / filaGeocodificacaoNominatim / ultimaConsultaNominatim -> mapa.js | mapa.js
- localStorage voctt-geocodificacao-nominatim-v1 -> mapa.js | mapa.js

Chamadas diretas entre módulos:
- painel.js -> alternarModoOperacao chama renderizarAbaMatrizes (matrizes.js), renderizarAbaAuditoriaComercial (auditoria.js), renderizarAbaFechamentoExecutivo (fechamento.js), inicializarMapaLeaflet (mapa.js)
- painel.js -> processarPainel usa obterTratativaPosto (tratativas.js) e aplicarTratativasNosPostos (mapa.js)
- painel.js -> classificarPostoPorAnpEUf, calcularExtremosPrecoPorUf, obterReferenciaAnpPorUf (mapa.js)
- painel.js -> aplicarFiltroUfSelect chama atualizarCoresMiniMapa (mapa.js)
- mapa.js -> clique em UF define ufFiltrada e chama processarPainel (painel.js)
- mapa.js -> calcularRotaLeaflet usa obterCoordenadasNominatim e obterCoordenadasCidadeLocal (cidades.js)
- auditoria.js -> abre modal via abrirModalTratativa e lê obterTratativaPosto (tratativas.js); usa obterReferenciaAnpPorUf (mapa.js)
- fechamento.js -> usa obterFichaTratativaAteData, anpRevenda/anpDistribuicao (painel.js)
- matrizes.js -> obterBaseAnpOficial reutiliza dadosAnpBaseGlobal ou busca Firestore
- tratativas.js -> popularSeletorPostosDestino lê baseRegistrosMensais (painel.js)
- login.js -> liberarAcessoDashboard chama carregarDados (painel.js)
- Utilitários de texto (normalizarTextoComparacao, normalizarTextoBusca, normalizarTexto) vêm de mapa.js e painel.js

## 3. Contratos de Dados (API KMM e Firestore)

Projeto Firebase: cargosoft-diesel. Base REST: firestore.googleapis.com/v1/projects/cargosoft-diesel/databases/(default)/documents

- API KMM Worker: GET https://api-abastecimentos.klapowsko.workers.dev (WORKER_URL em painel.js). Resposta: status === "sucesso" e dados[]. Campos por ciclo: POSTO, UF_POSTO, MUNICIPIO_POSTO, TIPO_OPERACAO (INTERNO|EXTERNO), VOLUME_CICLO, VALOR_TOTAL_CICLO, VALOR_UNITARIO, QTD_ABASTECIMENTOS, DATA_FIM_CICLO, MES_ANO.
- anp_consolidada/mensal_{ano} (escrita: atualizar_anp.py com merge; leitura: painel.js, matrizes.js). Campos: revenda (UF -> AAAA-MM -> valor), distribuicao (idem), atualizado_em (timestamp), referencia_anp_brasil {valor, periodo "Semana ate dd/mm/yyyy"}; fallback leitura referencia_antt.
- tratativas_diesel/{POSTO_UF} (docId normalizado, maiúsculo, não alfanumérico -> _). Campos raiz: posto, uf, municipio, status, preco_acordado, preco_base, preco_proposto, volume_ref, posto_destino, posto_destino_uf, contato, telefone, notas, vigencia, autor, atualizado_em. Campo historico[] (mapValue): data, vigencia, autor, status, preco, preco_base, preco_proposto, volume_ref, saving, notas, contato, posto_destino, posto_destino_uf. Status: ACORDO_FECHADO, POSTO_BLOQUEADO, EM_ABERTO, SEM_RETORNO. Legado sem historico usa atualizado_em e preco_acordado.
- fechamentos_dossie/{competencia} (fechamento.js). Leitura carregarDossieMesFirestore: GET; 404 = vazio. Campos lidos: notas_gestor (stringValue, legado -> cacheDossieMes), pareceres (arrayValue de mapValue: titulo, subtitulo, texto, criado_em -> criadoEm, autor, indicadores[] {titulo, valor doubleValue}).
- Escrita salvarParecerGestor: PATCH sem updateMask, body: mes_ano (stringValue = competência), pareceres (array completo, serializarParecerFirestore), atualizado_em (timestamp). Sem updateMask o documento é sobrescrito inteiro: notas_gestor é apagado no primeiro salvamento.
- Firebase Auth REST: identitytoolkit.googleapis.com/v1/accounts:signInWithPassword. Usa idToken, email, localId. Grava utilizadorAutenticado.
- Nominatim: nominatim.openstreetmap.org/search?format=json&q=...&limit=1 (Accept-Language pt-BR, 1 req/s).
- GeoJSON das UFs: raw.githubusercontent.com (malha brazil-states). Tiles OpenStreetMap.
- Fontes ANP (atualizar_anp.py): planilhas XLSX gov.br de revenda por estado, distribuição por estado e referência Brasil.
- Credenciais Python: env FIREBASE_SERVICE_ACCOUNT, depois serviceAccountKey.json, depois credencial default.

## 4. Inventário Técnico por Arquivo

### atualizar_anp.py
- **Papel:** ingere XLSX oficiais ANP (revenda, distribuição, Brasil) e grava referências no Firestore.
- **Regras de negócio / Cálculos:**
  - Filtra DIESEL S10 (revenda e distribuição) e DIESEL B S10 (distribuição, aba ESTADOS, skiprows=8). Revenda e Brasil usam skiprows=17.
  - Mantém só ANO_REFERENCIA atual; média por UF e mês, arredondada em 3 casas.
  - Brasil: última semana, periodo "Semana ate dd/mm/yyyy".
  - Retry 5x com backoff 3 em 429/5xx; adaptador TLS SECLEVEL=1.
- **Funções:**
  - inicializar_firebase() — resolve credenciais e inicia Admin
  - extrair_revenda_estados() — média S10 revenda por UF/mês
  - extrair_distribuicao_estados() — média S10 e B S10 distribuição
  - extrair_referencia_anp_brasil() — última semana nacional
  - executar_atualizacao() — orquestra extração e merge no Firestore
- **DOM / Endpoints / Dependências:** gov.br XLSX; Firestore anp_consolidada/mensal_{ano}; sem DOM.

### index.html
- **Papel:** shell da SPA: header, KPIs, modos, seções de painel, roteirizador, matrizes, auditoria e fechamento.
- **Regras de negócio / Cálculos:**
  - Sem regra própria. Carrega CDNs e scripts na ordem da seção 2.
  - Botões .btn-toggle-tipo chamam alternarModoOperacao(modo).
- **Funções:**
  - carregarDados() — dispara carga inicial (painel.js)
  - processarPainel() — recalcula painel (painel.js)
  - alternarModoOperacao(modo) — troca seção e modo ativo (painel.js)
- **DOM / Endpoints / Dependências:** filtroMesAno, btnModoGeral, btnModoInterno, btnModoExterno, btnModoRota, btnModoMatrizes, btnModoAuditoria, btnModoFechamento, gridKpisPrincipais, miniMapaBrasil, secaoPainelPrincipal, secaoRoteirizador, secaoMatrizesGerenciais, secaoAuditoriaComercial, secaoFechamentoExecutivo; libs Bootstrap, ApexCharts, Leaflet.

### login.js
- **Papel:** autentica no Firebase Auth e libera o dashboard após login.
- **Regras de negócio / Cálculos:**
  - signInWithPassword; sucesso grava utilizadorAutenticado {email, idToken, localId}.
  - Sem login, .container-fluid fica oculto e #telaBloqueioLogin visível.
  - liberarAcessoDashboard aguarda fade de 400 ms e chama carregarDados().
  - Atenção: API key Firebase está hard-coded no arquivo.
- **Funções:**
  - executarLoginFirebase(event) — envia credenciais ao Auth REST
  - liberarAcessoDashboard() — remove bloqueio e carrega dados
- **DOM / Endpoints / Dependências:** telaBloqueioLogin, formAcessoVoctt, campoEmailVoctt, campoSenhaVoctt, btnSubmeterLogin, msgErroLogin, .container-fluid; identitytoolkit accounts:signInWithPassword; chama painel.js.

### login.css
- **Papel:** estilos da tela de bloqueio e do card de login.
- **Regras de negócio / Cálculos:** sem regra; overlay, card centralizado, inputs e animações.
- **Funções:** sem funções (CSS).
- **DOM / Endpoints / Dependências:** #telaBloqueioLogin, .card-login-voctt, .brand-logo-central, .form-floating-custom, .input-login-voctt, .btn-login-entrar, #msgErroLogin.

### painel.js
- **Papel:** núcleo do painel: carrega ANP (Firestore), tratativas e KMM (Worker) em paralelo; filtros, KPIs, prioridades e termômetro.
- **Regras de negócio / Cálculos:**
  - filtrarRegistrosYtd mantém só o ano mais recente da base.
  - classificarRedePosto retorna MARAJO, GRAAL, SIM, HG ou OUTROS.
  - Prioridade: máx. 5 postos (MAX_POSTOS_PRIORIDADE). Completa com tratativas que vencem em 0 a 5 dias (JANELA_TRATATIVA_PROXIMA_DO_VENCIMENTO). Limite de 25 dias (DIAS_LIMITE_TRATATIVA).
  - INTERNO: município mapeado para filial (Barueri, Ribeirão Preto, Colombo, Eusébio, Simões Filho, Goiânia).
  - Card ANP Brasil usa referencia_anp_brasil, com fallback referencia_antt.
  - Desvio por posto = (preço − ANP) × litros.
- **Funções:**
  - carregarDados() — busca ANP, tratativas e KMM em paralelo
  - buscarDadosAnpFirestore() — lê anp_consolidada/mensal_{ano}
  - alternarModoOperacao(modo) — troca seção e modo ativo
  - processarPainel() — recalcula KPIs e listas filtradas
  - popularFiltrosDinamicos() — preenche selects de UF, rede e posto
  - aplicarFiltroUfSelect() — aplica filtro de UF
  - aplicarFiltroRede() — aplica filtro de rede
  - filtrarPorPostoClique(nomePosto) — alterna filtro de posto
  - limparFiltroUf() — remove filtro de UF
  - limparFiltroPosto() — remove filtro de posto
  - filtrarRegistrosYtd(registros) — mantém ano mais recente
  - classificarRedePosto(nomePosto) — retorna rede do posto
  - obterDiasAteVencimentoTratativa(vigencia, hoje) — dias até vencer
  - complementarPostosPrioritariosComTratativas(...) — completa lista de prioridade
  - obterAnoMaisRecenteBase(registros) — ano mais recente da base
  - atualizarTextosHeaderPainel() — atualiza título por modo
- **DOM / Endpoints / Dependências:** WORKER_URL; Firestore anp_consolidada; IDs de index.html (btnSincronizar, filtroUfSelect, filtroRede, filtroPosto, listaTermometroPostos, listaPrioridadeAcao, cardAnpBrasil); depende de cidades.js, mapa.js, tratativas.js, login.js.

### mapa.js
- **Papel:** mini-mapa do Brasil (choropleth por UF) e roteirizador Leaflet com postos, rota e geocodificação.
- **Regras de negócio / Cálculos:**
  - Legenda: 4 faixas de CORES_CONCENTRACAO_MAPA (#4ade80, #22c55e, #1c483a, #062316), passos arredondados, passo mínimo 1000 L.
  - Clique em UF define ufFiltrada e chama processarPainel.
  - Distância: haversine, R = 6371 km.
  - Posto na rota: projeção no segmento mais próximo; km acumulado.
  - Cor do pin: DESATUALIZADO (>30 dias) cinza; acima da ANP vermelho; maior preço da UF vermelho; menor preço da UF e ≤ ANP verde; demais laranja.
  - Apoio: postos entre 201 e 400 km da rota.
  - Geocodificação: cidades locais, depois cache, depois Nominatim (1 req/s, 2 tentativas).
- **Funções:**
  - normalizarTextoComparacao(txt) — normaliza texto sem acento
  - extrairSiglaUf(props) — sigla da UF do GeoJSON
  - inicializarMiniMapaBrasil() — cria mapa de UFs
  - calcularFaixasConcentracao(min, max) — faixas da legenda
  - atualizarCoresMiniMapa() — recolore UFs por volume
  - gerarConteudoTooltipUf(uf) — conteúdo do tooltip
  - calcularDistanciaKm(lat1, lon1, lat2, lon2) — distância haversine
  - obterReferenciaAnpPorUf(uf, dataString, tipoOperacao) — ANP do mês ou última disponível
  - verificarSePrecoDesatualizado(dataString) — true se >30 dias
  - classificarPostoPorAnpEUf(posto, extremosPorUf) — cor e status do pin
  - calcularExtremosPrecoPorUf(postos) — menor e maior preço por UF
  - aplicarTratativasNosPostos(postos) — funde acordo na mesa
  - prepararSegmentosRota(routeCoords) — segmentos com km acumulado
  - calcularPosicaoPostoNaRota(coords, segmentos) — posição do posto na rota
  - obterCoordenadasCidadeLocal(municipio, uf) — coordenadas de cidades.js
  - obterCoordenadasNominatim(municipio, uf) — geocodifica com cache
  - priorizarPostosComCoordenadasLocais(postos) — ordena por coordenada local
  - inicializarMapaLeaflet() — cria mapa do roteirizador
  - configurarAutocompletarItem(itemEl) — autocomplete de cidade
  - adicionarCampoParada() — adiciona parada (máx. 10)
  - calcularRotaLeaflet() — traça rota e mapeia postos
  - limparRoteirizador() — limpa rota e filtros
- **DOM / Endpoints / Dependências:** miniMapaBrasil, legendaConcentracao, mapLeaflet, containerPontosRota, .ponto-rota-item, .input-cidade-rota, .hidden-coord-rota, .autocomplete-list, filtroMapaLivreUf, filtroMapaLivreRede, btnCalcularRotaLeaflet, btnAlternarPostosApoio, btnAdicionarParada; GeoJSON raw.githubusercontent; Nominatim; localStorage; depende de cidades.js, painel.js (ufFiltrada, processarPainel, anpRevenda), tratativas.js.

### matrizes.js
- **Papel:** matrizes gerenciais de garagens e postos com médias ponderadas, comparação ANP e insights (Gaps and Islands).
- **Regras de negócio / Cálculos:**
  - Média ponderada = soma(VALOR_TOTAL_CICLO) / soma(VOLUME_CICLO); QTD_ABASTECIMENTOS define significância (>30 transações).
  - Chave interna separa SP em SP_BAR e SP_RP.
  - Comparação com ANP só conta meses com ANP disponível.
  - Posto vilão = maior desvio (preço − ANP) × litros.
  - Spread: ≥ R$ 0,50/L verde; < R$ 0,15/L crítico (vermelho) em gerarInsightsInteligentes.
  - Painel de checagem bruta: 4 tabelas, ocultas por padrão, alternadas por alternarPainelAuditoria.
- **Funções:**
  - obterBaseAnpOficial() — cache ou Firestore ANP
  - calcularMatrizesGerenciais(registros) — agrega matrizes e médias
  - getComparativoTotalAnp(chaveUnidade, ufReferencia, tipo, tabelaReferencia) — variação paga vs ANP só em meses pareados (interna)
  - obterChaveInternaUnidade(registro) — chave de unidade (SP_BAR/SP_RP)
  - obterRotuloInterno(chave) — rótulo exibido (SP (Barueri) / SP (Rib. Preto))
  - obterUfPai(chave) — UF pai de SP_BAR/SP_RP
  - obterPostoVilao(registros, chaveUnidade, mes, tipoOperacao, refAnp) — maior desvio (preço − ANP) × litros
  - obterPostoVilao(registros, chaveUnidade, mes, tipoOperacao, refAnp) — pior posto
  - gerarInsightsInteligentes(analiseExterna, analiseInterna, analiseSpread) — gera alertas
  - alternarPainelAuditoria() — mostra checagem bruta
  - emitirRelatorioMatrizes() — abre impressão do relatório
- **DOM / Endpoints / Dependências:** secaoMatrizesGerenciais, painelChecagemBruta, btnToggleAuditoria; Firestore anp_consolidada/mensal_{ano}; depende de painel.js (dadosAnpBaseGlobal, baseRegistrosMensais).

### auditoria.js
- **Papel:** aba Auditoria Comercial: aderência ao acordo, saving vs ANP, negociação direta, conformidade e detalhamento por posto.
- **Regras de negócio / Cálculos:**
  - Preço base: valor congelado no Firestore ou retroativo (último preço antes da vigência, ou média de até 3 meses cheios anteriores).
  - Régua do ciclo começa no primeiro ACORDO_FECHADO.
  - Estados: CONFORME, BLINDADO, EXPIRADO (>30 dias), QUEBRA (0–2 dias), REAJUSTE, INAUGURAL, BLOQUEADO, COTACAO, ESPERA.
  - Tolerância de aderência 0,005. Preço base retroativo: último preço antes da vigência. Volume ref. retroativo: média de até 3 meses cheios anteriores (fallback: 3 meses ativos).
  - Aderência: pago ≤ negociado + 0,005.
  - Saving vs ANP: (ANP − pago) × volume. Saving negociação: (base − pago) × volume. Perda: excesso sobre negociado × volume.
  - Projetado: (base − aceito) × volume_ref.
- **Funções:**
  - renderizarAbaAuditoriaComercial() — monta cockpit e tabela
  - atualizarCardsAuditoriaKPIs(aderenciaPerc, savingTotal, savingNegociacaoTotal, savingNegociacaoProjetado, desviosQtd, margemPreservadaQtd, listaInfratores) — preenche KPIs e scroll de desvios
  - gerarParecerExecutivoPosto(p) — texto de parecer do posto
  - ordenarTabelaAuditoriaPor(coluna) — ordena tabela
  - atualizarIconesOrdenacaoCabecalho() — ícones de ordenação
  - alternarGavetaMicro(id) — expande detalhe do posto
  - filtrarTabelaAuditoriaTexto() — filtra linhas por texto
  - formatarDataCompactaDMA(strIso) — data dd/mm/aa
  - obterPrecoBaseFichaAuditoria(ficha, transacoesCrescentes) — preço base congelado ou retroativo
  - obterVolumeRefFichaAuditoria(ficha, transacoesCrescentes) — volume ref. congelado ou média
- **DOM / Endpoints / Dependências:** corpoTabelaAuditoria, filtroAuditoriaRede, filtroAuditoriaUf, filtroAuditoriaStatus, buscaAuditoriaTexto, lblAuditoriaContador, kpiAuditoria*, .tabela-auditoria, .linha-detalhe-gaveta, .box-metodologia-fluxo; depende de tratativas.js, painel.js, mapa.js (obterReferenciaAnpPorUf).

### fechamento.js
- **Papel:** Fechamento Executivo: dossiê mensal/anual com KPIs, tooltips, gráfico de savings e pareceres do gestor.
- **Regras de negócio / Cálculos:**
  - Referência ANP: anpDistribuicao para INTERNO, anpRevenda para EXTERNO.
  - Ficha vigente na data de corte: obterFichaTratativaAteData pega a ficha com vigência ≤ corte mais recente.
  - Preço base e volume: mesma lógica retroativa de auditoria.js.
  - Arbitragem de garagens: spread = preço de rua da UF − custo interno, × litros.
  - Saving negociação realizado: após a vigência, contra o último preço antes do acordo.
  - Run-rate: volume médio de até 3 meses cheios anteriores.
  - Rede com fallback: MARAJÓ, HG, SIM, GRAAL, PELICANO, DÉCIO.
- **Funções:**
  - renderizarAbaFechamentoExecutivo() — monta dossiê da competência
  - renderizarConteudoFechamentoExecutivo() — preenche blocos do dossiê
  - renderizarPareceresGestor() — lista pareceres salvos
  - abrirModalParecer() — abre modal de parecer
  - adicionarIndicadorParecer() — adiciona linha de indicador manual
  - removerIndicadorParecer(botao) — remove linha de indicador
  - salvarParecerGestor(event) — grava parecer em fechamentos_dossie
  - obterReferenciaAnpFechamento(registro, mes) — ANP de referência do registro
  - obterFichaTratativaAteData(tratativa, dataLimite) — ficha vigente na data
  - obterDataFimCompetencia(mes) — último dia da competência
  - renderizarLinhasTabelaFechamento(linhas) — linhas da tabela executiva
  - renderizarLinhasMatrizesFechamento(linhas) — linhas da matriz
  - renderizarCardsVitrineTatica(acoes) — cards de ações táticas
  - renderizarGraficoEvolucaoSavings() — gráfico de evolução de savings
- **DOM / Endpoints / Dependências:** Firestore fechamentos_dossie/{mes}; secaoFechamentoExecutivo, seletorMesFechamento, graficoEvolucaoSavings, modalParecerGestor, formParecerGestor, .card-exec-dark, .tabela-fechamento-dark, #tooltipExecutivoDark; CSS injetado no head; depende de painel.js (anpRevenda, anpDistribuicao, baseRegistrosMensais), tratativas.js, login.js.

### style.css
- **Papel:** tema global: variáveis de cor, cockpit, cards KPI, painéis, termômetro e tabelas.
- **Regras de negócio / Cálculos:** sem regra; define :root (--cargosoft-green #1c483a, --bg-page, --border-color) e estados visuais.
- **Funções:** sem funções (CSS).
- **DOM / Endpoints / Dependências:** :root, body, .header-bar, .cockpit-bar-mestre, .btn-toggle-tipo, .card-kpi, .card-kpi-destaque, .kpi-label, .kpi-val-grande, .kpi-sub, .panel-box, .termometro-*, .tabela-sintetica, .kpi-reference-row*, .card-prioridade-dashboard; usado por index.html e módulos JS.

### cidades.js
- **Papel:** catálogo estático de cerca de 200 cidades e polos logísticos com coordenadas para autocomplete e geocodificação local.
- **Regras de negócio / Cálculos:** sem cálculo; entradas "Cidade, UF" com lat e lon.
- **Funções:** sem funções (dados).
- **DOM / Endpoints / Dependências:** global baseCidadesBrasil (alias listaCidades); lido por mapa.js (configurarAutocompletarItem, obterCoordenadasCidadeLocal) e painel.js.

### tratativas.js
- **Papel:** Rolodex de negociação: carrega, exibe e salva fichas de acordo por posto em tratativas_diesel.
- **Regras de negócio / Cálculos:**
  - docId = POSTO_UF normalizado (gerarDocumentIdPosto).
  - Fichas ordenadas por vigência desc e depois data desc; índice 0 é a ficha ativa.
  - Statuses: ACORDO_FECHADO, POSTO_BLOQUEADO, EM_ABERTO, SEM_RETORNO.
  - Volume de referência: média de até 3 meses ativos (YTD) ou litragem do mês selecionado.
  - Posto substituto: recomendado = menor preço na mesma UF; depois demais da UF; depois outras praças.
  - RBAC: edição só para e-mails com willian ou thayane; demais campos desabilitados.
- **Funções:**
  - gerarDocumentIdPosto(posto, uf) — gera docId normalizado
  - carregarTodasTratativasFirestore() — lê lote e preenche mapaTratativasCadastradas
  - obterTratativaPosto(posto, uf) — retorna ficha ativa em cache
  - abrirModalTratativa(nomePosto, uf, municipio, precoMedio, refAnp, ultimoPago, tipoOperacao) — abre cockpit e busca ficha
  - renderizarLequeRolodex() — desenha histórico em leque
  - popularSeletorPostosDestino(postoExcluido, ufAlvo, precoBasePosto) — monta opções de realocação
  - preencherTratativaComUltimoPago() — copia último preço pago
  - calcularSpreadTempoReal() — recalcula spread do formulário
  - alternarCamposDecisao() — mostra campos conforme status
  - salvarTratativaFirestore(event) — grava ficha e histórico
- **DOM / Endpoints / Dependências:** Firestore tratativas_diesel (REST com Bearer idToken); modalTratativaComercial, formTratativaDiesel, campoTratativaStatus, campoTratativaVigencia, campoTratativaPrecoAcordado, campoTratativaPrecoProposto, campoPostoDestinoRealocacao, btnUsarUltimoPagoTratativa, boxCalculoSpread, alertaPermissaoTratativa, .painel-rolodex-container, .painel-cockpit-decisao; depende de painel.js (baseRegistrosMensais) e login.js.
