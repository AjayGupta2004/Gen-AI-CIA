import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    env: {
      NODE_ENV: 'test',
      APP_URL: 'http://localhost:5173',
      SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_ANON_KEY: 'test-anon-key-0000000000',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key-000000',
      GEMINI_API_KEY: 'test-gemini-key-0000000000',
      API_KEY_PEPPER: 'test-pepper-test-pepper-test-pepper-1234',
      TOKEN_ENCRYPTION_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
      CRON_SECRET: 'test-cron-secret-test-cron-secret',
    },
  },
});
