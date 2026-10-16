import type { Metadata } from "next";
import LegalPage from "@/components/LegalPage";
import { privacy } from "@/lib/legal";
import { PAPER_VIEWPORT } from "@/app/paper-viewport";

export const metadata: Metadata = { title: `${privacy.title} — Clipzy` };
export const viewport = PAPER_VIEWPORT;

export default function PrivacyPage() {
  return <LegalPage doc={privacy} other="terms" />;
}
