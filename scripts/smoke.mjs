// Smoke test: proves the built app, the Cloudflare adapter and the Supabase auth flow still work together.
// Zero dependencies on purpose. Run against a live server: BASE_URL=http://localhost:4321 node scripts/smoke.mjs

const BASE_URL = process.env.BASE_URL ?? "http://localhost:4321";
const email = `smoke-${Date.now()}@example.com`;
const password = "Smoke-Test-Passw0rd!";
const jar = new Map();

function cookieHeader() {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function storeCookies(response) {
  for (const raw of response.headers.getSetCookie()) {
    const [pair, ...attrs] = raw.split(";");
    const [name, ...rest] = pair.split("=");
    const expired = attrs.some((a) => /max-age=0/i.test(a.trim()));
    if (expired) jar.delete(name.trim());
    else jar.set(name.trim(), rest.join("="));
  }
}

// `json` sends an application/json body; `cookie` replaces the jar's Cookie header for that one call.
async function request(path, { method = "GET", form, json, cookie } = {}) {
  const response = await fetch(BASE_URL + path, {
    method,
    redirect: "manual",
    headers: {
      Cookie: cookie ?? cookieHeader(),
      Origin: BASE_URL,
      ...(form ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(json !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: json !== undefined ? JSON.stringify(json) : form ? new URLSearchParams(form).toString() : undefined,
  });
  storeCookies(response);
  return { status: response.status, location: response.headers.get("location") ?? "", body: await response.text() };
}

// Expectation for "anonymous request never reaches protected content": a redirect to sign-in, 401 or 404 — never 200.
const denied = { statusIn: [301, 302, 308, 401, 404], signinIfFound: true };

// A corrupted session cookie derived from the real one (name depends on the Supabase URL and may be chunked,
// e.g. ".0", so it is never hardcoded).
function garbageSessionCookie() {
  const names = [...jar.keys()].filter((name) => /^sb-.*-auth-token/.test(name));
  if (names.length === 0) throw new Error("no sb-*-auth-token cookie in the jar; sign in before this step");
  return names.map((name) => `${name}=garbage`).join("; ");
}

const CRAFTED_ERROR = "Your account is locked, call 555-0100";
const GENERIC_ERROR = "Something went wrong. Please try again.";

const steps = [
  ["home redirects anonymous user to sign-in", () => request("/"), { status: 302, location: "/auth/signin" }],
  ["trips redirects anonymous user", () => request("/trips"), { status: 302, location: "/auth/signin" }],
  ["trips API rejects anonymous user", () => request("/api/trips"), { status: 401 }],
  [
    "anonymous POST /api/trips/generate is rejected",
    () => request("/api/trips/generate", { method: "POST", json: { city: "Paris", day_count: 2 } }),
    { status: 401 },
  ],
  [
    "anonymous POST /api/trips is rejected",
    () => request("/api/trips", { method: "POST", json: { city: "Paris", day_count: 1, days: [] } }),
    { status: 401 },
  ],
  ["anonymous /trips/new never serves content", () => request("/trips/new"), denied],
  ["anonymous /trips/new/ (trailing slash) never serves content", () => request("/trips/new/"), denied],
  ["anonymous /trips/ (trailing slash) never serves content", () => request("/trips/"), denied],
  ["anonymous /%74rips (encoded) never serves content", () => request("/%74rips"), denied],
  ["anonymous //trips (double slash) never serves content", () => request("//trips"), denied],
  // /trips/. is deliberately not probed: fetch normalizes the dot segment to /trips/ before sending (duplicate step).
  ["anonymous /api/trips/ never serves data", () => request("/api/trips/"), denied],
  ["anonymous /api/%74rips (encoded) never serves data", () => request("/api/%74rips"), denied],
  [
    "anonymous /api/trips//generate never serves data",
    () => request("/api/trips//generate", { method: "POST", json: {} }),
    denied,
  ],
  ["dev-only /dev/kitchen-sink is 404 in production", () => request("/dev/kitchen-sink"), { status: 404 }],
  [
    "dev-only /%64ev/kitchen-sink (encoded) is 404 in production",
    () => request("/%64ev/kitchen-sink"),
    { status: 404 },
  ],
  ["malformed percent path does not 500 (anonymous)", () => request("/%E0%A4%A"), { notStatus: 500 }],
  // ?error= carries a code, never text: a crafted value must not be reflected, a known code shows its fixed message.
  ...["signin", "signup"].flatMap((page) => [
    [
      `${page} page does not reflect crafted ?error= text`,
      () => request(`/auth/${page}?error=${encodeURIComponent(CRAFTED_ERROR)}`),
      { status: 200, bodyExcludes: CRAFTED_ERROR, bodyIncludes: GENERIC_ERROR },
    ],
    [
      `${page} page shows no alert without ?error=`,
      () => request(`/auth/${page}`),
      { status: 200, bodyExcludes: GENERIC_ERROR },
    ],
  ]),
  [
    "signin page maps a known ?error= code to its fixed message",
    () => request("/auth/signin?error=invalid_credentials"),
    { status: 200, bodyIncludes: "Invalid email or password." },
  ],
  [
    "signup rejects invalid email",
    () => request("/api/auth/signup", { method: "POST", form: { email: "not-an-email", password } }),
    { status: 302, location: "/auth/signup?error=" },
  ],
  [
    "signup creates account and session",
    () => request("/api/auth/signup", { method: "POST", form: { email, password } }),
    { status: 302, location: "/trips/new" },
  ],
  ["home redirects signed-in user to trips", () => request("/"), { status: 302, location: "/trips/new" }],
  ["signin page redirects signed-in user", () => request("/auth/signin"), { status: 302, location: "/trips/new" }],
  ["signup page redirects signed-in user", () => request("/auth/signup"), { status: 302, location: "/trips/new" }],
  [
    "signin page with trailing slash redirects signed-in user",
    () => request("/auth/signin/"),
    { status: 302, location: "/trips/new" },
  ],
  [
    "signout after signup",
    () => request("/api/auth/signout", { method: "POST" }),
    { status: 302, location: "/auth/signin" },
  ],
  [
    "signin rejects wrong password",
    () => request("/api/auth/signin", { method: "POST", form: { email, password: "wrong" } }),
    { status: 302, location: "/auth/signin?error=" },
  ],
  [
    "signin accepts correct password",
    () => request("/api/auth/signin", { method: "POST", form: { email, password } }),
    { status: 302, location: "/trips/new" },
  ],
  ["trips renders for signed-in user", () => request("/trips"), { status: 200 }],
  ["trips/new renders for signed-in user", () => request("/trips/new"), { status: 200 }],
  ["signed-in GET /api/trips is not rejected", () => request("/api/trips"), { status: 200 }],
  [
    "signed-in POST /api/trips/generate passes auth (invalid body -> 400, no Gemini call)",
    () => request("/api/trips/generate", { method: "POST", json: { city: "", day_count: 2 } }),
    { status: 400 },
  ],
  [
    "garbage session cookie is treated as anonymous on /trips",
    () => request("/trips", { cookie: garbageSessionCookie() }),
    { statusIn: [302], signinIfFound: true },
  ],
  [
    "garbage session cookie gets 401 on /api/trips",
    () => request("/api/trips", { cookie: garbageSessionCookie() }),
    { status: 401 },
  ],
  ["malformed percent path does not 500 (signed-in)", () => request("/%E0%A4%A"), { notStatus: 500 }],
  [
    "signout clears session",
    () => request("/api/auth/signout", { method: "POST" }),
    { status: 302, location: "/auth/signin" },
  ],
  ["trips redirects after signout", () => request("/trips"), { status: 302, location: "/auth/signin" }],
];

let failed = 0;
for (const [name, run, expected] of steps) {
  const actual = await run();
  const statusOk = expected.statusIn
    ? expected.statusIn.includes(actual.status) &&
      !(expected.signinIfFound && actual.status === 302 && !actual.location.startsWith("/auth/signin"))
    : expected.notStatus !== undefined
      ? actual.status !== expected.notStatus
      : actual.status === expected.status &&
        (expected.location === undefined || actual.location.startsWith(expected.location));
  const bodyOk =
    (expected.bodyIncludes === undefined || actual.body.includes(expected.bodyIncludes)) &&
    (expected.bodyExcludes === undefined || !actual.body.includes(expected.bodyExcludes));
  const ok = statusOk && bodyOk;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}  -> ${actual.status} ${actual.location}`);
  if (!ok) {
    failed++;
    const want = expected.statusIn
      ? `one of ${expected.statusIn} (302 only to /auth/signin)`
      : expected.notStatus !== undefined
        ? `not ${expected.notStatus}`
        : `${expected.status} ${expected.location ?? ""}`;
    console.log(`      expected ${want}`);
    if (!bodyOk) {
      console.log(`      body must include ${expected.bodyIncludes} and exclude ${expected.bodyExcludes}`);
    }
  }
}

console.log(failed ? `\n${failed} step(s) failed` : "\nAll smoke steps passed");
process.exit(failed ? 1 : 0);
