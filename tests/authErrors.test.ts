import { describe, expect, it } from 'vitest';
import { friendlyAuthError, isNotConfirmed } from '../src/lib/authErrors';

describe('friendlyAuthError', () => {
  it('explains email delivery problems', () => {
    expect(friendlyAuthError({ message: 'email rate limit exceeded', code: 'over_email_send_rate_limit' })).toContain('Too many emails');
    expect(friendlyAuthError({ message: 'Email address not authorized', code: 'email_address_not_authorized' })).toContain('custom SMTP');
  });

  it('maps sign-in and code errors', () => {
    expect(friendlyAuthError({ message: 'Invalid login credentials', code: 'invalid_credentials' })).toBe('Wrong email or password.');
    expect(friendlyAuthError({ message: 'Token has expired or is invalid', code: 'otp_expired' })).toContain('wrong or has expired');
    expect(friendlyAuthError({ message: 'User already registered' })).toContain('already exists');
    expect(friendlyAuthError({ message: 'Something unexpected' })).toBe('Something unexpected');
  });

  it('detects unconfirmed accounts', () => {
    expect(isNotConfirmed({ message: 'Email not confirmed', code: 'email_not_confirmed' })).toBe(true);
    expect(isNotConfirmed({ message: 'Invalid login credentials' })).toBe(false);
  });
});
