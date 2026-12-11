import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SUBSCRIPTION_ICON_KEYS, SUBSCRIPTION_ICON_PRESETS, matchSubscriptionIcon, resolveSubscriptionIcon } from '../shared/subscription-icons.ts';
import { SubIcon } from '@/components/common';

describe('共享订阅图标契约', () => {
  it('预设键唯一、品牌与语义可枚举，保留已有键', () => {
    expect(SUBSCRIPTION_ICON_KEYS).toContain('openai');
    expect(SUBSCRIPTION_ICON_KEYS).toContain('semantic:home');
    expect(SUBSCRIPTION_ICON_KEYS).toContain('home');
    expect(new Set(SUBSCRIPTION_ICON_KEYS).size).toBe(SUBSCRIPTION_ICON_KEYS.length);
    expect(SUBSCRIPTION_ICON_PRESETS.some(x => x.group === 'semantic')).toBe(true);
    expect(SUBSCRIPTION_ICON_PRESETS.some(x => x.group === 'brand')).toBe(true);
  });
  it('自动匹配优先品牌、再名称语义、再分类；其余用几何徽章', () => {
    expect(matchSubscriptionIcon('ChatGPT Plus', '住房')).toBe('openai');
    expect(matchSubscriptionIcon('房租')).toBe('semantic:home');
    expect(matchSubscriptionIcon('私教课', '健身')).toBe('semantic:fitness');
    expect(matchSubscriptionIcon('Something unique')).toBe('semantic:badge');
  });
  it('预设、上传与 HTTPS 图片编码解析，非法协议回退自动匹配', () => {
    expect(resolveSubscriptionIcon('claude', 'ChatGPT')).toEqual({ key: 'claude', image: null });
    expect(resolveSubscriptionIcon('upload:abc-123', 'ChatGPT')).toEqual({ key: 'openai', image: '/api/subscription-icons/abc-123' });
    expect(resolveSubscriptionIcon('url:https://example.com/icon.png', 'ChatGPT')).toEqual({ key: 'openai', image: 'https://example.com/icon.png' });
    for (const icon of ['', 'unknown', 'url:http://example.com/x', 'url:javascript:alert(1)', 'url:data:image/svg+xml,x', 'url:https://', 'upload:../x']) expect(resolveSubscriptionIcon(icon, 'ChatGPT')).toEqual({ key: 'openai', image: null });
  });
});

describe('SubIcon 外部渲染契约', () => {
  it('旧调用方式渲染矢量图，尺寸和共享元素仍可传入', () => {
    const html = renderToStaticMarkup(createElement(SubIcon, { name: 'ChatGPT', size: 60, layoutId: 'sub-icon-a' }));
    expect(html).toContain('<svg');
    expect(html).toContain('width:60px');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('>G<');
  });
  it('图片无来源泄漏、延迟加载、裁切并保留加载前的矢量兜底', () => {
    const html = renderToStaticMarkup(createElement(SubIcon, { name: 'ChatGPT', icon: 'url:https://example.com/icon.png' }));
    expect(html).toContain('<img');
    expect(html).toContain('referrerPolicy="no-referrer"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('object-cover');
    expect(html).toContain('<svg');
  });
});
