const RECAPTCHA_SITE_KEY = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY || '';
let recaptchaLoader = null;

export function loadRecaptcha() {
  if (!RECAPTCHA_SITE_KEY || typeof window === 'undefined') return Promise.resolve(null);
  if (!recaptchaLoader) {
    recaptchaLoader = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = `https://www.google.com/recaptcha/api.js?render=${RECAPTCHA_SITE_KEY}`;
      script.async = true;
      script.onload = () => resolve(window.grecaptcha || null);
      script.onerror = () => resolve(null);
      document.head.appendChild(script);
    });
  }
  return recaptchaLoader;
}

export async function getRecaptchaToken(action) {
  try {
    const grecaptcha = await loadRecaptcha();
    if (!grecaptcha) return null;
    // execute() antes de ready() falha na 1a visita (cliente ainda inicializando)
    return await new Promise((resolve) => {
      grecaptcha.ready(() => {
        grecaptcha.execute(RECAPTCHA_SITE_KEY, { action }).then(resolve).catch(() => resolve(null));
      });
    });
  } catch {
    return null;
  }
}

export const RECAPTCHA_ENABLED = Boolean(RECAPTCHA_SITE_KEY);
