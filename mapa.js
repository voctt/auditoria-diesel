/**
 * CARGOSOFT | Data Analytics Diesel
 * Módulo de Inteligência Geográfica: Mini Mapa do Brasil & Roteirizador de Postos
 * Arquivo: mapa.js
 * Controla a renderização do mapa Leaflet, malha dos estados, geolocalização de postos e roteirização logística.
 */

// URL da malha GeoJSON oficial dos 27 estados do Brasil
const GEOJSON_BR_URL = "https://raw.githubusercontent.com/codeforamerica/click_that_hood/master/public/data/brazil-states.geojson";

// Dicionário de conversão Nome do Estado -> Sigla UF da Base KMM
const DE_PARA_NOMES_UFS = {
  "ACRE": "AC", "ALAGOAS": "AL", "AMAPA": "AP", "AMAZONAS": "AM", "BAHIA": "BA",
  "CEARA": "CE", "DISTRITO FEDERAL": "DF", "ESPIRITO SANTO": "ES", "GOIAS": "GO",
  "MARANHAO": "MA", "MATO GROSSO": "MT", "MATO GROSSO DO SUL": "MS", "MINAS GERAIS": "MG",
  "PARA": "PA", "PARAIBA": "PB", "PARANA": "PR", "PERNAMBUCO": "PE", "PIAUI": "PI",
  "RIO DE JANEIRO": "RJ", "RIO GRANDE DO NORTE": "RN", "RIO GRANDE DO SUL": "RS",
  "RONDONIA": "RO", "RORAIMA": "RR", "SANTA CATARINA": "SC", "SAO PAULO": "SP",
  "SERGIPE": "SE", "TOCANTINS": "TO"
};

// Variáveis de controlo do Mini Mapa do Brasil
var miniMapaLeaflet = null;
var camadaGeoJsonBrasil = null;
var dadosGeoJsonBr = null;
window.dadosGeoJsonBr = null;
window.miniMapaLeaflet = null;

// Variáveis de controlo do Roteirizador de Postos
let leafletMapInstance = null;
let routingControlInstance = null;
let coordenadasRotaAtual = [];
let markersPostosLeaflet = [];
let markersApoioLeaflet = [];
let postosApoioPendentes = [];
let markersWaypoints = [];
let campoFocoAtivo = null;
let postosSugeridosUltimaRota = [];
let versaoOperacaoRoteirizador = 0;
let rotaDisponivelParaApoio = false;
let mostrarPostosApoioRota = false;

// Cache de Geocodificação Automática
const cacheGeocodificacao = {};
let filaGeocodificacaoNominatim = Promise.resolve();
let ultimaConsultaNominatim = 0;
const chaveCacheGeocodificacao = 'voctt-geocodificacao-nominatim-v1';

try {
  const cachePersistido = JSON.parse(localStorage.getItem(chaveCacheGeocodificacao) || '{}');
  Object.entries(cachePersistido).forEach(([chave, coords]) => {
    if (Number.isFinite(Number(coords?.lat)) && Number.isFinite(Number(coords?.lon))) {
      cacheGeocodificacao[chave] = { lat: Number(coords.lat), lon: Number(coords.lon) };
    }
  });
} catch (e) {
  // O roteirizador segue sem cache persistente se o armazenamento do navegador estiver indisponível.
}

// =========================================================================
// 1. MINI MAPA LEAFLET: IDENTIDADE INSTITUCIONAL CARGOSOFT & VOCTT
// =========================================================================

function normalizarTextoComparacao(txt) {
  return (txt || '').normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
}

function extrairSiglaUf(props) {
  if (!props) return "";
  if (props.sigla && props.sigla.length === 2) return props.sigla.toUpperCase();
  if (props.UF && props.UF.length === 2) return props.UF.toUpperCase();
  if (props.id && props.id.length === 2) return props.id.toUpperCase();
  
  const nomeLimpo = normalizarTextoComparacao(props.name || props.nome || props.NOME || '');
  return DE_PARA_NOMES_UFS[nomeLimpo] || (nomeLimpo.length === 2 ? nomeLimpo : "");
}

async function inicializarMiniMapaBrasil() {
  const mapContainer = document.getElementById('miniMapaBrasil');
  if (!mapContainer || miniMapaLeaflet) return;

  miniMapaLeaflet = L.map('miniMapaBrasil', {
    zoomControl: false,
    attributionControl: false,
    dragging: false,
    scrollWheelZoom: false,
    doubleClickZoom: false,
    boxZoom: false,
    touchZoom: false,
    zoomSnap: 0.05,
    zoomDelta: 0.1
  }).setView([-14.235, -51.925], 3.8);

  try {
    const resp = await fetch(GEOJSON_BR_URL);
    if (!resp.ok) throw new Error("Falha na resposta do servidor GeoJSON");
    dadosGeoJsonBr = await resp.json();
    atualizarCoresMiniMapa();
  } catch (err) {
    console.error("Erro ao carregar a malha GeoJSON oficial dos estados:", err);
  }
}

const CORES_CONCENTRACAO_MAPA = ['#bae6fd', '#56a3c7', '#1d6382', '#0f3447'];

function calcularFaixasConcentracao(min, max) {
  if (!Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max <= 0) {
    return null;
  }

  // Define passo arredondado (números redondos e amigáveis como 5k, 10k, 20k, 50k, 100k...)
  const amplitude = Math.max(max, 1000);
  const passoBruto = amplitude / CORES_CONCENTRACAO_MAPA.length;
  const magnitude = Math.pow(10, Math.floor(Math.log10(passoBruto)));
  const fracao = passoBruto / magnitude;

  let fatorPasso = 1;
  if (fracao <= 1.2) fatorPasso = 1;
  else if (fracao <= 2.5) fatorPasso = 2;
  else if (fracao <= 6) fatorPasso = 5;
  else fatorPasso = 10;

  const passoArredondado = Math.max(1000, Math.round(fatorPasso * magnitude));

  // Faixas com limites fixos redondos: [0 a passo], [passo a 2*passo], etc.
  const faixas = [];
  for (let i = 0; i < CORES_CONCENTRACAO_MAPA.length; i++) {
    const inicio = i * passoArredondado;
    const fim = (i + 1) * passoArredondado;
    faixas.push({
      cor: CORES_CONCENTRACAO_MAPA[i],
      min: inicio,
      max: fim,
      limiteSuperior: fim
    });
  }

  return faixas;
}

let faixasConcentracaoAtuais = null;

function formatarVolumeFaixa(valor) {
  if (valor >= 1000000) {
    const m = valor / 1000000;
    return `${m % 1 === 0 ? m : m.toFixed(1)}M`;
  }
  if (valor >= 1000) {
    const k = valor / 1000;
    return `${k % 1 === 0 ? k : k.toFixed(0)}k`;
  }
  return valor.toLocaleString('pt-BR');
}

function obterCorPorVolume(vol) {
  if (!Number.isFinite(vol) || vol <= 0) return '#e2e8f0';
  if (!faixasConcentracaoAtuais || !faixasConcentracaoAtuais.length) return CORES_CONCENTRACAO_MAPA[0];

  for (let i = 0; i < faixasConcentracaoAtuais.length; i++) {
    if (vol <= faixasConcentracaoAtuais[i].limiteSuperior || i === faixasConcentracaoAtuais.length - 1) {
      return faixasConcentracaoAtuais[i].cor;
    }
  }
  return CORES_CONCENTRACAO_MAPA[CORES_CONCENTRACAO_MAPA.length - 1];
}

function atualizarLegendaConcentracao(min, max) {
  const legenda = document.getElementById('legendaConcentracao');
  if (!legenda) return;

  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= 0) {
    faixasConcentracaoAtuais = null;
    legenda.innerHTML = '<span class="text-muted">Sem dados</span>';
    return;
  }

  const faixas = calcularFaixasConcentracao(min, max);
  faixasConcentracaoAtuais = faixas;

  if (!faixas) {
    legenda.innerHTML = '<span class="text-muted">Sem dados</span>';
    return;
  }

  legenda.innerHTML = faixas.map((f, indice) => {
    const inicioRotulo = formatarVolumeFaixa(f.min);
    const fimRotulo = formatarVolumeFaixa(f.max);
    let textoRotulo = `${inicioRotulo}–${fimRotulo}`;
    if (indice === 0) textoRotulo = `≤${fimRotulo}`;
    else if (indice === faixas.length - 1) textoRotulo = `>${inicioRotulo}`;

    const textoTooltip = indice === faixas.length - 1
      ? `Acima de ${Math.round(f.min).toLocaleString('pt-BR')} L`
      : `${Math.round(f.min).toLocaleString('pt-BR')} até ${Math.round(f.max).toLocaleString('pt-BR')} L`;

    return `<span class="legenda-faixa-item text-muted" title="${textoTooltip}"><span class="legend-indicator" style="background:${f.cor};"></span>${textoRotulo}</span>`;
  }).join('');
}

