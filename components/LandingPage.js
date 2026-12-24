import { useState, useEffect } from 'react';
import Image from 'next/image';
import { safeError } from '../lib/safeLogger';
import { DEFAULT_LANDING_CONTENT, RECURSOS_PADRAO, PLANOS_PADRAO } from '../lib/legalContent';
import { formatFeatureLabel } from '../lib/featureLabels';

const RECAPTCHA_SITE_KEY = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY || '';
let recaptchaLoader = null;

function loadRecaptcha() {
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

async function getRecaptchaToken(action) {
  try {
    const grecaptcha = await loadRecaptcha();
    if (!grecaptcha) return null;
    return await grecaptcha.execute(RECAPTCHA_SITE_KEY, { action });
  } catch {
    return null;
  }
}

const CheckIcon = () => (
  <svg className="w-5 h-5 text-red-500 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
  </svg>
);

const FeatureIcon = ({ index }) => {
  const icons = [
    // 0: Calendar
    <path key="0" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />,
    // 1: Users
    <path key="1" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />,
    // 2: Cases / File
    <path key="2" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />,
    // 3: Tasks / Check
    <path key="3" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />,
    // 4: Finance / Dollar
    <path key="4" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />,
    // 5: Reports / Charts
    <path key="5" strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
  ];

  return (
    <svg className="w-6 h-6 text-neutral-300 transition-colors group-hover:text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
      {icons[index % icons.length]}
    </svg>
  );
};

export default function LandingPage({ onOpenLogin }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [isAnual, setIsAnual] = useState(true);
  const [planosLoading, setPlanosLoading] = useState(true);
  const [signupOpen, setSignupOpen] = useState(false);
  const [form, setForm] = useState({
    office_name: '',
    cnpj: '',
    admin_name: '',
    email: '',
    phone: '',
    password: '',
    plan: 'basico',
    // Endereço do escritório (obrigatório)
    address_zip: '',
    address_street: '',
    address_number: '',
    address_complement: '',
    address_neighborhood: '',
    address_city: '',
    address_state: '',
    // Dados de faturamento / pagamento (se pago)
    billing_cpf_cnpj: '',
    card_number: '',
    card_name: '',
    card_exp: '',
    card_cvc: ''
  });
  const [modalBillingCycle, setModalBillingCycle] = useState('monthly');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [landingContent, setLandingContent] = useState(DEFAULT_LANDING_CONTENT);
  const [legalModal, setLegalModal] = useState(null);

  const formatCep = (value) => {
    const clean = String(value || '').replace(/\D/g, '').slice(0, 8);
    return clean.length > 5 ? `${clean.slice(0, 5)}-${clean.slice(5)}` : clean;
  };

  const formatCnpj = (value) => {
    const c = String(value || '').replace(/\D/g, '').slice(0, 14);
    if (c.length <= 2) return c;
    if (c.length <= 5) return `${c.slice(0, 2)}.${c.slice(2)}`;
    if (c.length <= 8) return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5)}`;
    if (c.length <= 12) return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8)}`;
    return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`;
  };

  const formatPhoneBr = (value) => {
    const c = String(value || '').replace(/\D/g, '').slice(0, 11);
    if (c.length <= 2) return c.length ? `(${c}` : c;
    if (c.length <= 6) return `(${c.slice(0, 2)}) ${c.slice(2)}`;
    if (c.length <= 10) return `(${c.slice(0, 2)}) ${c.slice(2, 6)}-${c.slice(6)}`;
    return `(${c.slice(0, 2)}) ${c.slice(2, 7)}-${c.slice(7)}`;
  };

  const formatCpfCnpj = (value) => {
    const c = String(value || '').replace(/\D/g, '').slice(0, 14);
    if (c.length <= 11) {
      if (c.length <= 3) return c;
      if (c.length <= 6) return `${c.slice(0, 3)}.${c.slice(3)}`;
      if (c.length <= 9) return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6)}`;
      return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`;
    }
    return formatCnpj(c);
  };

  const handleCepLookup = async (cepValue) => {
    const clean = String(cepValue || '').replace(/\D/g, '');
    if (clean.length === 8) {
      try {
        const res = await fetch(`https://viacep.com.br/ws/${clean}/json/`);
        const data = await res.json();
        if (data && !data.erro) {
          setForm((prev) => ({
            ...prev,
            address_street: data.logradouro || prev.address_street,
            address_neighborhood: data.bairro || prev.address_neighborhood,
            address_city: data.localidade || prev.address_city,
            address_state: data.uf || prev.address_state
          }));
        }
      } catch {}
    }
  };

  const formatCardNumber = (value) => {
    const v = String(value || '').replace(/\D/g, '').slice(0, 16);
    const parts = [];
    for (let i = 0; i < v.length; i += 4) {
      parts.push(v.substring(i, i + 4));
    }
    return parts.join(' ');
  };

  const formatCardExp = (value) => {
    const clean = String(value || '').replace(/\D/g, '').slice(0, 4);
    if (clean.length >= 3) {
      return `${clean.slice(0, 2)}/${clean.slice(2, 4)}`;
    }
    return clean;
  };

  useEffect(() => {
    fetch('/api/admin/landing-content')
      .then((res) => res.json())
      .then((res) => {
        if (res?.content) setLandingContent((prev) => ({ ...prev, ...res.content }));
      })
      .catch((err) => safeError('landing_fetch_error', err, { component: 'LandingPage' }))
      .finally(() => setPlanosLoading(false));
  }, []);

  useEffect(() => {
    if (signupOpen) loadRecaptcha();
  }, [signupOpen]);

  const onNavigate = (page, planKey = null) => {
    if (page === 'login') {
      if (onOpenLogin) {
        onOpenLogin();
      } else {
        window.location.href = '/?login=1';
      }
    } else {
      if (planKey) {
        setForm((prev) => ({ ...prev, plan: planKey }));
      }
      setModalBillingCycle(isAnual ? 'yearly' : 'monthly');
      setFeedback(null);
      setSignupOpen(true);
    }
  };

  const formatarPreco = (valor) => {
    const num = Number(valor) || 0;
    return num.toLocaleString('pt-BR', {
      minimumFractionDigits: Number.isInteger(num) ? 0 : 2,
      maximumFractionDigits: 2
    });
  };

  const handleSignup = async (e) => {
    e.preventDefault();
    if (submitting) return;

    if (!form.office_name.trim()) {
      setFeedback({ type: 'error', text: 'Informe o nome do escritório.' });
      return;
    }
    if (!form.admin_name.trim()) {
      setFeedback({ type: 'error', text: 'Informe seu nome completo.' });
      return;
    }
    if (!form.email.trim()) {
      setFeedback({ type: 'error', text: 'Informe seu e-mail profissional.' });
      return;
    }
    if (!form.phone.trim()) {
      setFeedback({ type: 'error', text: 'Informe o telefone / WhatsApp do escritório.' });
      return;
    }
    if (!form.password || form.password.length < 8) {
      setFeedback({ type: 'error', text: 'A senha deve conter ao menos 8 caracteres.' });
      return;
    }
    if (
      !form.address_zip.trim() ||
      !form.address_street.trim() ||
      !form.address_number.trim() ||
      !form.address_neighborhood.trim() ||
      !form.address_city.trim() ||
      !form.address_state.trim()
    ) {
      setFeedback({
        type: 'error',
        text: 'Preencha o endereço completo do escritório (CEP, Rua, Número, Bairro, Cidade e UF).'
      });
      return;
    }
    if (!selectedPlanIsFree) {
      if (!form.billing_cpf_cnpj.trim()) {
        setFeedback({ type: 'error', text: 'Informe o CPF ou CNPJ para faturamento do plano contratado.' });
        return;
      }
      const cleanCard = form.card_number.replace(/\D/g, '');
      if (cleanCard.length < 13 || cleanCard.length > 19) {
        setFeedback({ type: 'error', text: 'Informe um número de cartão de crédito válido.' });
        return;
      }
      if (!form.card_name.trim()) {
        setFeedback({ type: 'error', text: 'Informe o nome impresso no cartão.' });
        return;
      }
      if (!form.card_exp.trim() || form.card_exp.length < 5) {
        setFeedback({ type: 'error', text: 'Informe a validade do cartão (MM/AA).' });
        return;
      }
      if (!form.card_cvc.trim() || form.card_cvc.length < 3) {
        setFeedback({ type: 'error', text: 'Informe o código de segurança do cartão (CVC).' });
        return;
      }
    }

    setSubmitting(true);
    setFeedback(null);
    try {
      const recaptchaToken = await getRecaptchaToken('register_office');
      if (RECAPTCHA_SITE_KEY && !recaptchaToken) {
        setFeedback({
          type: 'error',
          text: 'Não foi possível validar a verificação de segurança. Recarregue a página e tente novamente.'
        });
        return;
      }
      const response = await fetch('/api/auth/register-office', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...form, billing_cycle: modalBillingCycle, recaptcha_token: recaptchaToken })
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || 'Erro ao criar conta');
      setFeedback({
        type: 'success',
        text:
          selectedPlanIsFree
            ? 'Escritório criado com sucesso! Seu acesso gratuito do Beta Aberto já está liberado. Você já pode entrar no sistema.'
            : `Escritório criado com sucesso e assinatura ativada! Você já pode entrar no sistema.`
      });
    } catch (err) {
      safeError('landing_signup_error', err, { component: 'LandingPage' });
      setFeedback({ type: 'error', text: err.message || 'Erro ao criar conta' });
    } finally {
      setSubmitting(false);
    }
  };

  const recursosList = Array.isArray(landingContent.recursos) && landingContent.recursos.length > 0
    ? landingContent.recursos
    : RECURSOS_PADRAO;

  const planosCatalog = Array.isArray(landingContent.planos) ? landingContent.planos : PLANOS_PADRAO;
  const activeCatalog = planosCatalog.filter((plano) => plano.tipo !== 'trial');
  const planosList = activeCatalog.length > 0 ? activeCatalog : PLANOS_PADRAO;
  const pricingPlanos = planosList;
  const pricingGridClass = pricingPlanos.length >= 4
    ? 'md:grid-cols-2 xl:grid-cols-4 max-w-7xl'
    : pricingPlanos.length === 3
    ? 'md:grid-cols-3 max-w-6xl'
    : pricingPlanos.length === 2
    ? 'sm:grid-cols-2 max-w-4xl'
    : 'max-w-xl';
  const modalPlanOptions = planosList.map((plano) => {
    const preco = modalBillingCycle === 'yearly' ? (plano.precoAnual ?? 0) : (plano.precoMensal ?? 0);
    const precoReferencia = modalBillingCycle === 'yearly'
      ? plano.precoReferenciaAnual
      : plano.precoReferenciaMensal;
    return {
      key: plano.tipo || 'basico',
      name: plano.nome || 'Plano',
      price: `R$ ${formatarPreco(preco)}`,
      priceValue: Number(preco) || 0,
      referencePrice: Number(precoReferencia) > 0 ? `de R$ ${formatarPreco(precoReferencia)}` : null,
      period: modalBillingCycle === 'yearly' ? '/ano' : '/mês',
      badge: plano.seloPromocional || plano.tagDestaque || (modalBillingCycle === 'yearly' ? 'Anual' : 'Mensal'),
      sub: modalBillingCycle === 'yearly' && Number(plano.precoAnual) > 0
        ? `equiv. R$ ${formatarPreco(Number(plano.precoAnual) / 12)}/mês`
        : plano.seloPromocional || plano.subtituloLanding || null
    };
  });
  const modalPlanGridClass = modalPlanOptions.length >= 4
    ? 'sm:grid-cols-4'
    : modalPlanOptions.length === 3
    ? 'sm:grid-cols-3'
    : modalPlanOptions.length === 2
    ? 'sm:grid-cols-2'
    : '';
  const selectedPlanOption = modalPlanOptions.find((plano) => plano.key === form.plan) || modalPlanOptions[0];
  const selectedPlanIsFree = !selectedPlanOption || selectedPlanOption.priceValue <= 0;
  const selectedPlanPriceLabel = selectedPlanOption ? `${selectedPlanOption.price}${selectedPlanOption.period}` : '';


  return (
    <div className="min-h-screen overflow-x-hidden bg-black text-white selection:bg-red-600 selection:text-white">
      {/* Header */}
      <header className="fixed top-0 left-0 right-0 z-50 bg-black/90 backdrop-blur-md border-b border-neutral-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            {/* Logo */}
            <div className="flex items-center gap-3">
              <Image src="/JusJNC_White.png" alt="Jus JNC" width={67} height={56} className="h-14 w-auto" priority />
            </div>

            {/* Desktop Menu */}
            <nav className="hidden md:flex items-center gap-8">
              <a href="#features" className="text-neutral-300 hover:text-white transition-colors">
                Recursos
              </a>
              <a href="#pricing" className="text-neutral-300 hover:text-white transition-colors">
                Planos
              </a>
              <a href="#contact" className="text-neutral-300 hover:text-white transition-colors">
                Contato
              </a>
            </nav>

            {/* CTA Buttons */}
            <div className="hidden md:flex items-center gap-4">
              <button
                onClick={() => onNavigate('login')}
                className="px-4 py-2 text-neutral-300 hover:text-white transition-colors font-medium"
              >
                Entrar
              </button>
              <button
                onClick={() => onNavigate('signup')}
                className="px-6 py-2.5 bg-red-600 hover:bg-red-700 rounded-xl font-medium transition-all hover:shadow-lg hover:shadow-red-500/25 text-white"
              >
                Cadastrar
              </button>
            </div>

            {/* Mobile Menu Button */}
            <button
              onClick={() => setMenuOpen(!menuOpen)}
              className="md:hidden p-2 text-neutral-300 hover:text-white"
            >
              <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                {menuOpen ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>
          </div>

          {/* Mobile Menu */}
          {menuOpen && (
            <div className="md:hidden py-4 border-t border-neutral-800">
              <nav className="flex flex-col gap-4">
                <a href="#features" className="text-neutral-300 hover:text-white transition-colors">
                  Recursos
                </a>
                <a href="#pricing" className="text-neutral-300 hover:text-white transition-colors">
                  Planos
                </a>
                <a href="#contact" className="text-neutral-300 hover:text-white transition-colors">
                  Contato
                </a>
                <div className="flex flex-col gap-2 pt-4 border-t border-neutral-800">
                  <button
                    onClick={() => onNavigate('login')}
                    className="px-4 py-2 text-neutral-300 hover:text-white transition-colors font-medium text-left"
                  >
                    Entrar
                  </button>
                  <button
                    onClick={() => onNavigate('signup')}
                    className="px-6 py-2.5 bg-red-600 hover:bg-red-700 rounded-xl font-medium text-center text-white"
                  >
                    Cadastrar
                  </button>
                </div>
              </nav>
            </div>
          )}
        </div>
      </header>

      {/* Hero Section */}
      <section className="overflow-x-hidden pt-32 pb-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto text-center">
          <div className="inline-flex max-w-full flex-wrap items-center justify-center gap-2 px-4 py-2 bg-red-500/10 border border-red-500/20 rounded-full text-center text-red-400 text-sm mb-8">
            <span className="animate-pulse w-2 h-2 bg-red-400 rounded-full"></span>
            {landingContent.hero_badge || 'Novo JusJNC 3.0 • IA Jurídica & Automação'}
          </div>

          <h1 className="text-3xl sm:text-5xl lg:text-6xl font-bold leading-tight mb-6">
            {landingContent.hero_title_prefix || 'Gerencie seu escritório com'}{' '}
            <span className="text-red-400 font-extrabold">
              {landingContent.hero_title_highlight || 'eficiência e organização'}
            </span>
          </h1>

          <p className="text-base sm:text-xl text-neutral-400 max-w-3xl mx-auto mb-10">
            {landingContent.hero_subtitle || 'A plataforma completa para advogados modernos: triagem inteligente via WhatsApp, gestão de prazos processuais e controle financeiro de honorários em um só lugar.'}
          </p>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <button
              onClick={() => onNavigate('signup')}
              className="w-full sm:w-auto px-8 py-4 bg-red-600 hover:bg-red-700 rounded-xl font-semibold text-lg transition-all hover:shadow-xl hover:shadow-red-500/25 hover:scale-105 text-white"
            >
              {landingContent.cta_primary || 'Começar Gratuitamente'}
            </button>
            <button
              onClick={() => onNavigate('login')}
              className="w-full sm:w-auto px-8 py-4 bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 rounded-xl font-semibold text-lg transition-all"
            >
              {landingContent.cta_secondary || 'Já tenho conta'}
            </button>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section id="features" className="py-20 px-4 sm:px-6 lg:px-8 bg-neutral-950 border-y border-neutral-900">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold mb-4">
              Tudo que você precisa em um só lugar
            </h2>
            <p className="text-neutral-400 text-lg max-w-2xl mx-auto">
              Ferramentas poderosas para otimizar a gestão do seu escritório
            </p>
          </div>

          <div className="grid min-w-0 grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {recursosList.map((rec, idx) => (
              <div key={rec.id || idx} className="p-6 bg-neutral-900 border border-neutral-800 rounded-2xl transition-colors hover:border-red-500/40 group">
                <div className="w-12 h-12 bg-neutral-800 border border-neutral-700 rounded-xl flex items-center justify-center mb-4 transition-colors group-hover:bg-red-500/10 group-hover:border-red-500/30">
                  <FeatureIcon index={idx} />
                </div>
                <h3 className="text-xl font-semibold mb-2 text-white">{rec.titulo}</h3>
                <p className="text-neutral-400 text-sm leading-relaxed">
                  {rec.descricao}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing Section */}
      <section id="pricing" className="py-20 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl sm:text-4xl font-bold mb-4">
              Planos transparentes para seu escritório
            </h2>
            <p className="text-neutral-400 text-lg max-w-2xl mx-auto mb-8">
              Escolha o plano ideal para o tamanho da sua equipe. Sem surpresas.
            </p>

            {/* Toggle Mensal/Anual */}
            <div className="inline-flex items-center gap-3 bg-neutral-900 p-1.5 rounded-full border border-neutral-800">
              <span className={`text-sm font-medium transition-colors ${!isAnual ? 'text-white' : 'text-gray-500'}`}>
                Mensal
              </span>
              <button
                onClick={() => setIsAnual(!isAnual)}
                className={`w-12 h-6 rounded-full transition-colors relative ${isAnual ? 'bg-red-600' : 'bg-neutral-700'}`}
              >
                <div
                  className={`w-5 h-5 bg-white rounded-full transition-transform absolute top-0.5 ${isAnual ? 'left-6' : 'left-0.5'}`}
                />
              </button>
              <span className={`text-sm font-medium transition-colors ${isAnual ? 'text-white' : 'text-gray-500'}`}>
                Anual
              </span>
            </div>
          </div>

          <div className={`grid min-w-0 grid-cols-1 sm:grid-cols-2 ${pricingGridClass} gap-6 mx-auto`}>
            {planosLoading ? (
              <>
                {[...Array(Math.max(1, pricingPlanos.length || 3)).keys()].map(i => (
                  <div key={i} className="p-8 bg-neutral-900 border border-neutral-800 rounded-2xl animate-pulse">
                    <div className="h-6 bg-neutral-800 rounded w-24 mb-2"></div>
                    <div className="h-4 bg-neutral-800 rounded w-32 mb-6"></div>
                    <div className="h-10 bg-neutral-800 rounded w-28 mb-6"></div>
                    <div className="space-y-3 mb-8">
                      {[1, 2, 3].map(j => (
                        <div key={j} className="h-4 bg-neutral-800 rounded w-full"></div>
                      ))}
                    </div>
                    <div className="h-12 bg-neutral-800 rounded"></div>
                  </div>
                ))}
              </>
            ) : (
              pricingPlanos.map((plano) => {
                const isDestaque = !!plano.tagDestaque;
                const preco = isAnual ? (plano.precoAnual ?? 0) : (plano.precoMensal ?? 0);
                const precoReferencia = isAnual
                  ? plano.precoReferenciaAnual
                  : plano.precoReferenciaMensal;
                const periodo = isAnual ? 'ano' : 'mês';

                return (
                  <div
                    key={plano.id || plano.tipo}
                    className={`p-6 lg:p-7 rounded-2xl relative flex flex-col justify-between ${isDestaque
                      ? 'bg-neutral-900 border-2 border-red-500/60 shadow-lg shadow-red-500/10'
                      : 'bg-neutral-900 border border-neutral-800'
                      }`}
                  >
                    <div>
                      {/* Tag de destaque */}
                      {plano.tagDestaque && (
                        <div className="absolute -top-4 left-1/2 -translate-x-1/2 px-4 py-1 bg-red-600 rounded-full text-sm font-medium text-white whitespace-nowrap">
                          {plano.tagDestaque}
                        </div>
                      )}

                      {/* Nome e subtítulo */}
                      <h3 className="text-xl font-semibold mb-2">{plano.nome}</h3>
                      <p className="text-neutral-400 mb-6 text-sm min-h-[2.5rem]">{plano.subtituloLanding}</p>

                      {/* Preço */}
                      <div className="mb-6">
                        {Number(precoReferencia) > 0 && (
                          <p className="text-xs text-neutral-500 line-through mb-1 whitespace-nowrap">
                            de R$ {formatarPreco(precoReferencia)}/{periodo}
                          </p>
                        )}
                        <div className="flex items-baseline gap-1">
                          <span className="text-sm text-neutral-400">R$</span>
                          <span className="text-3xl sm:text-4xl font-bold tracking-tight">{formatarPreco(preco)}</span>
                          <span className="text-sm text-neutral-400">/{periodo}</span>
                        </div>
                        {plano.seloPromocional && (
                          <span className="mt-2 inline-flex px-2.5 py-1 bg-red-500/10 text-red-300 border border-red-500/30 text-xs rounded-full whitespace-nowrap">
                            {plano.seloPromocional}
                          </span>
                        )}
                        {isAnual && Number(plano.precoAnual) > 0 && (
                          <span className="mt-2 ml-2 inline-flex px-2.5 py-1 bg-neutral-800 text-neutral-300 border border-neutral-700 text-xs rounded-full whitespace-nowrap">
                            Cobrança anual
                          </span>
                        )}
                      </div>

                      {/* Descrição e Lista de features */}
                      {plano.descricaoLanding && (
                        <p className="text-xs text-neutral-400 mb-4 pb-3 border-b border-neutral-800">
                          {plano.descricaoLanding}
                        </p>
                      )}

                      <ul className="space-y-3 mb-8 text-neutral-300 text-sm">
                        {(plano.funcionalidades || []).map((feat, fIdx) => (
                          <li key={fIdx} className="flex items-center gap-2">
                            <CheckIcon />
                            <span>{formatFeatureLabel(feat)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Botão CTA */}
                    <button
                      onClick={() => onNavigate('signup', plano.tipo || 'basico')}
                      className={`w-full py-3 rounded-xl font-medium transition-colors ${isDestaque
                        ? 'bg-red-600 hover:bg-red-700 text-white font-bold'
                        : 'bg-neutral-800 hover:bg-neutral-700 text-white'
                        }`}
                    >
                      {plano.textoBotao || 'Assinar plano'}
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="py-20 px-4 sm:px-6 lg:px-8 bg-neutral-950 border-y border-neutral-900">
        <div className="max-w-4xl mx-auto text-center">
          <h2 className="text-3xl sm:text-4xl font-bold mb-6">
            Pronto para transformar seu escritório?
          </h2>
          <p className="text-xl text-neutral-300 mb-8">
            Comece hoje mesmo no Beta Aberto e ajude a moldar a próxima geração da plataforma jurídica
          </p>
          <button
            onClick={() => onNavigate('signup')}
            className="px-6 sm:px-10 py-4 bg-red-600 hover:bg-red-700 rounded-xl font-semibold text-lg transition-all hover:shadow-xl hover:shadow-red-500/25 hover:scale-105 text-white"
            data-testid="cta-final"
          >
            Criar Conta Grátis
          </button>
        </div>
      </section>

      {/* Footer */}
      <footer id="contact" className="py-12 px-4 sm:px-6 lg:px-8 border-t border-neutral-900 bg-black">
        <div className="max-w-7xl mx-auto">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-8">
            {/* Desenvolvidos por JNC Tecnologia - perfeitamente centralizado no centro das logos */}
            <div className="col-span-1 md:col-span-2">
              <div className="flex w-full max-w-full min-w-0 flex-col items-center justify-center">
                <h4 className="text-lg font-semibold text-white mb-5 text-center">
                  {landingContent.footer_dev_title || 'Desenvolvidos por JNC Tecnologia.'}
                </h4>
                <div className="flex flex-wrap items-center justify-center gap-6 mb-4 relative">
                  {/* Fast Cash Flow */}
                  <a
                    href="https://fastcashflow.vercel.app/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:opacity-80 transition-opacity"
                    title="Fast Cash Flow"
                  >
                    <Image src="/FastCashFlow-White.png" alt="Fast Cash Flow" width={60} height={24} className="h-6 w-auto" />
                  </a>

                  {/* Jus JNC */}
                  <a
                    href="https://app.nevesecosta.com.br/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:opacity-80 transition-opacity"
                    title="Jus JNC - Gerenciador de Escritórios"
                  >
                    <Image src="/JusJNC_White.png" alt="Jus JNC" width={38} height={32} className="h-8 w-auto" />
                  </a>

                  {/* Neves & Costa */}
                  <a
                    href="https://www.nevesecosta.com.br/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:opacity-80 transition-opacity"
                    title="Neves & Costa Advocacia"
                  >
                    <Image src="/Logo transparente.png" alt="Neves & Costa" width={40} height={40} className="h-10 w-auto" />
                  </a>

                  {/* Animes JNC */}
                  <a
                    href="https://www.instagram.com/animesjnc/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:opacity-80 transition-opacity"
                    title="Animes JNC"
                  >
                    <Image src="/AnimesJNC.png" alt="Animes JNC" width={32} height={32} className="h-8 w-auto" />
                  </a>

                  {/* Fast Savorys */}
                  <a
                    href="https://fastsavorys.vercel.app/pages/fast.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:opacity-80 transition-opacity"
                    title="Fast Savorys"
                  >
                    <Image src="/FastSavorys.png" alt="Fast Savorys" width={52} height={32} className="h-8 w-auto" />
                  </a>
                </div>
              </div>
            </div>

            {/* Links */}
            <div>
              <h4 className="font-semibold mb-4">Links</h4>
              <ul className="space-y-2 text-neutral-400">
                <li><a href="#features" className="hover:text-white transition-colors">Recursos</a></li>
                <li><a href="#pricing" className="hover:text-white transition-colors">Planos</a></li>
                <li>
                  <button
                    onClick={() => setLegalModal('termos')}
                    className="hover:text-white transition-colors text-left"
                  >
                    Termos de Uso
                  </button>
                </li>
                <li>
                  <button
                    onClick={() => setLegalModal('privacidade')}
                    className="hover:text-white transition-colors text-left"
                  >
                    Política de Privacidade
                  </button>
                </li>
              </ul>
            </div>

            {/* Contact */}
            <div>
              <h4 className="font-semibold mb-4">Contato</h4>
              <ul className="space-y-2 text-neutral-400 text-sm">
                <li>
                  <a href={`mailto:${landingContent.contact_email || 'contato@nevesecosta.com.br'}`} className="hover:text-white transition-colors">
                    {landingContent.contact_email || 'contato@nevesecosta.com.br'}
                  </a>
                </li>
                <li>{landingContent.contact_phone || '(73) 99934-8552'}</li>
                <li className="text-xs text-neutral-500 pt-1">{landingContent.contact_forum || 'Comarca de Itamaraju - Estado da Bahia'}</li>
              </ul>
            </div>
          </div>

          <div className="mt-12 pt-8 border-t border-gray-800 text-center text-gray-500">
            <p>&copy; {landingContent.copyright_ano || new Date().getFullYear()} {landingContent.copyright_texto || 'Jus JNC. Todos os direitos reservados.'}</p>
            <p className="mt-2 flex items-center justify-center gap-2">
              Desenvolvido por <Image src="/JNC.png" alt="JNC" width={24} height={24} className="h-6 w-auto inline" />
            </p>
          </div>
        </div>
      </footer>

      {/* Modal de cadastro de escritorio (onboarding SaaS) */}
      {signupOpen && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm flex items-center justify-center z-50 p-2 sm:p-4" onClick={() => setSignupOpen(false)}>
          <div
            className="bg-[#181A1B] border border-gray-800 rounded-2xl shadow-2xl shadow-black/80 w-full max-w-2xl max-h-[92vh] flex flex-col overflow-hidden animate-fadeIn"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="p-4 sm:p-5 border-b border-gray-800 flex justify-between items-center bg-[#151718]">
              <div>
                <h3 className="font-bold text-lg text-white">Criar Escritório</h3>
                <p className="text-xs text-gray-400">
                  {selectedPlanIsFree
                    ? 'Cadastro gratuito do Beta Aberto • Sem cartão de crédito • Sem bloqueio por tempo'
                    : `Contratação: Plano ${selectedPlanOption?.name || form.plan} (${selectedPlanOption?.price || ''}${selectedPlanOption?.period || ''})`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSignupOpen(false)}
                className="w-8 h-8 rounded-lg bg-gray-800/80 hover:bg-gray-700 text-gray-400 hover:text-white flex items-center justify-center transition"
              >
                ✕
              </button>
            </div>

            {/* Form Body */}
            <form onSubmit={handleSignup} className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
              {feedback && (
                <div className={`p-3.5 rounded-xl text-sm border font-medium ${
                  feedback.type === 'error'
                    ? 'bg-red-950/40 text-red-300 border-red-500/40'
                    : 'bg-neutral-800/80 text-neutral-100 border-neutral-700'
                }`}>
                  {feedback.text}
                </div>
              )}

              {/* Seletor de Planos e Periodicidade (Mensal / Anual) */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 bg-[#141516] p-2.5 rounded-xl border border-gray-800">
                  <span className="text-xs font-bold text-gray-300 uppercase tracking-wider">
                    Periodicidade:
                  </span>
                  <div className="inline-flex items-center gap-1.5 bg-[#1F2224] p-1 rounded-lg border border-gray-700/60">
                    <button
                      type="button"
                      onClick={() => setModalBillingCycle('monthly')}
                      className={`px-3 py-1 rounded-md text-xs font-bold transition ${
                        modalBillingCycle === 'monthly'
                          ? 'bg-neutral-800 text-white shadow-sm ring-1 ring-gray-600'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      Mensal
                    </button>
                    <button
                      type="button"
                      onClick={() => setModalBillingCycle('yearly')}
                      className={`px-3 py-1 rounded-md text-xs font-bold transition flex items-center gap-1.5 ${
                        modalBillingCycle === 'yearly'
                          ? 'bg-red-600 text-white shadow-sm font-extrabold ring-1 ring-red-400'
                          : 'text-gray-400 hover:text-white'
                      }`}
                    >
                      <span>Anual</span>
                      <span className="text-[10px] px-1.5 py-0.2 bg-red-950 text-red-200 border border-red-500/40 rounded font-black whitespace-nowrap">
                        Cobrança anual
                      </span>
                    </button>
                  </div>
                </div>

                <div className={`grid grid-cols-2 ${modalPlanGridClass} gap-2`}>
                  {modalPlanOptions.map((p) => {
                    const isSelected = form.plan === p.key;
                    return (
                      <button
                        key={p.key}
                        type="button"
                        onClick={() => setForm({ ...form, plan: p.key })}
                        className={`p-2.5 rounded-xl border text-left transition flex flex-col justify-between ${
                          isSelected
                            ? 'border-red-500 bg-red-950/30 ring-2 ring-red-500/40 shadow-md'
                            : 'border-gray-800 bg-[#1F2224] hover:border-gray-700 hover:bg-[#25282B]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <span className="font-bold text-xs text-white truncate">{p.name}</span>
                          <span className={`text-[9px] px-1.5 py-0.5 rounded font-extrabold ${
                            isSelected ? 'bg-white text-black' : 'bg-gray-800 text-gray-400'
                          }`}>
                            {p.badge}
                          </span>
                        </div>
                        <div>
                          {p.referencePrice && (
                            <p className="text-[9px] text-gray-500 line-through whitespace-nowrap">{p.referencePrice}{p.period}</p>
                          )}
                          <div className="flex items-baseline gap-1">
                            <span className="text-sm font-black text-white">{p.price}</span>
                            <span className="text-[10px] text-gray-400">{p.period}</span>
                          </div>
                          {p.sub && (
                            <p className="text-[9px] text-red-300 font-medium">{p.sub}</p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Dados do Escritório e Admin */}
              <div className="space-y-3 pt-1">
                <p className="text-xs font-bold text-gray-300 uppercase tracking-wider">
                  1. Dados do Escritório & Contato
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-gray-400 mb-1">Nome do Escritório <span className="text-red-400">*</span></label>
                    <input
                      required
                      type="text"
                      placeholder="Ex: Neves & Costa Advogados"
                      value={form.office_name}
                      onChange={(e) => setForm({ ...form, office_name: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-gray-400 mb-1">CNPJ do Escritório <span className="text-gray-500">(Opcional)</span></label>
                    <input
                      type="text"
                      placeholder="00.000.000/0000-00"
                      value={form.cnpj}
                      onChange={(e) => setForm({ ...form, cnpj: formatCnpj(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-gray-400 mb-1">Seu Nome Completo (Admin) <span className="text-red-400">*</span></label>
                    <input
                      required
                      type="text"
                      placeholder="Dr(a). Nome Sobrenome"
                      value={form.admin_name}
                      onChange={(e) => setForm({ ...form, admin_name: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-gray-400 mb-1">Telefone / WhatsApp <span className="text-red-400">*</span></label>
                    <input
                      required
                      type="tel"
                      placeholder="(00) 00000-0000"
                      value={form.phone}
                      onChange={(e) => setForm({ ...form, phone: formatPhoneBr(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-gray-400 mb-1">E-mail Profissional <span className="text-red-400">*</span></label>
                    <input
                      required
                      type="email"
                      placeholder="contato@seuescritorio.com.br"
                      value={form.email}
                      onChange={(e) => setForm({ ...form, email: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-gray-400 mb-1">Senha de Acesso <span className="text-red-400">*</span></label>
                    <input
                      required
                      type="password"
                      placeholder="Mínimo 8 caracteres"
                      minLength={8}
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                    />
                  </div>
                </div>
              </div>

              {/* Endereço do Escritório */}
              <div className="space-y-3 pt-2 border-t border-gray-800">
                <p className="text-xs font-bold text-gray-300 uppercase tracking-wider flex items-center justify-between">
                  <span>2. Endereço do Escritório <span className="text-red-400">*</span></span>
                  <span className="text-[10px] text-gray-500 font-normal">Digite o CEP para auto-completar</span>
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs text-gray-400 mb-1">CEP <span className="text-red-400">*</span></label>
                    <input
                      required
                      type="text"
                      placeholder="00000-000"
                      maxLength={9}
                      value={form.address_zip}
                      onChange={(e) => {
                        const val = formatCep(e.target.value);
                        setForm({ ...form, address_zip: val });
                        handleCepLookup(val);
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs text-gray-400 mb-1">Logradouro / Rua <span className="text-red-400">*</span></label>
                    <input
                      required
                      type="text"
                      placeholder="Av. / Rua / Praça"
                      value={form.address_street}
                      onChange={(e) => setForm({ ...form, address_street: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-xs text-gray-400 mb-1">Número <span className="text-red-400">*</span></label>
                    <input
                      required
                      type="text"
                      placeholder="123"
                      value={form.address_number}
                      onChange={(e) => setForm({ ...form, address_number: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-gray-400 mb-1">Complemento / Sala</label>
                    <input
                      type="text"
                      placeholder="Sala 402"
                      value={form.address_complement}
                      onChange={(e) => setForm({ ...form, address_complement: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-gray-400 mb-1">Bairro <span className="text-red-400">*</span></label>
                    <input
                      required
                      type="text"
                      placeholder="Centro"
                      value={form.address_neighborhood}
                      onChange={(e) => setForm({ ...form, address_neighborhood: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                    />
                  </div>
                  <div className="flex gap-2">
                    <div className="flex-1">
                      <label className="block text-xs text-gray-400 mb-1">Cidade <span className="text-red-400">*</span></label>
                      <input
                        required
                        type="text"
                        placeholder="Cidade"
                        value={form.address_city}
                        onChange={(e) => setForm({ ...form, address_city: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                      />
                    </div>
                    <div className="w-16">
                      <label className="block text-xs text-gray-400 mb-1">UF <span className="text-red-400">*</span></label>
                      <input
                        required
                        type="text"
                        maxLength={2}
                        placeholder="UF"
                        value={form.address_state}
                        onChange={(e) => setForm({ ...form, address_state: e.target.value.toUpperCase() })}
                        className="w-full px-2 py-2 text-center uppercase rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Seção Inline de Pagamento (somente visível se plano pago) */}
              {!selectedPlanIsFree && (
                <div className="space-y-3 pt-3 border-t border-red-500/30 bg-red-950/10 p-4 rounded-xl border animate-fadeIn">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-black text-red-300 uppercase tracking-wider">
                        3. Dados de Faturamento e Cartão de Crédito
                      </p>
                      <p className="text-[11px] text-gray-400">
                        Total:{' '}
                        <strong className="text-white">{selectedPlanPriceLabel}</strong>{' '}
                        •{' '}
                        {modalBillingCycle === 'yearly' ? (
                          <span className="text-red-300 font-bold">Cobrança anual conforme plano selecionado</span>
                        ) : (
                          'Faturamento mensal seguro'
                        )}
                      </p>
                    </div>
                    <span className="text-xs px-2.5 py-1 rounded bg-red-500/10 text-red-300 border border-red-500/30 font-bold whitespace-nowrap">
                      Pagamento Seguro
                    </span>
                  </div>

                  <div>
                    <label className="block text-xs text-gray-300 mb-1">
                      CPF ou CNPJ para Nota Fiscal / Faturamento <span className="text-red-400">*</span>
                    </label>
                    <input
                      required
                      type="text"
                      placeholder="000.000.000-00 ou 00.000.000/0000-00"
                      value={form.billing_cpf_cnpj}
                      onChange={(e) => setForm({ ...form, billing_cpf_cnpj: formatCpfCnpj(e.target.value) })}
                      className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-gray-300 mb-1">
                        Número do Cartão de Crédito <span className="text-red-400">*</span>
                      </label>
                      <input
                        required
                        type="text"
                        placeholder="0000 0000 0000 0000"
                        maxLength={19}
                        value={form.card_number}
                        onChange={(e) => setForm({ ...form, card_number: formatCardNumber(e.target.value) })}
                        className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white focus:border-red-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-gray-300 mb-1">
                        Nome Impresso no Cartão <span className="text-red-400">*</span>
                      </label>
                      <input
                        required
                        type="text"
                        placeholder="Como impresso no cartão"
                        value={form.card_name}
                        onChange={(e) => setForm({ ...form, card_name: e.target.value.toUpperCase() })}
                        className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white uppercase focus:border-red-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs text-gray-300 mb-1">
                        Validade (MM/AA) <span className="text-red-400">*</span>
                      </label>
                      <input
                        required
                        type="text"
                        placeholder="MM/AA"
                        maxLength={5}
                        value={form.card_exp}
                        onChange={(e) => setForm({ ...form, card_exp: formatCardExp(e.target.value) })}
                        className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white text-center focus:border-red-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-gray-300 mb-1">
                        CVC / CVV <span className="text-red-400">*</span>
                      </label>
                      <input
                        required
                        type="text"
                        placeholder="123"
                        maxLength={4}
                        value={form.card_cvc}
                        onChange={(e) => setForm({ ...form, card_cvc: e.target.value.replace(/\D/g, '') })}
                        className="w-full px-3 py-2 rounded-lg bg-[#111213] border border-gray-800 text-sm text-white text-center focus:border-red-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1 text-[11px] text-gray-400">
                    <svg className="w-4 h-4 text-gray-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                    </svg>
                    <span>Ambiente criptografado. Seus dados de pagamento são protegidos com segurança PCI-DSS.</span>
                  </div>
                </div>
              )}

              {/* Botão de Submit */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-3 rounded-xl font-black text-sm transition shadow-lg flex items-center justify-center gap-2 disabled:opacity-60 bg-red-600 hover:bg-red-700 text-white shadow-red-500/25"
                >
                  {submitting
                    ? 'Processando...'
                    : selectedPlanIsFree
                    ? 'Criar minha conta grátis no Beta Aberto'
                    : `Confirmar Assinatura do Plano ${selectedPlanOption?.name || form.plan} (${selectedPlanPriceLabel})`}
                </button>

                {feedback?.type === 'success' && (
                  <button
                    type="button"
                    onClick={() => onNavigate('login')}
                    className="mt-3 block w-full text-center text-sm text-red-400 hover:underline font-bold"
                  >
                    Entrar no sistema agora →
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Popup com Rolagem para Termos de Uso e Politica de Privacidade */}
      {legalModal && (
        <div
          className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          onClick={() => setLegalModal(null)}
        >
          <div
            className="bg-neutral-900 border border-neutral-800 text-white rounded-2xl w-full max-w-3xl max-h-[85vh] flex flex-col shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 sm:p-5 border-b border-neutral-800 flex items-center justify-between bg-neutral-950">
              <h3 className="font-bold text-base sm:text-lg text-white">
                {legalModal === 'termos' ? 'Termos de Uso e Condições Gerais' : 'Política de Privacidade e Proteção de Dados'}
              </h3>
              <button
                onClick={() => setLegalModal(null)}
                className="text-neutral-400 hover:text-white text-lg p-1 rounded hover:bg-neutral-800"
              >
                ✕
              </button>
            </div>
            <div className="p-5 sm:p-6 overflow-y-auto space-y-4 text-xs sm:text-sm text-neutral-300 leading-relaxed font-sans whitespace-pre-wrap select-text">
              {legalModal === 'termos'
                ? (landingContent.termos_de_uso || DEFAULT_LANDING_CONTENT.termos_de_uso)
                : (landingContent.politica_privacidade || DEFAULT_LANDING_CONTENT.politica_privacidade)}
            </div>
            <div className="p-4 border-t border-neutral-800 flex items-center justify-between bg-neutral-950">
              <a
                href={legalModal === 'termos' ? '/termos-de-uso' : '/politica-de-privacidade'}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-red-400 hover:text-red-300 underline font-medium"
              >
                Abrir página completa em nova aba ↗
              </a>
              <button
                onClick={() => setLegalModal(null)}
                className="px-4 py-2 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-white text-xs font-semibold transition"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
