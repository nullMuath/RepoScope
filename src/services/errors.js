/**
 * Typed errors so the UI can show the right message for each case.
 * kind: 'not_found' | 'rate_limit' | 'unauthorized' | 'network' | 'too_large' | 'config' | 'unknown'
 */
export class AppError extends Error {
  constructor(kind, message, extra = {}) {
    super(message);
    this.name = 'AppError';
    this.kind = kind;
    Object.assign(this, extra);
  }
}

/** A friendly one-liner for any error. */
export function friendly(err) {
  if (!err) return '';
  if (err instanceof AppError) {
    if (err.kind === 'rate_limit' && err.resetAt) {
      const t = err.resetAt.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' });
      return `GitHub limit reached (resets at ${t}). Connect GitHub in Profile → Security or add GITHUB_TOKEN to .env for 5,000 req/hr.`;
    }
    return err.message;
  }
  if (err.name === 'AbortError') return '';
  return err.message || 'Something went wrong.';
}
