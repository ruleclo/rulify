# Rulify — Rule's inventory and order app

Orders, stock, POS, customers, Upaya courier booking and analytics for Rule.

- **Stack:** Next.js, Prisma + PostgreSQL, Clerk sign-in.
- **Website orders** arrive from the Rule website at `/api/website-orders`.

## Run locally

```
cp .env.example .env         # then fill in the values
npm ci
npx prisma db push           # create the tables in an empty database
npm run dev                  # http://localhost:3001
```

Don't run `npm run db:seed` on a real database: it adds a demo store and sample products.

Full setup (database, Clerk, first store, website connection, deploy): see `RULE-SETUP-GUIDE.md` in the RULE folder.
