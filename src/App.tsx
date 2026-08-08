import Home from "@/pages/home";
import { NearProvider } from 'near-connect-hooks';
import { NetworkId } from '@/config';

function App () {
  return (
    <NearProvider config={{
      network: NetworkId,
      features: {
        signMessage: true,
        signInWithoutAddKey: true,
        signAndSendTransaction: true,
        signAndSendTransactions: true,
      },
    }}>
      <Home />
    </NearProvider>
  );
};

export default App;
