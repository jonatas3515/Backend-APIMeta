import fs from 'fs';
import path from 'path';

const src = fs.readFileSync(path.join(__dirname, '../components/TarefasPanel.js'), 'utf8');

describe('TarefasPanel — padronização visual e isolamento', () => {
  test('filtra explicitamente por office_id nas queries', () => {
    // tarefas: query client-side com filtro explícito de escritório
    const officeFilters = src.match(/\.eq\('office_id'/g) || [];
    expect(officeFilters.length).toBeGreaterThanOrEqual(1);
    // casos: isolamento de escritório feito server-side em /api/cases
    expect(src).toContain("apiJson('/api/cases')");
  });

  test('usa badges nc-badge-* no lugar de badges escuras legadas', () => {
    expect(src).toContain('nc-badge nc-badge-');
    expect(src).not.toMatch(/-950\/40/);
    // Todas as classes de badge mapeadas são nc-badge-*
    const badgeMaps = src.match(/(?:PRIORITY_BADGE|STATUS_BADGE)\s*=\s*\{[^}]+\}/gs) || [];
    expect(badgeMaps.length).toBe(2);
    badgeMaps.forEach((map) => {
      expect(map).not.toMatch(/bg-[a-z]+-[0-9]{2,3}/);
      expect(map).toContain('nc-badge');
    });
  });

  test('usa NavIcon (sem emojis 3D de lista)', () => {
    expect(src).toContain("from './NavIcons'");
    expect(src).not.toMatch(/[📋🗂️✅❌⏳🔴🟡🔵⚠️]/u);
    expect(src).not.toMatch(/>\s*✓\s*</);
  });

  test('botão Nova Tarefa usa padrão suave e exclusão usa nc-btn-danger', () => {
    expect(src).toContain('nc-btn-accent');
    expect(src).toContain('nc-btn-danger');
  });
});
