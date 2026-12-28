import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { MotionConfig } from 'motion/react';
import { AnimateUIProvider } from '@animate-ui/react/provider';
import { useQuery } from '@tanstack/react-query';
import { Shell } from '@/components/Shell';
import { QuickAddProvider } from '@/components/QuickAdd';
import { SkeletonRows } from '@/components/common';
import { Overview } from '@/pages/Overview';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useAccounts, useMe } from '@/lib/queries';
import { useApplyTheme } from '@/lib/theme';
import { RM_TEMPO } from '@/lib/motion';
import { Toaster } from '@/lib/toast';

const Accounts = lazy(() => import('@/pages/Accounts').then((m) => ({ default: m.Accounts })));
const Invite = lazy(() => import('@/pages/Auth').then((m) => ({ default: m.Invite })));
const Login = lazy(() => import('@/pages/Auth').then((m) => ({ default: m.Login })));
const Setup = lazy(() => import('@/pages/Auth').then((m) => ({ default: m.Setup })));
const Catalog = lazy(() => import('@/pages/Catalog').then((m) => ({ default: m.Catalog })));
const Drafts = lazy(() => import('@/pages/Drafts').then((m) => ({ default: m.Drafts })));
const Import = lazy(() => import('@/pages/Import').then((m) => ({ default: m.Import })));
const Onboarding = lazy(() => import('@/pages/Onboarding').then((m) => ({ default: m.Onboarding })));
const Reports = lazy(() => import('@/pages/Reports').then((m) => ({ default: m.Reports })));
const Reimbursements = lazy(() => import('@/pages/Reimbursements').then((m) => ({ default: m.Reimbursements })));
const Settings = lazy(() => import('@/pages/Settings').then((m) => ({ default: m.Settings })));
const SubscriptionDetail = lazy(() => import('@/pages/SubscriptionDetail').then((m) => ({ default: m.SubscriptionDetail })));
const Subscriptions = lazy(() => import('@/pages/Subscriptions').then((m) => ({ default: m.Subscriptions })));
const Transactions = lazy(() => import('@/pages/Transactions').then((m) => ({ default: m.Transactions })));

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
        <Suspense fallback={pageFallback}>{node}</Suspense>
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
          <Suspense fallback={pageFallback}>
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
          </Suspense>
        )}
      </Shell>
    </QuickAddProvider>,
  );
}
function OnboardingGate() {
  const accounts = useAccounts();
  if (!accounts.data) return pageFallback;
  return (
    <Suspense fallback={pageFallback}>
      <Onboarding hasAccounts={accounts.data.items.length > 0} />
    </Suspense>
  );
}
