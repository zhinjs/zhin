import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Memory, MemoryDialect } from '../src/dialects/memory.js';

interface TestSchema extends Record<string, object> {
  users: {
    id?: number;
    name: string;
    email: string | null;
    status: string;
    age: number;
    score?: number | null;
    active?: boolean;
    createdAt?: Date | null;
  };
  orders: {
    id?: number;
    userId: number;
    amount: number;
    tag: string;
  };
}

function createMemoryDb() {
  return new Memory<TestSchema>(
    {},
    {
      users: {
        id: { type: 'integer', primary: true, autoIncrement: true },
        name: { type: 'text', nullable: false },
        email: { type: 'text', nullable: true },
        status: { type: 'text', default: 'pending' },
        age: { type: 'integer', default: 0 },
        score: { type: 'float', nullable: true },
        active: { type: 'boolean', default: true },
        createdAt: { type: 'date', nullable: true },
      },
      orders: {
        id: { type: 'integer', primary: true, autoIncrement: true },
        userId: { type: 'integer', nullable: false },
        amount: { type: 'float', nullable: false },
        tag: { type: 'text', default: 'general' },
      },
    },
  );
}

describe('MemoryDialect', () => {
  describe('connection lifecycle & SQL formatting helpers', () => {
    it('tracks connection state across connect, healthCheck, disconnect, and dispose', async () => {
      const dialect = new MemoryDialect<TestSchema>();
      expect(dialect.isConnected()).toBe(false);
      await expect(dialect.healthCheck()).resolves.toBe(false);
      await expect(dialect.query('SELECT * FROM "users"')).rejects.toThrow('Database not connected');

      await dialect.connect();
      expect(dialect.isConnected()).toBe(true);
      await expect(dialect.healthCheck()).resolves.toBe(true);

      await dialect.query('CREATE TABLE "users" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT)');
      await dialect.query('INSERT INTO "users" ("name") VALUES (?)', ['Alice']);
      expect(await dialect.query('SELECT * FROM "users"')).toHaveLength(1);

      // Reconnecting clears tables and counters
      await dialect.connect();
      await expect(dialect.query('SELECT * FROM "users"')).rejects.toThrow('Table users does not exist');

      await dialect.dispose();
      expect(dialect.isConnected()).toBe(false);
      await expect(dialect.healthCheck()).resolves.toBe(false);
      await expect(dialect.query('SELECT * FROM "users"')).rejects.toThrow('Database not connected');
    });

    it('formats types, identifiers, literals, and DDL statements consistently', () => {
      const dialect = new MemoryDialect<TestSchema>();
      expect(dialect.mapColumnType('text')).toBe('TEXT');
      expect(dialect.mapColumnType('integer')).toBe('INTEGER');
      expect(dialect.mapColumnType('bigint')).toBe('INTEGER');
      expect(dialect.mapColumnType('float')).toBe('REAL');
      expect(dialect.mapColumnType('boolean')).toBe('BOOLEAN');
      expect(dialect.mapColumnType('date')).toBe('DATE');
      expect(dialect.mapColumnType('json')).toBe('JSON');
      expect(dialect.mapColumnType('unknown')).toBe('TEXT');

      expect(dialect.quoteIdentifier('users')).toBe('"users"');
      expect(dialect.getParameterPlaceholder(0)).toBe('?');
      expect(dialect.getStatementTerminator()).toBe(';');
      expect(dialect.formatBoolean(true)).toBe('true');
      expect(dialect.formatBoolean(false)).toBe('false');
      expect(dialect.escapeString("it's")).toBe("it''s");

      const d = new Date('2025-01-02T03:04:05.000Z');
      expect(dialect.formatDate(d)).toBe("'2025-01-02T03:04:05.000Z'");
      expect(dialect.formatJson({ a: 1 })).toBe('\'{"a":1}\'');
      expect(dialect.formatDefaultValue("o'clock")).toBe("'o''clock'");
      expect(dialect.formatDefaultValue(42)).toBe('42');
      expect(dialect.formatDefaultValue(false)).toBe('false');
      expect(dialect.formatDefaultValue(d)).toBe("'2025-01-02T03:04:05.000Z'");
      expect(dialect.formatDefaultValue(null)).toBe('NULL');
      expect(dialect.formatDefaultValue({ k: 'v' })).toBe('\'{"k":"v"}\'');
      expect(() => dialect.formatDefaultValue(() => undefined)).toThrow('Unsupported default value type');

      expect(dialect.formatLimit(10)).toBe('LIMIT 10');
      expect(dialect.formatOffset(5)).toBe('OFFSET 5');
      expect(dialect.formatLimitOffset(10, 5)).toBe('LIMIT 10 OFFSET 5');
      expect(dialect.formatCreateTable('users', ['"id" INTEGER'])).toBe('CREATE TABLE "users" ("id" INTEGER)');
      expect(dialect.formatAlterTable('users', ['ADD COLUMN "bio" TEXT'])).toBe('ALTER TABLE "users" ADD COLUMN "bio" TEXT');
      expect(dialect.formatDropTable('users', true)).toBe('DROP TABLE IF EXISTS "users"');
      expect(dialect.formatDropTable('users', false)).toBe('DROP TABLE "users"');
      expect(dialect.formatDropIndex('idx_name', 'users', true)).toBe('DROP INDEX IF EXISTS "idx_name" ON "users"');
      expect(dialect.formatDropIndex('idx_name', 'users', false)).toBe('DROP INDEX "idx_name" ON "users"');
    });

    it('rejects unsupported SQL statements', async () => {
      const dialect = new MemoryDialect<TestSchema>();
      await dialect.connect();
      await expect(dialect.query('TRUNCATE TABLE "users"')).rejects.toThrow('Unsupported SQL');
      await dialect.disconnect();
    });
  });

  describe('table creation, schema, ALTER, DROP, and indexes', () => {
    let dialect: MemoryDialect<TestSchema>;

    beforeEach(async () => {
      dialect = new MemoryDialect<TestSchema>();
      await dialect.connect();
    });

    afterEach(async () => {
      await dialect.disconnect();
    });

    it('creates tables with schema defaults, autoIncrement, and IF NOT EXISTS preservation', async () => {
      dialect.registerTableSchema('users', {
        id: { type: 'integer', primary: true, autoIncrement: true },
        name: { type: 'text', nullable: false },
        status: { type: 'text', default: "o'clock" },
      });
      await dialect.query('CREATE TABLE "users" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT NOT NULL, "status" TEXT)');
      const first = await dialect.query('INSERT INTO "users" ("name") VALUES (?)', ['Alice']);
      expect(first).toEqual({ id: 1, name: 'Alice', status: "o'clock" });

      // IF NOT EXISTS must keep existing rows instead of recreating the table
      await dialect.query('CREATE TABLE IF NOT EXISTS "users" ("id" INTEGER PRIMARY KEY, "name" TEXT)');
      const rows = await dialect.query('SELECT * FROM "users"');
      expect(rows).toEqual([{ id: 1, name: 'Alice', status: "o'clock" }]);
    });

    it('parses DDL column defaults when no schema was pre-registered', async () => {
      await dialect.query(
        'CREATE TABLE "notes" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "title" TEXT DEFAULT \'untitled, draft\', "priority" INTEGER DEFAULT 3)',
      );
      const inserted = await dialect.query('INSERT INTO "notes" () VALUES ()');
      expect(inserted).toEqual({ id: 1, title: 'untitled, draft', priority: 3 });
    });

    it('supports advancing autoIncrement when explicit IDs are inserted', async () => {
      await dialect.query('CREATE TABLE "items" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "label" TEXT)');
      await dialect.query('INSERT INTO "items" ("id", "label") VALUES (?, ?)', [10, 'explicit']);
      const next = await dialect.query('INSERT INTO "items" ("label") VALUES (?)', ['auto']);
      expect(next).toEqual({ id: 11, label: 'auto' });
    });

    it('supports ALTER TABLE ADD COLUMN / DROP COLUMN and DROP TABLE', async () => {
      await dialect.query('CREATE TABLE "users" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT)');
      await dialect.query('INSERT INTO "users" ("name") VALUES (?)', ['Alice']);

      await dialect.query('ALTER TABLE "users" ADD COLUMN "role" TEXT DEFAULT \'member\'');
      expect(await dialect.query('SELECT * FROM "users"')).toEqual([{ id: 1, name: 'Alice', role: 'member' }]);

      await dialect.query('ALTER TABLE "users" ADD COLUMN "bio" TEXT');
      expect(await dialect.query('SELECT * FROM "users"')).toEqual([{ id: 1, name: 'Alice', role: 'member', bio: null }]);

      await dialect.query('ALTER TABLE "users" DROP COLUMN "bio"');
      expect(await dialect.query('SELECT * FROM "users"')).toEqual([{ id: 1, name: 'Alice', role: 'member' }]);

      await dialect.query('DROP TABLE IF EXISTS "nonexistent"');
      await expect(dialect.query('DROP TABLE "nonexistent"')).rejects.toThrow('Table nonexistent does not exist');

      await dialect.query('DROP TABLE "users"');
      await expect(dialect.query('SELECT * FROM "users"')).rejects.toThrow('Table users does not exist');
    });

    it('supports CREATE INDEX, CREATE UNIQUE INDEX, IF NOT EXISTS, and DROP INDEX', async () => {
      await dialect.query('CREATE TABLE "users" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "name" TEXT, "email" TEXT)');
      await dialect.query('INSERT INTO "users" ("name", "email") VALUES (?, ?)', ['Alice', 'a@test.com']);

      await dialect.query('CREATE INDEX "idx_name" ON "users" ("name")');
      await dialect.query('CREATE INDEX IF NOT EXISTS "idx_name" ON "users" ("name")');
      await expect(dialect.query('CREATE INDEX "idx_name" ON "users" ("name")')).rejects.toThrow('already exists');

      await dialect.query('CREATE UNIQUE INDEX "idx_email" ON "users" ("email")');
      await expect(dialect.query('INSERT INTO "users" ("name", "email") VALUES (?, ?)', ['Bob', 'a@test.com']))
        .rejects.toThrow('UNIQUE constraint failed');
      // NULLs remain distinct per SQL standard
      await dialect.query('INSERT INTO "users" ("name", "email") VALUES (?, ?)', ['NoEmail1', null]);
      await dialect.query('INSERT INTO "users" ("name", "email") VALUES (?, ?)', ['NoEmail2', null]);
      // Updating another row to an existing unique value must reject without mutating the row
      await expect(dialect.query('UPDATE "users" SET "email" = ? WHERE "name" = ?', ['a@test.com', 'NoEmail1']))
        .rejects.toThrow('UNIQUE constraint failed');
      expect(await dialect.query('SELECT "email" FROM "users" WHERE "name" = ?', ['NoEmail1'])).toEqual([{ email: null }]);
      // Updating non-indexed columns on an existing row keeps its own unique value valid
      await dialect.query('UPDATE "users" SET "name" = ? WHERE "email" = ?', ['Alice2', 'a@test.com']);
      // Multiple NULLs do not block creating another UNIQUE index
      await dialect.query('CREATE UNIQUE INDEX "idx_email_2" ON "users" ("email")');

      await expect(dialect.query('CREATE INDEX "idx_missing_col" ON "users" ("nope")')).rejects.toThrow('Column nope does not exist');

      await dialect.query('DROP INDEX "idx_email" ON "users"');
      await dialect.query('DROP INDEX "idx_email_2" ON "users"');
      await dialect.query('INSERT INTO "users" ("name", "email") VALUES (?, ?)', ['Bob2', 'a@test.com']);
      await expect(dialect.query('CREATE UNIQUE INDEX "idx_dup_fail" ON "users" ("email")')).rejects.toThrow('UNIQUE constraint failed');
      await dialect.query('DROP INDEX "idx_name" ON "users"');
      await dialect.query('DROP INDEX IF EXISTS "idx_name" ON "users"');
      await expect(dialect.query('DROP INDEX "idx_name" ON "users"')).rejects.toThrow('Index idx_name does not exist');
      await dialect.query('DROP INDEX IF EXISTS "idx_any" ON "missing_table"');
    });

    it('enforces multi-column UNIQUE indexes while ignoring tuples with NULL and rejecting batch duplicates atomically', async () => {
      await dialect.query('CREATE TABLE "members" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "org" TEXT, "handle" TEXT)');
      await dialect.query('CREATE UNIQUE INDEX "idx_org_handle" ON "members" ("org", "handle")');

      await dialect.query('INSERT INTO "members" ("org", "handle") VALUES (?, ?), (?, ?)', ['acme', null, 'acme', null]);
      await dialect.query('INSERT INTO "members" ("org", "handle") VALUES (?, ?)', ['acme', 'alice']);

      await expect(
        dialect.query('INSERT INTO "members" ("org", "handle") VALUES (?, ?), (?, ?)', ['acme', 'bob', 'acme', 'alice']),
      ).rejects.toThrow('UNIQUE constraint failed');
      // Failed batch insert must not partially insert 'bob'
      expect(await dialect.query('SELECT "handle" FROM "members" WHERE "handle" = ?', ['bob'])).toEqual([]);
    });
  });

  describe('CRUD, WHERE operators, sorting, pagination, and count via Memory', () => {
    let db: Memory<TestSchema>;

    beforeEach(async () => {
      db = createMemoryDb();
      await db.start();
    });

    afterEach(async () => {
      await db.stop();
    });

    async function seedUsers() {
      await db.insertMany('users', [
        { name: 'Alice', email: 'alice@example.com', status: 'active', age: 25, score: 90, active: true, createdAt: new Date('2025-01-01T00:00:00.000Z') },
        { name: 'Bob', email: 'bob.smith@example.com', status: 'active', age: 30, score: 85, active: true, createdAt: new Date('2025-01-02T00:00:00.000Z') },
        { name: 'Charlie', email: null, status: 'inactive', age: 35, score: null, active: false, createdAt: new Date('2025-01-03T00:00:00.000Z') },
        { name: 'David', email: 'david@other.org', status: 'pending', age: 28, score: 95, active: true, createdAt: null },
      ]);
    }

    it('inserts single and batch records and applies defaults', async () => {
      const created = await db.insert('users', { name: 'Solo', email: null, status: 'active', age: 20 });
      expect(created).toMatchObject({ id: 1, name: 'Solo', status: 'active', age: 20, active: true });

      const batch = await db.insertMany('users', [
        { name: 'U2', email: 'u2@t.com', status: 'active', age: 21 },
        { name: 'U3', email: 'u3@t.com', status: 'inactive', age: 22 },
      ]);
      expect(batch.affectedRows).toBe(2);

      const all = await db.select('users', ['id', 'name']).orderBy('id', 'ASC');
      expect(all).toEqual([
        { id: 1, name: 'Solo' },
        { id: 2, name: 'U2' },
        { id: 3, name: 'U3' },
      ]);
    });

    it('supports $eq, $ne, $gt, $gte, $lt, $lte operators and null handling', async () => {
      await seedUsers();

      // $eq (implicit, explicit, null, Date)
      expect((await db.select('users', ['name']).where({ name: 'Alice' })).map((r) => r.name)).toEqual(['Alice']);
      expect((await db.select('users', ['name']).where({ age: { $eq: 30 } })).map((r) => r.name)).toEqual(['Bob']);
      expect((await db.select('users', ['name']).where({ email: { $eq: null } })).map((r) => r.name)).toEqual(['Charlie']);
      expect((await db.select('users', ['name']).where({ createdAt: new Date('2025-01-02T00:00:00.000Z') })).map((r) => r.name)).toEqual(['Bob']);

      // $ne (scalar and null)
      expect((await db.select('users', ['name']).where({ status: { $ne: 'active' } }).orderBy('id', 'ASC')).map((r) => r.name)).toEqual(['Charlie', 'David']);
      expect((await db.select('users', ['name']).where({ email: { $ne: null } }).orderBy('id', 'ASC')).map((r) => r.name)).toEqual(['Alice', 'Bob', 'David']);

      // $gt, $gte, $lt, $lte (including null-safe numeric comparison on score)
      expect((await db.select('users', ['name']).where({ age: { $gt: 28 } }).orderBy('id', 'ASC')).map((r) => r.name)).toEqual(['Bob', 'Charlie']);
      expect((await db.select('users', ['name']).where({ age: { $gte: 28 } }).orderBy('id', 'ASC')).map((r) => r.name)).toEqual(['Bob', 'Charlie', 'David']);
      expect((await db.select('users', ['name']).where({ age: { $lt: 28 } }).orderBy('id', 'ASC')).map((r) => r.name)).toEqual(['Alice']);
      expect((await db.select('users', ['name']).where({ age: { $lte: 28 } }).orderBy('id', 'ASC')).map((r) => r.name)).toEqual(['Alice', 'David']);
      expect((await db.select('users', ['name']).where({ score: { $lt: 90 } })).map((r) => r.name)).toEqual(['Bob']);
    });

    it('supports $in, $nin, $like, $nlike operators', async () => {
      await seedUsers();

      expect((await db.select('users', ['name']).where({ status: { $in: ['active', 'pending'] } }).orderBy('id', 'ASC')).map((r) => r.name))
        .toEqual(['Alice', 'Bob', 'David']);
      expect(await db.select('users', ['name']).where({ id: { $in: [] } })).toEqual([]);
      expect((await db.select('users', ['name']).where({ createdAt: { $in: [new Date('2025-01-01T00:00:00.000Z')] } })).map((r) => r.name))
        .toEqual(['Alice']);

      expect((await db.select('users', ['name']).where({ status: { $nin: ['active', 'pending'] } })).map((r) => r.name))
        .toEqual(['Charlie']);

      // $like: case-insensitive %, _, and literal regex characters (.)
      expect((await db.select('users', ['name']).where({ name: { $like: '%LI%' } }).orderBy('id', 'ASC')).map((r) => r.name))
        .toEqual(['Alice', 'Charlie']);
      expect((await db.select('users', ['name']).where({ name: { $like: 'B_b' } })).map((r) => r.name))
        .toEqual(['Bob']);
      expect((await db.select('users', ['name']).where({ email: { $like: 'bob.smith@%' } })).map((r) => r.name))
        .toEqual(['Bob']);
      expect((await db.select('users', ['name']).where({ email: { $like: 'bobXsmith@%' } }))).toEqual([]);
      expect((await db.select('users', ['name']).where({ status: { $nlike: 'in%' } }).orderBy('id', 'ASC')).map((r) => r.name))
        .toEqual(['Alice', 'Bob', 'David']);
    });

    it('supports $and, $or, and nested logical combinations', async () => {
      await seedUsers();

      const andRes = await db.select('users', ['name']).where({
        $and: [{ status: 'active' }, { age: { $gte: 30 } }],
      });
      expect(andRes.map((r) => r.name)).toEqual(['Bob']);

      const orRes = await db.select('users', ['name']).where({
        $or: [{ name: 'Alice' }, { age: { $gt: 32 } }],
      }).orderBy('id', 'ASC');
      expect(orRes.map((r) => r.name)).toEqual(['Alice', 'Charlie']);

      const nestedRes = await db.select('users', ['name']).where({
        $and: [
          { status: { $in: ['active', 'pending'] } },
          { $or: [{ age: { $lte: 25 } }, { age: { $gte: 28 } }] },
          { $not: { name: 'Bob' } },
        ],
      }).orderBy('id', 'ASC');
      expect(nestedRes.map((r) => r.name)).toEqual(['Alice', 'David']);
    });

    it('supports single and multi-column sorting without mutating storage order', async () => {
      await seedUsers();

      const descAge = await db.select('users', ['name', 'age']).orderBy('age', 'DESC');
      expect(descAge.map((r) => r.name)).toEqual(['Charlie', 'Bob', 'David', 'Alice']);

      const multi = await db.select('users', ['name', 'status', 'age'])
        .orderBy('status', 'ASC')
        .orderBy('age', 'DESC');
      expect(multi.map((r) => r.name)).toEqual(['Bob', 'Alice', 'Charlie', 'David']);

      const scoreAsc = await db.select('users', ['name', 'score'])
        .orderBy('score', 'ASC')
        .orderBy('id', 'ASC');
      expect(scoreAsc.map((r) => r.name)).toEqual(['Charlie', 'Bob', 'Alice', 'David']);

      // Storage order remains insertion order
      const natural = await db.select('users', ['name']);
      expect(natural.map((r) => r.name)).toEqual(['Alice', 'Bob', 'Charlie', 'David']);
    });

    it('supports limit, offset alone, and limit+offset pagination', async () => {
      await seedUsers();

      expect((await db.select('users', ['name']).orderBy('id', 'ASC').limit(2)).map((r) => r.name))
        .toEqual(['Alice', 'Bob']);
      expect(await db.select('users', ['name']).limit(0)).toEqual([]);

      expect((await db.select('users', ['name']).orderBy('id', 'ASC').offset(2)).map((r) => r.name))
        .toEqual(['Charlie', 'David']);
      expect((await db.select('users', ['name']).orderBy('id', 'ASC').limit(2).offset(1)).map((r) => r.name))
        .toEqual(['Bob', 'Charlie']);
      expect(await db.select('users', ['name']).orderBy('id', 'ASC').limit(2).offset(10)).toEqual([]);
    });

    it('supports count via model.count() and aggregate queries (count, sum, avg, min, max, groupBy, having)', async () => {
      const userModel = db.model('users');
      expect(await userModel.count()).toBe(0);
      expect(await db.aggregate('users').count('*', 'total')).toEqual([{ total: 0 }]);

      await seedUsers();

      expect(await userModel.count()).toBe(4);
      expect(await userModel.count({ status: 'active' })).toBe(2);
      expect(await userModel.count({ age: { $gte: 28 } })).toBe(3);

      expect(await db.aggregate('users').count('*', 'total')).toEqual([{ total: 4 }]);
      expect(await db.aggregate('users').count('email', 'withEmail')).toEqual([{ withEmail: 3 }]);
      expect(await db.aggregate('users').where({ status: 'active' }).count('*', 'activeTotal')).toEqual([{ activeTotal: 2 }]);
      expect(await db.aggregate('users').sum('age', 'sumAge')).toEqual([{ sumAge: 118 }]);
      expect(await db.aggregate('users').avg('age', 'avgAge')).toEqual([{ avgAge: 29.5 }]);
      expect(await db.aggregate('users').min('age', 'minAge').max('age', 'maxAge')).toEqual([{ minAge: 25, maxAge: 35 }]);

      const grouped = await db.aggregate('users').count('*', 'cnt').groupBy('status');
      expect(grouped).toEqual(
        expect.arrayContaining([
          { status: 'active', cnt: 2 },
          { status: 'inactive', cnt: 1 },
          { status: 'pending', cnt: 1 },
        ]),
      );

      const havingRes = await db.aggregate('users')
        .count('*', 'cnt')
        .groupBy('status')
        .having({ cnt: { $gte: 2 } } as any);
      expect(havingRes).toEqual([{ status: 'active', cnt: 2 }]);
    });

    it('supports single and multi-column update with and without WHERE', async () => {
      await seedUsers();

      const single = await db.update('users', { status: 'verified' }).where({ name: 'David' });
      expect(single).toEqual({ affectedRows: 1 });
      expect(await db.select('users', ['status']).where({ name: 'David' })).toEqual([{ status: 'verified' }]);

      // Multi-column SET + WHERE parameter alignment
      const multi = await db.update('users', { status: 'archived', age: 99 }).where({ age: { $gte: 30 } });
      expect(multi).toEqual({ affectedRows: 2 });
      const archived = await db.select('users', ['name', 'status', 'age']).where({ status: 'archived' }).orderBy('id', 'ASC');
      expect(archived).toEqual([
        { name: 'Bob', status: 'archived', age: 99 },
        { name: 'Charlie', status: 'archived', age: 99 },
      ]);

      const none = await db.update('users', { status: 'x' }).where({ name: 'Nobody' });
      expect(none).toEqual({ affectedRows: 0 });

      const all = await db.update('users', { active: false });
      expect(all).toEqual({ affectedRows: 4 });
      expect(await db.model('users').count({ active: false })).toBe(4);
    });

    it('supports delete with and without WHERE', async () => {
      await seedUsers();

      const removed = await db.delete('users', { status: { $in: ['inactive', 'pending'] } });
      expect(removed).toEqual({ affectedRows: 2 });
      expect((await db.select('users', ['name']).orderBy('id', 'ASC')).map((r) => r.name)).toEqual(['Alice', 'Bob']);

      const none = await db.delete('users', { name: 'Missing' });
      expect(none).toEqual({ affectedRows: 0 });

      const cleared = await db.delete('users', {});
      expect(cleared).toEqual({ affectedRows: 2 });
      expect(await db.select('users', ['id'])).toEqual([]);
    });

    it('isolates tables across inserts, updates, deletes, autoIncrement counters, and DDL', async () => {
      await db.insert('users', { name: 'Alice', email: null, status: 'active', age: 25 });
      await db.insert('orders', { userId: 1, amount: 49.5, tag: 'vip' });
      await db.insert('orders', { userId: 1, amount: 15, tag: 'standard' });

      expect(await db.select('users', ['id', 'name'])).toEqual([{ id: 1, name: 'Alice' }]);
      expect(await db.select('orders', ['id', 'amount'])).toEqual([
        { id: 1, amount: 49.5 },
        { id: 2, amount: 15 },
      ]);

      await db.update('orders', { tag: 'updated' }).where({ id: 1 });
      await db.delete('users', { id: 1 });
      expect(await db.select('users', ['id'])).toEqual([]);
      expect(await db.select('orders', ['id', 'tag']).orderBy('id', 'ASC')).toEqual([
        { id: 1, tag: 'updated' },
        { id: 2, tag: 'standard' },
      ]);

      await db.query('DROP TABLE "users"');
      await expect(db.select('users', ['id'])).rejects.toThrow('Table users does not exist');
      expect(await db.select('orders', ['id'])).toHaveLength(2);
    });
  });

  describe('edge cases and direct SQL execution', () => {
    let dialect: MemoryDialect<any>;

    beforeEach(async () => {
      dialect = new MemoryDialect<any>();
      await dialect.connect();
      await dialect.query('CREATE TABLE "items" ("id" INTEGER PRIMARY KEY AUTOINCREMENT, "code" TEXT, "qty" INTEGER, "flag" BOOLEAN, "meta" JSON)');
    });

    afterEach(async () => {
      await dialect.disconnect();
    });

    it('distinguishes 0, empty string, false, and null in equality checks', async () => {
      await dialect.query('INSERT INTO "items" ("code", "qty", "flag") VALUES (?, ?, ?)', ['', 0, false]);
      await dialect.query('INSERT INTO "items" ("code", "qty", "flag") VALUES (?, ?, ?)', ['0', 1, true]);

      expect(await dialect.query('SELECT "id" FROM "items" WHERE "qty" = ?', [0])).toEqual([{ id: 1 }]);
      expect(await dialect.query('SELECT "id" FROM "items" WHERE "code" = ?', [0])).toEqual([]);
      expect(await dialect.query('SELECT "id" FROM "items" WHERE "qty" = ?', [false])).toEqual([]);
      expect(await dialect.query('SELECT "id" FROM "items" WHERE "flag" = ?', [false])).toEqual([{ id: 1 }]);
      expect(await dialect.query('SELECT "id" FROM "items" WHERE "code" = ?', [''])).toEqual([{ id: 1 }]);
    });

    it('supports BETWEEN, NOT BETWEEN, !=, literal values, and does not mutate params or stored rows', async () => {
      await dialect.query('INSERT INTO "items" ("code", "qty", "flag", "meta") VALUES (\'a\', 10, true, {"x":1})');
      await dialect.query('INSERT INTO "items" ("code", "qty", "flag", "meta") VALUES (\'b\', 20, false, [1,2])');
      await dialect.query('INSERT INTO "items" ("code", "qty", "flag") VALUES (\'ORDER BY\', 30, true)');

      expect((await dialect.query('SELECT "code" FROM "items" WHERE "qty" BETWEEN ? AND ? ORDER BY "qty" ASC', [10, 20])).map((r: any) => r.code))
        .toEqual(['a', 'b']);
      expect((await dialect.query('SELECT "code" FROM "items" WHERE "qty" NOT BETWEEN ? AND ?', [10, 20])).map((r: any) => r.code))
        .toEqual(['ORDER BY']);

      const params = ['a', 20];
      const rows = await dialect.query('SELECT * FROM "items" WHERE "code" != ? AND "qty" = ?', params);
      expect(rows).toHaveLength(1);
      expect(rows[0].code).toBe('b');
      // Caller params array must remain untouched
      expect(params).toEqual(['a', 20]);

      // Mutating returned rows must not mutate internal table data
      rows[0].code = 'tampered';
      const reRead = await dialect.query('SELECT "code" FROM "items" WHERE "qty" = ?', [20]);
      expect(reRead).toEqual([{ code: 'b' }]);

      // Keywords inside string literals do not break clause splitting
      const literalMatch = await dialect.query("SELECT \"qty\" FROM \"items\" WHERE \"code\" = 'ORDER BY'");
      expect(literalMatch).toEqual([{ qty: 30 }]);

      // Literal SET in UPDATE + parameterized WHERE
      const updated = await dialect.query('UPDATE "items" SET "qty" = 99 WHERE "code" = ?', ['a']);
      expect(updated).toEqual({ affectedRows: 1 });
      expect(await dialect.query('SELECT "qty" FROM "items" WHERE "code" = ?', ['a'])).toEqual([{ qty: 99 }]);

      // Quote-aware WHERE splitting in UPDATE (both with and without an actual WHERE clause)
      const withWhere = await dialect.query('UPDATE "items" SET "code" = \'x WHERE y\' WHERE "qty" = ?', [20]);
      expect(withWhere).toEqual({ affectedRows: 1 });
      expect(await dialect.query('SELECT "code" FROM "items" WHERE "qty" = ?', [20])).toEqual([{ code: 'x WHERE y' }]);
      expect(await dialect.query('SELECT "code" FROM "items" WHERE "qty" = ?', [99])).toEqual([{ code: 'a' }]);

      const withoutWhere = await dialect.query('UPDATE "items" SET "code" = \'x WHERE y\'');
      expect(withoutWhere).toEqual({ affectedRows: 3 });
      expect(await dialect.query('SELECT "code" FROM "items" ORDER BY "id" ASC')).toEqual([
        { code: 'x WHERE y' },
        { code: 'x WHERE y' },
        { code: 'x WHERE y' },
      ]);
    });

    it('throws clear errors on malformed SQL or missing tables', async () => {
      await expect(dialect.query('CREATE TABLE invalid')).rejects.toThrow('Invalid CREATE TABLE syntax');
      await expect(dialect.query('INSERT INTO "items" VALUES')).rejects.toThrow('Invalid INSERT syntax');
      await expect(dialect.query('INSERT INTO "missing" ("a") VALUES (?)', [1])).rejects.toThrow('Table missing does not exist');
      await expect(dialect.query('SELECT FROM "items"')).rejects.toThrow('Invalid SELECT syntax');
      await expect(dialect.query('SELECT * FROM "missing"')).rejects.toThrow('Table missing does not exist');
      await expect(dialect.query('UPDATE "missing" SET "qty" = 1')).rejects.toThrow('Table missing does not exist');
      await expect(dialect.query('UPDATE "items"')).rejects.toThrow('Invalid UPDATE syntax');
      await expect(dialect.query('DELETE FROM "missing"')).rejects.toThrow('Table missing does not exist');
      await expect(dialect.query('DELETE "items"')).rejects.toThrow('Invalid DELETE syntax');
      await expect(dialect.query('ALTER TABLE "missing" ADD COLUMN "x" TEXT')).rejects.toThrow('Table missing does not exist');
      await expect(dialect.query('CREATE INDEX bad')).rejects.toThrow('Invalid CREATE INDEX syntax');
      await expect(dialect.query('DROP INDEX bad')).rejects.toThrow('Invalid DROP INDEX syntax');
      await expect(dialect.query('SELECT * FROM "items" WHERE "qty" =')).rejects.toThrow();
    });

    it('rejects pathological repetitive whitespace/semicolon inputs in linear time', async () => {
      const tabs = '\t'.repeat(20_000);
      const semis = ';'.repeat(20_000);
      const startedAt = performance.now();

      await expect(dialect.query(`SELECT${tabs}!`)).rejects.toThrow('Invalid SELECT syntax');
      await expect(dialect.query(`insert\tinto\titems()values${tabs}!`)).rejects.toThrow('Invalid INSERT syntax');
      await expect(dialect.query(`UPDATE\titems\tSET${tabs}!`)).rejects.toThrow('Invalid SET clause in UPDATE');
      await expect(dialect.query(`SELECT 1${semis}!`)).rejects.toThrow('Invalid SELECT syntax');
      await expect(dialect.query(`SELECT 1${semis}   `)).rejects.toThrow('Invalid SELECT syntax');

      expect(performance.now() - startedAt).toBeLessThan(1000);
    });
  });
});
