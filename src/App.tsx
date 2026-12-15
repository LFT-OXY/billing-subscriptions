import { useEffect } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { MotionConfig } from 'motion/react';
import { AnimateUIProvider } from '@animate-ui/react/provider';
import { useQuery } from '@tanstack/react-query';
import { Shell } from '@/components/Shell';
import { QuickAddProvider } from '@/components/QuickAdd';
import { SkeletonRows } from '@/components/common';
import { Accounts } from '@/pages/Accounts';
import { Invite, Login, Setup } from '@/pages/Auth';
import { Catalog } from '@/pages/Catalog';
import { Drafts } from '@/pages/Drafts';
import { Import } from '@/pages/Import';
import { Onboarding } from '@/pages/Onboarding';
import { Overview } from '@/pages/Overview';
import { Reports } from '@/pages/Reports';
import { Reimbursements } from '@/pages/Reimbursements';
import { Settings } from '@/pages/Settings';
import { SubscriptionDetail } from '@/pages/SubscriptionDetail';
import { Subscriptions } from '@/pages/Subscriptions';
import { Transactions } from '@/pages/Transactions';
import { api, ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useAccounts, useMe } from '@/lib/queries';
import { useApplyTheme } from '@/lib/theme';
import { RM_TEMPO } from '@/lib/motion';
import { Toaster } from '@/lib/toast';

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
        {node}
        <Toaster />
      </AnimateUIProvider>
    </MotionConfig>
  );
  if (loc.pathname.startsWith('/invite/')) return providers(<Routes><Route path="/invite/:token" element={<Invite />} /></Routes>);
  if (me.isPending) return providers(<div className="mx-auto max-w-[600px] p-10"><SkeletonRows rows={3} /></div>);
  if (me.isError) {
    const unauth = me.error instanceof ApiError && me.error.status === 401;
    if (!unauth) return providers(<div className="p-10 text-center text-text-2">{me.error.message}</div>);
    if (!setup.data) return providers(null);
    return providers(
      <Routes>
        <Route path="/setup" element={setup.data.needsSetup ? <Setup /> : <Navigate to="/login" replace />} />
        <Route path="/login" element={setup.data.needsSetup ? <Navigate to="/setup" replace /> : <Login />} />
        <Route path="*" element={<Navigate to={setup.data.needsSetup ? '/setup' : '/login'} replace />} />
      </Routes>,
    );
  }
  return providers(
    <QuickAddProvider>
      <Shell reduceMotion={reduce}>
        {!me.data.user.onboarded ? <OnboardingGate /> : (
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/subscriptions" element={<Subscriptions />} />
            <Route path="/subscriptions/:id" element={<SubscriptionDetail />} />
            <Route path="/drafts" element={<Drafts />} />
            <Route path="/transactions" element={<Transactions />} />
            <Route path="/reports" element={<Reports />} />
            <Route path="/reimbursements" element={me.data.settings.reimbursementsEnabled ? <Reimbursements /> : <Navigate to="/settings?section=personal" replace />} />
            <Route path="/catalog" element={<Catalog />} />
            <Route path="/accounts" element={<Accounts />} />
            <Route path="/import" element={<Import />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        )}
      </Shell>
    </QuickAddProvider>,
  );
}
function OnboardingGate() {
  const accounts = useAccounts();
  if (!accounts.data) return null;
  return <Onboarding hasAccounts={accounts.data.items.length > 0} />;
}
