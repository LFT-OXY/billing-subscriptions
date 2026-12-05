# 目录结构（前端）

```
src/
├── main.tsx  App.tsx       # 入口：QueryClient、路由、主题；未登录走 /setup /login /invite/:token
├── index.css               # 设计令牌（唯一来源）→ 映射到 shadcn 主题变量与 Tailwind 颜色
├── components/
│   ├── ui/                 # shadcn（base-nova，Base UI 底层）生成，再由 Animate UI CLI 改接动效原语；按设计规范改过样式
│   ├── common.tsx          # 共用：PageHeader、Card、StatusTag/PeriodTag、SubIcon、Money、RollingCount、EmptyState、ErrorState、SkeletonRows、Field、Select、Segmented、ConfirmDialog、CategoryOptions（分类下拉选项，所有分类 `<select>` 共用）、dateTime（时间戳显示格式）
│   ├── Shell.tsx           # 顶部悬浮胶囊（桌面）、底部胶囊标签栏（手机）、提醒、头像菜单、页面转场
│   ├── QuickAdd.tsx        # 记一笔（全局弹出层，useQuickAdd().open()）
│   └── Wallet.tsx          # 钱包式叠放卡片
├── pages/                  # 每页一个文件
└── lib/                    # api.ts、queries.ts、types.ts、i18n.ts、toast.tsx、theme.ts、motion.ts、fly.ts
shared/i18n/zh-CN.ts、zh-CN-ui.ts   # 消息目录（前后端共用）
```

- 新页面放 `src/pages/`，在 `App.tsx` 加路由；需要出现在导航里的只有总览、订阅、草稿箱、交易四项（其余放头像菜单）。
- `src/components/ui/` 下的文件由 CLI 生成：重新 `shadcn add --overwrite` 会冲掉样式与 Animate UI 改接，之后要重跑 `pnpm dlx @animate-ui/cli@latest animate all` 并重新套样式。
- `cn` 直接从 `cn` 包导入（`import { cn } from 'cn'`），没有 `src/lib/utils.ts`；`components.json` 的 `aliases.utils` 指向 `"cn"`，`shadcn add` 生成的组件因此也从包导入（工单 13 与 ebf0ce9）。
