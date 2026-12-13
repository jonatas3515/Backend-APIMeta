import fs from 'fs';
import path from 'path';

const src = fs.readFileSync(path.join(__dirname, '../components/TarefasPanel.js'), 'utf8');

describe('TarefasPanel — abas Em aberto/Concluídas + paginação de 25', () => {
  test('possui as duas abas com contadores e aba ativa no padrão do tema', () => {
    expect(src).toContain('data-testid="tasks-tab-open"');
    expect(src).toContain('data-testid="tasks-tab-done"');
    expect(src).toContain('Em aberto ({pendentes.length})');
    expect(src).toContain('Concluídas ({fechadas.length})');
    // Aba ativa usa nc-btn-accent (soft no Claro / accent sólido no Escuro)
    expect(src).toMatch(/view === 'aberto' \? 'nc-btn-accent font-bold' : 'nc-btn font-semibold'/);
    expect(src).toMatch(/view === 'concluidas' \? 'nc-btn-accent font-bold' : 'nc-btn font-semibold'/);
  });

  test('aba Concluídas inclui tarefas concluida + cancelada; Em aberto exclui ambas', () => {
    expect(src).toMatch(/statusOf\(t\) === 'concluida' \|\| statusOf\(t\) === 'cancelada'/);
    expect(src).toMatch(/statusOf\(t\) !== 'concluida' && statusOf\(t\) !== 'cancelada'/);
  });

  test('paginação de 25 itens por página com Anterior/Próxima e páginas numeradas', () => {
    expect(src).toContain('PAGE_SIZE = 25');
    expect(src).toContain('data-testid="tasks-pagination"');
    expect(src).toContain('data-testid="tasks-page-prev"');
    expect(src).toContain('data-testid="tasks-page-next"');
    expect(src).toContain('data-testid={`tasks-page-${p}`}');
    expect(src).toContain('Anterior');
    expect(src).toContain('Próxima');
    // slice paginado
    expect(src).toMatch(/slice\(\(safePage - 1\) \* PAGE_SIZE, safePage \* PAGE_SIZE\)/);
  });

  test('volta para a página 1 ao trocar de aba ou alterar filtros/busca', () => {
    expect(src).toMatch(
      /useEffect\(\(\) => \{\s*setPage\(1\);?\s*\},\s*\[view, filterStatus, filterPriority, filterClient, search\]\)/
    );
  });

  test('página ativa destacada no padrão do tema e controles desabilitados nas bordas', () => {
    expect(src).toMatch(/p === safePage \? 'nc-btn-accent font-bold' : 'nc-btn font-semibold'/);
    expect(src).toMatch(/disabled=\{safePage <= 1\}/);
    expect(src).toMatch(/disabled=\{safePage >= totalPages\}/);
  });
});
