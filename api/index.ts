// Vercel serverless entry. vercel.json rewrites /api/* and /docs to this single Express app.
import app from '../server/app';

export default app;
