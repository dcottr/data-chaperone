"use client";

import { api } from "~/trpc/react";

export default function Home() {
  const health = api.health.useQuery();
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-stone-50 text-stone-900">
      <h1 className="text-4xl font-semibold tracking-tight">Third-party app</h1>
      <p className="text-stone-600">
        Sample third-party integrator for the Chaperone demo.
      </p>
      <p className="text-sm text-stone-400">
        API: {health.data?.ok ? "up" : health.isError ? "down" : "…"}
      </p>
    </main>
  );
}