function gerarConteudoTooltipUf(uf) {
  const mesSel = document.getElementById('filtroMesAno') ? document.getElementById('filtroMesAno').value : 'YTD';
  let regs = (typeof baseRegistrosMensais !== 'undefined' && Array.isArray(baseRegistrosMensais)) ? baseRegistrosMensais : [];
  regs = regs.filter(d => d.UF_POSTO === uf);

  // Aplica o mesmo recorte temporal do painel para que o tooltip descreva o mapa filtrado.
  if (mesSel === 'YTD' && typeof filtrarRegistrosYtd === 'function') {
    regs = filtrarRegistrosYtd(regs);
  } else if (mesSel !== 'YTD') {
    regs = regs.filter(d => d.MES_ANO === mesSel);
  }

  const litExterno = regs.filter(d => d.TIPO_OPERACAO === 'EXTERNO').reduce((a, c) => a + parseFloat(c.VOLUME_CICLO || c.LITROS_MES || 0), 0);
  const valExterno = regs.filter(d => d.TIPO_OPERACAO === 'EXTERNO').reduce((a, c) => a + parseFloat(c.VALOR_TOTAL_CICLO || c.VALOR_TOTAL_MES || 0), 0);
  const medExterno = litExterno > 0 ? (valExterno / litExterno) : 0;

  if (uf === 'SP') {
    // O total inclui todos os registros internos de SP; o grupo residual evita omitir garagens.
    const regsInternosSp = regs.filter(d => d.TIPO_OPERACAO === 'INTERNO');
    const regsBarueri = regsInternosSp.filter(d => {
      const m = normalizarTextoComparacao(d.MUNICIPIO_POSTO);
      const p = normalizarTextoComparacao(d.POSTO);
      return m.includes('BARUERI') || p.includes('BARUERI');
    });
    const litBarueri = regsBarueri.reduce((a, c) => a + parseFloat(c.VOLUME_CICLO || c.LITROS_MES || 0), 0);
    const valBarueri = regsBarueri.reduce((a, c) => a + parseFloat(c.VALOR_TOTAL_CICLO || c.VALOR_TOTAL_MES || 0), 0);
    const medBarueri = litBarueri > 0 ? (valBarueri / litBarueri) : 0;

    const regsRibeirao = regsInternosSp.filter(d => {
      const m = normalizarTextoComparacao(d.MUNICIPIO_POSTO);
      const p = normalizarTextoComparacao(d.POSTO);
      return m.includes('RIBEIRAO') || p.includes('RIBEIRAO') || p.includes('RP');
    });
    const litRibeirao = regsRibeirao.reduce((a, c) => a + parseFloat(c.VOLUME_CICLO || c.LITROS_MES || 0), 0);
    const valRibeirao = regsRibeirao.reduce((a, c) => a + parseFloat(c.VALOR_TOTAL_CICLO || c.VALOR_TOTAL_MES || 0), 0);
    const medRibeirao = litRibeirao > 0 ? (valRibeirao / litRibeirao) : 0;

    const regsOutrasGaragensSp = regsInternosSp.filter(d => {
      const municipio = normalizarTextoComparacao(d.MUNICIPIO_POSTO);
      const posto = normalizarTextoComparacao(d.POSTO);
      return !municipio.includes('BARUERI') && !posto.includes('BARUERI') &&
        !municipio.includes('RIBEIRAO') && !posto.includes('RIBEIRAO') && !posto.includes('RP');
    });
    const litrosOutrasGaragensSp = regsOutrasGaragensSp.reduce((total, d) => total + parseFloat(d.VOLUME_CICLO || d.LITROS_MES || 0), 0);
    const valoresOutrasGaragensSp = regsOutrasGaragensSp.reduce((total, d) => total + parseFloat(d.VALOR_TOTAL_CICLO || d.VALOR_TOTAL_MES || 0), 0);
    const medioOutrasGaragensSp = litrosOutrasGaragensSp > 0 ? valoresOutrasGaragensSp / litrosOutrasGaragensSp : 0;
    const litrosInternosSp = regsInternosSp.reduce((total, d) => total + parseFloat(d.VOLUME_CICLO || d.LITROS_MES || 0), 0);
    const totalSp = litrosInternosSp + litExterno;

    if (totalSp === 0) {
      return `<div style="font-size:0.75rem; padding: 2px;"><strong>SP &bull; São Paulo</strong><br><span style="color:#94a3b8;">Sem movimento no período</span></div>`;
    }

    return `
      <div style="font-size:0.75rem; line-height: 1.35; padding: 2px; min-width: 185px;">
        <strong style="color: #38bdf8;">SP &bull; Resumo Operacional</strong><br>
        Total: <b>${Math.round(totalSp).toLocaleString('pt-BR')} L</b><br>
        <span style="color:#7dd3fc;">Barueri (Garagem):</span> ${Math.round(litBarueri).toLocaleString('pt-BR')} L ${medBarueri > 0 ? '(R$ ' + medBarueri.toFixed(3) + ')' : ''}<br>
        <span style="color:#7dd3fc;">Ribeirão (Garagem):</span> ${Math.round(litRibeirao).toLocaleString('pt-BR')} L ${medRibeirao > 0 ? '(R$ ' + medRibeirao.toFixed(3) + ')' : ''}<br>
        <span style="color:#7dd3fc;">Outras garagens:</span> ${Math.round(litrosOutrasGaragensSp).toLocaleString('pt-BR')} L ${medioOutrasGaragensSp > 0 ? '(R$ ' + medioOutrasGaragensSp.toFixed(3) + ')' : ''}<br>
        <span style="color:#fdba74;">Rota Rodoviária:</span> ${Math.round(litExterno).toLocaleString('pt-BR')} L ${medExterno > 0 ? '(R$ ' + medExterno.toFixed(3) + ')' : ''}
      </div>
    `;
  }

  const litInterno = regs.filter(d => d.TIPO_OPERACAO === 'INTERNO').reduce((a, c) => a + parseFloat(c.VOLUME_CICLO || c.LITROS_MES || 0), 0);
  const valInterno = regs.filter(d => d.TIPO_OPERACAO === 'INTERNO').reduce((a, c) => a + parseFloat(c.VALOR_TOTAL_CICLO || c.VALOR_TOTAL_MES || 0), 0);
  const medInterno = litInterno > 0 ? (valInterno / litInterno) : 0;

  const totalL = litInterno + litExterno;

  if (totalL === 0) {
    return `<div style="font-size:0.75rem; padding: 2px;"><strong>${uf}</strong><br><span style="color:#94a3b8;">Sem movimento no período</span></div>`;
  }

  return `
    <div style="font-size:0.75rem; line-height: 1.35; padding: 2px; min-width: 175px;">
      <strong style="color: #38bdf8;">${uf} &bull; Resumo Operacional</strong><br>
      Total: <b>${Math.round(totalL).toLocaleString('pt-BR')} L</b><br>
      <span style="color:#7dd3fc;">Tanques Próprios:</span> ${Math.round(litInterno).toLocaleString('pt-BR')} L ${medInterno > 0 ? '(R$ ' + medInterno.toFixed(3) + ')' : ''}<br>
      <span style="color:#fdba74;">Rota Rodoviária:</span> ${Math.round(litExterno).toLocaleString('pt-BR')} L ${medExterno > 0 ? '(R$ ' + medExterno.toFixed(3) + ')' : ''}
    </div>
  `;
}

function atualizarCoresMiniMapa() {
  if (!miniMapaLeaflet || !dadosGeoJsonBr) return;

  if (camadaGeoJsonBrasil) {
    miniMapaLeaflet.removeLayer(camadaGeoJsonBrasil);
  }

  const mesSel = document.getElementById('filtroMesAno') ? document.getElementById('filtroMesAno').value : 'YTD';
  let regs = (typeof baseRegistrosMensais !== 'undefined' && Array.isArray(baseRegistrosMensais)) ? baseRegistrosMensais : [];

  // A cor e a legenda usam exclusivamente as competências do filtro ativo.
  if (mesSel === 'YTD' && typeof filtrarRegistrosYtd === 'function') {
    regs = filtrarRegistrosYtd(regs);
  } else if (mesSel !== 'YTD') {
    regs = regs.filter(d => d.MES_ANO === mesSel);
  }

  const volPorUf = {};
  regs.forEach(d => {
    if (!d.UF_POSTO) return;
    const volume = parseFloat(d.VOLUME_CICLO || d.LITROS_MES || 0);
    if (!Number.isFinite(volume)) return;
    volPorUf[d.UF_POSTO] = (volPorUf[d.UF_POSTO] || 0) + volume;
  });
  // Normaliza apenas UFs com movimento; estados sem volume permanecem sem base.
  const volumesAtivos = Object.values(volPorUf).filter(volume => volume > 0);
  const minVolume = volumesAtivos.length ? Math.min(...volumesAtivos) : NaN;
  const maxVolume = volumesAtivos.length ? Math.max(...volumesAtivos) : NaN;
  atualizarLegendaConcentracao(minVolume, maxVolume);

  camadaGeoJsonBrasil = L.geoJSON(dadosGeoJsonBr, {
    style: function(feature) {
      const sigla = extrairSiglaUf(feature.properties);
      const vol = volPorUf[sigla] || 0;
      const selecionado = (typeof ufFiltrada !== 'undefined' && ufFiltrada === sigla);

      return {
        fillColor: obterCorPorVolume(vol, minVolume, maxVolume),
        weight: selecionado ? 2.5 : 0.8,
        opacity: 1,
        color: selecionado ? '#f59e0b' : '#ffffff',
        fillOpacity: 0.95
      };
    },
    onEachFeature: function(feature, layer) {
      const sigla = extrairSiglaUf(feature.properties);

      const estadosSulSudeste = ['PR', 'SC', 'RS', 'SP', 'RJ', 'ES', 'MG', 'MS'];
      const direcaoTooltip = estadosSulSudeste.includes(sigla) ? 'top' : 'auto';

      layer.bindTooltip(() => gerarConteudoTooltipUf(sigla), {
        sticky: true,
        direction: direcaoTooltip,
        className: 'custom-leaflet-tooltip',
        offset: [0, -5]
      });

      layer.on('mouseover', function(e) {
        const l = e.target;
        l.setStyle({
          weight: 2,
          color: '#0f172a'
        });
        const lblHover = document.getElementById('lblHoverEstado');
        if (lblHover) lblHover.innerText = `Estado: ${sigla}`;
      });

      layer.on('mouseout', function(e) {
        camadaGeoJsonBrasil.resetStyle(e.target);
        if (typeof ufFiltrada !== 'undefined' && ufFiltrada === sigla) {
          e.target.setStyle({ weight: 2.5, color: '#f59e0b' });
        }
        const lblHover = document.getElementById('lblHoverEstado');
        if (lblHover) {
          lblHover.innerText = (typeof ufFiltrada !== 'undefined' && ufFiltrada) ? `Filtrando por ${ufFiltrada}` : 'Passe o mouse ou clique';
        }
      });

      layer.on('click', function() {
        if (typeof ufFiltrada !== 'undefined' && ufFiltrada === sigla) {
          if (typeof limparFiltroUf === 'function') limparFiltroUf();
        } else {
          ufFiltrada = sigla;
          const badgeUf = document.getElementById('badgeFiltroUf');
          const lblUf = document.getElementById('lblUfAtiva');
          if (badgeUf) badgeUf.style.display = 'inline-block';
          if (lblUf) lblUf.innerText = sigla;
          atualizarCoresMiniMapa();
          if (typeof processarPainel === 'function') processarPainel();
        }
      });
    }
  }).addTo(miniMapaLeaflet);

  setTimeout(() => {
    if (miniMapaLeaflet && camadaGeoJsonBrasil) {
      miniMapaLeaflet.invalidateSize();
      miniMapaLeaflet.fitBounds(camadaGeoJsonBrasil.getBounds(), {
        padding: [-10, -14],
        maxZoom: 6
      });
    }
  }, 100);
}

