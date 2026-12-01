import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Basil & Brass RSVP",
  description: "Upload one guest list. Get one reliable final headcount and dietary summary.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
