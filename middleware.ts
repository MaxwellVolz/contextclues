// Rejects requests addressed to a hostname this server was not asked to serve.
//
// Binding the loopback interface keeps other machines out, but not other websites: a
// page can point its own hostname at 127.0.0.1 (DNS rebinding) and then read the API as
// same-origin. The browser still sends that hostname in Host, which is what gives it away.
//
// An IP address in Host is always fine: rebinding needs a name to rebind.

export const config = { runtime: "nodejs" };

export function middleware(req: Request): Response | undefined {
  if (isAllowedHost(req.headers.get("host"), process.env.CONTEXTCLUES_HOST)) return undefined;
  return new Response(
    "Forbidden: unexpected Host header. Open ContextClues at http://localhost, or start it with --host <name>.\n",
    { status: 403, headers: { "Content-Type": "text/plain" } },
  );
}

/** `configured` is the --host the CLI was started with. */
export function isAllowedHost(header: string | null, configured?: string): boolean {
  if (!header) return false;
  let hostname: string;
  try {
    hostname = new URL(`http://${header}`).hostname; // drops the port, lowercases
  } catch {
    return false;
  }
  return (
    hostname === "localhost" ||
    hostname === configured?.toLowerCase() ||
    /^\d+\.\d+\.\d+\.\d+$/.test(hostname) ||
    hostname.startsWith("[")
  );
}
