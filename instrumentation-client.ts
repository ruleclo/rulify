import { keepSessionFresh } from "@/lib/sessionFetch";

// Runs before the app starts, so every request Next.js makes goes through it.
keepSessionFresh();
