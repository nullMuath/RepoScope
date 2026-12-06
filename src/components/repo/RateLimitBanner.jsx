import { useRateLimit } from '../../hooks/useRateLimit';

/** Shows up when fewer than 15 GitHub API calls are left this hour. */
export default function RateLimitBanner() {
  const { remaining, limit, resetAt } = useRateLimit();
  if (remaining == null || remaining >= 15) return null;
  const t = resetAt?.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' });
  return (
    <div className="rate-banner mono" role="status">
      GitHub limit: {remaining}/{limit} calls left, resets at {t}.
      {limit <= 60 && ' Sign in with GitHub to get 5,000 an hour.'}
    </div>
  );
}
