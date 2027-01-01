import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred while loading the page.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('TWIBE render error:', error, info.componentStack);
  }

  handleReload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--canvas)] p-6 text-[var(--text-primary)]">
          <div className="liquid-modal w-full max-w-md space-y-4 rounded-3xl p-7 text-center">
            <h1 className="font-display text-xl font-semibold tracking-[-0.02em]">
              Something went wrong
            </h1>
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={this.handleReload}
              className="liquid-btn-primary inline-flex h-11 items-center justify-center rounded-full px-6 text-sm font-semibold"
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
