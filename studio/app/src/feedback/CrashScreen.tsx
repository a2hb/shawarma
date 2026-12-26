// What people see when a screen fails to draw (a bug in the app), instead of a blank page: a plain
// sentence, Reload, and "Report this problem" filled in with what happened. Unsaved code is kept by the
// editor's own drafts (projects/drafts.ts), so a reload loses nothing typed.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { captureError } from '../monitoring';
import { ReportProblem } from './ReportProblem';
import './crash.css';
import { href, t } from '../i18n';

interface State { error: Error | null }

export class CrashScreen extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo) {
    captureError(error);
    console.error('Shawarma crashed while drawing a screen', error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    // the error's own text goes only into the problem report (for us); the screen says it in plain words
    const what = t('studio.crash.what', { error: error.message || error.name }).slice(0, 400);
    return (
      <main className="crash" role="alert">
        <p className="crash-mark">Shawarma</p>
        <h1>{t('studio.crash.title')}</h1>
        <p>{t('studio.crash.safe')}</p>
        <p className="crash-what">{t('chat.trackPage.err.generic')}</p>
        <div className="crash-actions">
          <button className="btn btn-primary" onClick={() => window.location.reload()}>{t('studio.crash.reload')}</button>
          <a className="btn" href={href('/')}>{t('studio.crash.back')}</a>
        </div>
        <p className="crash-report"><ReportProblem error={what} /></p>
      </main>
    );
  }
}
