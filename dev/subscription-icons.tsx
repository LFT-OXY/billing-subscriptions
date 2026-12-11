import { createRoot } from 'react-dom/client';
import { SubIcon } from '@/components/common';
import { SUBSCRIPTION_ICON_PRESETS } from '@shared/subscription-icons.ts';
import '@/index.css';

const dark = new URLSearchParams(location.search).get('theme') === 'dark';
document.documentElement.classList.toggle('dark', dark);
createRoot(document.getElementById('root')!).render(
  <main className="mx-auto max-w-5xl p-8">
    <div className="grid grid-cols-2 gap-6 sm:grid-cols-4">
      {SUBSCRIPTION_ICON_PRESETS.map(p => <div key={p.key} className="flex items-center gap-3 py-3"><SubIcon name={p.label} icon={p.key} size={60} /><span className="text-[15px]">{p.label}</span></div>)}
    </div>
    <div data-image-fallback className="mt-8 flex gap-6">
      <SubIcon name="ChatGPT" icon="url:https://example.invalid/icon.png" size={60} />
      <SubIcon name="ChatGPT" icon="url:http://example.invalid/icon.png" size={60} />
      <SubIcon name="ChatGPT" icon="upload:missing-icon" size={60} />
    </div>
  </main>,
);
