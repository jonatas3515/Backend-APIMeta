// Setup global mocks and test environment
require('@testing-library/jest-dom');

// Tolerância maior para asserts assíncronos: o default do waitFor/findBy (1s)
// estoura quando a suíte roda em paralelo com coverage em máquinas lentas.
try {
  require('@testing-library/react').configure({ asyncUtilTimeout: 5000 });
} catch (_) {}

// Mock environment variables
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'MOCK-SERVICE-KEY-FOR-TESTING';
process.env.GOOGLE_AI_API_KEY = 'MOCK-GOOGLE-AI-KEY-FOR-TESTING';
process.env.WHATSAPP_TOKEN = 'MOCK-WHATSAPP-TOKEN-FOR-TESTING';
process.env.WHATSAPP_PHONE_NUMBER_ID = 'MOCK-PHONE-ID-FOR-TESTING';
process.env.WEBHOOK_VERIFY_TOKEN = 'MOCK-VERIFY-TOKEN-FOR-TESTING';
process.env.DATAJUD_API_KEY = 'MOCK-DATAJUD-KEY-FOR-TESTING';
process.env.NODE_ENV = 'test';

// reCAPTCHA desativado por padrão nos testes; suítes específicas redefinem o secret
delete process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;
delete process.env.RECAPTCHA_SECRET_KEY;

// Suppress console logs during tests (except errors)
global.console = {
  ...console,
  log: jest.fn(),
  debug: jest.fn(),
  info: jest.fn(),
  warn: jest.fn(),
  error: console.error, // Keep errors visible
};

// Mock fetch globally
global.fetch = jest.fn();

// Mock internal auth headers helper
jest.mock('./lib/api', () => ({
  getAuthHeaders: jest.fn(() => Promise.resolve({
    Authorization: 'Bearer test-token'
  })),
  handleDeadSession: jest.fn(() => Promise.resolve())
}));

// Mock Supabase
jest.mock('@supabase/supabase-js', () => ({
  createClient: jest.fn(() => ({
    from: jest.fn(() => ({
      select: jest.fn().mockReturnThis(),
      insert: jest.fn().mockReturnThis(),
      update: jest.fn().mockReturnThis(),
      delete: jest.fn().mockReturnThis(),
      upsert: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      neq: jest.fn().mockReturnThis(),
      in: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockReturnThis(),
      single: jest.fn(() => Promise.resolve({ data: null, error: null })),
      maybeSingle: jest.fn(() => Promise.resolve({ data: null, error: null })),
    })),
    auth: {
      getUser: jest.fn(() => Promise.resolve({ 
        data: { user: { id: 'mock-user-id' } }, 
        error: null 
      })),
      signInWithPassword: jest.fn(() => Promise.resolve({
        data: { user: { id: 'mock-user-id' }, session: { access_token: 'mock-token' } },
        error: null
      })),
      mfa: {
        listFactors: jest.fn(() => Promise.resolve({ data: { totp: [] }, error: null })),
        getAuthenticatorAssuranceLevel: jest.fn(() => Promise.resolve({
          data: { currentLevel: 'aal1', nextLevel: 'aal1', currentAuthenticationMethods: [] },
          error: null
        })),
        enroll: jest.fn(() => Promise.resolve({
          data: { id: 'mock-factor-id', totp: { qr_code: '<svg/>', secret: 'MOCKSECRET' } },
          error: null
        })),
        challenge: jest.fn(() => Promise.resolve({ data: { id: 'mock-challenge-id' }, error: null })),
        verify: jest.fn(() => Promise.resolve({ data: {}, error: null })),
        unenroll: jest.fn(() => Promise.resolve({ data: {}, error: null })),
      },
    },
    rpc: jest.fn(() => Promise.resolve({ data: [], error: null })),
  })),
}));

// Mock Next.js router
jest.mock('next/router', () => ({
  useRouter: jest.fn(() => ({
    push: jest.fn(),
    replace: jest.fn(),
    pathname: '/',
    query: {},
    asPath: '/',
  })),
}));

// Mock window.matchMedia (only when window is defined)
if (typeof window !== 'undefined') {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: jest.fn().mockImplementation(query => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: jest.fn(),
      removeListener: jest.fn(),
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }))
  });
}

// Mock ResizeObserver
global.ResizeObserver = jest.fn().mockImplementation(() => ({
  observe: jest.fn(),
  unobserve: jest.fn(),
  disconnect: jest.fn(),
}));

// Mock IntersectionObserver
global.IntersectionObserver = jest.fn().mockImplementation(() => ({
  observe: jest.fn(),
  unobserve: jest.fn(),
  disconnect: jest.fn(),
}));

// Reset mocks before each test
beforeEach(() => {
  jest.clearAllMocks();
  global.fetch.mockClear();
});
