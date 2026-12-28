import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { MotionConfig } from 'motion/react';
import { AnimateUIProvider } from '@animate-ui/react/provider';
import { useQuery } from '@tanstack/react-query';
import { Shell } from '@/components/Shell';
import { QuickAddProvider } from '@/components/QuickAdd';
import { SkeletonRows } from '@/components/common';
import { Overview } from '@/pages/Overview';
import { api, ApiError } from '@/lib/api';
import { ChunkBoundary, lazyChunk } from '@/lib/chunk';
import { t } from '@/lib/i18n';
import { useAccounts, useMe } from '@/lib/queries';
import { useApplyTheme } from '@/lib/theme';
import { RM_TEMPO } from '@/lib/motion';
import { Toaster } from '@/lib/toast';

const loadAuth = () => import('@/pages/Auth');
const Invite = lazyChunk(loadAuth, 'Invite');
const Login = lazyChunk(loadAuth, 'Login');
const Setup = lazyChunk(loadAuth, 'Setup');
const Accounts = lazyChunk(() => import('@/pages/Accounts'), 'Accounts');
const Catalog = lazyChunk(() => import('@/pages/Catalog'), 'Catalog');
const Drafts = lazyChunk(() => import('@/pages/Drafts'), 'Drafts');
const Import = lazyChunk(() => import('@/pages/Import'), 'Import');
const Onboarding = lazyChunk(() => import('@/pages/Onboarding'), 'Onboarding');
const Reports = lazyChunk(() => import('@/pages/Reports'), 'Reports');
const Reimbursements = lazyChunk(() => import('@/pages/Reimbursements'), 'Reimbursements');
const Settings = lazyChunk(() => import('@/pages/Settings'), 'Settings');
const SubscriptionDetail = lazyChunk(() => import('@/pages/SubscriptionDetail'), 'SubscriptionDetail');
const Subscriptions = lazyChunk(() => import('@/pages/Subscriptions'), 'Subscriptions');
const Transactions = lazyChunk(() => import('@/pages/Transactions'), 'Transactions');

const pageFallback = <div className="mx-auto max-w-[600px] p-10"><SkeletonRows rows={3} /></div>;
const redirect = (to: string) => <><Navigate to={to} replace />{pageFallback}</>;

export function App() {
  const loc = useLocation();
  const me = useMe();
  const setup = useQuery({ queryKey: ['setup'], queryFn: () => api.get<{ needsSetup: boolean }>('/api/setup'), enabled: me.isError });
  const reduce = useApplyTheme(me.data?.settings.theme, me.data?.settings.reduceMotion, me.data?.settings.glassTint);
  useEffect(() => {
    document.title = t.app.name;
  }, []);
  const providers = (node: React.ReactNode) => (
    <MotionConfig reducedMotion={reduce ? 'always' : 'user'}>
      <AnimateUIProvider reducedMotion={reduce ? 'always' : 'user'} tempo={reduce ? RM_TEMPO : undefined}>
        <ChunkBoundary fallback={pageFallback}>{node}</ChunkBoundary>
        <Toaster />
      </AnimateUIProvider>
    </MotionConfig>
  );
  if (loc.pathname.startsWith('/invite/')) return providers(<Routes><Route path="/invite/:token" element={<Invite />} /></Routes>);
  if (me.isPending) return providers(pageFallback);
  if (me.isError) {
    const unauth = me.error instanceof ApiError && me.error.status === 401;
    if (!unauth) return providers(<div className="p-10 text-center text-text-2">{me.error.message}</div>);
    if (!setup.data) return providers(pageFallback);
    return providers(
      <Routes>
        <Route path="/setup" element={setup.data.needsSetup ? <Setup /> : redirect('/login')} />
        <Route path="/login" element={setup.data.needsSetup ? redirect('/setup') : <Login />} />
        <Route path="*" element={redirect(setup.data.needsSetup ? '/setup' : '/login')} />
      </Routes>,
    );
  }
  return providers(
    <QuickAddProvider>
      <Shell reduceMotion={reduce}>
        {!me.data.user.onboarded ? <OnboardingGate /> : (
          <ChunkBoundary fallback={pageFallback}>
            <Routes>
              <Route path="/" element={<Overview />} />
              <Route path="/subscriptions" element={<Subscriptions />} />
              <Route path="/subscriptions/:id" element={<SubscriptionDetail />} />
              <Route path="/drafts" element={<Drafts />} />
              <Route path="/transactions" element={<Transactions />} />
              <Route path="/reports" element={<Reports />} />
              <Route path="/reimbursements" element={me.data.settings.reimbursementsEnabled ? <Reimbursements /> : redirect('/settings?section=personal')} />
              <Route path="/catalog" element={<Catalog />} />
              <Route path="/accounts" element={<Accounts />} />
              <Route path="/import" element={<Import />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="*" element={redirect('/')} />
            </Routes>
          </ChunkBoundary>
        )}
      </Shell>
    </QuickAddProvider>,
  );
}
function OnboardingGate() {
  const accounts = useAccounts();
  if (!accounts.data) return pageFallback;
  return (
    <ChunkBoundary fallback={pageFallback}>
      <Onboarding hasAccounts={accounts.data.items.length > 0} />
    </ChunkBoundary>
  );
}
