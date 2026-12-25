/**
 * file-role-policy 单测 — 文件操作角色权限策略
 */
import { describe, it, expect } from 'vitest';
import { extractBashReadPaths } from '../../src/security/file-policy.js';
import {
  type FileRole,
  type FileOperation,
  type FilePermissionResult,
  checkFilePermission,
  isDangerousFileOperation,
  inferFileRole,
  classifyBashFileOperation,
  checkBashFilePermission,
  formatFilePermissionMessage,
} from '../../src/security/file-role-policy.js';

describe('checkFilePermission', () => {
  it('owner 允许所有操作', () => {
    const ops: FileOperation[] = ['create', 'read', 'update', 'delete'];
    for (const op of ops) {
      const result = checkFilePermission('owner', op);
      expect(result.allowed).toBe(true);
      expect(result.role).toBe('owner');
      expect(result.operation).toBe(op);
    }
  });

  it('admin 允许 create/read/update，不允许 delete', () => {
    expect(checkFilePermission('admin', 'create').allowed).toBe(true);
    expect(checkFilePermission('admin', 'read').allowed).toBe(true);
    expect(checkFilePermission('admin', 'update').allowed).toBe(true);
    expect(checkFilePermission('admin', 'delete').allowed).toBe(false);
    expect(checkFilePermission('admin', 'delete').reason).toContain('管理员');
    expect(checkFilePermission('admin', 'delete').reason).toContain('删除');
  });

  it('user 只允许 read，不允许 create/update/delete', () => {
    expect(checkFilePermission('user', 'read').allowed).toBe(true);
    expect(checkFilePermission('user', 'create').allowed).toBe(false);
    expect(checkFilePermission('user', 'update').allowed).toBe(false);
    expect(checkFilePermission('user', 'delete').allowed).toBe(false);
    for (const op of ['create', 'update', 'delete'] as FileOperation[]) {
      const result = checkFilePermission('user', op);
      expect(result.reason).toContain('普通用户');
    }
  });

  it('user 对敏感路径的 read 直接拒绝', () => {
    const result = checkFilePermission('user', 'read', '/project/.env');
    expect(result.allowed).toBe(false);
    expect(result.reason).toContain('敏感路径');
  });

  it('owner 对敏感路径的 read 需要 needsConfirmation', () => {
    const result = checkFilePermission('owner', 'read', '/project/.env');
    expect(result.allowed).toBe(true);
    expect(result.needsConfirmation).toBe(true);
  });

  it('admin 对敏感路径的 read 需要 needsOwnerConfirmation', () => {
    const result = checkFilePermission('admin', 'read', '/project/.env');
    expect(result.allowed).toBe(true);
    expect(result.needsOwnerConfirmation).toBe(true);
  });

  it('owner 对敏感路径的 create/update 需要 needsConfirmation', () => {
    const result = checkFilePermission('owner', 'update', '/project/.env');
    expect(result.allowed).toBe(true);
    expect(result.needsConfirmation).toBe(true);
    expect(result.reason).toContain('敏感路径');
  });

  it('admin 对敏感路径的 create/update 需要 needsOwnerConfirmation', () => {
    const result = checkFilePermission('admin', 'update', '/project/.env');
    expect(result.allowed).toBe(true);
    expect(result.needsOwnerConfirmation).toBe(true);
    expect(result.reason).toContain('Owner');
  });

  it('owner 对普通路径不需要确认', () => {
    const result = checkFilePermission('owner', 'update', '/project/src/main.ts');
    expect(result.allowed).toBe(true);
    expect(result.needsConfirmation).toBeUndefined();
    expect(result.needsOwnerConfirmation).toBeUndefined();
  });

  it('delete 操作始终对 owner 视为危险', () => {
    const result = checkFilePermission('owner', 'delete', '/tmp/test.txt');
    expect(result.allowed).toBe(true);
    expect(result.needsConfirmation).toBe(true);
  });
});


