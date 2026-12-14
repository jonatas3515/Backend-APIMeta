const fs = require('fs');

function readSource(path) {
  return fs.readFileSync(path, 'utf8');
}

describe('Internal visual polish', () => {
  test('campos da area logada usam superficie e foco neutros', () => {
    const globals = readSource('styles/globals.css');
    const indexPage = readSource('pages/index.js');
    const adminPanel = readSource('components/AdminMasterPanel.js');
    const changePassword = readSource('pages/change-password.js');

    expect(indexPage).toContain('nc-internal flex flex-col md:flex-row');
    expect(indexPage).toContain('<BetaFeedbackBanner office={profile?.office} isMaster={isMaster?.()} role={profile?.role} />');
    expect(adminPanel).toContain('nc-internal min-h-screen');
    expect(changePassword).toContain('nc-internal min-h-screen');
    expect(globals).toContain('.nc-internal input:not([type="checkbox"])');
    expect(globals).toContain('background-color: #171717;');
    expect(globals).toContain('border-color: rgba(255, 255, 255, 0.10);');
    expect(globals).toContain('border-color: #737373;');
    expect(globals).toContain('.nc-internal select option');
  });

  test('botoes internos principais usam porte compacto', () => {
    expect(readSource('components/ExportButtons.js')).toContain('px-2.5 py-1.5 nc-btn-danger');
    expect(readSource('components/ExportButtons.js')).toContain('px-2.5 py-1.5 nc-btn-excel');
    expect(readSource('components/CasesPanel.js')).toContain('name="plus" size={12} /> Novo Caso');
    expect(readSource('components/ClientsList.js')).toContain('px-2.5 py-1.5 rounded-md nc-btn-accent');
    expect(readSource('components/TarefasPanel.js')).toContain('nc-btn-accent px-2.5 py-1.5 rounded-md');
    expect(readSource('components/UserManagement.js')).toContain('px-2.5 py-1.5 nc-btn-accent');
    expect(readSource('components/DocumentTemplatesManager.js')).toContain('px-2.5 py-1.5 bg-[#1E2022]');
    expect(readSource('pages/index.js')).toContain('px-2.5 py-1.5 rounded-md text-xs');
  });
});
