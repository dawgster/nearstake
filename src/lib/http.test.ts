import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchJson, withTimeout } from '@/lib/http';

const originalFetch = globalThis.fetch;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  globalThis.fetch = originalFetch;
});

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

describe('withTimeout', () => {
  it('rejects once the deadline passes', async () => {
    const stalled = new Promise(() => {});
    const bounded = withTimeout(stalled, 1_000, 'took too long');
    const assertion = expect(bounded).rejects.toThrow('took too long');
    await vi.advanceTimersByTimeAsync(1_000);
    await assertion;
  });

  it('swallows a late rejection from the promise that lost the race', async () => {
    // The regression this guards: readPoolMetadata carried a hand-written
    // `metadata.catch(() => undefined)` with a comment explaining why it had to
    // be there. Callers should not have to remember that, so the helper owns
    // it. Vitest fails a run on an unhandled rejection, so this test passing
    // at all is the assertion.
    const doomed = new Promise((_, reject) => setTimeout(() => reject(new Error('late failure')), 2_000));
    const bounded = withTimeout(doomed, 1_000, 'took too long');
    const assertion = expect(bounded).rejects.toThrow('took too long');
    await vi.advanceTimersByTimeAsync(1_000);
    await assertion;
    await vi.advanceTimersByTimeAsync(2_000);
  });

  it('passes a value straight through when it wins', async () => {
    await expect(withTimeout(Promise.resolve('done'), 1_000, 'nope')).resolves.toBe('done');
  });
});

describe('fetchJson', () => {
  it('parses a successful body', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ ok: true }));
    await expect(fetchJson<{ ok: boolean }>('https://example.test/x')).resolves.toEqual({ ok: true });
  });

  it('aborts the request when the deadline passes, and says so', async () => {
    globalThis.fetch = vi.fn((_url: string, init?: { signal?: AbortSignal }) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    })) as unknown as typeof fetch;

    const pending = fetchJson('https://example.test/slow', { timeoutMs: 500 });
    const assertion = expect(pending).rejects.toThrow(/timed out/i);
    await vi.advanceTimersByTimeAsync(500);
    await assertion;
  });

  it('reports a caller cancellation as itself, not as a timeout', async () => {
    // An unmounting component is not a slow server; conflating them would put
    // "timed out" in front of a user who simply navigated away.
    const controller = new AbortController();
    globalThis.fetch = vi.fn((_url: string, init?: { signal?: AbortSignal }) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted by caller')));
    })) as unknown as typeof fetch;

    const pending = fetchJson('https://example.test/slow', { timeoutMs: 10_000, signal: controller.signal });
    const assertion = expect(pending).rejects.toThrow(/aborted by caller/);
    controller.abort();
    await assertion;
  });

  it('prefers the service’s own error message over a bare status', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(jsonResponse({ error: 'That mix has been removed.' }, 404));
    await expect(fetchJson('https://example.test/mix', {
      messageForStatus: (_status, body) => (body as { error?: string }).error ?? 'fallback',
    })).rejects.toThrow('That mix has been removed.');
  });

  it('still reports the status when the error body is not JSON', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(new Response('gateway exploded', { status: 502 }));
    await expect(fetchJson('https://example.test/x')).rejects.toThrow(/HTTP 502/);
  });
});
