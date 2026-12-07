import type { Metadata } from 'next';
import { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { auth } from '@/lib/auth';
import { withTenant } from '@/lib/prisma';
import { canLodgeAccessFor, type Resource } from '@/lib/rbac';
import { Alert } from '@/components/ui';
import { brl } from '@/lib/currency';
import { pastDueGrace, subscriptionAccess } from '@/lib/subscription-access';
import PastDuePopup from '@/components/past-due-popup';
import { loadNavBadges } from '@/lib/nav-badges-server';
import { summarizeBlock } from '@/lib/member-block-server';
import { restrictionNotice } from '@/lib/member-restriction';
import { ART_002_THRESHOLD_DAYS, getMemberDuesStatus, isArt002Enabled } from '@/lib/overdue';
import DashboardShell from './DashboardShell';
import SubscriptionLockedShell from './SubscriptionLockedShell';
import { AssinaturaContent } from './assinatura/AssinaturaContent';

// Área logada: fora do índice dos buscadores (noindex; NÃO bloquear no robots.txt, senão o Google não lê o noindex).
export const metadata: Metadata = { robots: { index: false, follow: false } };

interface NavEntry { href: string; label: string; roles: string[]; /** Se informado, o item aparece só para quem tem esta permissão (matriz de Permissões), em vez da lista fixa de papéis. */ resource?: Resource;
  /** Aparece se o usuário tem LEITURA em qualquer um destes recursos (inclui papéis por cargo, ex.: Arquiteto). */
  resources?: Resource[]; }
interface NavSubgroupDef { label: string; items: NavEntry[]; }
interface NavGroupDef { category: string; items?: NavEntry[]; subgroups?: NavSubgroupDef[]; flat?: boolean; }

// Relatórios que não têm item próprio no menu (ficam no índice /dashboard/relatorios) mas continuam
// acháveis pela busca Ctrl/Cmd+K. Só para quem lê a Tesouraria.
const REPORT_SEARCH_COMMANDS = [
  { label: 'Resumo financeiro', href: '/dashboard/relatorios/resumo' },
  { label: 'Contas a pagar', href: '/dashboard/relatorios/contas-a-pagar' },
  { label: 'Contas recebidas', href: '/dashboard/relatorios/contas-recebidas' },
  { label: 'Contas pagas', href: '/dashboard/relatorios/contas-pagas' },
  { label: 'Histórico de pagamentos', href: '/dashboard/relatorios/historico-pagamentos' },
  { label: 'Declaração de regularidade', href: '/dashboard/relatorios/declaracao-regularidade' },
  { label: 'DRE comparativo', href: '/dashboard/relatorios/dre' },
  { label: 'Razão por categoria', href: '/dashboard/relatorios/categorias' },
  { label: 'Balancetes periódicos', href: '/dashboard/relatorios/balancetes' },
  { label: 'Fluxo de caixa projetado', href: '/dashboard/relatorios/fluxo-caixa' },
  { label: 'Orçamento anual', href: '/dashboard/relatorios/orcamento' },
  { label: 'Tarifas de cobrança (Asaas)', href: '/dashboard/relatorios/tarifas' },
];

const NAV: NavGroupDef[] = [
  // "Visão geral" é um grupo solto (flat): os itens aparecem direto no menu,
  // sem precisar abrir um acordeão — são as telas mais acessadas por
  // qualquer papel (inclusive o obreiro comum), então cada clique a mais
  // pesa proporcionalmente mais aqui do que nas seções de gestão abaixo.
  {
    category: 'Início', // grupo solto: "Visão geral" (cargos de gestão), "Meu portal" (todos), calendário e manual
    flat: true,
    items: [
      // Visão geral = indicadores da área de cada cargo de gestão (lib/overview-roles). O obreiro comum e o candidato só têm o Meu portal.
      { href: '/dashboard', label: 'Visão geral', roles: ['admin', 'venerable', 'treasurer', 'secretary', 'hospitaller'] },
      // Candidato (profano em admissão) só tem o portal: meus débitos, meu cadastro, pagar.
      { href: '/dashboard/portal', label: 'Meu portal', roles: ['admin', 'venerable', 'treasurer', 'secretary', 'member', 'hospitaller', 'candidate'] },
      // Todo oficial também é obreiro — o calendário de sessões vale pra
      // todos, não só pra quem tem papel "member".
      // Pedir reembolso de gasto pago do próprio bolso (nota/recibo em anexo) e acompanhar. Candidato não pede.
      { href: '/dashboard/portal/reembolsos', label: 'Meus reembolsos', roles: ['venerable', 'treasurer', 'secretary', 'member', 'hospitaller'] },
      { href: '/dashboard/portal/secretaria', label: 'Calendário de sessões', roles: ['admin', 'venerable', 'treasurer', 'secretary', 'member', 'hospitaller'] },
      { href: '/manual', label: 'Manual & ajuda', roles: ['admin', 'venerable', 'treasurer', 'secretary', 'member', 'hospitaller'] },
    ],
  },
  // As 4 seções de gestão espelham os cargos da loja (mesma divisão que o
  // manual já usa por capítulo) — Secretaria concentra Membros/Cadastros/
  // Veneralato/Sessões/Social/Documentos, que antes viviam espalhados em
  // 3 categorias soltas ("Loja & cadastros", "Social", "Atividades").
  // Social: os quadros da loja — visíveis a todo obreiro (permissão 'social' da matriz),
  // não só à Secretaria. Ver comentário do recurso em lib/rbac.ts.
  {
    category: 'Social',
    items: [
      { href: '/dashboard/membros/quadro-social', label: 'Quadro social', roles: [], resource: 'social' },
      { href: '/dashboard/galeria-veneraveis', label: 'Galeria de Veneráveis', roles: [], resource: 'social' },
      { href: '/dashboard/quadro-gestao', label: 'Quadro da Gestão', roles: [], resource: 'social' },
      { href: '/dashboard/composicao', label: 'Composição da loja', roles: [], resource: 'social' },
    ],
  },
  // Os subgrupos são por TAREFA (o que a pessoa quer fazer), não por tipo de tela, e recolhem no menu.
  {
    category: 'Secretaria',
    subgroups: [
      {
        label: 'Irmãos',
        items: [
          { href: '/dashboard/membros', label: 'Membros', roles: ['admin', 'venerable', 'secretary', 'treasurer'] },
          // Processo de admissão (pré-proposta → iniciação): quem edita membros. Ver api/candidates/shared.ts.
          { href: '/dashboard/candidatos', label: 'Candidatos', roles: ['admin', 'venerable', 'secretary'] },
          { href: '/dashboard/cargos', label: 'Cargos', roles: ['admin', 'venerable', 'secretary'] },
          { href: '/dashboard/cadastros', label: 'Cadastros mestre', roles: ['admin', 'venerable', 'secretary'] },
        ],
      },
      {
        label: 'Sessões',
        items: [
          { href: '/dashboard/sessoes', label: 'Sessões', roles: ['admin', 'venerable', 'secretary'] },
          { href: '/dashboard/veneralato', label: 'Veneralato', roles: ['admin', 'venerable', 'secretary'] },
        ],
      },
      {
        label: 'Documentos',
        items: [
          { href: '/dashboard/documentos', label: 'Documentos', roles: ['admin', 'venerable', 'secretary', 'treasurer'] },
          { href: '/dashboard/comunicacao', label: 'Comunicação', roles: ['admin', 'venerable', 'secretary', 'treasurer'] },
        ],
      },
    ],
  },
  // Chancelaria: presença e visitantes. Visível a quem tem a permissão 'attendance' (Secretário, Venerável, Administrador
  // e o Chanceler — papel por cargo, sem acesso ao cadastro dos irmãos). Ver comentário do recurso em lib/rbac.ts.
  {
    category: 'Chancelaria',
    items: [
      { href: '/dashboard/chancelaria', label: 'Livro de presença', roles: [], resource: 'attendance' },
      { href: '/dashboard/sessoes/frequencia', label: 'Frequência às sessões', roles: [], resource: 'attendance' },
      { href: '/dashboard/visitantes', label: 'Visitantes', roles: [], resource: 'attendance' },
      { href: '/dashboard/certificados', label: 'Certificados de presença', roles: [], resource: 'attendance' },
    ],
  },
  {
    category: 'Tesouraria',
    subgroups: [
      {
        label: 'Lançar',
        items: [
          // Abre a tela de Contas com o formulário de lançamento aberto.
          { href: '/dashboard/contas/lancamento', label: 'Lançamento', roles: ['admin', 'venerable', 'treasurer'] },
          { href: '/dashboard/contas', label: 'Contas', roles: ['admin', 'venerable', 'treasurer'] },
          // Pedidos de reembolso dos irmãos: Tesouraria confere, Venerável autoriza, Tesouraria paga. Ver lib/reimbursement.ts.
          { href: '/dashboard/reembolsos', label: 'Reembolsos', roles: ['admin', 'venerable', 'treasurer'] },
        ],
      },
      {
        label: 'Cobrar e dar baixa',
        items: [
          { href: '/dashboard/cobrancas', label: 'Cobranças', roles: ['admin', 'treasurer'] },
          // Cobranças emitidas no Asaas: aguardando, vencidas, pagas e baixadas, saldo e tarifas.
          { href: '/dashboard/painel-cobranca', label: 'Painel de cobrança', roles: ['admin', 'treasurer'] },
          // Conferir os avisos "Já paguei" e dar baixa (quitar) ou recusar; também registra pagamento à mão.
          { href: '/dashboard/pagamentos', label: 'Baixa de pagamentos', roles: ['admin', 'treasurer'] },
          { href: '/dashboard/creditos', label: 'Créditos dos irmãos', roles: ['admin', 'treasurer'] },
          { href: '/dashboard/relatorios/inadimplencia', label: 'Inadimplência (Art. 002)', roles: ['admin', 'venerable', 'treasurer'] },
          // Planos de pagamento das taxas de iniciação/elevação/exaltação (decisão do dono: os três). Ver lib/degree-fee.ts.
          { href: '/dashboard/taxas-de-grau', label: 'Taxas de grau', roles: ['admin', 'venerable', 'treasurer'] },
          // Irmãos bloqueados por comunicado à Potência (Art. 002) e o acordo de regularização. Ver lib/member-block.ts.
          { href: '/dashboard/acordos', label: 'Acordos (quitação e regularização)', roles: ['admin', 'venerable', 'treasurer'] },
        ],
      },
      {
        label: 'Banco e caixa',
        items: [
          // Tronco e Doações como categorias: só quem lança no caixa (o Hospitaleiro não tem acesso). Ver lib/funds.ts.
          { href: '/dashboard/hospitalaria/fundos', label: 'Fundos (Tronco e Doações)', roles: ['admin', 'venerable', 'treasurer'] },
          { href: '/dashboard/extratos', label: 'Extratos de contas', roles: ['admin', 'venerable', 'treasurer'] },
          { href: '/dashboard/transferencias', label: 'Transferências entre contas', roles: ['admin', 'venerable', 'treasurer'] },
          { href: '/dashboard/conciliacao-bancaria', label: 'Conciliação bancária', roles: ['admin', 'treasurer'] },
          // Trava o livro até um dia conferido com o banco; retificação só com a ciência do Venerável. Ver lib/ledger-lock.ts.
          { href: '/dashboard/conferencia', label: 'Conferência com o banco', roles: ['admin', 'venerable', 'treasurer'] },
        ],
      },
      {
        label: 'Cadastros',
        items: [
          { href: '/dashboard/cadastros-financeiros', label: 'Cadastros financeiros', roles: ['admin', 'venerable', 'treasurer'] },
        ],
      },
      {
        label: 'Relatórios',
        items: [
          // Índice numerado dos relatórios + 2 atalhos para os mais usados; os demais ficam só no índice e na busca (Ctrl+K).
          { href: '/dashboard/relatorios', label: 'Relatórios', roles: ['admin', 'venerable', 'treasurer'] },
          { href: '/dashboard/relatorios/contas-a-receber', label: 'Contas a receber', roles: ['admin', 'venerable', 'treasurer'] },
          { href: '/dashboard/relatorios/fechamento', label: 'Fechamento', roles: ['admin', 'venerable', 'treasurer'] },
        ],
      },
    ],
  },
  {
    category: 'Hospitalaria',
    items: [
      { href: '/dashboard/hospitalaria/irmaos', label: 'Irmãos (consulta)', roles: ['admin', 'venerable', 'hospitaller'] },
      { href: '/dashboard/hospitalaria/campanhas', label: 'Campanhas', roles: ['admin', 'venerable', 'hospitaller', 'treasurer'] },
      // Eventos (ágape, banquete…): Hospitaleiro organiza; Tesouraria cobra, lança gastos e encerra. Ver lib/lodge-event.ts.
      { href: '/dashboard/hospitalaria/eventos', label: 'Eventos', roles: ['admin', 'venerable', 'hospitaller', 'treasurer'] },
      { href: '/dashboard/portal/hospitalaria', label: 'Hospitalaria', roles: ['member'] },
    ],
  },
  {
    category: 'Administração',
    subgroups: [
      {
        label: 'A loja',
        items: [
          { href: '/dashboard/configuracoes', label: 'Configurações da loja', roles: ['admin', 'venerable'] },
          { href: '/dashboard/configuracoes/usuarios', label: 'Usuários & acessos', roles: ['admin'] },
          { href: '/dashboard/assinatura', label: 'Assinatura', roles: ['admin', 'venerable', 'treasurer'] },
          { href: '/dashboard/integracoes', label: 'Integrações', roles: ['admin'] },
        ],
      },
      {
        label: 'Dados',
        items: [
          { href: '/dashboard/configuracoes/importar', label: 'Importar cadastros', roles: ['admin', 'secretary'] },
          { href: '/dashboard/configuracoes/importar-financeiro', label: 'Importar backup financeiro', roles: ['admin', 'treasurer'] },
          { href: '/dashboard/auditoria', label: 'Auditoria', roles: [], resource: 'audit' },
        ],
      },
      {
        label: 'Bens da loja',
        items: [
          { href: '/dashboard/patrimonio', label: 'Patrimônio', roles: ['admin', 'venerable', 'treasurer'] },
          { href: '/dashboard/materiais', label: 'Materiais da loja', roles: [], resources: ['materials', 'inventory'] },
        ],
      },
    ],
  },
];

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const session = await auth();
  // Guarda de sessão: sem login (ex.: após "Sair" + voltar do navegador), volta
  // sempre para a tela de login em vez de mostrar conteúdo autenticado.
  if (!session?.user) {
    redirect('/login');
  }
  // 1º acesso com senha provisória: força a troca antes de entrar no painel.
  if (session.user.mustChangePassword) {
    redirect('/trocar-senha');
  }
  const lodgeId = session?.user?.lodgeId;
  const role = (session?.user?.role ?? 'member').toLowerCase();

  let lodgeName = 'Minha loja';
  let sub: {
    status: string;
    plan: string;
    trialEndsAt: Date | null;
    pastDueSince: Date | null;
    pendingPlan: string | null;
    pendingPlanEffectiveAt: Date | null;
  } | null = null;
  let art002DaysOverdue: number | null = null;
  let restrictionNotices: string[] = [];
  let blockInfo: { id: string; total: number; paid: number; remaining: number; installments: number; settled: boolean; settlement: boolean } | null = null;
  const memberId = session?.user?.memberId;
  if (lodgeId) {
    const data = await withTenant(String(lodgeId), async (db) => {
      const [lodge, subscription, dues] = await Promise.all([
        db.lodge.findUnique({ where: { id: String(lodgeId) }, select: { name: true, art002Enabled: true } }),
        db.subscription.findUnique({
          where: { lodgeId: String(lodgeId) },
          select: { status: true, plan: true, trialEndsAt: true, pastDueSince: true, pendingPlan: true, pendingPlanEffectiveAt: true },
        }),
        memberId ? getMemberDuesStatus(db, String(lodgeId), String(memberId)) : Promise.resolve(null),
      ]);
      // Irmão bloqueado (comunicado à Potência): mostra a ele o acordo de regularização.
      const block = memberId
        ? await db.memberBlock.findFirst({ where: { lodgeId: String(lodgeId), memberId: String(memberId), status: { in: ['open', 'settled'] } }, include: { items: true } })
        : null;
      // Restrições do cadastro com motivo (Regulamento Geral): o irmão sempre vê o motivo e o artigo.
      const restrictions = memberId
        ? await db.memberRestriction.findMany({ where: { lodgeId: String(lodgeId), memberId: String(memberId), status: 'active' }, orderBy: { startedAt: 'desc' } })
        : [];
      return { lodge, subscription, dues, block: block ? await summarizeBlock(db, block) : null, restrictions };
    });
    if (data.lodge?.name) lodgeName = data.lodge.name;
    sub = data.subscription;
    restrictionNotices = data.restrictions.map((r) => restrictionNotice(r));
    // Só avisa o próprio membro quando já cruzou o prazo do Art. 002 (60 dias)
    // e a loja tem a régua automática ligada; mensalidade em atraso mas ainda
    // dentro do prazo, ou loja com o Art. 002 desligado, não dispara o popup.
    if (data.block) {
      blockInfo = { id: data.block.id, total: data.block.total, paid: data.block.paid, remaining: data.block.remaining, installments: data.block.installments, settled: data.block.status === 'settled', settlement: data.block.kind === 'settlement' };
    } else if (isArt002Enabled(data.lodge) && data.dues && data.dues.daysOverdue > ART_002_THRESHOLD_DAYS) {
      art002DaysOverdue = data.dues.daysOverdue;
    }
  }

  // Server Component: roda 1× por request; Date.now() é determinístico no escopo
  // da request (falso-positivo da regra de impureza, que mira componentes cliente).
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();
  const trialEnds = sub?.trialEndsAt ? sub.trialEndsAt.getTime() : null;
  const trialDaysLeft = trialEnds ? Math.ceil((trialEnds - now) / (24 * 60 * 60 * 1000)) : 0;
  const isTrialing = sub?.status === 'trialing' && trialEnds !== null && trialEnds > now;
  const isActive = sub?.status === 'active';
  const access = subscriptionAccess(sub, now); // mesma regra que a API usa para travar escrita
  const trialExpired = access.reason === 'trial_expired';
  // Pagamento em atraso dentro dos 30 dias: o sistema segue liberado e só a Diretoria é avisada (faixa + popup a cada 10 min).
  const grace = ['admin', 'venerable', 'treasurer'].includes(role) ? pastDueGrace(sub, now) : null;
  const blocked = access.blocked; // inativo, trial expirado, etc.

  // Sem assinatura vigente: qualquer tela do painel mostra só a escolha do plano (ou o Sair). Os filhos nem são
  // renderizados. O dono da plataforma (superadmin) segue para o painel normal, para dar suporte.
  if (blocked && !session.user.viaSuperadmin) {
    return (
      <SubscriptionLockedShell lodgeName={lodgeName} userName={session.user.name ?? 'Usuário'}>
        <Alert variant="banner" intent="danger">
          {trialExpired
            ? 'Seu período de teste terminou. Assine um plano para continuar usando o Sigma Horus.'
            : access.reason === 'past_due_expired'
              ? 'O pagamento da assinatura está em atraso há mais de 30 dias e o sistema foi bloqueado. Atualize o cartão ou escolha um plano para continuar usando o Sigma Horus.'
              : 'Sua loja não possui uma assinatura ativa. Assine um plano para continuar usando o Sigma Horus.'}
        </Alert>
        <AssinaturaContent />
      </SubscriptionLockedShell>
    );
  }

  const fmtDate = (d: Date | null) =>
    d ? new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(d) : '';

  // Itens ligados a uma permissão da matriz (ex.: Auditoria) aparecem só para quem a tem.
  const allowedResources = new Set<string>();
  for (const resource of ['audit', 'materials', 'inventory', 'social', 'attendance'] as const) {
    if (await canLodgeAccessFor({ lodgeId: lodgeId ? String(lodgeId) : null, role, memberId: memberId ? String(memberId) : null }, resource, 'read')) allowedResources.add(resource);
  }
  const badges = lodgeId ? await loadNavBadges(String(lodgeId), role) : {};
  const visible = (i: NavEntry) =>
    i.resources ? i.resources.some((r) => allowedResources.has(r)) : i.resource ? allowedResources.has(i.resource) : i.roles.includes(role);

  const groups = NAV
    .map((g) => ({
      category: g.category,
      flat: g.flat ?? false,
      items: (g.items ?? []).filter(visible).map(({ href, label }) => ({ href, label, badge: badges[href] ?? null })),
      subgroups: (g.subgroups ?? [])
        .map((sg) => ({ label: sg.label, items: sg.items.filter(visible).map(({ href, label }) => ({ href, label, badge: badges[href] ?? null })) }))
        .filter((sg) => sg.items.length > 0),
    }))
    .filter((g) => g.items.length > 0 || g.subgroups.length > 0);

  return (
    <>
      {/* Aplica o tema salvo antes da pintura, só dentro do dashboard (evita flash). */}
      <script
        dangerouslySetInnerHTML={{
          __html: `try{var t=localStorage.getItem('sigma-theme');if(t==='light'||t==='system')document.documentElement.setAttribute('data-theme',t);}catch(e){}`,
        }}
      />
      <DashboardShell groups={groups} extraCommands={['admin', 'venerable', 'treasurer'].includes(role) ? REPORT_SEARCH_COMMANDS.map((c) => ({ ...c, group: 'Tesouraria › Relatórios' })) : []} lodgeName={lodgeName} userName={session?.user?.name ?? 'Usuário'} role={role} art002DaysOverdue={art002DaysOverdue}>
      {blocked ? (
        <Alert variant="banner" intent="danger">
          {trialExpired
            ? 'Seu período de teste terminou. Assine um plano para continuar usando o Sigma Horus.'
            : 'Sua loja não possui uma assinatura ativa.'}{' '}
          <a href="/dashboard/assinatura" className="font-medium underline hover:text-rose-100">Assinar agora</a>
        </Alert>
      ) : grace ? (
        <Alert variant="banner" intent="warn">
          O pagamento da assinatura do Sigma Horus não foi aprovado. Faltam {grace.daysLeft} {grace.daysLeft === 1 ? 'dia' : 'dias'} para o bloqueio do sistema.{' '}
          <a href="/dashboard/assinatura" className="font-medium underline">Regularizar</a>
        </Alert>
      ) : isTrialing ? (
        <div className="border-b border-gold/30 bg-gold/10 px-6 py-3 text-center text-sm text-gold">
          Período de teste: {trialDaysLeft} {trialDaysLeft === 1 ? 'dia restante' : 'dias restantes'}.{' '}
          <a href="/dashboard/assinatura" className="font-medium underline hover:text-gold-light">Escolher plano</a>
        </div>
      ) : isActive && sub?.pendingPlan ? (
        <Alert variant="banner" intent="info">
          Downgrade agendado para {fmtDate(sub.pendingPlanEffectiveAt)}. Você mantém o plano atual até lá.
        </Alert>
      ) : null}
      {grace ? <PastDuePopup daysLeft={grace.daysLeft} endsAt={grace.endsAt.toISOString()} /> : null}
      {blockInfo ? (
        <Alert variant="banner" intent="danger">
          {blockInfo.settled
            ? (blockInfo.settlement
              ? 'As suas dívidas com a Loja estão quitadas. A regularização do cadastro (ou o Placet) é tratada com o Venerável Mestre.'
              : 'Seu acordo de regularização está quitado. Aguarde o Venerável Mestre liberar o seu cadastro.')
            : `Seu cadastro está bloqueado por comunicação à Potência (Art. 002). ${blockInfo.settlement ? 'Para quitar as suas dívidas com a Loja, pague o acordo' : 'Para voltar, quite o acordo de regularização'}: total ${brl(blockInfo.total)}, pago ${brl(blockInfo.paid)}, saldo ${brl(blockInfo.remaining)}${blockInfo.installments > 1 ? ` (em até ${blockInfo.installments} parcelas)` : ' (à vista)'}. Procure o Tesoureiro ou o Venerável Mestre.`}{' '}
          <a href={`/dashboard/acordos/${blockInfo.id}/termo`} className="font-medium underline hover:text-rose-100">Ver e assinar o termo de acordo</a>
        </Alert>
      ) : null}
      {restrictionNotices.map((text) => (
        <Alert key={text} variant="banner" intent="warn">{text}</Alert>
      ))}
      {children}
      </DashboardShell>
    </>
  );
}
