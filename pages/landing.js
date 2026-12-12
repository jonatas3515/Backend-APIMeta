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
      </Head>
      <LandingPage />
    </>
  );
}
