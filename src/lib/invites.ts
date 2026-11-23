import { supabase } from './supabase';
import type { UserRole } from './types';

export interface UserInvite {
  id: string;
  token: string;
  role: Extract<UserRole, 'guest' | 'user' | 'admin'>;
  project_ids: string[];
  note: string | null;
  created_by: string | null;
  created_at: string;
  expires_at: string;
  used_by: string | null;
  used_at: string | null;
  revoked_at: string | null;
}

const PENDING_INVITE_KEY = 'siteop_pending_invite_v1';

/** Build the shareable signup URL for an invite token. */
export function buildInviteUrl(token: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/?invite=${encodeURIComponent(token)}`;
}

/** Reads `?invite=<token>` from the current URL and persists it in sessionStorage
 *  so it survives email-confirmation redirects or page reloads. */
export function captureInviteTokenFromUrl(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const url = new URL(window.location.href);
    const token = url.searchParams.get('invite')?.trim();
    if (token) {
      sessionStorage.setItem(PENDING_INVITE_KEY, token);
      return token;
    }
    return sessionStorage.getItem(PENDING_INVITE_KEY);
  } catch {
    return null;
  }
}

export function getPendingInviteToken(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return sessionStorage.getItem(PENDING_INVITE_KEY);
  } catch {
    return null;
  }
}

export function clearPendingInviteToken(): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.removeItem(PENDING_INVITE_KEY);
    const url = new URL(window.location.href);
    if (url.searchParams.has('invite')) {
      url.searchParams.delete('invite');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
  } catch {
    /* ignore */
  }
}

export async function fetchInvites(): Promise<UserInvite[]> {
  const { data, error } = await supabase
    .from('user_invites')
    .select('*')
    .is('used_at', null)
    .is('revoked_at', null)
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) {
    console.warn('Fetch invites failed:', error);
    return [];
  }
  return (data || []) as UserInvite[];
}

export async function createInvite(args: {
  role: Extract<UserRole, 'guest' | 'user' | 'admin'>;
  projectIds: string[];
  note?: string;
}): Promise<UserInvite> {
  const { data, error } = await supabase.rpc('siteop_create_invite', {
    p_role: args.role,
    p_project_ids: args.role === 'admin' ? [] : args.projectIds,
    p_note: args.note?.trim() || null,
    p_expires_days: 7
  });
  if (error || !data) throw new Error(error?.message || 'Could not create invite link.');
  return data as UserInvite;
}

export async function revokeInvite(inviteId: string): Promise<void> {
  const { error } = await supabase.rpc('siteop_revoke_invite', { p_invite_id: inviteId });
  if (error) throw new Error(error.message);
}

export async function claimInvite(token: string): Promise<{ role: UserRole; already_claimed?: boolean }> {
  const { data, error } = await supabase.rpc('siteop_claim_invite', { p_token: token });
  if (error) throw new Error(error.message);
  return (data || {}) as { role: UserRole; already_claimed?: boolean };
}
