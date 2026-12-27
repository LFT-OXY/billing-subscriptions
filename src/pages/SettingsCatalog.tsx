import { Link } from 'react-router';
import { ChevronRight } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { Card } from '@/components/common';
import { Row } from '@/pages/SettingsShared';
import { t } from '@/lib/i18n';

const st = t.ui.settings;

/** 分类管理已迁到「分类与商户」页，这里只留入口 */
export function CatalogEntry() {
  return (
    <Card>
      <Row label={st.categories} hint={st.categoriesLead}>
        <Link to="/catalog?tab=categories" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>{st.openCatalog}<ChevronRight aria-hidden /></Link>
      </Row>
    </Card>
  );
}
