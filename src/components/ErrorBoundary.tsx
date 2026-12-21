import React, { Component, type ReactNode } from 'react';
import { AlertTriangle, RefreshCw, RotateCcw } from 'lucide-react';
import { formatReadableError } from '../lib/firestoreErrors';
import { isChunkLoadError, recoverFromStaleCache } from '../lib/pwaRecovery';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  recovering: boolean;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    error: null,
    recovering: false,
  };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('ErrorBoundary caught error:', error, info);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null, recovering: false });
  };

  handleHardReload = () => {
    this.setState({ recovering: true });
    void recoverFromStaleCache('error-boundary', true);
  };

  render() {
    if (this.state.hasError) {
      const chunkError = isChunkLoadError(this.state.error);
      const readableMessage = chunkError
        ? 'Uma nova versão do aplicativo foi publicada e alguns arquivos em cache precisam ser atualizados.'
        : formatReadableError(
            this.state.error,
            'Ocorreu uma falha inesperada na interface.',
          );

      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-6">
          <div className="max-w-md w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-600 dark:text-red-400">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h2 className="text-base font-semibold">
                {chunkError ? 'Atualização necessária' : 'Erro de operação'}
              </h2>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              {readableMessage}
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              <button
                type="button"
                disabled={this.state.recovering}
                onClick={this.handleHardReload}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#0F1E36] hover:bg-[#192F52] dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-slate-200 rounded-lg transition-colors cursor-pointer disabled:opacity-60"
              >
                <RefreshCw className={`w-4 h-4 ${this.state.recovering ? 'animate-spin' : ''}`} />
                {this.state.recovering ? 'Atualizando...' : 'Limpar cache e atualizar'}
              </button>
              {!chunkError && (
                <button
                  type="button"
                  disabled={this.state.recovering}
                  onClick={this.handleReset}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                  Tentar novamente
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
