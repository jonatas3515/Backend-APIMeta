import Head from 'next/head';
import { useEffect } from 'react';
import LandingPage from '../components/LandingPage';
import { applyThemeMode } from '../lib/themeMode';

export default function Landing() {
  // /landing é sempre tema escuro (identidade fixa)
  useEffect(() => {
    applyThemeMode('dark');
  }, []);

  return (
    <>
      <Head>
        <title>JNC Legal SaaS — Gestão para Escritórios de Advocacia</title>
        <meta name="description" content="JusJNC: plataforma completa para escritórios de advocacia — triagem inteligente via WhatsApp, gestão de prazos processuais, calendário jurídico e controle financeiro de honorários em um só lugar." />
        <meta property="og:title" content="JusJNC — Gestão para Escritórios de Advocacia" />
        <meta property="og:description" content="Triagem inteligente via WhatsApp, prazos, processos e honorários em uma única plataforma. Comece grátis no Beta Aberto." />
        <meta property="og:type" content="website" />
        <meta property="og:url" content="https://app.nevesecosta.com.br/landing" />
        <meta property="og:image" content="https://app.nevesecosta.com.br/JusJNC_White.png" />
        <meta name="twitter:card" content="summary" />
        <link rel="canonical" href="https://app.nevesecosta.com.br/landing" />
      </Head>
      <LandingPage />
    </>
  );
}
