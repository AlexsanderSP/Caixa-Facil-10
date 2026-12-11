export interface ParsedNfeItem {
  sku: string;
  name: string;
  ncm: string;
  unit: string;
  quantity: number;
  unitCost: number;
  total: number;
}

export interface ParsedNfeInstallment {
  number: string;
  dueDate: string;
  amount: number;
}

export interface ParsedFiscalXml {
  kind: 'NFe' | 'NFSe';
  direction: 'purchase' | 'sale';
  invoiceNumber: string;
  series: string;
  issueDate: string;
  issuerName: string;
  issuerDocument: string;
  recipientName: string;
  recipientDocument: string;
  totalAmount: number;
  items: ParsedNfeItem[];
  installments: ParsedNfeInstallment[];
  accessKey: string;
}

function getTag(xml: string, tag: string): string {
  const re = new RegExp(`<(?:[a-zA-Z0-9_]+:)?${tag}[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_]+:)?${tag}>`, 'i');
  const m = xml.match(re);
  return m ? decodeXmlEntities(m[1].trim()) : '';
}

function getAllBlocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<(?:[a-zA-Z0-9_]+:)?${tag}[^>]*>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_]+:)?${tag}>`, 'gi');
  const results: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    results.push(m[1]);
  }
  return results;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function parseNumber(val: string): number {
  if (!val) return 0;
  const cleaned = val.trim().replace(',', '.');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function normalizeDate(raw: string): string {
  if (!raw) return new Date().toISOString().slice(0, 10);
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const br = raw.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (br) return `${br[3]}-${br[2]}-${br[1]}`;
  return new Date().toISOString().slice(0, 10);
}

export function parseFiscalXml(xmlText: string, companyDoc?: string): ParsedFiscalXml {
  const cleanCompanyDoc = (companyDoc || '').replace(/\D/g, '');
  const isNfe = /<infNFe/i.test(xmlText) || /<NFe/i.test(xmlText);

  if (isNfe) {
    const ide = getTag(xmlText, 'ide');
    const emit = getTag(xmlText, 'emit');
    const dest = getTag(xmlText, 'dest');
    const icmsTot = getTag(xmlText, 'ICMSTot');

    const invoiceNumber = getTag(ide, 'nNF') || '0';
    const series = getTag(ide, 'serie') || '1';
    const issueDate = normalizeDate(getTag(ide, 'dhEmi') || getTag(ide, 'dEmi'));
    const issuerName = getTag(emit, 'xNome') || getTag(emit, 'xFant') || 'Emitente NF-e';
    const issuerDocument = getTag(emit, 'CNPJ') || getTag(emit, 'CPF');
    const recipientName = getTag(dest, 'xNome') || 'Destinatário';
    const recipientDocument = getTag(dest, 'CNPJ') || getTag(dest, 'CPF');
    const totalAmount = parseNumber(getTag(icmsTot, 'vNF')) || parseNumber(getTag(xmlText, 'vOrig'));

    const detBlocks = getAllBlocks(xmlText, 'det');
    const items: ParsedNfeItem[] = detBlocks.map((det) => {
      const prod = getTag(det, 'prod') || det;
      const qty = parseNumber(getTag(prod, 'qCom')) || 1;
      const unitCost = parseNumber(getTag(prod, 'vUnCom'));
      const prodTotal = parseNumber(getTag(prod, 'vProd')) || Number((qty * unitCost).toFixed(2));
      return {
        sku: getTag(prod, 'cProd') || '',
        name: getTag(prod, 'xProd') || 'Produto NF-e',
        ncm: getTag(prod, 'NCM') || '',
        unit: getTag(prod, 'uCom') || 'UN',
        quantity: qty,
        unitCost: unitCost || (qty > 0 ? Number((prodTotal / qty).toFixed(4)) : 0),
        total: prodTotal,
      };
    });

    const dupBlocks = getAllBlocks(xmlText, 'dup');
    const installments: ParsedNfeInstallment[] = dupBlocks.map((dup, idx) => ({
      number: getTag(dup, 'nDup') || String(idx + 1).padStart(3, '0'),
      dueDate: normalizeDate(getTag(dup, 'dVenc') || issueDate),
      amount: parseNumber(getTag(dup, 'vDup')),
    }));

    if (installments.length === 0 && totalAmount > 0) {
      installments.push({number: '001', dueDate: issueDate, amount: totalAmount});
    }

    const keyMatch = xmlText.match(/Id="NFe(\d{44})"/i) || xmlText.match(/<chNFe>(\d{44})<\/chNFe>/i);
    const cleanIssuer = issuerDocument.replace(/\D/g, '');
    const direction: 'purchase' | 'sale' =
      cleanCompanyDoc && cleanIssuer === cleanCompanyDoc ? 'sale' : 'purchase';

    return {
      kind: 'NFe',
      direction,
      invoiceNumber,
      series,
      issueDate,
      issuerName,
      issuerDocument,
      recipientName,
      recipientDocument,
      totalAmount,
      items,
      installments,
      accessKey: keyMatch ? keyMatch[1] : '',
    };
  }

  // NFS-e fallback
  const prestador = getTag(xmlText, 'PrestadorServico') || getTag(xmlText, 'Prestador');
  const tomador = getTag(xmlText, 'TomadorServico') || getTag(xmlText, 'Tomador');
  const valores = getTag(xmlText, 'Valores') || xmlText;
  const invoiceNumber = getTag(xmlText, 'Numero') || '0';
  const issueDate = normalizeDate(getTag(xmlText, 'DataEmissao') || getTag(xmlText, 'Competencia'));
  const issuerName = getTag(prestador, 'RazaoSocial') || getTag(prestador, 'NomeFantasia') || 'Prestador NFS-e';
  const issuerDocument = getTag(prestador, 'Cnpj') || getTag(prestador, 'Cpf') || getTag(prestador, 'CpfCnpj');
  const recipientName = getTag(tomador, 'RazaoSocial') || 'Tomador';
  const recipientDocument = getTag(tomador, 'Cnpj') || getTag(tomador, 'Cpf');
  const totalAmount =
    parseNumber(getTag(valores, 'ValorLiquidoNfse')) || parseNumber(getTag(valores, 'ValorServicos'));
  const discriminacao = getTag(xmlText, 'Discriminacao') || 'Serviço NFS-e';

  const cleanIssuer = issuerDocument.replace(/\D/g, '');
  const direction: 'purchase' | 'sale' =
    cleanCompanyDoc && cleanIssuer === cleanCompanyDoc ? 'sale' : 'purchase';

  return {
    kind: 'NFSe',
    direction,
    invoiceNumber,
    series: 'NFS-e',
    issueDate,
    issuerName,
    issuerDocument,
    recipientName,
    recipientDocument,
    totalAmount,
    items: [
      {
        sku: 'SERV-NFSE',
        name: discriminacao.slice(0, 120),
        ncm: '',
        unit: 'SV',
        quantity: 1,
        unitCost: totalAmount,
        total: totalAmount,
      },
    ],
    installments: [{number: '001', dueDate: issueDate, amount: totalAmount}],
    accessKey: getTag(xmlText, 'CodigoVerificacao'),
  };
}