describe('isDangerousFileOperation', () => {
  it('lets only the owner read protected project files without confirmation', () => {
    expect(isDangerousFileOperation('read', '/project/package.json', 'owner')).toBe(false);
    expect(isDangerousFileOperation('read', '/project/.git/config', 'owner')).toBe(false);
    expect(isDangerousFileOperation('read', '/project/package.json', 'admin')).toBe(true);
    expect(isDangerousFileOperation('read', '/project/package.json')).toBe(true);
    expect(isDangerousFileOperation('update', '/project/package.json', 'owner')).toBe(true);
  });

  it('keeps secrets dangerous for owner reads', () => {
    expect(isDangerousFileOperation('read', '/project/.env', 'owner')).toBe(true);
    expect(isDangerousFileOperation('read', '/project/certs/server.key', 'owner')).toBe(true);
    expect(isDangerousFileOperation('read', '/home/u/.ssh/id_ed25519', 'owner')).toBe(true);
  });

  it('delete 操作始终危险', () => {
    expect(isDangerousFileOperation('delete', '/tmp/test.txt')).toBe(true);
  });

  it('read 操作对敏感路径危险', () => {
    expect(isDangerousFileOperation('read', '/project/.env')).toBe(true);
    expect(isDangerousFileOperation('read', '/project/src/main.ts')).toBe(false);
  });

  it('create/update 对敏感路径危险', () => {
    expect(isDangerousFileOperation('update', '/project/.env')).toBe(true);
    expect(isDangerousFileOperation('create', '/project/.ssh/config')).toBe(true);
  });

  it('create/update 对普通路径不危险', () => {
    expect(isDangerousFileOperation('update', '/project/src/main.ts')).toBe(false);
    expect(isDangerousFileOperation('create', '/project/new-file.txt')).toBe(false);
  });
});

describe('inferFileRole', () => {
  it('master → owner', () => {
    expect(inferFileRole({ roles: ['owner'] })).toBe('owner');
  });

  it('trusted → admin', () => {
    expect(inferFileRole({ roles: ['trusted'] })).toBe('admin');
  });

  it('平台群管角色不升格文件档（仅 trusted/master）', () => {
    expect(inferFileRole({ roles: ['user'] })).toBe('user');
  });

  it('无角色或仅 user → user', () => {
    expect(inferFileRole({})).toBe('user');
    expect(inferFileRole({ roles: ['user'] })).toBe('user');
  });
});

describe('classifyBashFileOperation', () => {
  it('删除类命令 → delete', () => {
    expect(classifyBashFileOperation('rm -rf /tmp/test')).toBe('delete');
    expect(classifyBashFileOperation('rmdir old_dir')).toBe('delete');
  });

  it('读取类命令 → read', () => {
    expect(classifyBashFileOperation('cat file.txt')).toBe('read');
    expect(classifyBashFileOperation('ls -la')).toBe('read');
    expect(classifyBashFileOperation('grep pattern file.txt')).toBe('read');
  });

  it('写入类命令 → update', () => {
    expect(classifyBashFileOperation('echo hello > file.txt')).toBe('update');
  });

  it('创建类命令 → create', () => {
    expect(classifyBashFileOperation('mkdir new_dir')).toBe('create');
    expect(classifyBashFileOperation('touch new_file.txt')).toBe('create');
  });

  it('无文件操作 → null', () => {
    expect(classifyBashFileOperation('date')).toBeNull();
    expect(classifyBashFileOperation('whoami')).toBeNull();
  });
});

