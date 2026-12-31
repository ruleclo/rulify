@AGENTS.md

## Database rule (from the owner)

- **Run and test on a local database, never the main (live) one.** `.env` / `.env.local` hold live values, so override them with local ones first.
- **Never edit the main database:** no insert, update, delete, migration or seed. Data may be copied one way, main to local, inside a read-only transaction.
- **Test every change locally first.** Ask the owner before anything touches the live system.
