import React, {useMemo, useState} from 'react';
import {BookOpen, HelpCircle, Keyboard, Search, X} from 'lucide-react';
import type {ModuleKey} from '../types';

export const HelpTip: React.FC<{title: string; text: string}> = ({title, text}) => {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Ajuda sobre ${title}`}
        className="ml-1 inline-flex h-4 w-4 items-center justify-center rounded-full border border-slate-300 text-[10px] font-semibold text-slate-500 hover:border-emerald-600 hover:text-emerald-700 dark:border-slate-600 dark:text-slate-400"
      >
        ?
      </button>
      {open && (
        <div className="absolute left-0 top-6 z-40 w-64 rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700 shadow-lg dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
          <div className="flex items-center justify-between font-semibold text-slate-900 dark:text-white">
            <span>{title}</span>
            <button type="button" onClick={() => setOpen(false)} className="text-slate-400 hover:text-slate-600">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="mt-1 leading-relaxed">{text}</p>
        </div>
      )}
    </span>
  );
};

interface GuideEntry {
  module: ModuleKey;
  title: string;
  summary: string;
  steps: string[];
  tips: string[];
}

const GUIDES: GuideEntry[] = [
  {
    module: 'overview',
    title: 'Visão Geral',
    summary: 'Painel executivo com saldo real, saldo projetado, alertas do dia e evolução de 6 meses.',
    steps: [
      'Acompanhe o Saldo Real (soma das contas ativas) vs Saldo Projetado (incluindo títulos em aberto).',
      'Resolva títulos vencidos direto nos Alertas Proativos com o botão de baixa rápida.',
      'Use os Atalhos do Dia para lançar receitas, despesas ou abrir o PDV em 1 clique.',
    ],
    tips: ['Alterne entre Empresa / MEI e Pessoal no seletor do topo sem misturar dados.'],
  },
  {
    module: 'pos',
    title: 'Frente de Caixa (PDV)',
    summary: 'Operação de balcão rápida por teclado com controle de turno, pagamentos combinados e cupom térmico.',
    steps: [
      'Abra o turno informando a conta gaveta e o fundo de troco inicial.',
      'Bipe ou busque produtos com F2 e pressione Enter para inserir no carrinho.',
      'Use F4 para desconto, F8 para valor recebido, F9 para item avulso e F10 para concluir.',
      'No fechamento do turno, informe o dinheiro contado na gaveta para conferir sobra ou falta.',
    ],
    tips: [
      'Operadores possuem alçada máxima de 10% de desconto.',
      'Pagamentos com Vale-Crédito abatem o saldo do cliente sem duplicar receita.',
    ],
  },
  {
    module: 'commercial',
    title: 'Comercial e Estoque',
    summary: 'Cadastro da empresa, catálogo de produtos/serviços, Kardex, pedidos/OS e produção BOM/OP.',
    steps: [
      'Configure logotipo e chave PIX na aba Minha Empresa para sair nos PDFs e cupons.',
      'No Catálogo, gere Pedidos de Compra de reposição em 1 clique para itens abaixo do mínimo.',
      'Converta Orçamentos (ORC) em Pedido de Venda (PV) ou OS e fature gerando estoque + parcelas.',
      'Na aba Produção, cadastre Ficha Técnica (BOM) e execute Ordens de Produção (OP) com recálculo de custo médio.',
    ],
    tips: ['O botão Etiquetas de Gôndola gera folha pronta para impressão com preço varejo/atacado.'],
  },
  {
    module: 'transactions',
    title: 'Contas a Pagar e Receber',
    summary: 'Gestão completa de títulos, parcelamentos até 24x, rateios, recorrências, NF-e XML e IA.',
    steps: [
      'Cadastre lançamentos simples, parcelados (1x a 24x) ou com Rateio de 100% entre centros de custo.',
      'Use Baixa com Encargos / Parcial para lançar juros, multa, desconto ou gerar título residual.',
      'Importe XMLs de NF-e/NFS-e 100% offline criando financeiro e entrada de estoque juntos.',
      'Anexe comprovantes no Cofre, gere QR Code PIX de cobrança ou imprima Recibo A4.',
    ],
    tips: ['Contas Fixas permitem gerar os próximos 30, 60 ou 90 dias sob demanda.'],
  },
  {
    module: 'reconciliation',
    title: 'Conciliação Bancária',
    summary: 'Importe extratos OFX, CSV, JSON ou PDF/Imagem e pareie com seus lançamentos.',
    steps: [
      'Selecione a conta e envie o extrato; linhas duplicadas são ignoradas automaticamente por hash.',
      'Use "Confirmar Alta Confiança" para conciliar em lote os pares sugeridos.',
      'Cadastre Regras Automáticas (palavra-chave ou regex) para classificar ou criar tarifas automaticamente.',
    ],
    tips: ['Você pode desfazer uma conciliação ou excluir um lote inteiro se necessário.'],
  },
  {
    module: 'analytics',
    title: 'Análise de Gastos',
    summary: 'Fluxo de caixa projetado 30/60/90d, simulador "E se...", MoM, Orçamentos e Pergunte à IA.',
    steps: [
      'Simule atraso nos recebíveis (+7/+15/+30d) para testar a resiliência do caixa.',
      'Defina Orçamentos Mensais por categoria; alertas visuais destacam consumos acima de 80% e 100%.',
      'Consulte o assistente Pergunte ao Financeiro para análises baseadas nos seus números reais.',
    ],
    tips: ['Use "Copiar de outro mês" para replicar suas metas orçamentárias rapidamente.'],
  },
  {
    module: 'reports',
    title: 'Relatórios, DRE e Fechamento Contábil',
    summary: 'DRE Gerencial, Comissões, Base IR, Lote Contábil em partida dobrada e Trava de Competência.',
    steps: [
      'Alterne entre Regime de Competência (data do fato) e Regime de Caixa (data do pagamento).',
      'Exporte o Lote Contábil CSV ou Excel Contábil (5 abas) com Conta Débito / Conta Crédito.',
      'Trave meses fechados na barra de Trava de Competência para impedir alterações retroativas (HTTP 423).',
    ],
    tips: ['Use o escopo Consolidado para somar Empresa + Pessoal na análise gerencial.'],
  },
  {
    module: 'accounts',
    title: 'Contas Bancárias e Cartões',
    summary: 'Controle saldos de caixa, bancos, chaves PIX, códigos contábeis e faturas de cartão.',
    steps: [
      'Informe o Código Contábil Reduzido (ex.: 1.1.1.02) para o Lote Contábil em partida dobrada.',
      'Em cartões de crédito, clique em Ver Fatura / Pagar para quitar itens selecionados em 1 clique.',
    ],
    tips: ['Transferências internas atualizam os saldos das contas sem distorcer o DRE.'],
  },
  {
    module: 'backup',
    title: 'Backup AES-256 e Segurança',
    summary: 'Exporte backups completos .zip ou criptografados .enc.cfbackup com agendamento automático.',
    steps: [
      'Gere backups manuais .zip (banco + anexos sem tokens de sessão) ou protegidos por senha AES-256-GCM.',
      'Configure o Backup Automático Agendado (6h, 12h, diário ou semanal) e retenção.',
      'Antes de restaurar, use a inspeção prévia para conferir quantos registros existem no arquivo.',
    ],
    tips: ['Guarde a senha do arquivo .enc.cfbackup em local seguro — ela não é recuperável sem a senha.'],
  },
];

const FAQS = [
  {
    q: 'Qual a diferença entre Regime de Competência e Regime de Caixa?',
    a: 'Competência considera a data em que a receita/despesa ocorreu (competence_date), ideal para DRE. Caixa considera apenas o que foi efetivamente pago/recebido (paid_date).',
  },
  {
    q: 'Como funciona a Trava de Competência Contábil?',
    a: 'Ao travar um mês (ex.: 2026-11), o servidor bloqueia qualquer criação, edição ou baixa nessa competência retornando HTTP 423 até que um administrador destrave.',
  },
  {
    q: 'O Vale-Crédito duplica minha receita no PDV?',
    a: 'Não. Quando um cliente paga usando Vale-Crédito de uma devolução anterior, o sistema abate o saldo do cliente sem gerar novo lançamento de receita.',
  },
  {
    q: 'A NF-e XML precisa de internet para ser importada?',
    a: 'Não. O parser de NF-e / NFS-e é 100% offline e extrai emitente, parcelas e produtos diretamente no servidor local.',
  },
];

const SHORTCUTS = [
  {key: 'F1', desc: 'Abrir ou fechar esta Ajuda Contextual'},
  {key: 'F2', desc: 'PDV: Focar busca / leitor de código de barras (Enter adiciona item)'},
  {key: 'F4', desc: 'PDV: Focar campo de desconto em R$'},
  {key: 'F8', desc: 'PDV: Focar valor recebido em dinheiro'},
  {key: 'F9', desc: 'PDV: Adicionar Item Avulso'},
  {key: 'F10', desc: 'PDV: Concluir venda imediatamente'},
];

export const HelpDrawer: React.FC<{
  open: boolean;
  onClose: () => void;
  activeModule: ModuleKey;
}> = ({open, onClose, activeModule}) => {
  const [query, setQuery] = useState('');

  const currentGuide = GUIDES.find((g) => g.module === activeModule) || GUIDES[0];

  const filteredGuides = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return GUIDES.filter(
      (g) =>
        g.title.toLowerCase().includes(q) ||
        g.summary.toLowerCase().includes(q) ||
        g.steps.some((s) => s.toLowerCase().includes(q)),
    );
  }, [query]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/40 no-print">
      <div className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-emerald-600" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">Central de Ajuda Offline (F1)</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-slate-200 px-5 py-3 dark:border-slate-800">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar guias, termos ou atalhos..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5 text-sm">
          {query.trim() ? (
            <div className="space-y-4">
              <h3 className="text-xs font-semibold text-slate-500">Resultados da busca ({filteredGuides.length})</h3>
              {filteredGuides.length === 0 ? (
                <p className="text-slate-500">Nenhum tópico encontrado para "{query}".</p>
              ) : (
                filteredGuides.map((g) => (
                  <div key={g.module} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                    <div className="font-semibold text-slate-900 dark:text-white">{g.title}</div>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{g.summary}</p>
                  </div>
                ))
              )}
            </div>
          ) : (
            <>
              <div>
                <div className="text-xs font-medium text-emerald-700 dark:text-emerald-400">Guia da tela atual</div>
                <h3 className="mt-0.5 text-lg font-semibold text-slate-900 dark:text-white">{currentGuide.title}</h3>
                <p className="mt-1 text-slate-600 dark:text-slate-300">{currentGuide.summary}</p>
                <ol className="mt-3 list-decimal space-y-2 pl-4 text-slate-700 dark:text-slate-300">
                  {currentGuide.steps.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ol>
                {currentGuide.tips.length > 0 && (
                  <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
                    <div className="font-semibold text-slate-900 dark:text-white">Dicas práticas</div>
                    <ul className="mt-1 list-disc space-y-1 pl-4">
                      {currentGuide.tips.map((t, idx) => (
                        <li key={idx}>{t}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <div>
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                  <Keyboard className="h-4 w-4 text-slate-500" />
                  Atalhos de Teclado
                </div>
                <div className="mt-2 divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {SHORTCUTS.map((s) => (
                    <div key={s.key} className="flex items-center justify-between gap-3 px-3 py-2 text-xs">
                      <span className="text-slate-700 dark:text-slate-300">{s.desc}</span>
                      <kbd className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 font-mono font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                        {s.key}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                  <HelpCircle className="h-4 w-4 text-slate-500" />
                  Perguntas Frequentes
                </div>
                <div className="mt-2 space-y-3">
                  {FAQS.map((f, idx) => (
                    <div key={idx} className="rounded-lg border border-slate-200 p-3 dark:border-slate-800">
                      <div className="font-medium text-slate-900 dark:text-white">{f.q}</div>
                      <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{f.a}</p>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
