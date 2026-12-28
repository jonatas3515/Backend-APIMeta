import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabaseClient';
import useAreaFilter from '../hooks/useAreaFilter';
import ExportButtons from './ExportButtons';
import { useAuth } from '../lib/useAuth';
import { exportMetricsPdf, exportMetricsExcel } from '../lib/export';
import { normalizeFunnelStage, getFunnelStageLabel } from '../lib/funnelStages';
import { normalizeLegalArea } from '../lib/legalAreas';
import NavIcon from './NavIcons';

export default function MetricsDashboard({ conversations }) {
  const { office } = useAuth();
  const { selectedArea } = useAreaFilter();
  const [metrics, setMetrics] = useState({
    totalConversations: 0,
    totalLeads: 0,
    totalActiveClients: 0,
    avgResponseTime: 0,
    byArea: {},
    byFunnel: {},
    byMunicipality: {},
    conversionRate: 0
  });

  useEffect(() => {
    calculateMetrics();
  }, [conversations, selectedArea]);

  const filteredConversations = selectedArea
    ? (conversations || []).filter((c) => normalizeLegalArea(c.legal_area) === selectedArea)
    : (conversations || []);

  const calculateMetrics = () => {
    if (!filteredConversations || filteredConversations.length === 0) {
      setMetrics({
        totalConversations: 0,
        totalLeads: 0,
        totalActiveClients: 0,
        avgResponseTime: 0,
        byArea: {},
        byFunnel: {},
        byMunicipality: {},
        conversionRate: 0
      });
      return;
    }

    const total = filteredConversations.length;
    const leads = filteredConversations.filter(c => c.client_status === 'lead').length;
    const activeClients = filteredConversations.filter(c => c.client_status === 'cliente_ativo').length;
    const converted = filteredConversations.filter(c => c.client_status === 'cliente_ativo' || c.client_status === 'cliente_antigo').length;

    const byArea = {};
    const byFunnel = {};
    const byMunicipality = {};

    filteredConversations.forEach(conv => {
      const area = conv.legal_area || 'Não classificado';
      byArea[area] = (byArea[area] || 0) + 1;

      const funnel = normalizeFunnelStage(conv.funnel_stage) || 'lead_novo';
      byFunnel[funnel] = (byFunnel[funnel] || 0) + 1;

      const municipality = conv.municipality || 'Não informado';
      byMunicipality[municipality] = (byMunicipality[municipality] || 0) + 1;
    });

    setMetrics({
      totalConversations: total,
      totalLeads: leads,
      totalActiveClients: activeClients,
      avgResponseTime: 0, // Precisa calcular com base nas mensagens
      byArea,
      byFunnel,
      byMunicipality,
      conversionRate: total > 0 ? Math.round((converted / total) * 100) : 0
    });
  };

  const areaLabels = {
    trabalhista: 'Trabalhista',
    previdenciario: 'Previdenciário',
    civel: 'Cível',
    consumidor: 'Consumidor',
    administrativo: 'Administrativo'
  };

  const handleExportPdf = () => {
    const exportData = {
      summary: {
        total_cases: metrics.totalConversations,
        areas_count: Object.keys(metrics.byArea).length,
        municipalities_count: Object.keys(metrics.byMunicipality).length,
        agencies_count: 0
      },
      casesByArea: Object.entries(metrics.byArea).map(([area, count]) => ({ area, count })),
      casesByType: [],
      casesByLocation: Object.entries(metrics.byMunicipality).map(([municipality, count]) => ({ municipality, count, agency: '', areas: {} })),
      funnelData: Object.entries(metrics.byFunnel).map(([label, count]) => ({
        label,
        count,
        conversionRate: metrics.conversionRate
      })),
      timeSeriesData: [],
      filters: {},
      officeName: office?.name
    };
    return exportMetricsPdf(exportData);
  };

  const handleExportExcel = () => {
    const exportData = {
      summary: {
        total_cases: metrics.totalConversations,
        areas_count: Object.keys(metrics.byArea).length,
        municipalities_count: Object.keys(metrics.byMunicipality).length,
        agencies_count: 0
      },
      casesByArea: Object.entries(metrics.byArea).map(([area, count]) => ({ area, count })),
      casesByType: [],
      casesByLocation: Object.entries(metrics.byMunicipality).map(([municipality, count]) => ({ municipality, count, agency: '', areas: {} })),
      funnelData: Object.entries(metrics.byFunnel).map(([label, count]) => ({
        label,
        count,
        conversionRate: metrics.conversionRate
      })),
      timeSeriesData: []
    };
    return exportMetricsExcel(exportData);
  };

  return (
    <div className="w-full p-4 md:p-6 bg-nc-surface">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-6">
        <h2 className="text-2xl font-bold text-white flex items-center gap-2"><NavIcon name="chart" size={20} /> Métricas do Escritório</h2>
        <div className="w-full sm:w-auto flex justify-start sm:justify-end">
          <ExportButtons
            onPdf={handleExportPdf}
            onExcel={handleExportExcel}
            disabled={metrics.totalConversations === 0}
          />
        </div>
      </div>

      {/* Cards principais */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <div className="nc-card p-4">
          <p className="text-sm text-gray-400">Total de Conversas</p>
          <p className="text-2xl font-bold text-gray-100">{metrics.totalConversations}</p>
        </div>
        <div className="nc-card p-4">
          <p className="text-sm text-gray-400">Leads</p>
          <p className="text-2xl font-bold text-gray-100">{metrics.totalLeads}</p>
        </div>
        <div className="nc-card p-4">
          <p className="text-sm text-gray-400">Clientes Ativos</p>
          <p className="text-2xl font-bold text-gray-100">{metrics.totalActiveClients}</p>
        </div>
        <div className="nc-card p-4">
          <p className="text-sm text-gray-400">Taxa de Conversão</p>
          <p className="text-2xl font-bold text-[var(--office-accent-fg)] nc-kpi-value">{metrics.conversionRate}%</p>
        </div>
      </div>

      {/* Gráficos simples */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
        <div className="nc-card p-4">
          <h3 className="font-bold text-white mb-4">Por Área Jurídica</h3>
          <div className="space-y-2">
            {Object.entries(metrics.byArea).map(([area, count]) => (
              <div key={area} className="flex justify-between items-center">
                <span className="text-sm text-gray-100"><span className="inline-flex items-center gap-1.5"><NavIcon name={{trabalhista:'gavel',previdenciario:'landmark',civel:'file',consumidor:'cart',administrativo:'building'}[area] || 'file'} size={13} className="text-gray-500" />{areaLabels[area] || area}</span></span>
                <span className="bg-[#1E2022] text-gray-100 border border-white/[0.06] text-xs px-2 py-1 rounded-full font-medium">
                  {count}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="nc-card p-4">
          <h3 className="font-bold text-white mb-4">Por Etapa do Funil</h3>
          <div className="space-y-2">
            {Object.entries(metrics.byFunnel).map(([funnel, count]) => (
              <div key={funnel} className="flex justify-between items-center">
                <span className="text-sm text-gray-100">{getFunnelStageLabel(funnel)}</span>
                <span className="bg-[#1E2022] text-gray-100 border border-white/[0.06] text-xs px-2 py-1 rounded-full font-medium">
                  {count}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="nc-card p-4 col-span-2">
          <h3 className="font-bold text-white mb-4">Por Município</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {Object.entries(metrics.byMunicipality).map(([municipality, count]) => (
              <div key={municipality} className="flex justify-between items-center p-2 bg-[#181A1B] rounded">
                <span className="text-sm text-gray-100">{municipality}</span>
                <span className="bg-[#1B1D1E] text-gray-100 border border-white/[0.06] text-xs px-2 py-1 rounded-full font-medium">
                  {count}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
