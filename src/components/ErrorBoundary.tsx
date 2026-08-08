import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  /** Shown in place of the crashed subtree. */
  label: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  error?: Error;
}

/**
 * Keeps a render-time throw contained to one route instead of unmounting the
 * whole tree and leaving a blank page. Suspense covers loading; this covers
 * failing.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {};

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[nearstake] ${this.props.label} failed to render`, error, info.componentStack);
  }

  handleReset = () => {
    this.setState({ error: undefined });
    this.props.onReset?.();
  };

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="boundary-card" role="alert">
        <h2>{this.props.label} stopped responding.</h2>
        <p>
          Nothing was sent to your wallet, and no funds are affected. Your shortlist and
          activity history are stored separately and are still intact.
        </p>
        <p className="boundary-detail">{error.message}</p>
        <div className="boundary-actions">
          <button className="primary-action" type="button" onClick={this.handleReset}>Try again</button>
          <button className="secondary-action" type="button" onClick={() => window.location.reload()}>Reload NearStake</button>
        </div>
      </div>
    );
  }
}
