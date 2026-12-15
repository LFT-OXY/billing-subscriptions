import { afterEach, describe, expect, it } from 'vitest';
import { getSettings, updateSettings } from '../server/services/accounts-admin.ts';
import { createTestEnv, type TestEnv } from './fixtures/env.ts';

const environments: TestEnv[] = [];
afterEach(() => {
  for (const env of environments.splice(0)) env.db.$client.close();
});
const environment = () => {
  const env = createTestEnv();
  environments.push(env);
  return env;
};

describe('公司报销设置', () => {
  it('新用户默认关闭，更新其他设置不会开启公司报销', () => {
    const env = environment();
    expect(getSettings(env.db, env.user.id)).toHaveProperty('reimbursementsEnabled', false);
    updateSettings(env.db, env.user.id, { theme: 'dark' });
    expect(getSettings(env.db, env.user.id)).toHaveProperty('reimbursementsEnabled', false);
  });
});
