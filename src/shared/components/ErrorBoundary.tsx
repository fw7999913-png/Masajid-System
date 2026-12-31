// Graceful Arabic ErrorBoundary preventing blank white screens anywhere in the SPA.
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Link } from 'react-router'

interface Props {
  children: ReactNode
  resetKey?: string
  homePath?: string
}

interface State {
  hasError: boolean
  message: string
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: unknown): State {
    const message = error instanceof Error ? error.message : 'حدث خطأ غير متوقع أثناء عرض الصفحة.'
    return { hasError: true, message }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Masajid UI ErrorBoundary caught:', error, info.componentStack)
  }

  componentDidUpdate(prevProps: Props): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, message: '' })
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false, message: '' })
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children
    }

    const homePath = this.props.homePath ?? '/'

    return (
      <div className="bento-page appr-page" role="alert">
        <section className="bento-card appr-error-boundary-card">
          <h1>حدث خطأ غير متوقع أثناء عرض الصفحة</h1>
          <p className="muted-line">
            نعتذر عن هذا الخلل العارض. يمكنك إعادة المحاولة فورًا أو العودة إلى الرئيسية دون فقدان بياناتك المحفوظة.
          </p>
          {this.state.message && (
            <p className="appr-error-boundary-detail" dir="auto">
              {this.state.message}
            </p>
          )}
          <div className="appr-error-boundary-actions">
            <button type="button" className="appr-primary-pill" onClick={this.handleRetry}>
              إعادة المحاولة
            </button>
            <Link
              className="appr-back-pill"
              to={homePath}
              onClick={this.handleRetry}
            >
              العودة للرئيسية
            </Link>
          </div>
        </section>
      </div>
    )
  }
}
