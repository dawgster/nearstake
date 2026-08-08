import { LogOut, Wallet } from 'lucide-react';
import { useNearWallet } from 'near-connect-hooks';

export function WalletButton() {
  const { loading, signedAccountId, signIn, signOut } = useNearWallet();

  if (signedAccountId) {
    return (
      <button className="wallet-button connected" type="button" onClick={() => void signOut()}>
        <span className="wallet-dot" />
        <span>{signedAccountId}</span>
        <LogOut size={15} aria-hidden="true" />
      </button>
    );
  }

  return (
    <button className="wallet-button" type="button" onClick={() => void signIn()} disabled={loading}>
      <Wallet size={17} aria-hidden="true" />
      {loading ? 'Finding wallets…' : 'Connect wallet'}
    </button>
  );
}
