import { describe, expect, it } from 'vitest';
import { parseIssueCommentInbound } from '../src/protocol.js';

describe('github sender avatar', () => {
  it('carries sender.avatar_url on inbound comments', () => {
    const comment = parseIssueCommentInbound({
      action: 'created',
      issue: { number: 3 },
      comment: { id: 11, body: 'hi', created_at: '2026-01-01T00:00:00Z' },
      repository: { full_name: 'acme/app' },
      sender: { login: 'octocat', id: 1, html_url: 'https://github.com/octocat', avatar_url: 'https://avatars.githubusercontent.com/u/1?v=4' },
    } as unknown as Parameters<typeof parseIssueCommentInbound>[0]);
    expect(comment?.senderAvatar).toBe('https://avatars.githubusercontent.com/u/1?v=4');
  });
});
