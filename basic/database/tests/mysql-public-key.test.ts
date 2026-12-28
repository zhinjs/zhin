import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MySQLDialect, type MySQLDialectConfig } from '../src/dialects/mysql.js';

const driver = vi.hoisted(() => ({ createConnection: vi.fn(), createPool: vi.fn() }));
vi.mock('mysql2/promise', () => driver);

const account = { user: 'zhin', password: 'zhin', database: 'zhin' };

describe('MySQL server public key retrieval', () => {
  beforeEach(() => {
    const execute = async () => [[{ v: '8.4.0' }], []];
    driver.createConnection.mockReset().mockResolvedValue({ execute, on: () => undefined });
    driver.createPool.mockReset().mockReturnValue({ execute });
  });

  /** Options each mode hands to mysql2. */
  async function driverOptions(config: MySQLDialectConfig): Promise<Array<Record<string, unknown>>> {
    await new MySQLDialect({ ...account, ...config }).connect();
    await new MySQLDialect({ ...account, ...config, pool: { max: 1 } }).connect();
    return [driver.createConnection.mock.calls[0]![0], driver.createPool.mock.calls[0]![0]];
  }

  it.each([
    {},
    { host: 'localhost' },
    { host: '127.0.0.1' },
    { host: '::1' },
    { allowPublicKeyRetrieval: undefined },
    { uri: 'mysql://zhin:zhin@127.0.0.1:3307/zhin' },
    { uri: 'mysql://zhin:zhin@[::1]/zhin' },
  ])('is allowed on loopback: %o', async config => {
    for (const options of await driverOptions(config)) expect(options.allowPublicKeyRetrieval).toBe(true);
  });

  it.each([
    { host: 'mysql' },
    { host: '10.0.0.5' },
    { host: '127.0.0.1.example.com' },
    { uri: 'mysql://zhin:zhin@db.example.com/zhin' },
    { host: 'mysql', uri: 'mysql://zhin:zhin@127.0.0.1/zhin' },
    { uri: 'mysql://zhin:zhin@127.0.0.1/zhin?allowPublicKeyRetrieval=false' },
    { stream: (() => undefined) as never },
  ])('keeps the driver default elsewhere: %o', async config => {
    for (const options of await driverOptions(config)) expect(options).not.toHaveProperty('allowPublicKeyRetrieval');
  });

  it('names the driver error and the remedies when the key is refused', async () => {
    driver.createConnection.mockRejectedValue(Object.assign(new Error('refused'), { code: 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' }));
    await expect(new MySQLDialect({ ...account, host: 'mysql' }).connect())
      .rejects.toThrow(/PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED.*ssl.*allowPublicKeyRetrieval: true/u);
  });

  it('respects an explicit setting', async () => {
    for (const options of await driverOptions({ host: '127.0.0.1', allowPublicKeyRetrieval: false })) expect(options.allowPublicKeyRetrieval).toBe(false);
    driver.createConnection.mockClear();
    driver.createPool.mockClear();
    for (const options of await driverOptions({ host: 'mysql', allowPublicKeyRetrieval: true })) expect(options.allowPublicKeyRetrieval).toBe(true);
  });
});
