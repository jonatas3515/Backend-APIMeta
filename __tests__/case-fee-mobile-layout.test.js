import fs from 'fs';

test('cards financeiros e ações de recebimento usam layout mobile-first sem largura fixa horizontal', () => {
  const source = fs.readFileSync('components/RelatoriosPanel.js', 'utf8');
  expect(source).toContain('flex flex-col lg:flex-row');
  expect(source).toContain('overflow-hidden');
  expect(source).toContain('grid grid-cols-1 md:grid-cols-2');
  expect(source).toContain('grid grid-cols-1 sm:grid-cols-3');
  expect(source).toContain('min-w-0 flex-1');
  expect(source).toContain('flex flex-col sm:flex-row lg:flex-col');
});

test('formulário de caso mantém configuração financeira em grade responsiva e sucumbência legível em mobile', () => {
  const source = fs.readFileSync('components/CasesPanel.js', 'utf8');
  expect(source).toContain('grid grid-cols-1 md:grid-cols-3');
  expect(source).toContain('grid grid-cols-1 md:grid-cols-2');
  expect(source).toContain('grid grid-cols-1 sm:grid-cols-3');
  expect(source).toContain('Honorários de sucumbência');
});

test('modal do extrator permanece com largura fluida e rolagem interna responsiva', () => {
  const source = fs.readFileSync('components/CaseDecisionExtractorModal.js', 'utf8');
  expect(source).toMatch(/w-full/);
  expect(source).toMatch(/max-w-/);
  expect(source).toMatch(/overflow-y-auto/);
});
