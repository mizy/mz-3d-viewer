const fingerprints = new WeakMap<File, string>();

/** Record the verified digest when an importer hashes the same immutable File in a worker. */
export function rememberFileFingerprint(file: File, fingerprint: string): void {
  fingerprints.set(file, fingerprint);
}

export async function fingerprintFile(file: File): Promise<string> {
  const known = fingerprints.get(file);
  if (known !== undefined) return known;
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
  rememberFileFingerprint(file, fingerprint);
  return fingerprint;
}