// =========================================================================
// 2. ROTEIRIZADOR DE POSTOS & FILTROS LIVRES
// =========================================================================

function normalizarTextoBusca(txt) {
  return (txt || '').normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function calcularDistanciaKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function prepararSegmentosRota(routeCoords) {
  const segmentos = [];
  let kmAcumulados = 0;

  for (let indice = 0; indice < routeCoords.length - 1; indice++) {
    const inicio = routeCoords[indice];
    const fim = routeCoords[indice + 1];
    const comprimentoKm = calcularDistanciaKm(inicio.lat, inicio.lng, fim.lat, fim.lng);
    if (comprimentoKm === 0) continue;

    segmentos.push({ inicio, fim, comprimentoKm, kmInicial: kmAcumulados });
    kmAcumulados += comprimentoKm;
  }

  return segmentos;
}

function calcularPosicaoPostoNaRota(coords, segmentos) {
  let menorDistanciaKm = Infinity;
  let kmNaRota = 0;

  segmentos.forEach(segmento => {
    const latitudeMedia = (segmento.inicio.lat + segmento.fim.lat + coords.lat) / 3 * Math.PI / 180;
    const escalaLongitude = 111.32 * Math.cos(latitudeMedia);
    const escalaLatitude = 111.32;
    const inicioX = segmento.inicio.lng * escalaLongitude;
    const inicioY = segmento.inicio.lat * escalaLatitude;
    const vetorX = (segmento.fim.lng - segmento.inicio.lng) * escalaLongitude;
    const vetorY = (segmento.fim.lat - segmento.inicio.lat) * escalaLatitude;
    const postoX = coords.lon * escalaLongitude;
    const postoY = coords.lat * escalaLatitude;
    const comprimentoQuadrado = vetorX ** 2 + vetorY ** 2;
    const fracao = Math.max(0, Math.min(1,
      ((postoX - inicioX) * vetorX + (postoY - inicioY) * vetorY) / comprimentoQuadrado
    ));
    const pontoProjetado = {
      lat: segmento.inicio.lat + (segmento.fim.lat - segmento.inicio.lat) * fracao,
      lon: segmento.inicio.lng + (segmento.fim.lng - segmento.inicio.lng) * fracao
    };
    const distanciaKm = calcularDistanciaKm(coords.lat, coords.lon, pontoProjetado.lat, pontoProjetado.lon);

    if (distanciaKm < menorDistanciaKm) {
      menorDistanciaKm = distanciaKm;
      kmNaRota = segmento.kmInicial + segmento.comprimentoKm * fracao;
    }
  });

  return { distanciaKm: menorDistanciaKm, kmNaRota };
}

// Lógica de Auditoria Temporal do Preço (+30 dias)
function verificarSePrecoDesatualizado(dataString) {
  if (!dataString) return true;
  
  let dt = new Date(dataString);
  if (isNaN(dt.getTime()) && dataString.includes('/')) {
    const partes = dataString.split('/');
    if (partes.length === 3) {
      dt = new Date(`${partes[2]}-${partes[1]}-${partes[0]}T12:00:00`);
    } else if (partes.length === 2) {
      dt = new Date(`${partes[1]}-${partes[0]}-01T12:00:00`);
    }
  }
  
  if (isNaN(dt.getTime())) return true;
  
  const hoje = new Date();
  const diferencaDias = (hoje - dt) / (1000 * 60 * 60 * 24);
  return diferencaDias > 30;
}

// -------------------------------------------------------------------------
// INTELIGÊNCIA DE PREÇOS ANP E TRIANGULAÇÃO POR UF
// -------------------------------------------------------------------------
function obterReferenciaAnpPorUf(uf, dataString, tipoOperacao = 'EXTERNO') {
  const ufNorm = (uf || '').trim().toUpperCase();
  const tabela = (tipoOperacao === 'INTERNO' && typeof anpDistribuicao !== 'undefined' && anpDistribuicao[ufNorm])
    ? anpDistribuicao[ufNorm]
    : ((typeof anpRevenda !== 'undefined' && anpRevenda[ufNorm]) ? anpRevenda[ufNorm] : null);

  if (!tabela || typeof tabela !== 'object') return null;

  // Tenta extrair a competência (AAAA-MM) da data do posto
  let mesRef = "";
  if (dataString) {
    const matchIso = String(dataString).match(/^(\d{4})-(\d{2})/);
    if (matchIso) {
      mesRef = `${matchIso[1]}-${matchIso[2]}`;
    } else {
      const matchBarra = String(dataString).match(/(\d{2})\/(\d{4})/);
      if (matchBarra) mesRef = `${matchBarra[2]}-${matchBarra[1]}`;
    }
  }

  if (mesRef && Number(tabela[mesRef]) > 0) {
    return Number(tabela[mesRef]);
  }

  // Se não encontrar o mês exato, pega a competência mais recente disponível da UF
  const competencias = Object.keys(tabela).filter(m => Number(tabela[m]) > 0).sort();
  if (competencias.length > 0) {
    return Number(tabela[competencias[competencias.length - 1]]);
  }

  return null;
}

function calcularExtremosPrecoPorUf(postos) {
  const extremos = {}; // { UF: { min: number, max: number } }

  postos.forEach(p => {
    const ufNorm = (p.uf || '').trim().toUpperCase();
    if (!ufNorm) return;

    // Considera apenas postos com abastecimento recente (<= 30 dias) e preço válido
    const desatualizado = verificarSePrecoDesatualizado(p.data);
    const preco = Number(p.preco || 0);

    if (desatualizado || preco <= 0) return;

    if (!extremos[ufNorm]) {
      extremos[ufNorm] = { min: preco, max: preco };
    } else {
      if (preco < extremos[ufNorm].min) extremos[ufNorm].min = preco;
      if (preco > extremos[ufNorm].max) extremos[ufNorm].max = preco;
    }
  });

  return extremos;
}

function classificarPostoPorAnpEUf(posto, extremosPorUf = {}) {
  const isDesatualizado = verificarSePrecoDesatualizado(posto.data);
  const preco = Number(posto.preco || 0);
  const ufNorm = (posto.uf || '').trim().toUpperCase();
  const refAnp = obterReferenciaAnpPorUf(ufNorm, posto.data, posto.tipo);
  const extremosUf = extremosPorUf[ufNorm] || null;

  // 1. Posto com abastecimento com mais de 30 dias: sempre CINZA
  if (isDesatualizado || preco <= 0) {
    return {
      corPin: "#475569",
      statusTexto: "POSTO DESATUALIZADO (+30 dias)",
      isDesatualizado: true,
      refAnp: refAnp,
      categoria: "desatualizado"
    };
  }

  const minUf = extremosUf ? extremosUf.min : null;
  const maxUf = extremosUf ? extremosUf.max : null;

  const precoFormatado = `R$ ${preco.toFixed(3)}`;
  const anpFormatada = refAnp ? `R$ ${refAnp.toFixed(3)}` : null;

  // 2. Acima da ANP: sempre VERMELHO
  if (refAnp !== null && preco > refAnp) {
    return {
      corPin: "#dc2626",
      statusTexto: `Alerta: Preço Alto (Acima da ANP ${anpFormatada})`,
      isDesatualizado: false,
      refAnp: refAnp,
      categoria: "alto"
    };
  }

  // 3. Maior valor pago na UF: VERMELHO (mesmo que abaixo da ANP, se houver dispersão na UF)
  if (maxUf !== null && minUf !== null && maxUf > minUf && preco === maxUf) {
    const complemento = refAnp ? ` | ANP: ${anpFormatada}` : '';
    return {
      corPin: "#dc2626",
      statusTexto: `Alerta: Maior Preço na UF ${ufNorm}${complemento}`,
      isDesatualizado: false,
      refAnp: refAnp,
      categoria: "alto"
    };
  }

  // 4. Melhor valor pago na UF sendo menor ou igual à ANP: VERDE
  if (minUf !== null && preco === minUf && (refAnp === null || preco <= refAnp)) {
    const complemento = refAnp ? ` (ANP: ${anpFormatada})` : '';
    return {
      corPin: "#16a34a",
      statusTexto: `Recomendado: Menor Preço na UF ${ufNorm}${complemento}`,
      isDesatualizado: false,
      refAnp: refAnp,
      categoria: "melhor"
    };
  }

  // 5. Valores intermediários (abaixo da ANP, entre o menor e o maior): LARANJA
  const infoAnp = refAnp ? ` (Abaixo da ANP ${anpFormatada})` : '';
  return {
    corPin: "#f59e0b",
    statusTexto: `Preço Aceitável${infoAnp}`,
    isDesatualizado: false,
    refAnp: refAnp,
    categoria: "aceitavel"
  };
}

// Interceptador para fundir Base KMM com Base de Tratativas
function aplicarTratativasNosPostos(postos) {
  postos.forEach(p => {
    p.origemPreco = "Base KMM";
    const chaveId = `${p.posto}_${p.uf}`.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_-]/g, "_").toUpperCase();
    
    if (typeof mapaTratativasCadastradas !== 'undefined' && mapaTratativasCadastradas[chaveId]) {
      const trat = mapaTratativasCadastradas[chaveId];
      if (trat.status === 'ACORDO_FECHADO' && trat.preco_acordado > 0) {
        const dataTratativa = trat.vigencia || trat.atualizado_em;
        
        let dataKmm = new Date(p.data);
        let dataTrat = new Date(dataTratativa);
        
        if (isNaN(dataKmm.getTime()) && p.data && p.data.includes('/')) {
           const pts = p.data.split('/');
           dataKmm = pts.length === 3 ? new Date(`${pts[2]}-${pts[1]}-${pts[0]}T12:00:00`) : new Date(`${pts[1]}-${pts[0]}-01T12:00:00`);
        }
        if (isNaN(dataTrat.getTime()) && dataTratativa && dataTratativa.includes('/')) {
           const pts = dataTratativa.split('/');
           dataTrat = pts.length === 3 ? new Date(`${pts[2]}-${pts[1]}-${pts[0]}T12:00:00`) : new Date(`${pts[1]}-${pts[0]}-01T12:00:00`);
        }
        
        if (isNaN(dataKmm.getTime()) || (dataTrat >= dataKmm && !isNaN(dataTrat.getTime()))) {
          p.preco = trat.preco_acordado;
          p.data = dataTratativa;
          p.origemPreco = "Acordo na Mesa";
        }
      }
    }
  });
}

