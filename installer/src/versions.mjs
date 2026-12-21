// Versions as releases number them: 0.1.76. Anything else (a commit's hash,
// "unknown", nothing) is no version.
const parts = (v) => /^\d+\.\d+\.\d+/.exec(v ?? "")?.[0].split(".").map(Number) ?? null;

// Below 0 when a is the older. One that is no version is older than any.
export function compareVersions(a, b) {
  const [x, y] = [parts(a), parts(b)];
  if (!x || !y) return (x ? 1 : 0) - (y ? 1 : 0);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

export const atLeast = (version, wanted) => Boolean(parts(version) && parts(wanted)) && compareVersions(version, wanted) >= 0;
