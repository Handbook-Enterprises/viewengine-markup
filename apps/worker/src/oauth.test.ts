import { describe, expect, test } from 'bun:test';
import { parseRoomRef } from '@marklayer/brand/links';
import { safeNext } from './auth/next';
import { isSharedClientId } from './oauth';

describe('safeNext', () => {
  test('returns to the OAuth screen the sign-in started from', () => {
    expect(safeNext('/authorize?client_id=x&state=y')).toBe('/authorize?client_id=x&state=y');
  });

  test('refuses anything else, so the cookie is never an open redirect', () => {
    expect(safeNext(undefined)).toBeNull();
    expect(safeNext('https://evil.example/authorize?x')).toBeNull();
    expect(safeNext('//evil.example/authorize?x')).toBeNull();
    expect(safeNext('/app')).toBeNull();
  });
});

describe('parseRoomRef', () => {
  test('takes a bare id or a share link', () => {
    expect(parseRoomRef('abc123')).toBe('abc123');
    expect(parseRoomRef('https://markup.viewengine.dev/s/abc123?x=1')).toBe('abc123');
  });

  test('rejects a link with no board in it', () => {
    expect(parseRoomRef('https://markup.viewengine.dev/app')).toBeNull();
    expect(parseRoomRef('  ')).toBeNull();
  });
});

describe('isSharedClientId', () => {
  test('a Client ID Metadata Document URL is shared by every installation', () => {
    expect(isSharedClientId('https://ve-brain.viewengine.ai/oauth/markup/client.json')).toBe(true);
  });

  test('a registered client id or a bare origin is not', () => {
    expect(isSharedClientId('abc123')).toBe(false);
    expect(isSharedClientId('https://example.com/')).toBe(false);
    expect(isSharedClientId('http://localhost:5173/client.json')).toBe(false);
  });
});
