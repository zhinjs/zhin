import { retryRelationalOperation } from '../src/index.js';

describe('retryRelationalOperation', () => {
  it.each([
    ['MySQL deadlock', { code: 'ER_LOCK_DEADLOCK', errno: 1213 }],
    ['MariaDB snapshot write conflict', { code: 'ER_CHECKREAD', errno: 1020 }],
    ['PostgreSQL serialization failure', { code: '40001' }],
  ])('replays the operation after a %s', async (_name, fields) => {
    const operation = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('conflict'), fields))
      .mockResolvedValueOnce('done');
    await expect(retryRelationalOperation(operation)).resolves.toBe('done');
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it('does not replay other database errors', async () => {
    const operation = vi.fn().mockRejectedValue(Object.assign(new Error('no such table'), { code: 'ER_NO_SUCH_TABLE', errno: 1146 }));
    await expect(retryRelationalOperation(operation)).rejects.toThrow('no such table');
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
