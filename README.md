# EkoWeb - Web Interface & API

**Node.js API Server + Vue.js Frontend**

## Overview

EkoWeb provides the complete web interface for EkoSim, consisting of a Node.js/Express API server and a modern Vue 3 TypeScript frontend. It bridges the gap between the C++ simulation engine and users through a responsive web application.

## Repository Structure

```
EkoWeb/
├── api/              # Node.js/Express API Server (formerly "legacy")
│   ├── server.js     # Main API server (port 3001)
│   ├── routes/       # API endpoints (auth, simulation data)
│   ├── services/     # Business logic (UserService, SimulationService)
│   ├── database/     # Database adapters (PostgreSQL, SQLite)
│   ├── middleware/   # Authentication, rate limiting
│   └── config/       # Configuration (auth, database)
│
└── frontend/         # Vue 3 + TypeScript SPA (formerly "modern")
    ├── src/
    │   ├── views/    # Main pages (Dashboard, Company, Bank, Admin)
    │   ├── components/  # Reusable UI components (charts, controls)
    │   ├── services/    # API clients (simulationAPI, authService)
    │   ├── stores/      # Pinia state management
    │   ├── router/      # Vue Router configuration
    │   └── types/       # TypeScript interfaces
    └── dist/         # Production build output
```

## API Server (`api/`)

### What It Does

The API server is the **production backend** that:

- **Authentication**: JWT-based user authentication and authorization
- **Data Proxy**: Retrieves simulation data from PostgreSQL and C++ backend
- **Parameter Updates**: Sends user changes to the simulation engine
- **User Management**: Registration, login, profile management
- **Country Access Control**: Multi-tenant isolation per user/country
- **Static File Serving**: Serves the Vue frontend in production mode

### Key Endpoints

```
POST   /api/auth/register        # User registration
POST   /api/auth/login           # User login
GET    /api/auth/profile         # User profile (protected)

GET    /ekosim/read/:country     # Read economic parameters
PUT    /ekosim/put/:country      # Update parameters
GET    /ekosim/getCompany/:country  # Company data
GET    /ekosim/moneytable/update/:country  # Money time series
GET    /ekosim/timetable/update/:country   # Economic indicators
GET    /ekosim/worldtable/       # World rankings
GET    /ekosim/getHighScore/     # High scores
```

### Technology Stack

- **Runtime**: Node.js 22.22.2+ on the 22 line or 24.15.0+ on the 24 line (tested on 22.24.0 and 24.24.0)
- **Framework**: Express.js
- **Authentication**: JWT + bcrypt
- **Database**: PostgreSQL only; SQLite adapters remain for offline legacy tooling
- **Security**: Rate limiting, CORS, input validation
- **Port**: 3001 (API)

### Native SQLite compatibility

The API server requires `DATABASE_TYPE=postgresql` (the default) and never opens
SQLite; failed writes return an error instead of falling back. The SQLite
adapters remain only for offline legacy tooling. Their dependency uses
patched tar 8 and node-gyp 13 for its optional native build fallback; the
overrides are needed because the archived sqlite3 6.0.1 package still declares
older build dependencies. CI checks prebuilt and source installs on Ubuntu
with Node 22 and 24. It does not establish Alpine/musl compatibility.

