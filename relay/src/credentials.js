// Where a connection's room credentials come from: the room token, and the
// member's name and secret. They used to ride in the WebSocket URL
// (?token=…&name=…&member=…), which Cloudflare's request logs and `wrangler
// tail` keep in full, so anyone with log access could connect as any member.
// A plugin now sends them in headers, named so Cloudflare's logs show the
// secret ones as REDACTED (a name containing "token" or "secret"). A plugin
// from before still sends them in the URL, and that keeps working.

export const CREDENTIAL_HEADERS = {
  token: "X-Coffeehouse-Token",
  name: "X-Coffeehouse-Name",
  member: "X-Coffeehouse-Member-Secret",
  // A one-time link code (aliases.js), when a person's other computer joins
  // under their name. Named "token" so the logs redact it.
  link: "X-Coffeehouse-Link-Token",
};

export function credentialsFrom(request) {
  const url = new URL(request.url);
  const read = (field) => request.headers.get(CREDENTIAL_HEADERS[field]) ?? url.searchParams.get(field);
  const link = request.headers.get(CREDENTIAL_HEADERS.link);
  return { token: read("token") ?? "", name: read("name"), member: read("member"), ...(link && { link }) };
}

// What GET /config tells a plugin: the public sign-in settings, and that this
// relay reads credentials from headers, so the plugin can leave them out of
// the URL. A relay from before says nothing, and gets them in the URL.
export function relayConfig(publicSettings) {
  return { ...publicSettings, credentials: "headers" };
}
