# Spanish AI fallback (OpenRouter on Render)

Last link in the AI chain for https://abdo-espanol.surge.sh/.

- `GET /` health
- `POST /` or `/ai` body `{"prompt":"..."}` -> `{"text":"..."}`

Env vars: `OPENROUTER_KEYS` (comma separated), `FALLBACK_TOKEN` (shared secret the worker sends),
`ALLOWED_ORIGIN` (optional). Free plan, no card, Node 22.
