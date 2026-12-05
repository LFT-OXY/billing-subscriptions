import { randomUUID } from 'node:crypto';
import type { DB } from '../db/index.ts';
import { ledgers, userSettings, users } from '../db/schema.ts';
import { hashPassword } from '../auth/password.ts';
import { seedLedgerDefaults } from './seed.ts';

export function createUserWithLedger(db: DB, input: { username: string; password: string; role: 'admin' | 'user' }) {
  return db.transaction(() => {
    const user = db.insert(users).values({ id: randomUUID(), username: input.username, passwordHash: hashPassword(input.password), role: input.role }).returning().get();
    const ledger = db.insert(ledgers).values({ id: randomUUID(), ownerUserId: user.id, name: input.username }).returning().get();
    db.insert(userSettings).values({ userId: user.id }).run();
    seedLedgerDefaults(db, ledger.id);
    return { user, ledger };
  });
}
