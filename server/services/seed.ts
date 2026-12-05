import { randomUUID } from 'node:crypto';
import type { DB } from '../db/index.ts';
import { categories } from '../db/schema.ts';

// 内置两级分类（来自原型）；builtinKey 便于引用，用户可改名、增删
export const BUILTIN_CATEGORIES: [key: string, name: string, parent: string | null, kind?: 'expense' | 'income'][] = [
  ['food', '餐饮', null, 'expense'], ['food-delivery', '外卖', 'food'], ['food-coffee', '咖啡茶饮', 'food'], ['food-grocery', '买菜', 'food'], ['food-dining', '正餐', 'food'],
  ['transport', '交通', null, 'expense'], ['transport-metro', '地铁公交', 'transport'], ['transport-taxi', '打车', 'transport'], ['transport-bike', '单车', 'transport'],
  ['shopping', '购物', null, 'expense'], ['shopping-online', '网购', 'shopping'], ['shopping-store', '便利店', 'shopping'], ['shopping-digital', '数码', 'shopping'], ['shopping-home', '家居', 'shopping'],
  ['housing', '居住', null, 'expense'], ['housing-rent', '房租', 'housing'], ['housing-utility', '水电燃气', 'housing'],
  ['digital', '数字订阅', null, 'expense'], ['digital-video', '影音会员', 'digital'], ['digital-cloud', '云服务与软件', 'digital'], ['digital-game', '游戏', 'digital'],
  ['insurance', '保险', null, 'expense'], ['insurance-health', '医疗险', 'insurance'],
  ['income', '收入', null, 'income'], ['income-salary', '工资', 'income'], ['income-gift', '红包', 'income'], ['income-other', '其他收入', 'income'],
];

export function seedLedgerDefaults(db: DB, ledgerId: string) {
  const ids = new Map<string, string>();
  BUILTIN_CATEGORIES.forEach(([key, name, parent, kind], i) => {
    const id = randomUUID();
    ids.set(key, id);
    const parentKind = parent ? BUILTIN_CATEGORIES.find((c) => c[0] === parent)![3] : kind;
    db.insert(categories).values({ id, ledgerId, name, parentId: parent ? ids.get(parent)! : null, kind: parentKind!, sort: i, builtinKey: key }).run();
  });
}
