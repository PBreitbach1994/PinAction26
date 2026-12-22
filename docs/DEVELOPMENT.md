# Development

## Game only

```bash
npm install
npm run dev
```

Open http://localhost:5173. Without the game server the menu says
"Offline": everything works, and games are kept in the browser.

## Game and server

The server needs PostgreSQL. The quickest way is Docker:

```bash
docker run -d --name pinaction-db -p 5432:5432 -e POSTGRES_USER=pinaction -e POSTGRES_PASSWORD=test postgres:17-alpine
```

If Docker Hub refuses with a rate limit, use the mirror image
`public.ecr.aws/docker/library/postgres:17-alpine` instead.

Then, in two terminals:

```bash
DATABASE_URL=postgres://pinaction:test@localhost:5432/postgres AUTH_MODE=dev ADMIN_EMAILS=dev@pinaction.local npm run dev:server
```

```bash
npm run dev
```

`AUTH_MODE=dev` signs everyone in as `dev@pinaction.local` (or whatever
the `X-Dev-User` header says). The server refuses to start in this mode
when `NODE_ENV=production`.

## Tests

| Command         | What                                                                    | Needs                                                    |
| --------------- | ----------------------------------------------------------------------- | -------------------------------------------------------- |
| `npm test`      | Engine, client and server unit/integration tests                        | PostgreSQL (as above) for the server tests               |
| `npm run e2e`   | Browser tests: builds the game, starts the server with a fresh database | PostgreSQL, Chromium (`npx playwright install chromium`) |
| `npm run check` | Type check, lint, formatting, all unit tests, build                     | PostgreSQL                                               |
| `npm run tune`  | Physics report per bowling style and oil pattern                        |                                                          |

The server tests create a throwaway database per test file. They connect
with `TEST_DATABASE_URL` (default `postgres://pinaction:test@localhost:5432/postgres`).
