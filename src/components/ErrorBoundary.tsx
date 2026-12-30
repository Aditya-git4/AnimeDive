import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Anime Type ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-dvh items-center justify-center bg-[#F5F6FA] p-6 text-center dark:bg-[#0A0B0F]">
          <div className="glass-strong max-w-md rounded-3xl p-8">
            <h1 className="font-display text-xl font-bold text-[#0E1117] dark:text-white">
              Something went wrong
            </h1>
            <p className="mt-2 text-sm text-[#525B70] dark:text-[#9AA3B5]">
              Please reload Anime Type to recover your session.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-6 rounded-full bg-[#FF5A5F] px-6 py-2.5 text-sm font-semibold text-white"
            >
              Reload
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