On macOS arm64 (Darwin 25.6), the prebuilt binding passed the synthetic smoke
test, but a forced source build failed while compiling the vendored SQLite
3.52.0 `version` header. Treat that source-build path as unverified. The current
container Dockerfiles still use Node 20/18; [EkoSim-Infrastructure #17](https://github.com/bennyjohansson/EkoSim-Infrastructure/issues/17)
tracks the required runtime alignment before building or deploying this change.

## Frontend (`frontend/`)

### What It Does

Modern single-page application providing:

- **Interactive Dashboard**: Real-time economic indicators and charts
- **Company Management**: Control production, pricing, employment
- **Bank Operations**: Adjust interest rates and monetary policy
- **Admin Panel**: Modify core economic parameters
- **High Scores**: View historical performance rankings
- **Responsive UI**: Works on desktop, tablet, and mobile

### Technology Stack

- **Framework**: Vue 3 (Composition API)
- **Language**: TypeScript
- **State Management**: Pinia
- **Routing**: Vue Router
- **Build Tool**: Vite
- **Charts**: Chart.js
- **Styling**: Modern CSS with responsive design
- **Port**: 3000 (production), 5173 (development)

### Key Views

- **DashboardView** - Economic overview with GDP, money supply, employment
- **CompanyView** - Individual company metrics and controls
- **BankView** - Interest rate management and monetary policy
- **AdminView** - System-wide parameter adjustments
- **HighScoreView** - Historical performance leaderboard
- **LoginView** - User authentication

## Development

### API Server

```bash
cd api
npm install
npm start  # Runs on port 3001
```

### Frontend

```bash
cd frontend
npm install
npm run dev  # Vite dev server on port 5173
```

### Production Build

```bash
cd frontend
npm run build  # Creates dist/ folder
```

The API server automatically serves the built frontend in production mode.

## API-Frontend Communication

1. Frontend makes HTTP requests to `/ekosim/*` and `/api/*` endpoints
2. Vite dev server proxies these to `localhost:3001` (API server)
3. API server queries PostgreSQL for data
4. API server returns JSON responses
5. Frontend updates UI reactively with Pinia stores

## Authentication Flow

1. User registers/logs in via `LoginView`
2. API generates JWT token
3. Frontend stores token in localStorage
4. All subsequent requests include `Authorization: Bearer <token>`
5. API middleware verifies token and checks country access
6. Protected routes redirect to login if token invalid

## Database Integration

- **PostgreSQL** (primary): User accounts, simulation state, time series data
- **SQLite**: Offline legacy tooling only; the API server refuses to start on it

## Environment Variables

```bash
# API Server (.env)
PORT=3001
NODE_ENV=production
POSTGRES_HOST=ekosim-postgres
POSTGRES_PORT=5432
POSTGRES_DB=ekosim
POSTGRES_USER=ekosim
POSTGRES_PASSWORD=<secret>
JWT_SECRET=<secret>
```

---

For a deployment below a path, build the frontend with
`VITE_BASE_PATH=/ekosim-app/ npm run build`. Router, assets, signup, login and
simulation requests use that same prefix; the default remains `/`.
The gateway must strip the prefix before forwarding to the frontend/API.
Serve independent apps on separate browser origins. The shared-host pilot uses
`https://35.226.113.17:8443/ekosim-app/`, with `CORS_ORIGIN` set to
`https://35.226.113.17:8443`. API browser requests from other origins are denied;
cross-origin cookies are not enabled. Authentication remains required by the
existing protected routes.

Public registration creates ordinary users in the server-configured default
tenant. Requests for privileged roles or another tenant are rejected before
creating an account. Administrative accounts require a separate trusted
administrative process; the public signup form cannot create them.
Run the signup boundary and readiness regressions with
`cd api && node --test test/public-registration.test.js test/health.test.js test/configured-origin.test.js`.

**Part of the EkoSim Platform** - See also:

- [ekosim](../ekosim/README.md) - C++ simulation engine
- [EkoSim-Infrastructure](../EkoSim-Infrastructure/README.md) - Docker orchestration

## Proxies

Set `TRUSTED_PROXY_HOPS` to the number of proxies in front of the API that add to `X-Forwarded-For`
(2 in production: the host's Nginx and the frontend container). The default is 0, for direct access.

## Shared Google login (optional)

The API offers "Continue with Google" when these values are set. They are public values from the
Supabase project that handles the login; no secret is needed.

- `SHARED_LOGIN_URL`: the project address, for example `https://<project-ref>.supabase.co`.
- `SHARED_LOGIN_PUBLISHABLE_KEY`: the project's publishable key.
- `SHARED_LOGIN_JWKS`: the content of `<url>/auth/v1/.well-known/jwks.json`. The API runs without
  internet access, so update this if the project rotates its signing key. Password login still works
  if it is out of date.
- `PUBLIC_BASE_URL`: the public address of EkoSim without a final slash.
- `SHARED_LOGIN_TOKEN_URL` (optional): the only address the API uses to exchange a login code, for a
  network where it cannot reach the project directly.

The project must allow `<PUBLIC_BASE_URL>/api/auth/google/callback` as a redirect URL. The API does the
exchange, so no Supabase token reaches the browser. EkoSim keeps its own users, roles and sessions. An
existing account is connected by entering its password once.

## Sessions

Browsers get the session in an HttpOnly cookie for this host only. Requests that change data with the
cookie must come from `CORS_ORIGIN`. Scripts can send the same token as `Authorization: Bearer`; it is
the value of the `ekosim_session` cookie set at login. Proxies must pass `Cookie` and `Set-Cookie`.
