import type { SupabaseClient } from "@supabase/supabase-js";

export interface AuthUser {
  id: string;
  email: string | null;
}

export interface Profile {
  username: string;
  avatar: string;
  rating: number;
  wins: number;
  losses: number;
  draws: number;
  /** Blitz has its own rating and record. */
  blitz: { rating: number; wins: number; losses: number; draws: number };
  /** Output Rush rating ("Rush Points") and record. */
  rush: { rating: number; wins: number; losses: number; draws: number };
}

/** A message that is safe and useful to show to the user. */
export class AuthError extends Error {}

/**
 * Everything the app needs from the identity provider. The UI depends on this
 * interface, not on Supabase, so it can be tested with a fake.
 */
export interface AuthService {
  getUser(): Promise<AuthUser | null>;
  onChange(callback: (user: AuthUser | null) => void): () => void;
  getAccessToken(): Promise<string | null>;
  signUp(
    email: string,
    password: string,
    username: string,
    avatar?: string,
  ): Promise<{ needsEmailConfirmation: boolean }>;
  /** Confirms a new account with the 6-digit code from the sign-up email, and signs in. */
  verifySignUpCode(email: string, code: string): Promise<void>;
  /** Sends the sign-up code again. */
  resendSignUpCode(email: string): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  /** Emails a code for choosing a new password (sent even if no account exists: never reveals that). */
  requestPasswordReset(email: string): Promise<void>;
  /** Checks the reset code, then sets the new password. Leaves the player signed in. */
  resetPassword(email: string, code: string, newPassword: string): Promise<void>;
  signOut(): Promise<void>;
  isUsernameAvailable(username: string): Promise<boolean>;
  getProfile(userId: string): Promise<Profile | null>;
}

function friendly(message: string | undefined, fallback: string): string {
  const text = (message ?? "").toLowerCase();
  if (text.includes("error sending"))
    return "We could not send the email right now. Try again in a few minutes.";
  if (text.includes("database error")) return "That username is taken or not allowed.";
  if (text.includes("already registered")) return "An account with this email already exists.";
  if (text.includes("invalid login")) return "Wrong email or password.";
  if (text.includes("token") || text.includes("otp"))
    return "That code is wrong or has expired. Check the latest email or send a new code.";
  if (text.includes("different from the old"))
    return "Choose a new password, not the one you had before.";
  if (text.includes("not confirmed"))
    return "Confirm your email first: sign up again with this email to get a new code.";
  const wait = /after (\d+) seconds?/.exec(text);
  if (wait) return `Wait ${wait[1]} seconds before asking for another code.`;
  if (text.includes("password")) return "Use a password of at least 6 characters.";
  if (text.includes("email rate limit"))
    return "Too many sign-up emails were sent recently. Try again in an hour.";
  if (text.includes("rate limit")) return "Too many attempts. Wait a minute and try again.";
  return fallback;
}

export function createSupabaseAuthService(supabase: SupabaseClient): AuthService {
  const toUser = (user: { id: string; email?: string } | null | undefined): AuthUser | null =>
    user ? { id: user.id, email: user.email ?? null } : null;

  return {
    async getUser() {
      const { data } = await supabase.auth.getSession();
      return toUser(data.session?.user);
    },

    onChange(callback) {
      const { data } = supabase.auth.onAuthStateChange((_event, session) => {
        callback(toUser(session?.user));
      });
      return () => data.subscription.unsubscribe();
    },

    async getAccessToken() {
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    },

    async signUp(email, password, username, avatar) {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: avatar ? { username, avatar } : { username },
          // Send the confirmation link back to this site. Supabase only honours it
          // if the address is in Authentication > URL Configuration > Redirect URLs;
          // otherwise it falls back to the project's Site URL.
          emailRedirectTo: `${window.location.origin}/`,
        },
      });
      if (error) throw new AuthError(friendly(error.message, "Could not create the account."));
      return { needsEmailConfirmation: !data.session };
    },

    async verifySignUpCode(email, code) {
      const { error } = await supabase.auth.verifyOtp({ email, token: code, type: "signup" });
      if (error) throw new AuthError(friendly(error.message, "Could not check the code."));
    },

    async resendSignUpCode(email) {
      const { error } = await supabase.auth.resend({ type: "signup", email });
      if (error) throw new AuthError(friendly(error.message, "Could not send a new code."));
    },

    async signIn(email, password) {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw new AuthError(friendly(error.message, "Could not log in."));
    },

    async requestPasswordReset(email) {
      const { error } = await supabase.auth.resetPasswordForEmail(email);
      if (error) throw new AuthError(friendly(error.message, "Could not send the code."));
    },

    async resetPassword(email, code, newPassword) {
      const verified = await supabase.auth.verifyOtp({ email, token: code, type: "recovery" });
      if (verified.error) {
        throw new AuthError(friendly(verified.error.message, "Could not check the code."));
      }
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw new AuthError(friendly(error.message, "Could not change the password."));
    },

    async signOut() {
      await supabase.auth.signOut();
    },

    async isUsernameAvailable(username) {
      const { data, error } = await supabase.rpc("is_username_available", {
        p_username: username,
      });
      if (error) throw new AuthError("Could not check the username.");
      return data === true;
    },

    async getProfile(userId) {
      const { data } = await supabase
        .from("profiles")
        .select(
          "username, avatar, rating, wins, losses, draws, blitz_rating, blitz_wins, blitz_losses, blitz_draws, rush_rating, rush_wins, rush_losses, rush_draws",
        )
        .eq("id", userId)
        .maybeSingle();
      if (!data) return null;
      const row = data as Omit<Profile, "blitz" | "rush"> & {
        blitz_rating: number | null;
        blitz_wins: number | null;
        blitz_losses: number | null;
        blitz_draws: number | null;
        rush_rating: number | null;
        rush_wins: number | null;
        rush_losses: number | null;
        rush_draws: number | null;
      };
      return {
        username: row.username,
        avatar: row.avatar,
        rating: row.rating,
        wins: row.wins,
        losses: row.losses,
        draws: row.draws,
        blitz: {
          rating: row.blitz_rating ?? 1200,
          wins: row.blitz_wins ?? 0,
          losses: row.blitz_losses ?? 0,
          draws: row.blitz_draws ?? 0,
        },
        rush: {
          rating: row.rush_rating ?? 1200,
          wins: row.rush_wins ?? 0,
          losses: row.rush_losses ?? 0,
          draws: row.rush_draws ?? 0,
        },
      };
    },
  };
}
