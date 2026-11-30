const PREFIX = "enc:v1:";

async function getAesKey(secret: string): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const keyMaterial = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey(
    "raw",
    keyMaterial,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function resolveEncryptionSecret(): string {
  const explicit = Deno.env.get("GITHUB_TOKEN_ENCRYPTION_KEY");
  if (explicit && explicit.length >= 16) return explicit;
  const fallback = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  return fallback;
}

export async function encryptGitHubToken(plaintext: string): Promise<string> {
  const secret = resolveEncryptionSecret();
  if (!secret) throw new Error("Server encryption key is not configured.");
  const key = await getAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuffer = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoded);
  const cipherBytes = new Uint8Array(cipherBuffer);
  return `${PREFIX}${toBase64(iv)}:${toBase64(cipherBytes)}`;
}

export async function decryptGitHubToken(stored: string): Promise<string> {
  if (!stored.startsWith(PREFIX)) {
    // Legacy plaintext token before migration
    return stored;
  }
  const secret = resolveEncryptionSecret();
  if (!secret) throw new Error("Server encryption key is not configured.");
  const rest = stored.slice(PREFIX.length);
  const [ivB64, cipherB64] = rest.split(":");
  if (!ivB64 || !cipherB64) throw new Error("Invalid encrypted token format.");
  const key = await getAesKey(secret);
  const iv = fromBase64(ivB64);
  const cipherBytes = fromBase64(cipherB64);
  const plainBuffer = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, cipherBytes);
  return new TextDecoder().decode(plainBuffer);
}