// -------------------------------------------------------------------------
// GEOCODIFICAÇÃO AUTOMÁTICA (Nominatim)
// -------------------------------------------------------------------------
function obterCoordenadasCidadeLocal(municipio, uf) {
  const municipioNormalizado = normalizarTextoComparacao(municipio).replace(/\s+/g, ' ');
  const ufNormalizada = normalizarTextoComparacao(uf);
  const listaCidadesRef = (typeof listaCidades !== 'undefined' && Array.isArray(listaCidades)) ? listaCidades : [];
  const cidade = listaCidadesRef.find(item => {
    const [nomeCidade, ufCidade] = String(item.nome || '').split(',').map(parte => parte.trim());
    return normalizarTextoComparacao(nomeCidade).replace(/\s+/g, ' ') === municipioNormalizado &&
      normalizarTextoComparacao(ufCidade) === ufNormalizada;
  });

  return cidade ? { lat: Number(cidade.lat), lon: Number(cidade.lon) } : null;
}

function priorizarPostosComCoordenadasLocais(postos) {
  const comCoordenadasLocais = [];
  const dependentesDeGeocodificacao = [];

  postos.forEach(posto => {
    if (obterCoordenadasCidadeLocal(posto.municipio, posto.uf)) {
      comCoordenadasLocais.push(posto);
    } else {
      dependentesDeGeocodificacao.push(posto);
    }
  });

  return [...comCoordenadasLocais, ...dependentesDeGeocodificacao];
}

function persistirCoordenadasGeocodificadas(chave, coords) {
  cacheGeocodificacao[chave] = coords;
  try {
    const cachePersistido = JSON.parse(localStorage.getItem(chaveCacheGeocodificacao) || '{}');
    cachePersistido[chave] = coords;
    localStorage.setItem(chaveCacheGeocodificacao, JSON.stringify(cachePersistido));
  } catch (e) {
    // O cache em memória continua disponível durante a sessão.
  }
}

async function obterCoordenadasNominatim(municipio, uf) {
  if (!municipio || !uf) return null;
  const municipioNormalizado = normalizarTextoComparacao(municipio).replace(/\s+/g, ' ');
  const ufNormalizada = normalizarTextoComparacao(uf);
  const chave = `${municipioNormalizado}_${ufNormalizada}`;

  const coordenadasLocais = obterCoordenadasCidadeLocal(municipio, uf);
  if (coordenadasLocais) return coordenadasLocais;

  if (cacheGeocodificacao[chave] !== undefined) return cacheGeocodificacao[chave];

  const query = encodeURIComponent(`${municipio.trim()}, ${ufNormalizada}, Brasil`);
  const url = `https://nominatim.openstreetmap.org/search?format=json&q=${query}&limit=1`;
  let liberarFila;
  const turnoAtual = new Promise(resolve => { liberarFila = resolve; });
  const turnoAnterior = filaGeocodificacaoNominatim;
  filaGeocodificacaoNominatim = turnoAtual;

  await turnoAnterior;
  try {
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      const intervaloRestante = 1000 - (Date.now() - ultimaConsultaNominatim);
      if (intervaloRestante > 0) {
        await new Promise(resolve => setTimeout(resolve, intervaloRestante));
      }
      ultimaConsultaNominatim = Date.now();

      try {
        const resp = await fetch(url, { headers: { 'Accept-Language': 'pt-BR' } });
        if (!resp.ok) {
          if ((resp.status === 429 || resp.status >= 500) && tentativa === 0) continue;
          throw new Error(`Nominatim respondeu ${resp.status}`);
        }

        const data = await resp.json();
        if (data && data.length > 0) {
          const coords = { lat: Number(data[0].lat), lon: Number(data[0].lon) };
          if (Number.isFinite(coords.lat) && Number.isFinite(coords.lon)) {
            persistirCoordenadasGeocodificadas(chave, coords);
            return coords;
          }
        }

        cacheGeocodificacao[chave] = null;
        return null;
      } catch (e) {
        if (tentativa === 1) {
          console.warn(`Aviso: Falha ao geocodificar ${municipio}-${uf}.`, e);
        }
      }
    }
  } catch(e) {
    console.warn(`Aviso: Falha ao geocodificar ${municipio}-${uf}.`, e);
  } finally {
    liberarFila();
  }

  return null;
}

function configurarAutocompletarItem(itemEl) {
  const input = itemEl.querySelector('.input-cidade-rota');
  const hiddenCoord = itemEl.querySelector('.hidden-coord-rota');
  const lista = itemEl.querySelector('.autocomplete-list');
  const listaCidadesRef = (typeof listaCidades !== 'undefined' && Array.isArray(listaCidades)) ? listaCidades : [];

  input.addEventListener('focus', () => {
    document.querySelectorAll('.input-cidade-rota').forEach(el => el.classList.remove('foco-ativo'));
    input.classList.add('foco-ativo');
    campoFocoAtivo = itemEl;
  });

  input.addEventListener('input', () => {
    const termo = normalizarTextoBusca(input.value);

    if (termo.length < 2) {
      lista.style.display = "none";
      lista.innerHTML = "";
      hiddenCoord.value = "";
      return;
    }

    const filtradas = listaCidadesRef.filter(c => normalizarTextoBusca(c.nome).includes(termo)).slice(0, 8);

    lista.innerHTML = "";
    if (filtradas.length === 0) {
      lista.style.display = "none";
      return;
    }

    filtradas.forEach(cidade => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "list-group-item list-group-item-action small py-2 text-start";
      btn.style.fontSize = "0.75rem";
      btn.innerText = cidade.nome;

      btn.onclick = () => {
        input.value = cidade.nome;
        hiddenCoord.value = `${cidade.lat},${cidade.lon}`;
        lista.style.display = "none";
        lista.innerHTML = "";
        atualizarMarcadoresWaypoints();
      };

      lista.appendChild(btn);
    });

    lista.style.display = "block";
  });
}

function adicionarCampoParada() {
  const container = document.getElementById('containerPontosRota');
  const itens = container.querySelectorAll('.ponto-rota-item');

  if (itens.length >= 10) {
    alert("Limite máximo de 10 pontos na rota atingido.");
    return;
  }

  const novoIndex = itens.length;
  const novoItem = document.createElement('div');
  novoItem.className = 'mb-2 position-relative ponto-rota-item';
  novoItem.setAttribute('data-index', novoIndex);
  novoItem.innerHTML = `
    <label class="small fw-bold text-dark mb-1 d-flex justify-content-between">
      <span>Parada Intermediária:</span>
      <span class="text-danger cursor-pointer" onclick="removerCampoParada(this)" title="Remover"><i class="bi bi-trash"></i></span>
    </label>
    <input type="text" class="form-control form-control-sm input-cidade-rota" placeholder="Digite ou clique no mapa..." autocomplete="off">
    <input type="hidden" class="hidden-coord-rota">
    <div class="autocomplete-list shadow-sm" style="display: none;"></div>
  `;

  container.insertBefore(novoItem, itens[itens.length - 1]);
  configurarAutocompletarItem(novoItem);
  renumerarRotulos();
}

function removerCampoParada(btnEl) {
  const item = btnEl.closest('.ponto-rota-item');
  item.remove();
  renumerarRotulos();
  atualizarMarcadoresWaypoints();
}

function renumerarRotulos() {
  const itens = document.querySelectorAll('#containerPontosRota .ponto-rota-item');
  itens.forEach((el, idx) => {
    const label = el.querySelector('label span');
    if (idx === 0) {
      label.innerText = "1. Cidade de Origem:";
    } else if (idx === itens.length - 1) {
      label.innerText = `${idx + 1}. Cidade de Destino:`;
    } else {
      label.innerText = `${idx + 1}. Parada Intermediária:`;
    }
  });
}

document.addEventListener("click", (e) => {
  document.querySelectorAll('.autocomplete-list').forEach(list => {
    if (!list.closest('.ponto-rota-item').contains(e.target)) {
      list.style.display = "none";
    }
  });
});

