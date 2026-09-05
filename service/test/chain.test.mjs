import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createChainReader } from '../src/chain.mjs';

const OWNER = 'owner.near';
const OWNER_KEY = 'ed25519:GmVfU7rouwjuwUk2vREffYNewYeoQw8Y52KsTJAgCqJW';

/** Answers RPC queries from a table keyed by `request_type`. */
function stubRpc(answers) {
  const calls = [];
  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body.params);
    const answer = answers[body.params.request_type];
    return { json: async () => (typeof answer === 'function' ? answer(body.params) : answer) };
  };
  return { fetchImpl, calls };
}

describe('ownsFullAccessKey', () => {
  // The check this exists for. Before it, the publish route verified the
  // signature against a public key taken from the request body and never asked
  // the chain whose key it was — so a freshly generated key belonging to nobody
  // could publish a profile for any pool, and did.
  it('rejects a key that is on no account', async () => {
    const { fetchImpl } = stubRpc({
      view_access_key: { jsonrpc: '2.0', error: { name: 'HANDLER_ERROR', cause: { name: 'UNKNOWN_ACCESS_KEY' } } },
    });
    const chain = createChainReader('https://rpc.test', { fetchImpl });

    assert.equal(await chain.ownsFullAccessKey(OWNER, 'ed25519:8zS8zJXXyPPtbc23cXX8zg14oNCPQUyWDBW93Y4vcqJ3'), false);
  });

  it('accepts a full-access key on the account', async () => {
    const { fetchImpl, calls } = stubRpc({
      view_access_key: { jsonrpc: '2.0', result: { nonce: 1, permission: 'FullAccess' } },
    });
    const chain = createChainReader('https://rpc.test', { fetchImpl });

    assert.equal(await chain.ownsFullAccessKey(OWNER, OWNER_KEY), true);
    assert.deepEqual(calls[0], {
      request_type: 'view_access_key', finality: 'final', account_id: OWNER, public_key: OWNER_KEY,
    });
  });

  // A function-call key is scoped to one contract. Holding one says nothing
  // about owning the account, and NEP-413 signing means a full-access key.
  it('rejects a function-call key on the account', async () => {
    const { fetchImpl } = stubRpc({
      view_access_key: { jsonrpc: '2.0', result: { nonce: 1, permission: { FunctionCall: { receiver_id: 'meme.near', method_names: [] } } } },
    });
    const chain = createChainReader('https://rpc.test', { fetchImpl });

    assert.equal(await chain.ownsFullAccessKey(OWNER, OWNER_KEY), false);
  });

  it('refuses malformed input without asking the chain', async () => {
    const { fetchImpl, calls } = stubRpc({});
    const chain = createChainReader('https://rpc.test', { fetchImpl });

    assert.equal(await chain.ownsFullAccessKey('NOT an account', OWNER_KEY), false);
    assert.equal(await chain.ownsFullAccessKey(OWNER, ''), false);
    assert.equal(calls.length, 0);
  });
});

describe('getPoolOwnerId', () => {
  const ownerBytes = (owner) => ({ jsonrpc: '2.0', result: { result: [...Buffer.from(`"${owner}"`)] } });

  it('reads the owner off the pool contract', async () => {
    const { fetchImpl } = stubRpc({ call_function: ownerBytes(OWNER) });
    const chain = createChainReader('https://rpc.test', { fetchImpl });

    assert.equal(await chain.getPoolOwnerId('pool.poolv1.near'), OWNER);
  });

  it('caches within the hour and asks again after it', async () => {
    let clock = 0;
    const { fetchImpl, calls } = stubRpc({ call_function: ownerBytes(OWNER) });
    const chain = createChainReader('https://rpc.test', { fetchImpl, now: () => clock });

    await chain.getPoolOwnerId('pool.poolv1.near');
    await chain.getPoolOwnerId('pool.poolv1.near');
    assert.equal(calls.length, 1);

    clock += 60 * 60 * 1000 + 1;
    await chain.getPoolOwnerId('pool.poolv1.near');
    assert.equal(calls.length, 2);
  });

  it('throws rather than inventing an owner when the query fails', async () => {
    const { fetchImpl } = stubRpc({ call_function: { jsonrpc: '2.0', error: { message: 'rate limited' } } });
    const chain = createChainReader('https://rpc.test', { fetchImpl });

    await assert.rejects(() => chain.getPoolOwnerId('pool.poolv1.near'), /Pool contract query failed/);
  });
});
