import { useEffect, useState } from 'react';
import { getRateLimit, onRateLimit } from '../services/github';

/** Live GitHub rate limit, updated after every API call. */
export function useRateLimit() {
  const [rate, setRate] = useState(getRateLimit);
  useEffect(() => onRateLimit(setRate), []);
  return rate;
}