describe('checkBashFilePermission', () => {
  it('owner 可以执行删除命令（需确认）', () => {
    const result = checkBashFilePermission('owner', 'rm -rf /tmp/test');
    expect(result.allowed).toBe(true);
    expect(result.fileOperation).toBe('delete');
    expect(result.needsConfirmation).toBe(true);
  });

  it('admin 不能执行删除命令', () => {
    const result = checkBashFilePermission('admin', 'rm -rf /tmp/test');
    expect(result.allowed).toBe(false);
    expect(result.fileOperation).toBe('delete');
  });

  it('user 不能执行创建命令', () => {
    const result = checkBashFilePermission('user', 'mkdir new_dir');
    expect(result.allowed).toBe(false);
  });

  it('owner 可以执行普通写入命令', () => {
    const result = checkBashFilePermission('owner', 'echo hello > /tmp/test.txt');
    expect(result.allowed).toBe(true);
  });
});

describe('formatFilePermissionMessage', () => {
  it('!allowed → Error 前缀消息', () => {
    const result = checkFilePermission('user', 'create');
    const msg = formatFilePermissionMessage(result, 'write_file');
    expect(msg).toMatch(/^Error:/);
    expect(msg).toContain('普通用户');
  });

  it('needsOwnerConfirmation → ZHIN_NEEDS_OWNER 信号', () => {
    const result = checkFilePermission('admin', 'update', '/project/.env');
    const msg = formatFilePermissionMessage(result, 'edit_file');
    expect(msg).toMatch(/^ZHIN_NEEDS_OWNER:/);
    expect(msg).toContain('Owner');
  });

  it('needsConfirmation → ZHIN_NEEDS_OWNER 信号（owner 二次确认）', () => {
    const result = checkFilePermission('owner', 'delete', '/tmp/test.txt');
    const msg = formatFilePermissionMessage(result, 'write_file');
    expect(msg).toMatch(/^ZHIN_NEEDS_OWNER:/);
    expect(msg).toContain('二次确认');
  });

  it('allowed without confirmation → 空消息', () => {
    const result = checkFilePermission('owner', 'read');
    const msg = formatFilePermissionMessage(result, 'read_file');
    expect(msg).toBe('');
  });
});

describe('项目配置读取', () => {
  const files = ['zhin.config.yml', 'zhin.config.yaml', 'zhin.config.json', 'zhin.config.yml.bak', 'zhin.config.yml~',
    'ai.plan.yml', 'ai.plan.yml.bak', 'config.yml', 'config.yaml', 'config.json.bak', 'Zhin.Config.YML'];

  it('user 拒绝、admin 需 Owner 确认、owner 不多一次确认', () => {
    for (const path of [...files, ...files.map(file => `/srv/bot/${file}`), 'C:\\bot\\zhin.config.yml']) {
      expect(checkFilePermission('user', 'read', path).allowed, path).toBe(false);
      expect(checkFilePermission('admin', 'read', path).needsOwnerConfirmation, path).toBe(true);
      expect(checkFilePermission('owner', 'read', path), path).toEqual({ allowed: true, role: 'owner', operation: 'read' });
    }
  });

  it('普通文件照常可读', () => {
    for (const path of ['/srv/bot/README.md', '/srv/bot/src/config.ts', '/srv/bot/myconfig.yml', '/srv/bot/plan.yml']) {
      expect(checkFilePermission('user', 'read', path), path).toMatchObject({ allowed: true });
    }
  });

  it('bash 通配符写法对 admin 同样需要确认，对 owner 不需要', () => {
    const asks = (role: FileRole, command: string) => extractBashReadPaths(command)
      .some(path => { const result = checkFilePermission(role, 'read', path); return !result.allowed || Boolean(result.needsConfirmation || result.needsOwnerConfirmation); });
    for (const command of ['cat zhin.config.yml', 'cat zhin.c*', 'cat *.yml', 'cat {zhin.config,x}.yml', 'cat ai.pl?n.yml', 'head < zhin.config.yml']) {
      expect(asks('admin', command), command).toBe(true);
      expect(asks('owner', command), command).toBe(false);
    }
    for (const command of ['cat src/*.ts', 'cat *', 'cat README.md']) expect(asks('admin', command), command).toBe(false);
  });
});
