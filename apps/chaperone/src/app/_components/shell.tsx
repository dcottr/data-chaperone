"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { api } from "~/trpc/react";
import { AddMcp } from "./add-mcp";

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/traces", label: "Traces" },
  { href: "/rules", label: "Rules & hooks" },
  { href: "/alerts", label: "Alerts" },
  { href: "/clients", label: "Clients" },
];

/** Every dashboard page sits behind the admin login. */
export function Shell({ children }: { children: React.ReactNode }) {
  const me = api.auth.me.useQuery();
  const links = api.auth.links.useQuery();
  const utils = api.useUtils();
  const logout = api.auth.logout.useMutation({
    onSuccess: () => utils.invalidate(),
  });
  const path = usePathname();

  if (me.isLoading)
    return <div className="p-8 text-sm text-stone-400">Loading…</div>;
  if (!me.data) return <Login />;

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center gap-6 px-6 py-3">
          <Link
            href="/"
            className="flex items-center gap-2 font-semibold tracking-tight"
          >
            <span className="inline-block h-5 w-5 rounded-md bg-teal-700" />
            Chaperone
            <span className="text-xs font-normal text-stone-400">
              for Hooli
            </span>
          </Link>
          <nav className="flex gap-1 text-sm">
            {NAV.map((n) => {
              const active =
                n.href === "/" ? path === "/" : path.startsWith(n.href);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  className={`rounded-md px-3 py-1.5 ${active ? "bg-stone-100 font-medium" : "text-stone-600 hover:bg-stone-50"}`}
                >
                  {n.label}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-4 text-sm text-stone-500">
            <AddMcp />
            {links.data && (
              <>
                <a
                  href={links.data.thirdparty}
                  target="_blank"
                  className="hover:text-stone-900"
                >
                  Zynq ↗
                </a>
                <a
                  href={links.data.google}
                  target="_blank"
                  className="hover:text-stone-900"
                >
                  Fake Google ↗
                </a>
              </>
            )}
            <span className="text-stone-300">|</span>
            <span>{me.data.username}</span>
            <button
              onClick={() => logout.mutate()}
              className="hover:text-stone-900"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-6 py-6">{children}</main>
    </div>
  );
}

function Login() {
  const utils = api.useUtils();
  const [username, setUsername] = useState("admin");
  const [password, setPassword] = useState("");
  const login = api.auth.login.useMutation({
    onSuccess: () => utils.invalidate(),
  });
  return (
    <div className="flex min-h-screen items-center justify-center bg-stone-50">
      <form
        className="w-80 space-y-4 rounded-xl bg-white p-6 shadow-sm ring-1 ring-stone-200"
        onSubmit={(e) => {
          e.preventDefault();
          if (!password) return;
          login.mutate({ username, password });
        }}
      >
        <div>
          <div className="flex items-center gap-2 text-lg font-semibold">
            <span className="inline-block h-5 w-5 rounded-md bg-teal-700" />{" "}
            Chaperone
          </div>
          <p className="mt-1 text-sm text-stone-500">
            Hooli&apos;s policy middleware for Google Calendar. Admins only.
          </p>
        </div>
        <label className="block text-sm">
          <span className="text-stone-600">Username</span>
          <input
            className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className="block text-sm">
          <span className="text-stone-600">Password</span>
          <input
            type="password"
            autoFocus
            className="mt-1 w-full rounded-md border border-stone-300 px-3 py-2"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {login.error && (
          <p className="text-sm text-red-600">{login.error.message}</p>
        )}
        <button
          disabled={login.isPending || !password}
          className="w-full rounded-md bg-teal-700 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {login.isPending ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}

export function Card({
  title,
  subtitle,
  children,
  right,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <section className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-stone-200">
      <div className="mb-3 flex items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-medium">{title}</h2>
          {subtitle && <p className="text-xs text-stone-500">{subtitle}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}