function inicializarMapaLeaflet() {
  if (!leafletMapInstance) {
    leafletMapInstance = L.map('mapLeaflet').setView([-20.0, -48.0], 5);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap'
    }).addTo(leafletMapInstance);

    document.querySelectorAll('.ponto-rota-item').forEach(configurarAutocompletarItem);

    const primeiro = document.querySelector('.ponto-rota-item');
    if (primeiro) {
      primeiro.querySelector('.input-cidade-rota').classList.add('foco-ativo');
      campoFocoAtivo = primeiro;
    }

    leafletMapInstance.on('click', function(e) {
      if (!campoFocoAtivo) return;

      const lat = parseFloat(e.latlng.lat.toFixed(4));
      const lon = parseFloat(e.latlng.lng.toFixed(4));
      const listaCidadesRef = (typeof listaCidades !== 'undefined' && Array.isArray(listaCidades)) ? listaCidades : [];

      let cidadeMaisProxima = "Ponto no Mapa";
      let menorDist = Infinity;
      listaCidadesRef.forEach(c => {
        const d = calcularDistanciaKm(lat, lon, c.lat, c.lon);
        if (d < menorDist && d < 60) {
          menorDist = d;
          cidadeMaisProxima = c.nome;
        }
      });

      const input = campoFocoAtivo.querySelector('.input-cidade-rota');
      const hidden = campoFocoAtivo.querySelector('.hidden-coord-rota');
      input.value = cidadeMaisProxima !== "Ponto no Mapa" ? cidadeMaisProxima : `Coord: ${lat}, ${lon}`;
      hidden.value = `${lat},${lon}`;

      atualizarMarcadoresWaypoints();
      avancarParaProximoCampo();
    });
  }
  setTimeout(() => {
    if (leafletMapInstance) leafletMapInstance.invalidateSize();
  }, 250);
}

function avancarParaProximoCampo() {
  const itens = document.querySelectorAll('#containerPontosRota .ponto-rota-item');
  for (const it of itens) {
    const h = it.querySelector('.hidden-coord-rota');
    if (!h.value) {
      document.querySelectorAll('.input-cidade-rota').forEach(el => el.classList.remove('foco-ativo'));
      it.querySelector('.input-cidade-rota').classList.add('foco-ativo');
      campoFocoAtivo = it;
      return;
    }
  }
}

function ordenarWaypointsPorProjecao(pontos, origem, destino) {
  if (!origem || !destino || pontos.length <= 2) return pontos;

  const latitudeMedia = (origem[0] + destino[0]) / 2 * Math.PI / 180;
  const escalaLongitude = Math.cos(latitudeMedia);
  const vetorRota = {
    x: (destino[1] - origem[1]) * escalaLongitude,
    y: destino[0] - origem[0]
  };
  const comprimentoRota = vetorRota.x ** 2 + vetorRota.y ** 2;
  if (comprimentoRota === 0) return pontos;

  const projetar = ponto => {
    const vetorPonto = {
      x: (ponto.coords[1] - origem[1]) * escalaLongitude,
      y: ponto.coords[0] - origem[0]
    };
    return (vetorPonto.x * vetorRota.x + vetorPonto.y * vetorRota.y) / comprimentoRota;
  };
  const intermediarias = pontos.slice(1, -1).sort((a, b) => projetar(a) - projetar(b));
  return [pontos[0], ...intermediarias, pontos[pontos.length - 1]];
}

function atualizarMarcadoresWaypoints() {
  if (!leafletMapInstance) return;
  markersWaypoints.forEach(m => leafletMapInstance.removeLayer(m));
  markersWaypoints = [];

  const itens = Array.from(document.querySelectorAll('#containerPontosRota .ponto-rota-item'));
  const pontos = itens.map((item, indice) => ({
    indice,
    item,
    coords: obterCoordenadasItem(item)
  })).filter(ponto => ponto.coords);
  const origem = itens.length > 0 ? obterCoordenadasItem(itens[0]) : null;
  const destino = itens.length > 1 ? obterCoordenadasItem(itens[itens.length - 1]) : null;

  ordenarWaypointsPorProjecao(pontos, origem, destino).forEach((ponto, indice) => {
    const input = ponto.item.querySelector('.input-cidade-rota');
    const m = L.marker(ponto.coords).addTo(leafletMapInstance);
    m.bindPopup(`<b>${indice + 1}. ${input.value}</b>`);
    markersWaypoints.push(m);
  });
}

function criarMarcadorPosto(coords, cor, raioDinamico = 9) {
  const tamanhoIcone = Math.round(20 + (raioDinamico - 6) * 1.2);
  const distanciaPin = 16;
  let iconAnchor = [tamanhoIcone / 2, tamanhoIcone / 2];

  if (leafletMapInstance && markersWaypoints.length > 0) {
    const pontoPosto = leafletMapInstance.latLngToLayerPoint(coords);
    let waypointMaisProximo = null;
    let menorDistancia = Infinity;

    markersWaypoints.forEach(marker => {
      const pontoWaypoint = leafletMapInstance.latLngToLayerPoint(marker.getLatLng());
      const distancia = pontoPosto.distanceTo(pontoWaypoint);
      if (distancia < menorDistancia) {
        menorDistancia = distancia;
        waypointMaisProximo = pontoWaypoint;
      }
    });

    if (waypointMaisProximo && menorDistancia < 34) {
      const ficaADireita = pontoPosto.x >= waypointMaisProximo.x;
      iconAnchor = ficaADireita
        ? [-distanciaPin, tamanhoIcone / 2]
        : [tamanhoIcone + distanciaPin, tamanhoIcone / 2];
    }
  }

  const icon = L.divIcon({
    className: 'leaflet-posto-marker',
    html: `<i class="bi bi-fuel-pump-fill" style="--posto-marker-color: ${cor}; --posto-marker-size: ${Math.round(tamanhoIcone * 0.85)}px;"></i>`,
    iconSize: [tamanhoIcone, tamanhoIcone],
    iconAnchor
  });

  return L.marker(coords, { icon, riseOnHover: true }).addTo(leafletMapInstance);
}

function obterCoordenadasItem(itemEl) {
  const hidden = itemEl.querySelector('.hidden-coord-rota');
  const input = itemEl.querySelector('.input-cidade-rota');

  if (hidden.value) {
    return hidden.value.split(',').map(Number);
  }

  if (input.value.trim()) {
    const termo = normalizarTextoBusca(input.value);
    const listaCidadesRef = (typeof listaCidades !== 'undefined' && Array.isArray(listaCidades)) ? listaCidades : [];
    const achada = listaCidadesRef.find(c => normalizarTextoBusca(c.nome).includes(termo));
    if (achada) {
      hidden.value = `${achada.lat},${achada.lon}`;
      return [achada.lat, achada.lon];
    }
  }
  return null;
}

function calcularRotaLeaflet() {
  document.querySelectorAll('.input-cidade-rota').forEach(el => {
    el.classList.remove('foco-ativo');
    el.blur();
  });
  campoFocoAtivo = null;

  if (!leafletMapInstance) return;
  const versaoOperacao = ++versaoOperacaoRoteirizador;

  const itens = Array.from(document.querySelectorAll('#containerPontosRota .ponto-rota-item'));
  const waypointsDisponiveis = itens.map((item, indice) => ({
    indice,
    coords: obterCoordenadasItem(item)
  })).filter(ponto => ponto.coords);
  const origem = itens.length > 0 ? obterCoordenadasItem(itens[0]) : null;
  const destino = itens.length > 1 ? obterCoordenadasItem(itens[itens.length - 1]) : null;
  const waypointsOrdenados = ordenarWaypointsPorProjecao(waypointsDisponiveis, origem, destino);
  const waypoints = waypointsOrdenados.map(ponto => L.latLng(ponto.coords[0], ponto.coords[1]));

  if (waypoints.length < 2) {
    alert("Preencha ao menos uma Cidade de Origem e uma Cidade de Destino válidas.");
    return;
  }

  coordenadasRotaAtual = [];
  if (routingControlInstance) {
    leafletMapInstance.removeControl(routingControlInstance);
  }

  routingControlInstance = L.Routing.control({
    waypoints: waypoints,
    routeWhileDragging: false,
    addWaypoints: false,
    showAlternatives: false,
    lineOptions: {
      styles: [{ color: '#1c483a', weight: 5, opacity: 0.85 }]
    }
  }).addTo(leafletMapInstance);

  routingControlInstance.on('routesfound', async function(e) {
    if (versaoOperacao !== versaoOperacaoRoteirizador) return;
    const routeCoords = e.routes[0].coordinates;
    coordenadasRotaAtual = routeCoords;
    await plotarPostosComDuploRaio(routeCoords);
  });
}

function limparRoteirizador() {
  versaoOperacaoRoteirizador++;

  if (leafletMapInstance) {
    if (routingControlInstance) leafletMapInstance.removeControl(routingControlInstance);
    markersPostosLeaflet.forEach(marker => leafletMapInstance.removeLayer(marker));
    markersApoioLeaflet.forEach(marker => leafletMapInstance.removeLayer(marker));
    markersWaypoints.forEach(marker => leafletMapInstance.removeLayer(marker));
    leafletMapInstance.setView([-20.0, -48.0], 5);
  }

  routingControlInstance = null;
  coordenadasRotaAtual = [];
  markersPostosLeaflet = [];
  markersApoioLeaflet = [];
  postosApoioPendentes = [];
  markersWaypoints = [];
  postosSugeridosUltimaRota = [];
  atualizarBotaoPostosApoio(false, false);
  campoFocoAtivo = null;

  const itensRota = Array.from(document.querySelectorAll('#containerPontosRota .ponto-rota-item'));
  itensRota.slice(1, -1).forEach(item => item.remove());
  document.querySelectorAll('.input-cidade-rota').forEach(input => {
    input.value = '';
    input.classList.remove('foco-ativo');
  });
  document.querySelectorAll('.hidden-coord-rota').forEach(input => { input.value = ''; });
  document.querySelectorAll('.autocomplete-list').forEach(lista => {
    lista.innerHTML = '';
    lista.style.display = 'none';
  });

  const filtroUf = document.getElementById('filtroMapaLivreUf');
  const filtroRede = document.getElementById('filtroMapaLivreRede');
  if (filtroUf) filtroUf.value = '';
  if (filtroRede) filtroRede.value = '';

  const areaImpressao = document.getElementById('areaImpressaoRoteiro');
  const conteudoImpresso = document.getElementById('conteudoRoteiroImpresso');
  if (areaImpressao) areaImpressao.style.display = 'none';
  if (conteudoImpresso) conteudoImpresso.innerHTML = '';

  const botaoRota = document.getElementById('btnCalcularRotaLeaflet');
  if (botaoRota) {
    botaoRota.disabled = false;
    botaoRota.innerHTML = '<i class="bi bi-signpost-2-fill me-1"></i> Traçar Rota & Mapear Postos';
  }

  renumerarRotulos();
}

