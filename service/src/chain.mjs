/**
 * The two things this service checks against NEAR itself, kept together and
 * apart from the HTTP layer so they can be tested without standing a server up.
 *
 * `createChainReader` takes the RPC url rather than reading the environment, so
 * a test can hand it a stub and a deployment can hand it whatever it is
 * configured with.
 */
const isAccountId = (value) => typeof value === 'string' && value.length >= 2 && value.length <= 64 && /^[a-z\d._-]+$/.test(value);

const OWNER_CACHE_TTL_MS = 60 * 60 * 1000;

export function createChainReader(rpcUrl, { now = () => Date.now(), fetchImpl = fetch } = {}) {
  // A pool's owner essentially never changes, and publish is the only path that
  // needs it.
  const ownerCache = new Map();

  const query = async (params) => {
    const response = await fetchImpl(rpcUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'nearstake', method: 'query', params }),
    });
    return response.json();
  };

  async function getPoolOwnerId(poolId) {
    const cached = ownerCache.get(poolId);
    if (cached && now() - cached.at < OWNER_CACHE_TTL_MS) return cached.ownerId;
    const json = await query({ request_type: 'call_function', finality: 'final', account_id: poolId, method_name: 'get_owner_id', args_base64: '' });
    const bytes = json?.result?.result;
    if (!Array.isArray(bytes)) throw new Error('Pool contract query failed.');
    const ownerId = Buffer.from(bytes).toString('utf8').replaceAll('"', '');
    if (!isAccountId(ownerId)) throw new Error('Pool did not return a valid owner.');
    ownerCache.set(poolId, { ownerId, at: now() });
    return ownerId;
  }

  /**
   * Whether `publicKey` is a full-access key on `accountId`, right now, on chain.
   *
   * Without this the whole proof is decorative. The signature is checked against
   * a public key that arrives *in the request body*, so anyone could generate a
   * keypair, sign the claim with it, submit it alongside the real owner's
   * account id, and publish. The owner check compares `get_owner_id` against
   * another field the caller supplies, which a caller who wants to impersonate
   * the owner simply fills in correctly. Verified end to end before this
   * existed: a freshly generated key that is on no NEAR account published a
   * profile for a pool it has nothing to do with, and the service answered 200.
   *
   * Full access specifically, matching what the browser checks and what NEP-413
   * signing means: a function-call key is scoped to a contract and is not a
   * claim of account ownership.
   */
  async function ownsFullAccessKey(accountId, publicKey) {
    if (!isAccountId(accountId) || typeof publicKey !== 'string' || !publicKey) return false;
    const json = await query({ request_type: 'view_access_key', finality: 'final', account_id: accountId, public_key: publicKey });
    // A key that is not on the account comes back as an RPC error, not a result.
    if (json?.error || !json?.result) return false;
    return json.result.permission === 'FullAccess';
  }

  return { getPoolOwnerId, ownsFullAccessKey };
}
