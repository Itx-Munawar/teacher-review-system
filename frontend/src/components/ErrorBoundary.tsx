import React, { Component, ErrorInfo, ReactNode } from 'react';
import Icon from './Icon';
import { reportError } from '../utils/errorReporter';

interface Props {
    children: ReactNode;
    /** Optional custom fallback UI */
    fallback?: ReactNode;
    /** Called when an error is caught */
    onError?: (error: Error, errorInfo: ErrorInfo) => void;
}

/**
 * True for the errors browsers throw when a lazily loaded part of the app
 * cannot be downloaded: usually a tab opened before a deploy asking for a
 * file the new build no longer has (or a dropped connection).
 */
export const isChunkLoadError = (error: unknown): boolean => {
    const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
    return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ChunkLoadError|Loading chunk [\w-]+ failed/i.test(message);
};

interface State {
    hasError: boolean;
    error: Error | null;
}

class ErrorBoundary extends Component<Props, State> {
    constructor(props: Props) {
        super(props);
        this.state = { hasError: false, error: null };
    }

    static getDerivedStateFromError(error: Error): State {
        return { hasError: true, error };
    }

    componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        console.error('ErrorBoundary caught an error:', error, errorInfo);
        reportError(error, errorInfo.componentStack || undefined);
        this.props.onError?.(error, errorInfo);
    }

    handleReset = () => {
        this.setState({ hasError: false, error: null });
    };

    render() {
        if (this.state.hasError) {
            if (this.props.fallback !== undefined) {
                return this.props.fallback;
            }

            if (isChunkLoadError(this.state.error)) {
                return (
                    <div className="error-boundary" role="alert">
                        <div className="error-boundary-content">
                            <Icon name="info" size={48} />
                            <h2>This part of the site could not load</h2>
                            <p className="error-boundary-message">
                                The site was probably just updated, or the connection dropped. Reload to get the latest version.
                            </p>
                            <div className="error-boundary-actions">
                                <button onClick={() => window.location.reload()} className="btn-submit">
                                    Reload Page
                                </button>
                            </div>
                        </div>
                    </div>
                );
            }

            return (
                <div className="error-boundary">
                    <div className="error-boundary-content">
                        <Icon name="info" size={48} />
                        <h2>Something went wrong</h2>
                        <p className="error-boundary-message">
                            An unexpected error occurred. Please try again.
                        </p>
                        {this.state.error && (
                            <details className="error-boundary-details">
                                <summary>Error details</summary>
                                <pre>{this.state.error.message}</pre>
                            </details>
                        )}
                        <div className="error-boundary-actions">
                            <button onClick={this.handleReset} className="btn-submit">
                                Try Again
                            </button>
                            <button onClick={() => window.location.reload()} className="btn-cancel">
                                Reload Page
                            </button>
                        </div>
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}

export default ErrorBoundary;
