/**
 * Bounds for outbound calls, in one place.
 *
 * Nine call sites had independently grown the same shape: an AbortController,
 * a setTimeout that aborts it, a fetch, a status check, a `json()` parse, and a
 * clearTimeout in a finally. Two more raced a promise against a timer by hand.
 * Every copy is a chance to forget the clearTimeout, to leave the timer running
 * on an early return, or to let the losing side of a race surface as an
 * unhandled rejection.
 *
 * The rule these encode: no call to something outside this process may run
 * without a bound on how long it is allowed to take. That is the rule the
 * control-centre outage broke — a transaction-status query awaited with no
 * bound, which stalled and took the whole portfolio read down with it.
 */

/**
 * Derived from `fetch` rather than written as `RequestInit`: the latter is a
 * type-only DOM interface, so eslint's no-undef cannot see it and would need
 * the rule relaxed for every TS file to accept it.
 */
type FetchInit = NonNullable<Parameters<typeof fetch>[1]>;

export interface JsonRequestOptions {
  timeoutMs?: number;
  init?: Omit<FetchInit, 'signal'>;
  /**
   * Builds the message for a non-2xx response. Receives the parsed body when
   * there was one, because several of these services put a useful `error`
   * field in a 4xx body that a bare status code would throw away.
   */
  messageForStatus?: (status: number, body: unknown) => string;
  /**
   * A caller's own cancellation, honoured alongside the timeout — so a
   * component unmounting and the deadline passing both abort the same request,
   * and neither has to know about the other.
   */
  signal?: AbortSignal;
}

const DEFAULT_TIMEOUT_MS = 8_000;

/**
 * Races a promise against a deadline.
 *
 * For work that is already a promise and cannot be cancelled — a near-kit view
 * call, say. The loser keeps running; attaching a handler to it here is what
 * stops its eventual rejection becoming an unhandled one, so no caller has to
 * remember that.
 */
export function withTimeout<T>(work: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  work.catch(() => undefined);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });
  return Promise.race([work, deadline]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** One JSON request: bounded, cancelled on timeout, parsed, status-checked. */
export async function fetchJson<T>(url: string, options: JsonRequestOptions = {}): Promise<T> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, init, messageForStatus, signal } = options;
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  const timer = setTimeout(abort, timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    // A body that is not JSON is not a crash: the status still has to be
    // reported, and some of these endpoints answer errors in plain text.
    const body = await response.json().catch(() => undefined) as unknown;
    if (!response.ok) {
      throw new Error(messageForStatus?.(response.status, body) ?? `${url} returned HTTP ${response.status}.`);
    }
    return body as T;
  } catch (error) {
    // Distinguish our deadline from the caller's own cancellation, so an
    // unmounting component is not reported to anyone as a timeout.
    if (controller.signal.aborted && !signal?.aborted) throw new Error(`Request to ${url} timed out.`);
    throw error instanceof Error ? error : new Error(`Request to ${url} failed.`);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/**
 * Fire-and-forget: never rejects, never throws, not worth awaiting.
 * Analytics must not break the page it measures.
 */
export function sendBeacon(url: string, init: Omit<FetchInit, 'signal'>): void {
  void fetchJson(url, { init, timeoutMs: 4_000 }).catch(() => undefined);
}
