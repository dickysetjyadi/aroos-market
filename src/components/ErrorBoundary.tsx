import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { isDynamicImportError } from '../utils/lazyWithRetry';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  isChunkError: boolean;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '', isChunkError: false };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const chunkError = isDynamicImportError(error);
    const message = chunkError
      ? 'Tampilan terbaru perlu dimuat ulang karena koneksi terputus atau halaman baru diperbarui.'
      : error instanceof Error && error.message
        ? error.message
        : 'Terjadi gangguan tampilan sementara.';
    return { hasError: true, errorMessage: message, isChunkError: chunkError };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('UI ErrorBoundary caught error:', error, info.componentStack);
  }

  handleRetry = () => {
    if (this.state.isChunkError && typeof window !== 'undefined') {
      window.location.reload();
      return;
    }
    this.setState({ hasError: false, errorMessage: '', isChunkError: false });
    if (this.props.onReset) {
      this.props.onReset();
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[240px] w-full flex items-center justify-center p-4 sm:p-6">
          <div className="w-full max-w-md bg-white border border-neutral-200 rounded-3xl p-6 text-center shadow-sm space-y-3">
            <div className="w-11 h-11 rounded-full bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-neutral-900">
                {this.props.fallbackTitle || 'Tampilan Bermasalah'}
              </h3>
              <p className="text-xs text-neutral-500 leading-relaxed">
                {this.state.errorMessage}
              </p>
            </div>
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-neutral-900 hover:bg-black text-white rounded-full text-xs font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{this.state.isChunkError ? 'Muat Ulang Halaman' : 'Muat Ulang Bagian Ini'}</span>
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
