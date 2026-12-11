import {GoogleGenAI} from '@google/genai';

export interface AiExtractionRequest {
  text?: string;
  fileBase64?: string;
  mimeType?: string;
  mode: 'transaction' | 'statement' | 'advisor';
  contextJson?: string;
  question?: string;
}

export interface AiStatus {
  mode: string;
  geminiAvailable: boolean;
  localAvailable: boolean;
}

export function getAiStatus(): AiStatus {
  const provider = (process.env.AI_PROVIDER || 'auto').toLowerCase();
  const hasGemini = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');
  const hasLocal = Boolean(process.env.LOCAL_AI_URL);
  return {
    mode: provider,
    geminiAvailable: hasGemini,
    localAvailable: hasLocal,
  };
}

function resolveProvider(): 'gemini' | 'local' {
  const pref = (process.env.AI_PROVIDER || 'auto').toLowerCase();
  const hasGemini = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');
  const hasLocal = Boolean(process.env.LOCAL_AI_URL);

  if (pref === 'gemini') {
    if (!hasGemini) throw new Error('GEMINI_API_KEY não configurada no ambiente do servidor.');
    return 'gemini';
  }
  if (pref === 'local') {
    if (!hasLocal) throw new Error('LOCAL_AI_URL não configurada para o provedor local.');
    return 'local';
  }
  if (hasGemini) return 'gemini';
  if (hasLocal) return 'local';
  throw new Error('Nenhum provedor de IA configurado (defina GEMINI_API_KEY ou LOCAL_AI_URL).');
}

async function callLocalAi(prompt: string, systemInstruction: string): Promise<string> {
  const baseUrl = (process.env.LOCAL_AI_URL || '').replace(/\/+$/, '');
  const model = process.env.LOCAL_AI_MODEL || 'llama3.2';

  // Detect Ollama (/api/chat) vs OpenAI-compatible (/v1/chat/completions)
  const isOllama = baseUrl.includes('11434') || baseUrl.endsWith('/api/chat');
  if (isOllama) {
    const endpoint = baseUrl.endsWith('/api/chat') ? baseUrl : `${baseUrl}/api/chat`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          {role: 'system', content: systemInstruction},
          {role: 'user', content: prompt},
        ],
      }),
    });
    if (!resp.ok) {
      throw new Error(`Servidor IA local (Ollama) respondeu HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as {message?: {content?: string}};
    return data.message?.content || '';
  }

  const endpoint = baseUrl.endsWith('/v1/chat/completions')
    ? baseUrl
    : `${baseUrl}/v1/chat/completions`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      model,
      messages: [
        {role: 'system', content: systemInstruction},
        {role: 'user', content: prompt},
      ],
    }),
  });
  if (!resp.ok) {
    throw new Error(`Servidor IA local (OpenAI HTTP) respondeu HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as {choices?: Array<{message?: {content?: string}}>};
  return data.choices?.[0]?.message?.content || '';
}

async function callGemini(
  prompt: string,
  systemInstruction: string,
  fileBase64?: string,
  mimeType?: string,
  expectJson = false,
): Promise<string> {
  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const parts: Array<{text: string} | {inlineData: {mimeType: string; data: string}}> = [];
  if (fileBase64 && mimeType) {
    parts.push({
      inlineData: {
        mimeType,
        data: fileBase64,
      },
    });
  }
  parts.push({text: prompt});

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {parts},
    config: {
      systemInstruction,
      ...(expectJson ? {responseMimeType: 'application/json'} : {}),
    },
  });

  return (response.text || '').trim();
}

export async function runHybridAi(req: AiExtractionRequest): Promise<unknown> {
  const provider = resolveProvider();

  if (req.mode === 'transaction') {
    const sys = `Você é um extrator contábil brasileiro. Extraia lançamentos financeiros do conteúdo fornecido.
Responda APENAS com JSON válido no formato:
{ "transactions": [{ "type": "expense" | "income", "description": string, "amount": number, "due_date": "YYYY-MM-DD", "competence_date": "YYYY-MM-DD", "document_number": string, "contact_name": string, "category_hint": string, "payment_method": string }] }`;
    const prompt = req.text || 'Extraia os dados financeiros da imagem/documento anexado.';
    const raw =
      provider === 'gemini'
        ? await callGemini(prompt, sys, req.fileBase64, req.mimeType, true)
        : await callLocalAi(prompt, sys);
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    return JSON.parse(cleaned);
  }

  if (req.mode === 'statement') {
    const sys = `Você é um extrator de extratos bancários brasileiros. Extraia cada movimentação do extrato fornecido.
Responda APENAS com JSON válido no formato:
{ "lines": [{ "date": "YYYY-MM-DD", "amount": number, "type": "income" | "expense", "description": string }] }`;
    const prompt = req.text || 'Extraia todas as linhas de extrato bancário do documento anexado.';
    const raw =
      provider === 'gemini'
        ? await callGemini(prompt, sys, req.fileBase64, req.mimeType, true)
        : await callLocalAi(prompt, sys);
    const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    return JSON.parse(cleaned);
  }

  // advisor mode
  const sys = `Você é um consultor financeiro e contábil sênior analisando os dados reais do CaixaFácil.
Seja objetivo, prático, responda em português do Brasil, citando os números exatos fornecidos no contexto JSON.`;
  const prompt = `Contexto Financeiro:\n${req.contextJson || '{}'}\n\nPergunta do usuário: ${req.question || 'Faça um diagnóstico financeiro geral.'}`;
  const answer =
    provider === 'gemini'
      ? await callGemini(prompt, sys, undefined, undefined, false)
      : await callLocalAi(prompt, sys);
  return {answer, provider};
}
