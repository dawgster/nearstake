import { MotionConfig } from 'motion/react';
import { NearProvider } from 'near-connect-hooks';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { NetworkId } from '@/config';
import Home from '@/pages/home';

function App() {
  return (
    // reducedMotion="user" is what actually honours prefers-reduced-motion here.
    // Every animation in the app is driven by Motion in JavaScript, so the CSS
    // media query in globals.css never sees them.
    <MotionConfig reducedMotion="user">
      <NearProvider config={{
        network: NetworkId,
        features: {
          signMessage: true,
          signInWithoutAddKey: true,
          signAndSendTransaction: true,
          signAndSendTransactions: true,
        },
      }}>
        <ErrorBoundary label="NearStake">
          <Home />
        </ErrorBoundary>
      </NearProvider>
    </MotionConfig>
  );
}

export default App;
