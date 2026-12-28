# SYF Field Operations – Cloud-Based Field Operations Tracking

Cloud Computing course project · University College of Applied Sciences (UCAS), Gaza
**Student:** Nagham Sh. Hassouna (220212542) · individual project

A serverless web app that replaces scattered Excel files and paper forms with one shared, reviewed record per field activity. It is tailored to **Save Youth Future Society (SYF)**: 15 teams of two session facilitators, 2 project coordinators and 1 project manager.

**Live prototype:** https://fieldops-nagham-akdnckdtebceh0ca.italynorth-01.azurewebsites.net/
(sign-in is limited to approved test accounts)

## Features
- **Activities:** Formal session, Rapid session and staff training, with female / male / children counts and an automatic total.
- **Review workflow:** facilitator submits → coordinator reviews → manager approves; anyone reviewing can return it with a required note; every step is kept in a history.
- **Monthly transport sheet:** one sheet per facilitator per month, $40 limit, same review path, Excel export in SYF's required layout (logo, project bar, signatures).
- **Monthly report:** totals by activity type, status and team, plus transport cost; Excel export.
- **Roles:** manager, coordinator, facilitator; a facilitator sees only their own team.
- Arabic, right-to-left, mobile-first interface in SYF's colours.

## Architecture
| Layer | Azure service | Notes |
| --- | --- | --- |
| Pages + REST API | Azure Functions, Flex Consumption (Node.js 22) | One app serves the pages and the API; scales to zero |
| Sign-in | App Service Authentication with Google | Identity checked before the code runs |
| Database | Azure Cosmos DB for NoSQL | Free tier; 400 RU/s shared by 3 containers; continuous backup (7 days) |
| Monitoring | Application Insights | Requests, response times, failures |
| CI/CD | GitHub Actions with OIDC | Build and deploy on every commit |
| Cost | Cost Management budget | $10/month, alerts at 50, 80, 100 % |

Region: Italy North (the only regions allowed by the subscription's policy are in Europe).

## REST API
| Method | Route | Who |
| --- | --- | --- |
| GET | /api/me | Signed-in user |
| GET, POST | /api/activities | Read: by role · Create: facilitator |
| GET, PUT, DELETE | /api/activities/{id} | Edit: own team while draft or returned · Delete: own draft or manager |
| POST | /api/activities/{id}/action | submit · review · approve · return |
| GET | /api/transport?month=YYYY-MM | Own sheet, or all sheets for reviewers |
| PUT | /api/transport/{month} | Facilitator saves their trips |
| POST | /api/transport/{id}/action | submit · review · approve · return |
| GET | /api/transport/{id}/excel | Owner and reviewers |
| GET | /api/reports/monthly?month=YYYY-MM | Coordinator, manager |
| GET | /api/reports/monthly/excel?month=YYYY-MM | Coordinator, manager |
| GET, POST | /api/users | Read: manager, coordinator · Add: manager |
| DELETE | /api/users/{email} | Manager |

Errors: 400 invalid input · 401 not signed in · 403 not allowed · 404 not found · 409 wrong status for this step.

## Project structure
```
app/                 front end (index.html, style.css, app.js, transport.js, report.js, logo.png)
src/functions/       web, me, users, activities, workflow, transport, report
src/lib/             db (Cosmos DB), auth (roles), steps (review rules), xlsx (Excel writer), brand (SYF header)
data/                synthetic test data
host.json, package.json
.github/workflows/   deployment
```

## Configuration (app settings, never in code)
| Setting | Purpose |
| --- | --- |
| COSMOS_CONNECTION | Cosmos DB connection string |
| MANAGER_EMAILS | Email of the project manager |
| GOOGLE_PROVIDER_AUTHENTICATION_SECRET | Google client secret (set by Azure) |

## Security
HTTPS only · secrets in app settings and rotated after exposure · input validated on the server · parameterised queries · output escaped (XSS) · path-traversal check · least privilege per role · Excel cells written as text (no formula injection) · basic-auth publishing disabled · synthetic data only.

## Test data
All data is **synthetic**: invented names, `@example.org` emails, no real beneficiaries. 50 activities and 30 transport sheets for December 2026, uploaded through Cosmos DB Data Explorer.

## Cost
Under $0.01 for December 2026 (Cost analysis), thanks to the Cosmos DB free tier, shared throughput and Flex Consumption.

## Sources
- Azure Functions Node.js developer guide (v4 programming model): https://learn.microsoft.com/azure/azure-functions/functions-reference-node
- Azure Functions Flex Consumption plan: https://learn.microsoft.com/azure/azure-functions/flex-consumption-plan
- Azure Cosmos DB for NoSQL, JavaScript SDK (@azure/cosmos): https://learn.microsoft.com/azure/cosmos-db/nosql/sdk-nodejs
- Azure Cosmos DB free tier: https://learn.microsoft.com/azure/cosmos-db/free-tier
- Cosmos DB throughput on databases and containers: https://learn.microsoft.com/azure/cosmos-db/set-throughput
- Cosmos DB continuous backup: https://learn.microsoft.com/azure/cosmos-db/continuous-backup-restore-introduction
- App Service authentication and authorization: https://learn.microsoft.com/azure/app-service/overview-authentication-authorization
- Configure Google sign-in for App Service: https://learn.microsoft.com/azure/app-service/configure-authentication-provider-google
- Cost Management budgets: https://learn.microsoft.com/azure/cost-management-billing/costs/tutorial-acm-create-budgets
- GitHub Actions for Azure Functions: https://github.com/Azure/functions-action and https://github.com/Azure/login
- Office Open XML (ECMA-376), used for the Excel writer: https://ecma-international.org/publications-and-standards/standards/ecma-376/
- IBM Plex Sans Arabic (Google Fonts, SIL Open Font License): https://fonts.google.com/specimen/IBM+Plex+Sans+Arabic
- MDN Web Docs (HTML, CSS, JavaScript): https://developer.mozilla.org/
- SYF name, logo and form layouts used with the organisation's permission.

## After the course
All resources are in the resource group `rg-fieldops` and will be deleted together after assessment.
