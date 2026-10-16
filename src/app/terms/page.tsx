import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";
import { terms } from "@/lib/legal";
import { PAPER_VIEWPORT } from "@/app/paper-viewport";

export const metadata: Metadata = { title: `${terms.title} — Clipzy` };
export const viewport = PAPER_VIEWPORT;

export default function TermsPage() {
  return <LegalPage doc={terms} other="privacy" />;
}
