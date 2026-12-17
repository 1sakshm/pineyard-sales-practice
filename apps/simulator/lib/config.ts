/** The pineyard-voice-backend base URL, without a trailing slash. */
export const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001').replace(/\/+$/, '');
