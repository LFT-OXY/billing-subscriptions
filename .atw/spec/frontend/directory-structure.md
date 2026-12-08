# 目录结构（前端）

```
src/
├── main.tsx  App.tsx       # 入口：QueryClient、路由、主题；未登录走 /setup /login /invite/:token
├── index.css               # 设计令牌（唯一来源）→ 映射到 shadcn 主题变量与 Tailwind 颜色
├── components/
│   ├── ui/                 # shadcn（base-nova，Base UI 底层）生成，再由 Animate UI CLI 改接动效原语；按设计规范改过样式
│   ├── common.tsx          # 共用：PageHeader、Card、StatusTag/PeriodTag、SubIcon、Money、RollingCount、EmptyState、ErrorState、SkeletonRows、Field、Segmented、ConfirmDialog、categoryItems（分类下拉的选项数据，所有分类下拉 `Select`（`ui/select.tsx`）共用；`withParent` 让收起时显示「父类 · 子类」，规则行打开）、dateTime（时间戳显示格式）
│   ├── Shell.tsx           # 顶部悬浮胶囊（桌面）、底部胶囊标签栏（手机）、提醒、头像菜单、页面转场
│   ├── QuickAdd.tsx        # 记一笔（全局弹出层，useQuickAdd().open()）
│   └── Wallet.tsx          # 钱包式叠放卡片
├── pages/                  # 每页一个文件
└── lib/                    # api.ts、queries.ts、types.ts、i18n.ts、toast.tsx、theme.ts、motion.ts、fly.ts、intro.ts（开场阶段与会话标记）
shared/i18n/zh-CN.ts、zh-CN-ui.ts、zh-CN-notify.ts   # 消息目录（前后端共用）
```

- `dev/`：开发承载页（如 `dev/rank-bars.html`），只在 `pnpm dev:web` 下按路径打开，给还没有页面使用的共用组件截图取证；`vite.config.ts` 只以 `index.html` 为入口，所以不进生产构建。不要在这里放产品功能。（例：`dev/glass-card.html` 在开场接入前给 `GlassCard` 大卡档取证。）
- 前端组件测试（导入 `@/` 组件，需要 JSX / DOM 类型）放 `tests/`，用 `react-dom/server` 的 `renderToStaticMarkup` 渲染后断言；类型检查归 `tsconfig.app.json`（把文件加进其 `include`），同时从 `tsconfig.server.json` 的 `exclude` 排除，排除行上用注释写原因（底线守卫要求例外写在该行上）。`vitest.config.ts` 已配 `@` 别名。参考 `tests/rank-bars.test.ts`。
- 新页面放 `src/pages/`，在 `App.tsx` 加路由；桌面顶部胶囊是总览、订阅、草稿箱、交易、统计五项；手机底部标签栏仍是总览、订阅、草稿箱、交易四项加中间「＋」，统计放头像菜单（P2 起，见 design-system.md）；其余页面放头像菜单。
- `src/components/ui/` 下的文件由 CLI 生成：重新 `shadcn add --overwrite` 会冲掉样式与 Animate UI 改接，之后要重跑 `pnpm dlx @animate-ui/cli@latest animate all` 并重新套样式。
- `cn` 直接从 `cn` 包导入（`import { cn } from 'cn'`），没有 `src/lib/utils.ts`；`components.json` 的 `aliases.utils` 指向 `"cn"`，`shadcn add` 生成的组件因此也从包导入（工单 13 与 ebf0ce9）。
