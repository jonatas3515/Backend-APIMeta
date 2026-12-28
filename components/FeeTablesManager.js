import { useState, useEffect } from 'react';
import { apiJson } from '../lib/apiClient';
import { validatePreview } from '../lib/feeTableValidation';
import { normalizeLegalArea } from '../lib/legalAreas';
import NavIcon from './NavIcons';
const TABLE_TYPES = [
  { key: 'oab', label: 'Tabela da OAB' },
  { key: 'escritorio', label: 'Tabela do Escritório' }
];

export default function FeeTablesManager({ viewMode = null }) {
  const [tables, setTables] = useState({ oab: [], escritorio: [] });
  const [referenceItems, setReferenceItems] = useState([]);
  const [referenceLoading, setReferenceLoading] = useState(false);
  const [message, setMessage] = useState(null);
  const [selectedType, setSelectedType] = useState('oab');
  const [file, setFile] = useState(null);
  const [name, setName] = useState('');
  const [preview, setPreview] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [isPdf, setIsPdf] = useState(false);
  const [filters, setFilters] = useState({ legal_area: '', case_type: '', service: '' });
  const [previewValidation, setPreviewValidation] = useState(null);
  const [selectedArea, setSelectedArea] = useState('');

  useEffect(() => {
    fetchTables();
    fetchReferenceItems();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchReferenceItems();
    }, 300);
    return () => clearTimeout(timer);
  }, [filters.legal_area, filters.case_type, filters.service]);

  // Seleciona a primeira area automaticamente ao carregar
  useEffect(() => {
    const uniqueAreas = [...new Set(referenceItems.map((item) => item.legal_area).filter(Boolean))];
    if (uniqueAreas.length > 0 && !selectedArea) {
      setSelectedArea(uniqueAreas[0]);
    }
  }, [referenceItems]);

  const fetchReferenceItems = async () => {
    setReferenceLoading(true);
    try {
      
      const params = new URLSearchParams();
      if (filters.legal_area) params.set('legal_area', filters.legal_area);
      if (filters.case_type) params.set('case_type', filters.case_type);
      if (filters.service) params.set('service', filters.service);
      const data = await apiJson(`/api/fee-reference?${params.toString()}`);
      setReferenceItems(Array.isArray(data) ? data : []);
    } catch (err) {
      console.error('[FEE-TABLES] Erro ao buscar referências:', err);
    } finally {
      setReferenceLoading(false);
    }
  };

  const fetchTables = async () => {
    try {
      const data = await apiJson('/api/fee-tables');
      const grouped = { oab: [], escritorio: [] };
      for (const item of (Array.isArray(data) ? data : [])) {
        if (grouped[item.table_type]) grouped[item.table_type].push(item);
      }
      setTables(grouped);
    } catch (err) {
      console.error('[FEE-TABLES] Erro ao buscar tabelas:', err);
    }
  };

  const parseFile = async (selectedFile) => {
    const xlsxModule = await import('xlsx');
    const XLSX = xlsxModule.default || xlsxModule;
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = new Uint8Array(e.target.result);
          const workbook = XLSX.read(data, { type: 'array' });
          // Processa todas as abas/sheets do Excel como arrays de celulas
          // Usamos header: 1 para nao transformar as areas em nomes de coluna
          let allRows = [];
          for (const sheetName of workbook.SheetNames) {
            const sheet = workbook.Sheets[sheetName];
            const json = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
            allRows = allRows.concat(json);
          }
          resolve(allRows);
        } catch (error) {
          reject(error);
        }
      };
      reader.onerror = (error) => reject(error);
      reader.readAsArrayBuffer(selectedFile);
    });
  };

  const handleFileChange = async (e) => {
    const selectedFile = e.target.files[0];
    if (!selectedFile) return;
    const isPdfFile = selectedFile.type === 'application/pdf' || selectedFile.name.toLowerCase().endsWith('.pdf');
    setIsPdf(isPdfFile);
    setMessage(null);
    setFile(selectedFile);
    if (!name) setName(selectedFile.name);

    if (isPdfFile) {
      setPreview([]);
      setPreviewValidation(null);
      setFile(null);
      setMessage({ type: 'error', text: 'PDFs não são suportados. Converta para Excel (.xlsx) ou CSV usando https://www.ilovepdf.com/pt/pdf_para_excel' });
      return;
    }

    try {
      const data = await parseFile(selectedFile);
      const parsedData = Array.isArray(data) ? data : [];
      setPreview(parsedData.slice(0, 10));
      const validation = validatePreview(parsedData);
      setPreviewValidation(validation);
      if (!validation.valid) {
        setMessage({ type: 'error', text: `Colunas ausentes: ${validation.missing.join(', ')}` });
      } else {
        setMessage({ type: 'success', text: `${validation.rowCount} linhas reconhecidas. Colunas: ${Object.entries(validation.recognized).filter(([, v]) => v).map(([k, v]) => `${k} (${v})`).join(', ')}` });
      }
    } catch (err) {
      setMessage({ type: 'error', text: 'Erro ao ler o arquivo. Use CSV, Excel (.xlsx) ou PDF.' });
      setPreview([]);
      setPreviewValidation(null);
    }
  };

  const uploadPdf = async (pdfFile) => {
    
    const { data: signedData } = await apiCall('/api/upload-file', {
      fileName: pdfFile.name,
      fileType: pdfFile.type || 'application/pdf',
      conversationId: 'fee-tables'
    });

    const uploadResponse = await fetch(signedData.signedUrl, {
      method: 'PUT',
      body: pdfFile,
      headers: {
        'Content-Type': pdfFile.type || 'application/pdf'
      }
    });

    if (!uploadResponse.ok) {
      throw new Error(`Erro no upload: ${uploadResponse.statusText}`);
    }

    const { data: urlData } = supabase.storage
      .from('chat-files')
      .getPublicUrl(signedData.filePath);

    return urlData.publicUrl;
  };

  const handleUpload = async () => {
    if (!file) {
      setMessage({ type: 'error', text: 'Selecione um arquivo primeiro.' });
      return;
    }
    if (!name.trim()) {
      setMessage({ type: 'error', text: 'Informe um nome para a tabela.' });
      return;
    }

    setUploading(true);
    setMessage(null);

    

    try {
      // PDF nao suportado - usuario deve converter para Excel/CSV
      const tableData = await parseFile(file);
      const validation = validatePreview(tableData);
      if (!validation.valid) {
        throw new Error(`Colunas ausentes: ${validation.missing.join(', ')}`);
      }

      await apiJson('/api/fee-tables', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          table_type: selectedType,
          source_file_name: file.name,
          table_data: tableData
        })
      });

      setMessage({ type: 'success', text: 'Tabela da OAB enviada e processada com sucesso.' });
      setFile(null);
      setName('');
      setPreview([]);
      setIsPdf(false);
      fetchTables();
    } catch (err) {
      const raw = err.response?.data?.error || err.response?.data?.message || err.message || 'Erro ao processar tabela. Verifique o formato e as colunas.';
      setMessage({ type: 'error', text: String(raw) });
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (id) => {
    if (!confirm('Tem certeza que deseja remover esta tabela?')) return;
    try {
      
      await apiJson(`/api/fee-tables?id=${id}`, { method: 'DELETE' });
      fetchTables();
    } catch (err) {
      console.error('[FEE-TABLES] Erro ao remover:', err);
    }
  };

  const renderList = (type) => {
    const items = tables[type] || [];
    return (
      <div className="space-y-2 max-h-48 overflow-y-auto">
        {items.length === 0 ? (
          <p className="text-sm text-gray-500">Nenhuma tabela enviada.</p>
        ) : (
          items.map((item) => (
            <div key={item.id} className="p-2.5 bg-[#1B1D1E] border border-gray-800 rounded-lg text-sm flex justify-between items-center">
              <div>
                <p className="font-medium text-gray-200">{item.name}</p>
                <p className="text-xs text-gray-500">
                  {item.source_file_name} • {item.file_url ? 'PDF' : `${Array.isArray(item.table_data) ? item.table_data.length : 0} linhas`} • {new Date(item.created_at).toLocaleDateString('pt-BR')}
                </p>
                {item.file_url && (
                  <a href={item.file_url} target="_blank" rel="noopener noreferrer" className="text-nc-yellow text-xs hover:underline">
                    Ver PDF
                  </a>
                )}
              </div>
              <button
                onClick={() => handleDelete(item.id)}
                className="text-red-400 text-xs hover:underline font-semibold"
              >
                Remover
              </button>
            </div>
          ))
        )}
      </div>
    );
  };

  return (
    <div className="p-4 border border-gray-800 rounded-xl bg-[#1B1D1E] space-y-4">
      <h3 className="font-bold text-base sm:text-lg text-white flex items-center gap-2"><NavIcon name="upload" size={18} /> Tabelas de referência</h3>
      <p className="text-xs text-gray-400">
        Envie a tabela da OAB ou os valores cobrados pelo escritório. Os dados ficam salvos para consulta futura.
      </p>

      {message && (
        <div className={`p-3 rounded-lg text-sm ${message.type === 'error' ? 'bg-red-950/60 text-red-300 border border-red-800/60' : 'bg-emerald-950/60 text-emerald-300 border border-emerald-800/60'}`}>
          {message.text}
        </div>
      )}

      <div className="space-y-3">
        <h4 className="font-semibold text-sm text-white flex items-center gap-1.5"><NavIcon name="search" size={14} /> Itens da Tabela da OAB</h4>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            placeholder="Área jurídica"
            value={filters.legal_area}
            onChange={(e) => setFilters({ ...filters, legal_area: e.target.value })}
            className="bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none"
          />
          <input
            placeholder="Tipo de caso"
            value={filters.case_type}
            onChange={(e) => setFilters({ ...filters, case_type: e.target.value })}
            className="bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none"
          />
          <input
            placeholder="Serviço"
            value={filters.service}
            onChange={(e) => setFilters({ ...filters, service: e.target.value })}
            className="bg-[#181A1B] border border-gray-800 text-gray-100 placeholder-gray-500 rounded-lg p-2 text-sm focus:border-nc-yellow focus:outline-none"
          />
        </div>

        <div className="border border-gray-800 rounded-xl bg-[#181A1B] p-2 overflow-x-auto">
          {referenceLoading ? (
            <p className="text-sm text-gray-500 p-2">Carregando referências...</p>
          ) : referenceItems.length === 0 ? (
            <div className="p-4 bg-[#1B1D1E] border border-gray-800 rounded-lg text-center space-y-2">
              <p className="text-sm text-gray-400">Nenhuma tabela da OAB encontrada.</p>
              <button
                onClick={() => {
                  const uploadSection = document.getElementById('fee-table-upload');
                  uploadSection?.scrollIntoView({ behavior: 'smooth' });
                }}
                className="text-xs px-3 py-1.5 nc-btn-accent font-bold rounded-lg transition"
              >
                Enviar tabela da OAB
              </button>
            </div>
          ) : (
            <div>
              {(() => {
                const uniqueAreas = [...new Set(referenceItems.map((item) => item.legal_area).filter(Boolean))];
                const itemsForSelectedArea = referenceItems.filter((item) =>
                  selectedArea ? normalizeLegalArea(item.legal_area) === normalizeLegalArea(selectedArea) : true
                );
                return (
                  <>
                    <div className="flex gap-1.5 overflow-x-auto scrollbar-none pb-1 mb-3">
                      {uniqueAreas.map((area) => (
                        <button
                          key={area}
                          onClick={() => setSelectedArea(area)}
                          className={`flex-shrink-0 text-xs px-2.5 py-1 rounded border ${
                            selectedArea === area
                              ? 'bg-nc-yellow text-nc-black border-nc-yellow font-bold'
                              : 'bg-[#1E2022] text-gray-300 border-[#2A2D2F] hover:bg-[#2A2D2F]'
                          }`}
                        >
                          {area}
                        </button>
                      ))}
                      {selectedArea && (
                        <button
                          onClick={() => setSelectedArea('')}
                          className="flex-shrink-0 text-xs px-2.5 py-1 rounded border bg-[#1E2022] text-gray-300 border-[#2A2D2F] hover:bg-[#2A2D2F]"
                        >
                          Todas
                        </button>
                      )}
                    </div>
                    <table className="min-w-full text-sm">
                      <thead className="bg-[#1E2022] text-gray-200 border-b border-gray-700 whitespace-nowrap">
                        <tr>
                          <th className="p-2 text-left">Área</th>
                          <th className="p-2 text-left">Tipo</th>
                          <th className="p-2 text-left">Serviço</th>
                          <th className="p-2 text-left">Mínimo</th>
                          <th className="p-2 text-left">Sugerido OAB</th>
                          <th className="p-2 text-left">Regional (70-80%)</th>
                          <th className="p-2 text-left">Máximo</th>
                        </tr>
                      </thead>
                      <tbody>
                        {itemsForSelectedArea.map((item, idx) => (
                          <tr key={idx} className="border-t border-gray-800">
                            <td className="p-2 whitespace-nowrap">{item.legal_area}</td>
                            <td className="p-2 whitespace-nowrap">{item.case_type}</td>
                            <td className="p-2 whitespace-nowrap">{item.service}</td>
                            <td className="p-2 whitespace-nowrap">R$ {Number(item.min_amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</td>
                            <td className="p-2 whitespace-nowrap">R$ {Number(item.suggested_amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</td>
                            <td className="p-2 whitespace-nowrap font-semibold text-blue-400">R$ {Number(item.regional_suggestion || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</td>
                            <td className="p-2 whitespace-nowrap">R$ {Number(item.max_amount || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="text-xs text-gray-500 mt-2">
                      Exibindo {itemsForSelectedArea.length} de {referenceItems.length} itens
                    </p>
                  </>
                );
              })()}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div id="fee-table-upload" className="border border-gray-800 rounded-xl p-3.5 bg-[#181A1B] space-y-3">
          <h4 className="font-semibold text-sm text-white flex items-center gap-1.5"><NavIcon name="upload" size={14} /> Enviar nova tabela</h4>

          <div>
            <label className="block text-sm font-medium text-gray-300">Tipo</label>
            <select
              value={selectedType}
              onChange={(e) => setSelectedType(e.target.value)}
              className="w-full mt-1 bg-[#1E2022] border border-[#2A2D2F] rounded-lg p-2 text-sm text-gray-100 focus:outline-none focus:border-nc-yellow"
            >
              {TABLE_TYPES.map((t) => (
                <option key={t.key} value={t.key}>{t.label}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300">Nome da tabela</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex: Tabela OAB 2025"
              className="w-full mt-1 bg-[#1E2022] border border-[#2A2D2F] rounded-lg p-2 text-sm text-gray-100 focus:outline-none focus:border-nc-yellow"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-300">Arquivo (CSV, Excel ou PDF)</label>
            <input
              type="file"
              accept=".csv, application/vnd.openxmlformats-officedocument.spreadsheetml.sheet, application/vnd.ms-excel, .pdf, application/pdf"
              onChange={handleFileChange}
              className="w-full mt-1 text-sm text-gray-300 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-[#1E2022] file:text-gray-200 hover:file:bg-[#2A2D2F]"
            />
          </div>

          {preview.length > 0 && previewValidation && (
            <div className="border border-gray-800 rounded-lg bg-[#1B1D1E] p-2 text-xs space-y-2">
              <div className="flex gap-2 flex-wrap">
                <span className="font-semibold text-white">Linhas: {previewValidation.rowCount}</span>
                <span className={`px-2 py-0.5 rounded text-xs nc-badge ${previewValidation.valid ? 'nc-badge-emerald' : 'nc-badge-red'}`}>
                  {previewValidation.valid ? 'Colunas válidas' : 'Colunas inválidas'}
                </span>
              </div>
              <p className="text-gray-300">
                <span className="font-semibold text-white">Reconhecidas:</span>{' '}
                {Object.entries(previewValidation.recognized).filter(([, v]) => v).map(([k, v]) => `${k} (${v})`).join(', ') || 'nenhuma'}
              </p>
              {previewValidation.missing.length > 0 && (
                <p className="text-red-400">
                  <span className="font-semibold">Ausentes:</span>{' '}
                  {previewValidation.missing.join(', ')}
                </p>
              )}
              <div className="overflow-x-auto">
                <table className="min-w-full">
                  <thead>
                    <tr className="bg-[#1E2022] text-gray-200">
                      {(Array.isArray(preview[0]) ? preview[0] : Object.keys(preview[0])).map((k, idx) => (
                        <th key={idx} className="p-1 border border-gray-800 text-left">{String(k)}</th>
                      ))}
                    </tr>
                  </thead>
                <tbody>
                  {preview.map((row, i) => (
                    <tr key={i}>
                      {(Array.isArray(row) ? row : Object.values(row)).map((v, j) => (
                        <td key={j} className="p-1 border border-gray-800">{String(v)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

          <button
            onClick={handleUpload}
            disabled={uploading}
            className="px-4 py-2 nc-btn-accent font-bold rounded-lg disabled:opacity-50 text-sm transition"
          >
            {uploading ? 'Salvando...' : 'Salvar tabela'}
          </button>
        </div>

        <div className="border border-gray-800 rounded-xl p-3.5 bg-[#181A1B] space-y-3">
          <h4 className="font-semibold text-sm text-white flex items-center gap-1.5"><NavIcon name="folder" size={14} /> Tabelas salvas</h4>
          {TABLE_TYPES.map((t) => (
            <div key={t.key}>
              <h5 className="font-medium text-sm mb-1 text-gray-300">{t.label}</h5>
              {renderList(t.key)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}



