// Local stand-in for the Gemini API, used only by the Playwright E2E run.
// The app calls Gemini from the Cloudflare runtime (server side), so page.route() cannot
// intercept it. The build is pointed here via GEMINI_BASE_URL (see playwright.config.ts).
//
// The failure mode is chosen by the city the app puts in the prompt:
//   "...busy..."      -> HTTP 503 every time (the model is overloaded)
//   "...malformed..." -> HTTP 200 whose candidate text is not valid JSON
//   "...happy..."     -> HTTP 200 with a schema-valid plan: one entry per requested day, 2 points each,
//                        named "<city> day <d> stop <p>" so each test's data is unique and assertable
// Any other request gets a 500 rather than a guess.
//
// GET /            -> 200 (so Playwright's webServer url check sees it is up)
// GET /__calls?city=<name> -> { count } of generateContent calls seen for that city,
//                    so a spec can prove the failure it saw really came from this mock.
import http from "node:http";
import process from "node:process";

const port = Number(process.env.GEMINI_MOCK_PORT ?? 3199);
/** @type {Map<string, number>} */
const callsByCity = new Map();

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => (data += chunk));
    req.on("end", () => resolve(data));
  });
}

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

http
  .createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? "/", `http://localhost:${port}`);

      if (req.method === "GET" && url.pathname === "/__calls") {
        json(res, 200, { count: callsByCity.get(url.searchParams.get("city") ?? "") ?? 0 });
        return;
      }
      if (req.method === "GET") {
        json(res, 200, { ok: true });
        return;
      }

      if (req.method === "POST" && url.pathname.endsWith(":generateContent")) {
        const raw = await readBody(req);
        let prompt = "";
        try {
          prompt = JSON.parse(raw).contents[0].parts[0].text;
        } catch {
          // fall through: unrecognised request
        }
        const city = prompt.match(/"""([\s\S]*)"""/)?.[1] ?? "";
        callsByCity.set(city, (callsByCity.get(city) ?? 0) + 1);

        if (city.includes("busy")) {
          json(res, 503, { error: { code: 503, message: "The model is overloaded. Please try again later." } });
          return;
        }
        if (city.includes("happy")) {
          const dayCount = Number(/(\d+)-day/.exec(prompt)?.[1] ?? 1);
          const days = Array.from({ length: dayCount }, (_, i) => ({
            day_number: i + 1,
            points: [1, 2].map((stop) => ({
              name: `${city} day ${i + 1} stop ${stop}`,
              description: `Mock stop ${stop} of day ${i + 1}`,
              latitude: 50 + i + stop / 10,
              longitude: 19 + i + stop / 10,
            })),
          }));
          const text = JSON.stringify({ city_recognized: true, days });
          json(res, 200, { candidates: [{ content: { parts: [{ text }] } }] });
          return;
        }
        if (city.includes("malformed")) {
          json(res, 200, { candidates: [{ content: { parts: [{ text: "{ this is not json" }] } }] });
          return;
        }
      }

      json(res, 500, { error: { message: "gemini-mock: unrecognised request" } });
    })();
  })
  .listen(port, () => {
    process.stdout.write(`gemini-mock listening on ${port}\n`);
  });
