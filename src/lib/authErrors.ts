/** Turns Supabase auth errors into messages a student (or a reviewer) can act on. */
export function friendlyAuthError(e: { message: string; code?: string }): string {
  const code = e.code ?? '';
  const msg = e.message.toLowerCase();
  if (code === 'over_email_send_rate_limit' || msg.includes('rate limit')) return 'Too many emails were requested. Wait a few minutes, then try again.';
  if (code === 'email_address_not_authorized' || msg.includes('not authorized')) return 'We could not send an email to this address. The site owner needs to set up custom SMTP in Supabase.';
  if (code === 'invalid_credentials' || msg.includes('invalid login')) return 'Wrong email or password.';
  if (code === 'email_not_confirmed' || msg.includes('not confirmed')) return 'Your email is not confirmed yet.';
  if (code === 'user_already_exists' || msg.includes('already registered')) return 'An account with this email already exists. Sign in instead.';
  if (code === 'weak_password' || msg.includes('password should')) return 'Choose a stronger password of at least 8 characters.';
  if (code === 'otp_expired' || msg.includes('expired') || msg.includes('invalid') || msg.includes('token')) return 'That code is wrong or has expired. Request a new code.';
  return e.message;
}

export const isNotConfirmed = (e: { message: string; code?: string }) => e.code === 'email_not_confirmed' || e.message.toLowerCase().includes('not confirmed');
