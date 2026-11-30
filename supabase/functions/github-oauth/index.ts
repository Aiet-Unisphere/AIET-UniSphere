import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { encryptGitHubToken } from "../_shared/githubCrypto.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

function resolveGitHubOAuthCredentials(redirectUri?: string, callerClientId?: string) {
  const prodClientId = Deno.env.get("GITHUB_PROD_CLIENT_ID") || Deno.env.get("GITHUB_CLIENT_ID");
  const prodClientSecret = Deno.env.get("GITHUB_PROD_CLIENT_SECRET") || Deno.env.get("GITHUB_CLIENT_SECRET");
  const devClientId = Deno.env.get("GITHUB_DEV_CLIENT_ID");
  const devClientSecret = Deno.env.get("GITHUB_DEV_CLIENT_SECRET");

  const isDevRedirect = typeof redirectUri === "string" && (
    redirectUri.includes("localhost") ||
    redirectUri.includes("127.0.0.1") ||
    redirectUri.includes(":5174") ||
    redirectUri.includes(":5173")
  );

  let githubClientId = prodClientId;
  let githubClientSecret = prodClientSecret;

  if (callerClientId && devClientId && callerClientId === devClientId) {
    githubClientId = devClientId;
    githubClientSecret = devClientSecret || prodClientSecret;
  } else if (isDevRedirect && devClientId && devClientSecret) {
    githubClientId = devClientId;
    githubClientSecret = devClientSecret;
  } else if (callerClientId && prodClientId && callerClientId === prodClientId) {
    githubClientId = prodClientId;
    githubClientSecret = prodClientSecret;
  }

  return { githubClientId, githubClientSecret };
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return json({ error: "Method not allowed." }, 405);
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return json({ error: "Missing authorization token." }, 401);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";

    // 1. Verify caller authentication using anon client + Bearer JWT token
    const userClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });

    const { data: { user: caller }, error: callerError } = await userClient.auth.getUser();
    if (callerError || !caller) {
      return json({ error: "Unauthorized: Invalid or expired authentication session." }, 401);
    }

    const { data: callerProfile, error: profileError } = await userClient
      .from("profiles")
      .select("account_status")
      .eq("id", caller.id)
      .maybeSingle();
    if (profileError || callerProfile?.account_status !== "ACTIVE") {
      return json({ error: "An active account is required to connect GitHub." }, 403);
    }

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false },
    });

    const body = await req.json();
    const action = body?.action || "callback";

    // ACTION: INITIATE — generate & persist one-time OAuth state bound to caller.id
    if (action === "initiate") {
      const redirectUri = typeof body?.redirect_uri === "string" ? body.redirect_uri : "";
      if (!redirectUri) {
        return json({ error: "redirect_uri is required." }, 400);
      }
      const { githubClientId } = resolveGitHubOAuthCredentials(redirectUri, body?.client_id);
      if (!githubClientId) {
        return json({ error: "GitHub OAuth client ID is not configured on server." }, 500);
      }

      const stateBytes = crypto.getRandomValues(new Uint8Array(24));
      const state = Array.from(stateBytes, (b) => b.toString(16).padStart(2, "0")).join("");
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

      const { error: stateError } = await supabaseAdmin
        .from("github_oauth_states")
        .insert({
          state,
          user_id: caller.id,
          redirect_uri: redirectUri,
          expires_at: expiresAt,
        });

      if (stateError) {
        console.error("Failed to persist OAuth state:", stateError.message);
        return json({ error: "Failed to initiate GitHub authorization." }, 500);
      }

      return json({ state, clientId: githubClientId, redirectUri }, 200);
    }

    // ACTION: DISCONNECT — revoke local credentials & preserve historical metadata
    if (action === "disconnect") {
      const now = new Date().toISOString();
      const { error: disconnectError } = await supabaseAdmin
        .from("github_connections")
        .update({
          access_token: null,
          token_encrypted: false,
          connection_status: "DISCONNECTED",
          disconnected_at: now,
          updated_at: now,
        })
        .eq("user_id", caller.id);

      if (disconnectError) {
        console.error("Failed to disconnect GitHub:", disconnectError.message);
        return json({ error: "Failed to disconnect GitHub account." }, 500);
      }

      return json({ success: true, message: "GitHub account disconnected." }, 200);
    }

    // ACTION: CALLBACK — validate state, exchange code, encrypt & store token
    const { code, state, redirect_uri, client_id: callerClientId } = body;

    if (!code) {
      return json({ error: "Authorization code is required." }, 400);
    }

    if (!state || typeof state !== "string") {
      return json({ error: "OAuth state parameter is required." }, 400);
    }

    // Validate one-time state bound to this authenticated user
    const nowIso = new Date().toISOString();
    const { data: stateRecord, error: stateLookupError } = await supabaseAdmin
      .from("github_oauth_states")
      .select("id, user_id, redirect_uri, expires_at, used_at")
      .eq("state", state)
      .eq("user_id", caller.id)
      .is("used_at", null)
      .gt("expires_at", nowIso)
      .maybeSingle();

    if (stateLookupError || !stateRecord) {
      return json({ error: "Invalid, expired, or already-used OAuth state. Please try connecting again." }, 400);
    }

    // Consume state immediately (one-time use)
    await supabaseAdmin
      .from("github_oauth_states")
      .update({ used_at: nowIso })
      .eq("id", stateRecord.id);

    const effectiveRedirectUri = redirect_uri || stateRecord.redirect_uri;
    const { githubClientId, githubClientSecret } = resolveGitHubOAuthCredentials(
      effectiveRedirectUri,
      callerClientId,
    );

    if (!githubClientId || !githubClientSecret) {
      return json({ error: "GitHub OAuth client secrets are not configured on server." }, 500);
    }

    // 2. Exchange code for access token with GitHub API
    const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json",
      },
      body: JSON.stringify({
        client_id: githubClientId,
        client_secret: githubClientSecret,
        code: code,
        redirect_uri: effectiveRedirectUri,
      }),
    });

    const tokenData = await tokenResponse.json();

    if (tokenData.error || !tokenData.access_token) {
      return json({
        error: tokenData.error_description || tokenData.error || "Failed to exchange GitHub authorization code.",
      }, 400);
    }

    const accessToken = tokenData.access_token as string;
    const tokenType = tokenData.token_type || "bearer";
    const scope = tokenData.scope || "";

    // 3. Fetch GitHub User Profile using access token
    const ghUserResponse = await fetch("https://api.github.com/user", {
      headers: {
        "Authorization": `Bearer ${accessToken}`,
        "User-Agent": "AIET-UniSphere-App",
        "Accept": "application/json",
      },
    });

    if (!ghUserResponse.ok) {
      return json({ error: "Failed to fetch GitHub profile for authenticated user." }, 400);
    }

    const ghUser = await ghUserResponse.json();
    const encryptedToken = await encryptGitHubToken(accessToken);

    // 4. Store encrypted connection securely in Supabase github_connections table
    const { data: connectionRecord, error: dbError } = await supabaseAdmin
      .from("github_connections")
      .upsert(
        {
          user_id: caller.id,
          github_user_id: String(ghUser.id),
          github_username: ghUser.login,
          avatar_url: ghUser.avatar_url,
          access_token: encryptedToken,
          token_encrypted: true,
          token_type: tokenType,
          scope: scope,
          connection_status: "CONNECTED",
          disconnected_at: null,
          last_synced_at: nowIso,
          updated_at: nowIso,
        },
        { onConflict: "user_id" },
      )
      .select("id, github_user_id, github_username, avatar_url, scope, connection_status")
      .single();

    if (dbError || !connectionRecord) {
      console.error("GitHub connection could not be stored securely:", dbError?.message || "No record returned.");
      return json({ error: "GitHub connection could not be saved. Please try again." }, 500);
    }

    return json({
      success: true,
      message: "GitHub account connected successfully.",
      connection: {
        id: connectionRecord.id,
        username: ghUser.login,
        avatarUrl: ghUser.avatar_url,
        githubUserId: ghUser.id,
        scope: scope,
        connectionStatus: connectionRecord.connection_status,
      },
    }, 200);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Internal server error.";
    return json({ error: msg }, 500);
  }
});
