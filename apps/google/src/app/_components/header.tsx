"use client";

import Link from "next/link";

const NAV = [
  { href: "/", label: "Calendars", key: "calendars" },
  { href: "/service-accounts", label: "Service accounts", key: "accounts" },
] as const;

export function Header(props: { active: (typeof NAV)[number]["key"] }) {
  return (
    <header className="border-b border-stone-200 bg-white">
      <div className="mx-auto flex max-w-[1400px] flex-wrap items-center justify-between gap-3 px-4 pt-4 sm:px-6">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">
              Fake Google
            </h1>
            <span className="rounded bg-stone-100 px-1.5 py-0.5 text-[10px] font-medium tracking-wide text-stone-500 uppercase">
              simulated
            </span>
          </div>
          <p className="mt-0.5 text-sm text-stone-500">
            What Google holds for Hooli, and every request it saw.
          </p>
        </div>
        <code className="rounded-md bg-stone-100 px-2 py-1 text-xs text-stone-600">
          GET /calendar/v3/calendars/&#123;id&#125;/events · POST /token
        </code>
      </div>
      <nav className="mx-auto mt-3 flex max-w-[1400px] gap-5 px-4 text-sm sm:px-6">
        {NAV.map((n) => (
          <Link
            key={n.key}
            href={n.href}
            className={`border-b-2 pb-2 ${
              props.active === n.key
                ? "border-blue-600 font-medium text-stone-900"
                : "border-transparent text-stone-500 hover:text-stone-800"
            }`}
          >
            {n.label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
