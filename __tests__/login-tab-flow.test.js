const fs = require('fs');
const path = require('path');
const { resolveLegacyQuery } = require('../lib/router');

const indexSrc = fs.readFileSync(path.join(__dirname, '..', 'pages', 'index.js'), 'utf8');
const authSrc = fs.readFileSync(path.join(__dirname, '..', 'lib', 'useAuth.js'), 'utf8');

describe('Destino pós-login — contratos (inspeção de fonte)', () => {
  test('handleLogin força aba chat + sub-aba conversas e limpa ?tab= da URL/router', () => {
    const loginBlock = indexSrc.slice(indexSrc.indexOf('const handleLogin'), indexSrc.indexOf('const handleLogout'));
    expect(loginBlock).toMatch(/setActiveTab\('chat'\)/);
    expect(loginBlock).toMatch(/setChatView\('conversas'\)/);
    expect(loginBlock).toMatch(/router\.replace\('\/', undefined, \{ shallow: true \}\)/);
  });

  test('handleLogout reseta para chat e delega limpeza ao signOut central', () => {
    const logoutBlock = indexSrc.slice(indexSrc.indexOf('const handleLogout'), indexSrc.indexOf('const handleDeleteConversation'));
    expect(logoutBlock).toMatch(/setActiveTab\('chat'\)/);
    expect(logoutBlock).toMatch(/setChatView\('conversas'\)/);
    expect(logoutBlock).toMatch(/await signOut\(\)/);
  });

  test('signOut limpa a aba persistida (jusjnc_active_tab) e remove ?tab= da URL', () => {
    expect(authSrc).toMatch(/localStorage\.removeItem\('jusjnc_active_tab'\)/);
    expect(authSrc).toMatch(/history\.replaceState\(null, '', window\.location\.pathname\)/);
  });

  test('Sidebar liga o botão Sair ao signOut do useAuth (caminho real do logout)', () => {
    const sidebar = fs.readFileSync(path.join(__dirname, '..', 'components', 'Sidebar.js'), 'utf8');
    expect(sidebar).toMatch(/signOut/);
    expect(sidebar).toMatch(/onClick=\{handleSignOut\}/);
  });

  test('troca de aba persiste na URL (pushState) — base da preservação no F5', () => {
    expect(indexSrc).toMatch(/history\.pushState\(null, '', newUrl\)/);
    expect(indexSrc).toMatch(/buildInternalUrl\(\{ tab: newTab \}\)/);
  });
});

describe('Resolução da aba inicial — cenários', () => {
  test('novo login em raiz (query vazia) resolve para nenhuma aba → fallback chat', () => {
    const resolved = resolveLegacyQuery({});
    expect(resolved.tab).toBeUndefined();
    // pages/index.js aplica tab='chat' quando resolved.tab é undefined
    const fallback = indexSrc.match(/if \(!tab\) \{\s*tab = '(\w+)';/);
    expect(fallback[1]).toBe('chat');
  });

  test('reload autenticado com ?tab=tasks preserva a aba (router.query.tab respeitado)', () => {
    const resolved = resolveLegacyQuery({ tab: 'tasks' });
    expect(resolved.tab).toBe('tasks');
  });

  test('reload autenticado com ?tab=users preserva Configurações', () => {
    const resolved = resolveLegacyQuery({ tab: 'users' });
    expect(resolved.tab).toBe('users');
  });
});
