import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import BetaFeedbackBanner from '../components/BetaFeedbackBanner';
import { apiJson } from '../lib/apiClient';

jest.mock('../lib/apiClient', () => ({
  apiJson: jest.fn()
}));

const basicOffice = {
  id: 'office-basic',
  name: 'Escritório Beta',
  plan: 'basico',
  status: 'active'
};

describe('BetaFeedbackBanner', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('exibe banner apenas para escritório Básico não matriz e envia feedback autenticado', async () => {
    apiJson.mockImplementation((_endpoint, options) => Promise.resolve(
      options?.method === 'POST' ? { success: true } : { eligible: true }
    ));
    render(<BetaFeedbackBanner office={basicOffice} isMaster={false} role="advogado" />);

    expect(await screen.findByText('Fase de testes')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Enviar Sugestão / Reportar Erro' }));
    fireEvent.change(screen.getByLabelText('Tipo de mensagem'), { target: { value: 'erro' } });
    fireEvent.change(screen.getByLabelText('Mensagem'), {
      target: { value: 'O filtro de casos falhou ao pesquisar por cliente.' }
    });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar mensagem' }));

    await waitFor(() => {
      expect(apiJson).toHaveBeenCalledWith('/api/office/feedback', expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          tipo: 'erro',
          mensagem: 'O filtro de casos falhou ao pesquisar por cliente.'
        })
      }));
    });
    expect(await screen.findByText(/Mensagem enviada com sucesso/i)).toBeInTheDocument();
  });

  it.each([
    ['plano pago', { office: { ...basicOffice, plan: 'profissional' }, isMaster: false }],
    ['master', { office: basicOffice, isMaster: true }],
    ['matriz', { office: { ...basicOffice, id: '00000000-0000-0000-0000-000000000001', name: 'Neves & Costa Advogados' }, isMaster: false }]
  ])('não exibe para %s', (_label, props) => {
    const { container } = render(<BetaFeedbackBanner {...props} />);
    expect(container).toBeEmptyDOMElement();
  });
});
