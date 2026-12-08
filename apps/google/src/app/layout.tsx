import "~/styles/globals.css";

import { type Metadata } from "next";
import { Geist } from "next/font/google";

import { DemoOverlay } from "~/app/_components/demo-overlay";
import { env } from "~/env";
import { TRPCReactProvider } from "~/trpc/react";

/** Chaperone's reset-all endpoint resets all three demo apps. */
const chaperoneUrl =
  env.NEXT_PUBLIC_CHAPERONE_URL ??
  (process.env.VERCEL
    ? "https://data-chaperone.vercel.app"
    : "http://localhost:3000");

export const metadata: Metadata = {
  title: "Fake Google",
  description: "Simulated Google Calendar API for the Chaperone demo.",
  icons: [{ rel: "icon", url: "/favicon.ico" }],
};

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
});

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${geist.variable}`}>
      <body>
        <TRPCReactProvider>{children}</TRPCReactProvider>
        {env.NEXT_PUBLIC_DEMO_OVERLAY !== "off" && (
          <DemoOverlay
            resetUrl={`${chaperoneUrl.replace(/\/$/, "")}/api/demo/reset-all`}
          />
        )}
      </body>
    </html>
  );
}
