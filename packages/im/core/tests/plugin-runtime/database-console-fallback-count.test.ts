import { describe, expect, it } from 'vitest';
import { createDatabaseHost } from '../../src/plugin-runtime/im/host/database-host-installer.js';

describe('DatabaseHostConsole.select total count fallback', () => {
  it('applies the where filter when aggregate count falls back to model.select()', async () => {
    const host = createDatabaseHost({
      dialect: 'sqlite',
      filename: ':memory:',
    });
    host.define('items', {
      id: { type: 'integer', primary: true },
      category: { type: 'text' },
      title: { type: 'text' },
    });
    await host.start();
    try {

      const model = host.db.model('items');
      await model.insert({ id: 1, category: 'alpha', title: 'one' });
      await model.insert({ id: 2, category: 'alpha', title: 'two' });
      await model.insert({ id: 3, category: 'beta', title: 'three' });
      await model.insert({ id: 4, category: 'beta', title: 'four' });
      await model.insert({ id: 5, category: 'beta', title: 'five' });

      // Force the aggregate().count() path to fail so the catch fallback runs.
      (host.db as unknown as { aggregate: () => never }).aggregate = () => {
        throw new Error('aggregate unavailable');
      };

      const filtered = await host.console.select('items', 1, 1, { category: 'alpha' });
      expect(filtered.rows).toHaveLength(1);
      expect(filtered.total).toBe(2);

      const unfiltered = await host.console.select('items', 1, 2);
      expect(unfiltered.rows).toHaveLength(2);
      expect(unfiltered.total).toBe(5);
    } finally {
      await host.stop();
    }
  });
});