function atualizarBotaoPostosApoio(disponivel, visivel) {
  rotaDisponivelParaApoio = disponivel;
  mostrarPostosApoioRota = disponivel && visivel;

  const botao = document.getElementById('btnAlternarPostosApoio');
  if (!botao) return;

  botao.disabled = !disponivel;
  botao.setAttribute('aria-pressed', String(mostrarPostosApoioRota));
  botao.classList.toggle('btn-secondary', mostrarPostosApoioRota);
  botao.classList.toggle('btn-outline-secondary', !mostrarPostosApoioRota);
  botao.innerHTML = mostrarPostosApoioRota
    ? '<i class="bi bi-dash-circle me-1"></i> Ocultar postos de apoio (201–400 km)'
    : '<i class="bi bi-plus-circle me-1"></i> Exibir postos de apoio (201–400 km)';
}

function alternarPostosApoioRota() {
  if (!rotaDisponivelParaApoio || !leafletMapInstance) return;

  const exibir = !mostrarPostosApoioRota;
  if (exibir) {
    postosApoioPendentes.forEach(posto => {
      const marker = criarMarcadorPosto(posto.coords, posto.cor, posto.raio);
      marker.bindPopup(posto.popup);
      markersApoioLeaflet.push(marker);
    });
  } else {
    markersApoioLeaflet.forEach(marker => leafletMapInstance.removeLayer(marker));
    markersApoioLeaflet = [];
  }

  atualizarBotaoPostosApoio(true, exibir);
}

function formatarNomeCidadeParada(nomeCidade) {
  const partes = String(nomeCidade || '').split(/[\/,]/).map(parte => parte.trim());
  const nome = partes[0] || '';
  const uf = (partes[1] || '').toUpperCase();
  const listaCidadesRef = (typeof listaCidades !== 'undefined' && Array.isArray(listaCidades)) ? listaCidades : [];
  const cidadeCadastrada = listaCidadesRef.find(cidade => {
    const nomeCadastrado = String(cidade.nome || '').split(',')[0].trim();
    return normalizarTextoBusca(nomeCadastrado) === normalizarTextoBusca(nome);
  });

  if (cidadeCadastrada) return cidadeCadastrada.nome;

  const conectivos = new Set(['da', 'das', 'de', 'do', 'dos', 'e']);
  const nomeFormatado = nome.toLocaleLowerCase('pt-BR').split(/\s+/).map((palavra, indice) => {
    if (indice > 0 && conectivos.has(palavra)) return palavra;
    return palavra.charAt(0).toLocaleUpperCase('pt-BR') + palavra.slice(1);
  }).join(' ');

  return uf ? `${nomeFormatado}, ${uf}` : nomeFormatado;
}

window.adicionarPostoComoParada = function(nomeCidade, lat, lon) {
  const container = document.getElementById('containerPontosRota');
  let itens = container.querySelectorAll('.ponto-rota-item');
  let campoVazio = null;

  for (let i = 0; i < itens.length; i++) {
    const h = itens[i].querySelector('.hidden-coord-rota');
    if (!h.value) {
      campoVazio = itens[i];
      break;
    }
  }

  if (!campoVazio) {
    if (itens.length < 10) {
      adicionarCampoParada();
      itens = container.querySelectorAll('.ponto-rota-item');
      campoVazio = itens[itens.length - 2];
    } else {
      alert("Limite máximo de 10 pontos na rota atingido.");
      return;
    }
  }

  if (campoVazio) {
    const input = campoVazio.querySelector('.input-cidade-rota');
    const hidden = campoVazio.querySelector('.hidden-coord-rota');
    input.value = formatarNomeCidadeParada(nomeCidade);
    hidden.value = `${lat},${lon}`;
    
    atualizarMarcadoresWaypoints();
    calcularRotaLeaflet();
  }
};

// -------------------------------------------------------------------------
// PLOTAGEM DE POSTOS NA ROTA COM PREVENÇÃO DE SOBREPOSIÇÃO (SPIDERFY)
// -------------------------------------------------------------------------
async function plotarPostosComDuploRaio(routeCoords) {
  if (!leafletMapInstance) return;
  const versaoOperacao = ++versaoOperacaoRoteirizador;
  markersPostosLeaflet.forEach(m => leafletMapInstance.removeLayer(m));
  markersApoioLeaflet.forEach(m => leafletMapInstance.removeLayer(m));
  markersPostosLeaflet = [];
  markersApoioLeaflet = [];
  postosApoioPendentes = [];
  postosSugeridosUltimaRota = [];
  atualizarBotaoPostosApoio(false, false);
  const areaImpressao = document.getElementById('areaImpressaoRoteiro');
  if (areaImpressao) areaImpressao.style.display = 'none';

  const registrosRef = (typeof baseRegistrosMensais !== 'undefined' && Array.isArray(baseRegistrosMensais)) ? baseRegistrosMensais : [];

  const mapaPostosConsolidado = {};
  registrosRef.forEach(d => {
    const nome = (d.POSTO || '').trim();
    const mun = (d.MUNICIPIO_POSTO || '').trim().toUpperCase();
    const uf = (d.UF_POSTO || '').trim().toUpperCase();
    const chave = `${nome}__${mun}__${uf}`;

    const preco = parseFloat(d.VALOR_UNITARIO || d.ULTIMO_PRECO_MES || d.PRECO_MEDIO_MES || 0);
    const dataReg = d.DATA_FIM_CICLO || d.ULTIMA_DATA_MES || d.MES_ANO || "";
    const volumeAtual = parseFloat(d.VOLUME_CICLO || d.LITROS_MES || 0);

    if (!mapaPostosConsolidado[chave]) {
      mapaPostosConsolidado[chave] = {
        posto: d.POSTO, municipio: mun, uf: uf, preco: preco,
        tipo: d.TIPO_OPERACAO, data: dataReg, volumeTotal: volumeAtual
      };
    } else {
      mapaPostosConsolidado[chave].volumeTotal += volumeAtual;
      if (dataReg && dataReg > mapaPostosConsolidado[chave].data) {
        mapaPostosConsolidado[chave].data = dataReg;
        mapaPostosConsolidado[chave].preco = preco;
      }
    }
  });

  const postos = priorizarPostosComCoordenadasLocais(Object.values(mapaPostosConsolidado));
  
  // Aplica o cruzamento das tratativas para sobrepor preço/data
  aplicarTratativasNosPostos(postos);

  // Calcula extremos de preço por UF para triangulação dinâmica
  const extremosPorUf = calcularExtremosPrecoPorUf(postos);

  const segmentosRota = prepararSegmentosRota(routeCoords);

  const btnRota = document.getElementById('btnCalcularRotaLeaflet');
  const textoOriginalBtn = btnRota ? btnRota.innerHTML : '';
  if (btnRota) {
     btnRota.disabled = true;
     btnRota.innerHTML = '<span class="spinner-border spinner-border-sm me-1" role="status"></span> Mapeando postos...';
  }

  const controleSobreposicao = {};

  for (const p of postos) {
    if (!p.municipio || p.municipio === 'ND') continue;

    const coords = await obterCoordenadasNominatim(p.municipio, p.uf);
    if (versaoOperacao !== versaoOperacaoRoteirizador) return;
    if (!coords) continue;

    const posicaoNaRota = calcularPosicaoPostoNaRota(coords, segmentosRota);
    const menorDist = posicaoNaRota.distanciaKm;

    if (menorDist <= 400) {
      const classificacao = classificarPostoPorAnpEUf(p, extremosPorUf);
      let corPin = "#94a3b8";
      let statusTexto = "Posto em Raio Expandido de Apoio";

      if (classificacao.isDesatualizado) {
        corPin = classificacao.corPin;
        statusTexto = classificacao.statusTexto;
      } else if (menorDist <= 200) {
        corPin = classificacao.corPin;
        statusTexto = classificacao.statusTexto;
      }

      let raioDinamico = 6;
      if (p.volumeTotal > 50000) raioDinamico = 13;
      else if (p.volumeTotal > 15000) raioDinamico = 9;

      // Lógica de Afastamento Magnético (Spiderfy)
      const coordKey = `${coords.lat.toFixed(4)}_${coords.lon.toFixed(4)}`;
      const idxOverlap = controleSobreposicao[coordKey] || 0;
      controleSobreposicao[coordKey] = idxOverlap + 1;

      let finalLat = coords.lat;
      let finalLon = coords.lon;
      
      if (idxOverlap > 0) {
        const raioGraus = 0.015;
        const angulo = idxOverlap * (Math.PI / 3);
        finalLat += raioGraus * Math.cos(angulo);
        finalLon += raioGraus * Math.sin(angulo);
      }

      const infoAnpTexto = classificacao.refAnp
        ? `<span class="small text-muted">Média ANP ${p.uf}: <b>R$ ${classificacao.refAnp.toLocaleString('pt-BR', {minimumFractionDigits: 3, maximumFractionDigits: 3})}</b></span><br>`
        : '';

      const popupPosto = `
        <strong style="color:#1c483a;">${p.posto}</strong><br>
        Cidade: ${p.municipio}/${p.uf}<br>
        Último Preço: <b>R$ ${p.preco.toLocaleString('pt-BR', {minimumFractionDigits: 3, maximumFractionDigits: 3})}</b> <span style="font-size:0.6rem; color:#64748b;">(${p.origemPreco})</span><br>
        ${infoAnpTexto}
        Tipo: ${p.tipo}<br>
        Status: <b>${statusTexto}</b><br>
        ${classificacao.isDesatualizado ? `<span class="small text-danger">Data do Preço: ${p.data || 'Indisponível'}</span><br>` : ''}
        <span class="small text-muted d-block mb-2">Aprox. ${Math.round(menorDist)} km da rota<br>~${Math.round(posicaoNaRota.kmNaRota)} km percorridos desde a origem</span>
        <button class="btn btn-sm btn-success w-100 fw-bold shadow-sm" style="font-size:0.7rem;" onclick="window.adicionarPostoComoParada('${`${p.municipio}, ${p.uf}`.replace(/'/g, "\\'")}', ${coords.lat}, ${coords.lon})">
          ➕ Incluir na Rota
        </button>
      `;

      if (menorDist <= 200) {
        const marker = criarMarcadorPosto([finalLat, finalLon], corPin, raioDinamico);
        marker.bindPopup(popupPosto);
        markersPostosLeaflet.push(marker);
        postosSugeridosUltimaRota.push({
          posto: p.posto, cidade: `${p.municipio}/${p.uf}`, preco: p.preco,
          distancia: Math.round(menorDist), kmNaRota: Math.round(posicaoNaRota.kmNaRota),
          tipo: p.tipo, desatualizado: classificacao.isDesatualizado, statusTexto: statusTexto,
          corStatus: corPin, origemPreco: p.origemPreco, refAnp: classificacao.refAnp
        });
      } else {
        postosApoioPendentes.push({ coords: [finalLat, finalLon], cor: corPin, raio: raioDinamico, popup: popupPosto });
      }
    }
  }

  postosSugeridosUltimaRota.sort((a, b) => {
    if (a.kmNaRota !== b.kmNaRota) return a.kmNaRota - b.kmNaRota;
    if (a.distancia !== b.distancia) return a.distancia - b.distancia;
    return a.preco - b.preco;
  });

  renderizarTabelaPostosSugeridos();

  if (btnRota) {
     btnRota.disabled = false;
     btnRota.innerHTML = textoOriginalBtn;
  }
  atualizarBotaoPostosApoio(postosApoioPendentes.length > 0, false);
}

