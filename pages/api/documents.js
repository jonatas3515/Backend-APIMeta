import { generateDocument, getTemplateList } from '../../lib/documentTemplates';
import { withAuth } from '../../lib/auth';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '1mb'
    }
  }
};

async function handler(req, res) {
  if (req.method === 'GET') {
    // Listar templates disponíveis
    return res.status(200).json({
      success: true,
      templates: getTemplateList()
    });
  }
  
  if (req.method === 'POST') {
    const { templateId, data } = req.body;
    
    if (!templateId || !data) {
      return res.status(400).json({ error: 'Template e dados são obrigatórios' });
    }
    
    try {
      const office = req.user?.office;
      const isMatriz = req.user?.office_id === '00000000-0000-0000-0000-000000000001';
      const officeContext = {
        isMatriz,
        name: office?.name || null,
        city: isMatriz ? (office?.address_city || 'Itamaraju') : (office?.address_city || null),
        state: office?.address_state || (isMatriz ? 'BA' : null)
      };
      const document = generateDocument(templateId, data, officeContext);
      
      return res.status(200).json({
        success: true,
        document,
        templateId
      });
    } catch (error) {
      console.error('[DOCUMENTS] Erro ao gerar:', error);
      return res.status(400).json({ error: error.message });
    }
  }
  
  return res.status(405).json({ error: 'Method not allowed' });
}

export default withAuth(handler, { minRole: 'estagiario' });
