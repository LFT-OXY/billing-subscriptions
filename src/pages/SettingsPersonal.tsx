import { Link } from 'react-router';
import { buttonVariants } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Card, CardTitle, Segmented } from '@/components/common';
import { Select } from '@/components/ui/select';
import { GlassCard } from '@/components/GlassCard';
import { Row, useApiMutation } from '@/pages/SettingsShared';
import { api } from '@/lib/api';
import { t } from '@/lib/i18n';
import { useMe } from '@/lib/queries';
import type { Me } from '@/lib/types';
import { GLASS_TINTS } from '@shared/settings.ts';

const st = t.ui.settings;
const TIMEZONES = ['Asia/Shanghai', 'Asia/Hong_Kong', 'Asia/Taipei', 'Asia/Tokyo', 'Asia/Singapore', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'America/Los_Angeles', 'Australia/Sydney', 'UTC'];

export function Personal({ me }: { me: Me }) {
  const save = useApiMutation((x: Partial<Me['settings']>) => api.put('/api/me/settings', x));
  const reimbursementSetting = useApiMutation((enabled: boolean) => api.put('/api/me/settings', { reimbursementsEnabled: enabled }), undefined, { queryKey: ['me'] });
  const refreshing = useMe().isFetching;
  const s = me.settings;
  const zones = TIMEZONES.includes(s.timezone) ? TIMEZONES : [s.timezone, ...TIMEZONES];
  return (
    <Card>
      <CardTitle>{st.personal}</CardTitle>
      <Row label={st.theme}>
        <Segmented label={st.theme} value={s.theme} onChange={(theme) => save.mutate({ theme })} options={(['light', 'dark', 'system'] as const).map((k) => ({ value: k, label: st.themes[k] }))} />
      </Row>
      <Row label={st.glassTint} hint={st.glassTintHint}>
        <Segmented label={st.glassTint} value={s.glassTint} onChange={(glassTint) => save.mutate({ glassTint })} options={GLASS_TINTS.map((k) => ({ value: k, label: st.glassTints[k] }))} />
      </Row>
      <div className="lg-stage lg-halo mb-3.5 h-[176px]" data-glass-preview>
        <GlassCard size="preview" />
      </div>
      <Row label={st.reduceMotion} hint={st.reduceMotionHint}><Switch checked={s.reduceMotion} onCheckedChange={(v) => save.mutate({ reduceMotion: v })} aria-label={st.reduceMotion} /></Row>
      <Row label={st.reimbursements} hint={st.reimbursementsHint} note={st.reimbursementsNote}>
        {s.reimbursementsEnabled && <Link to="/reimbursements" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>{st.openReimbursements}</Link>}
        <Switch checked={s.reimbursementsEnabled} disabled={reimbursementSetting.isPending || refreshing} onCheckedChange={(enabled) => reimbursementSetting.mutate(enabled)} aria-label={st.reimbursements} />
      </Row>
      <Row label={st.timezone} hint={st.timezoneHint}>
        <Select aria-label={st.timezone} className="h-10 w-auto" value={s.timezone} onValueChange={(v) => save.mutate({ timezone: v })} items={zones.map((z) => ({ value: z, label: z }))} />
      </Row>
    </Card>
  );
}
