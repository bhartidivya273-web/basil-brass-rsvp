import type { Metadata, Viewport } from "next";
import { Inter, Instrument_Serif, Manrope } from "next/font/google";
import "./globals.css";

const head = Manrope({ subsets: ["latin"], variable: "--font-head", display: "swap" });
const body = Inter({ subsets: ["latin"], variable: "--font-body", display: "swap" });
const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--font-serif", display: "swap" });

export const metadata: Metadata = {
  title: "Basil & Brass Events: RSVP command centre",
  description: "Upload one guest list. Every guest accounted for, every seat understood, one reliable final headcount.",
};

export const viewport: Viewport = { themeColor: "#39243f" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${head.variable} ${body.variable} ${serif.variable}`}>
      <body>{children}</body>
    </html>
  );
}