// -------------------------------------------------------------------------
// FILTRO LIVRE POR ESTADO DIRETAMENTE NO ROTEIRIZADOR
// -------------------------------------------------------------------------
window.plotarPostosPorUfLivre = async function(ufSelecionada) {
  if (!leafletMapInstance) return;
  const versaoOperacao = ++versaoOperacaoRoteirizador;
  markersApoioLeaflet.forEach(marker => leafletMapInstance.removeLayer(marker));
  markersApoioLeaflet = [];
  postosApoioPendentes = [];
  atualizarBotaoPostosApoio(false, false);

  document.getElementById('filtroMapaLivreRede').value = "";

  if (routingControlInstance) {
    leafletMapInstance.removeControl(routingControlInstance);
    routingControlInstance = null;
  }
  
  markersPostosLeaflet.forEach(m => leafletMapInstance.removeLayer(m));
  markersPostosLeaflet = [];
  markersWaypoints.forEach(m => leafletMapInstance.removeLayer(m));
  markersWaypoints = [];
  postosSugeridosUltimaRota = [];

  document.querySelectorAll('.input-cidade-rota').forEach(el => el.value = '');
  document.querySelectorAll('.hidden-coord-rota').forEach(el => el.value = '');

  if (!ufSelecionada) {
     leafletMapInstance.setView([-20.0, -48.0], 5);
     return;
  }

  const registrosRef = (typeof baseRegistrosMensais !== 'undefined' && Array.isArray(baseRegistrosMensais)) ? baseRegistrosMensais : [];
  const mapaPostosConsolidado = {};
  
  registrosRef.forEach(d => {
    if (normalizarTextoComparacao(d.UF_POSTO || '') !== normalizarTextoComparacao(ufSelecionada)) return;

    const nome = (d.POSTO || '').trim();
    const mun = (d.MUNICIPIO_POSTO || '').trim().toUpperCase();
    const uf = (d.UF_POSTO || '').trim().toUpperCase();
    const chave = `${nome}__${mun}__${uf}`;

    const preco = parseFloat(d.VALOR_UNITARIO || d.ULTIMO_PRECO_MES || d.PRECO_MEDIO_MES || 0);
    const dataReg = d.DATA_FIM_CICLO || d.ULTIMA_DATA_MES || d.MES_ANO || "";
    const volumeAtual = parseFloat(d.VOLUME_CICLO || d.LITROS_MES || 0);

    if (!mapaPostosConsolidado[chave]) {
      mapaPostosConsolidado[chave] = {
        posto: d.POSTO, municipio: mun, uf: uf, preco: preco,
        tipo: d.TIPO_OPERACAO, data: dataReg, volumeTotal: volumeAtual
      };
    } else {
      mapaPostosConsolidado[chave].volumeTotal += volumeAtual;
      if (dataReg && dataReg > mapaPostosConsolidado[chave].data) {
        mapaPostosConsolidado[chave].data = dataReg;
        mapaPostosConsolidado[chave].preco = preco;
      }
    }
  });

  const postos = priorizarPostosComCoordenadasLocais(Object.values(mapaPostosConsolidado));
  
  aplicarTratativasNosPostos(postos);

  if (postos.length === 0) {
    alert("Nenhum posto encontrado para a UF selecionada neste período.");
    return;
  }

  // Triangulação por UF para filtro livre
  const extremosPorUf = calcularExtremosPrecoPorUf(postos);

  const bounds = L.latLngBounds();
  const controleSobreposicao = {};

  for (const p of postos) {
    if (!p.municipio || p.municipio === 'ND') continue;
    const coords = await obterCoordenadasNominatim(p.municipio, p.uf);
    if (versaoOperacao !== versaoOperacaoRoteirizador) return;
    if (!coords) continue;

    const classificacao = classificarPostoPorAnpEUf(p, extremosPorUf);
    const corPin = classificacao.corPin;
    const statusTexto = classificacao.statusTexto;

    let raioDinamico = 6;
    if (p.volumeTotal > 50000) raioDinamico = 13;
    else if (p.volumeTotal > 15000) raioDinamico = 9;

    const coordKey = `${coords.lat.toFixed(4)}_${coords.lon.toFixed(4)}`;
    const idxOverlap = controleSobreposicao[coordKey] || 0;
    controleSobreposicao[coordKey] = idxOverlap + 1;

    let finalLat = coords.lat;
    let finalLon = coords.lon;
    
    if (idxOverlap > 0) {
      const raioGraus = 0.015;
      const angulo = idxOverlap * (Math.PI / 3);
      finalLat += raioGraus * Math.cos(angulo);
      finalLon += raioGraus * Math.sin(angulo);
    }

    const marker = criarMarcadorPosto([finalLat, finalLon], corPin, raioDinamico);

    const infoAnpTexto = classificacao.refAnp
      ? `<span class="small text-muted">Média ANP ${p.uf}: <b>R$ ${classificacao.refAnp.toLocaleString('pt-BR', {minimumFractionDigits: 3, maximumFractionDigits: 3})}</b></span><br>`
      : '';

    marker.bindPopup(`
      <strong style="color:#1c483a;">${p.posto}</strong><br>
      Cidade: ${p.municipio}/${p.uf}<br>
      Último Preço: <b>R$ ${p.preco.toLocaleString('pt-BR', {minimumFractionDigits: 3, maximumFractionDigits: 3})}</b> <span style="font-size:0.6rem; color:#64748b;">(${p.origemPreco})</span><br>
      ${infoAnpTexto}
      Tipo: ${p.tipo}<br>
      Status: <b>${statusTexto}</b><br>
      ${classificacao.isDesatualizado ? `<span class="small text-danger">Data do Preço: ${p.data || 'Indisponível'}</span><br>` : ''}
    `);

    markersPostosLeaflet.push(marker);
    bounds.extend([finalLat, finalLon]);
  }

  if (bounds.isValid()) {
     leafletMapInstance.fitBounds(bounds, { padding: [30, 30] });
  }
};

// -------------------------------------------------------------------------
// FILTRO LIVRE POR REDE DIRETAMENTE NO ROTEIRIZADOR
// -------------------------------------------------------------------------
window.plotarPostosPorRedeLivre = async function(redeSelecionada) {
  if (!leafletMapInstance) return;
  const versaoOperacao = ++versaoOperacaoRoteirizador;
  markersApoioLeaflet.forEach(marker => leafletMapInstance.removeLayer(marker));
  markersApoioLeaflet = [];
  postosApoioPendentes = [];
  atualizarBotaoPostosApoio(false, false);

  document.getElementById('filtroMapaLivreUf').value = "";

  if (routingControlInstance) {
    leafletMapInstance.removeControl(routingControlInstance);
    routingControlInstance = null;
  }
  
  markersPostosLeaflet.forEach(m => leafletMapInstance.removeLayer(m));
  markersPostosLeaflet = [];
  markersWaypoints.forEach(m => leafletMapInstance.removeLayer(m));
  markersWaypoints = [];
  postosSugeridosUltimaRota = [];

  document.querySelectorAll('.input-cidade-rota').forEach(el => el.value = '');
  document.querySelectorAll('.hidden-coord-rota').forEach(el => el.value = '');

  if (!redeSelecionada) {
     leafletMapInstance.setView([-20.0, -48.0], 5);
     return;
  }

  const registrosRef = (typeof baseRegistrosMensais !== 'undefined' && Array.isArray(baseRegistrosMensais)) ? baseRegistrosMensais : [];
  const mapaPostosConsolidado = {};
  
  registrosRef.forEach(d => {
    if (!normalizarTextoComparacao(d.POSTO || '').includes(normalizarTextoComparacao(redeSelecionada))) return;

    const nome = d.POSTO.trim();
    const mun = (d.MUNICIPIO_POSTO || '').trim().toUpperCase();
    const uf = (d.UF_POSTO || '').trim().toUpperCase();
    const chave = `${nome}__${mun}__${uf}`;

    const preco = parseFloat(d.VALOR_UNITARIO || d.ULTIMO_PRECO_MES || d.PRECO_MEDIO_MES || 0);
    const dataReg = d.DATA_FIM_CICLO || d.ULTIMA_DATA_MES || d.MES_ANO || "";
    const volumeAtual = parseFloat(d.VOLUME_CICLO || d.LITROS_MES || 0);

    if (!mapaPostosConsolidado[chave]) {
      mapaPostosConsolidado[chave] = {
        posto: d.POSTO, municipio: mun, uf: uf, preco: preco,
        tipo: d.TIPO_OPERACAO, data: dataReg, volumeTotal: volumeAtual
      };
    } else {
      mapaPostosConsolidado[chave].volumeTotal += volumeAtual;
      if (dataReg && dataReg > mapaPostosConsolidado[chave].data) {
        mapaPostosConsolidado[chave].data = dataReg;
        mapaPostosConsolidado[chave].preco = preco;
      }
    }
  });

  const postos = priorizarPostosComCoordenadasLocais(Object.values(mapaPostosConsolidado));
  
  aplicarTratativasNosPostos(postos);

  if (postos.length === 0) {
    alert("Nenhum posto encontrado para a Rede selecionada neste período.");
    return;
  }

  // Triangulação por UF para filtro livre por rede
  const extremosPorUf = calcularExtremosPrecoPorUf(postos);

  const bounds = L.latLngBounds();
  const controleSobreposicao = {};

  for (const p of postos) {
    if (!p.municipio || p.municipio === 'ND') continue;
    const coords = await obterCoordenadasNominatim(p.municipio, p.uf);
    if (versaoOperacao !== versaoOperacaoRoteirizador) return;
    if (!coords) continue;

    const classificacao = classificarPostoPorAnpEUf(p, extremosPorUf);
    const corPin = classificacao.corPin;
    const statusTexto = classificacao.statusTexto;

    let raioDinamico = 6;
    if (p.volumeTotal > 50000) raioDinamico = 13;
    else if (p.volumeTotal > 15000) raioDinamico = 9;

    const coordKey = `${coords.lat.toFixed(4)}_${coords.lon.toFixed(4)}`;
    const idxOverlap = controleSobreposicao[coordKey] || 0;
    controleSobreposicao[coordKey] = idxOverlap + 1;

    let finalLat = coords.lat;
    let finalLon = coords.lon;
    
    if (idxOverlap > 0) {
      const raioGraus = 0.015;
      const angulo = idxOverlap * (Math.PI / 3);
      finalLat += raioGraus * Math.cos(angulo);
      finalLon += raioGraus * Math.sin(angulo);
    }

    const marker = criarMarcadorPosto([finalLat, finalLon], corPin, raioDinamico);

    const infoAnpTexto = classificacao.refAnp
      ? `<span class="small text-muted">Média ANP ${p.uf}: <b>R$ ${classificacao.refAnp.toLocaleString('pt-BR', {minimumFractionDigits: 3, maximumFractionDigits: 3})}</b></span><br>`
      : '';

    marker.bindPopup(`
      <strong style="color:#1c483a;">${p.posto}</strong><br>
      Cidade: ${p.municipio}/${p.uf}<br>
      Último Preço: <b>R$ ${p.preco.toLocaleString('pt-BR', {minimumFractionDigits: 3, maximumFractionDigits: 3})}</b> <span style="font-size:0.6rem; color:#64748b;">(${p.origemPreco})</span><br>
      ${infoAnpTexto}
      Tipo: ${p.tipo}<br>
      Status: <b>${statusTexto}</b><br>
      ${classificacao.isDesatualizado ? `<span class="small text-danger">Data do Preço: ${p.data || 'Indisponível'}</span><br>` : ''}
    `);

    markersPostosLeaflet.push(marker);
    bounds.extend([finalLat, finalLon]);
  }

  if (bounds.isValid()) {
     leafletMapInstance.fitBounds(bounds, { padding: [30, 30] });
  }
};

function aguardarTilesDoMapa(timeoutMs = 8000) {
  if (!leafletMapInstance) return Promise.resolve();

  const camadasTiles = [];
  leafletMapInstance.eachLayer(camada => {
    if (camada instanceof L.TileLayer) camadasTiles.push(camada);
  });
  if (camadasTiles.length === 0) return Promise.resolve();

  return new Promise(resolve => {
    let pendentes = 0;
    let finalizado = false;
    const concluir = () => {
      if (finalizado) return;
      finalizado = true;
      clearTimeout(temporizador);
      resolve();
    };
    const temporizador = setTimeout(concluir, timeoutMs);

    camadasTiles.forEach(camada => {
      if (!camada.isLoading()) return;
      pendentes++;
      camada.once('load', () => {
        pendentes--;
        if (pendentes === 0) concluir();
      });
    });

    if (pendentes === 0) requestAnimationFrame(() => setTimeout(concluir, 200));
  });
}

async function imprimirRoteiroViagem() {
  if (postosSugeridosUltimaRota.length === 0) {
    alert("Trace uma rota primeiro para mapear os postos antes de imprimir.");
    return;
  }

  const area = document.getElementById('areaImpressaoRoteiro');
  if (!area) return;

  const linhas = Array.from(document.querySelectorAll('#tabelaPostosSugeridos tbody tr'));
  const linhasMarcadas = linhas.filter(linha => linha.querySelector('.checkbox-posto-roteiro')?.checked);
  if (linhasMarcadas.length === 0) {
    alert("Marque ao menos um posto para imprimir o roteiro.");
    return;
  }

  linhas.forEach(linha => linha.classList.toggle('linha-selecionada-impressao', linhasMarcadas.includes(linha)));
  area.style.display = "block";

  const estadoMapaAntesImpressao = leafletMapInstance ? {
    centro: leafletMapInstance.getCenter(),
    zoom: leafletMapInstance.getZoom()
  } : null;
  const boundsRota = coordenadasRotaAtual.length > 0
    ? L.latLngBounds(coordenadasRotaAtual.map(ponto => [ponto.lat, ponto.lng]))
    : null;

  let impressaoRestaurada = false;
  const restaurarTela = () => {
    if (impressaoRestaurada) return;
    impressaoRestaurada = true;
    linhas.forEach(linha => linha.classList.remove('linha-selecionada-impressao'));
    document.body.classList.remove('preparando-impressao-roteiro');
    if (leafletMapInstance && estadoMapaAntesImpressao) {
      requestAnimationFrame(() => {
        leafletMapInstance.invalidateSize({ pan: false });
        leafletMapInstance.setView(estadoMapaAntesImpressao.centro, estadoMapaAntesImpressao.zoom, { animate: false });
      });
    }
  };
  window.addEventListener('afterprint', restaurarTela, { once: true });

  document.body.classList.add('preparando-impressao-roteiro');
  requestAnimationFrame(async () => {
    if (leafletMapInstance && boundsRota && boundsRota.isValid()) {
      leafletMapInstance.invalidateSize({ pan: false });
      leafletMapInstance.fitBounds(boundsRota, {
        padding: [28, 28],
        maxZoom: 7,
        animate: false
      });
      await aguardarTilesDoMapa();
    }

    requestAnimationFrame(() => {
      window.print();
      restaurarTela();
    });
  });
}

function renderizarTabelaPostosSugeridos() {
  const container = document.getElementById('conteudoRoteiroImpresso');
  const area = document.getElementById('areaImpressaoRoteiro');
  if (!container || !area) return;

  let htmlTabela = `
    <table id="tabelaPostosSugeridos" class="table table-sm table-bordered mt-2 small">
      <thead class="table-dark">
        <tr>
          <th class="coluna-selecao-posto"><span class="visually-hidden">Incluir no roteiro</span></th>
          <th>Posto / Bandeira</th>
          <th>Cidade / UF</th>
          <th>Preço Base Registrado</th>
          <th>Km na Rota</th>
          <th>Desvio da Rota</th>
          <th>Operação</th>
        </tr>
      </thead>
      <tbody>
  `;

  postosSugeridosUltimaRota.forEach(p => {
    let classeCorPreco = "text-success fw-bold";
    if (p.desatualizado) {
      classeCorPreco = "text-secondary fw-bold";
    } else if (p.corStatus === '#dc2626') {
      classeCorPreco = "text-danger fw-bold";
    } else if (p.corStatus === '#f59e0b') {
      classeCorPreco = "text-warning text-dark fw-bold";
    }

    const badgeStatus = p.statusTexto ? `<br><span style="color:${p.corStatus || '#64748b'}; font-size:0.7em;">(${p.statusTexto})</span>` : '';
    const refAnpHtml = p.refAnp ? `<br><span class="text-muted" style="font-size:0.68em;">ANP: R$ ${p.refAnp.toLocaleString('pt-BR', {minimumFractionDigits: 3, maximumFractionDigits: 3})}</span>` : '';

    htmlTabela += `
      <tr>
        <td class="coluna-selecao-posto"><input class="form-check-input checkbox-posto-roteiro" type="checkbox" checked aria-label="Incluir ${p.posto} no roteiro"></td>
        <td><b>${p.posto}</b></td>
        <td>${p.cidade}</td>
        <td class="${classeCorPreco}">R$ ${p.preco.toLocaleString('pt-BR', {minimumFractionDigits: 3, maximumFractionDigits: 3})} <span style="font-size:0.8em; color:#6c757d;">(${p.origemPreco})</span>${badgeStatus}${refAnpHtml}</td>
        <td>${p.kmNaRota.toLocaleString('pt-BR')} km</td>
        <td>${p.distancia} km</td>
        <td>${p.tipo}</td>
      </tr>
    `;
  });

  htmlTabela += `</tbody></table>`;
  container.innerHTML = htmlTabela;
  area.style.display = "block";
}

// Mantém o mapa sincronizado com a altura do card de filtros ao lado.
if (typeof ResizeObserver !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    const el = document.getElementById('mapLeaflet');
    if (el) new ResizeObserver(() => leafletMapInstance && leafletMapInstance.invalidateSize({ pan: false })).observe(el);
  });
}

function definirSelecaoPostosRoteiro(selecionar) {
  document.querySelectorAll('#tabelaPostosSugeridos .checkbox-posto-roteiro').forEach(checkbox => {
    checkbox.checked = selecionar;
  });
}
