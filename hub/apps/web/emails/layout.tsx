import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Preview,
  Section,
  Text,
} from "@react-email/components";
import type { ReactNode } from "react";

/** Porter's colours as email-safe hex (globals.css uses oklch, which mail clients don't read). */
export const C = { primary: "#ca3500", fg: "#0a0a0a", muted: "#737373", border: "#e5e5e5", bg: "#fafafa" };
const font = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** One card: Porter mark, headline, body, one button, small print. */
export function EmailLayout({
  preview,
  heading,
  children,
  cta,
  footnote,
}: {
  preview: string;
  heading: string;
  children: ReactNode;
  cta?: { href: string; label: string };
  footnote?: ReactNode;
}) {
  return (
    <Html lang="en">
      <Head />
      <Preview>{preview}</Preview>
      <Body style={{ backgroundColor: C.bg, fontFamily: font, margin: 0, padding: "32px 12px" }}>
        <Container
          style={{
            maxWidth: 480,
            backgroundColor: "#ffffff",
            border: `1px solid ${C.border}`,
            borderRadius: 12,
            padding: "28px 28px 24px",
          }}
        >
          <Text style={{ margin: "0 0 20px", fontSize: 15, fontWeight: 600, color: C.fg }}>
            <span
              style={{
                display: "inline-block",
                width: 22,
                height: 22,
                lineHeight: "22px",
                borderRadius: 6,
                backgroundColor: C.fg,
                color: "#fff",
                textAlign: "center",
                fontSize: 12,
                marginRight: 8,
                verticalAlign: "middle",
              }}
            >
              ⇄
            </span>
            Porter
          </Text>
          <Heading as="h1" style={{ margin: "0 0 12px", fontSize: 20, lineHeight: "28px", color: C.fg }}>
            {heading}
          </Heading>
          <Section style={{ fontSize: 14, lineHeight: "22px", color: C.fg }}>{children}</Section>
          {cta && (
            <Section style={{ margin: "20px 0 4px" }}>
              <Button
                href={cta.href}
                style={{
                  backgroundColor: C.primary,
                  color: "#ffffff",
                  borderRadius: 8,
                  padding: "11px 18px",
                  fontSize: 14,
                  fontWeight: 600,
                  textDecoration: "none",
                }}
              >
                {cta.label}
              </Button>
            </Section>
          )}
          <Hr style={{ borderColor: C.border, margin: "24px 0 12px" }} />
          <Text style={{ margin: 0, fontSize: 12, lineHeight: "18px", color: C.muted }}>
            {footnote}
            {cta && (
              <>
                {footnote ? " " : ""}If the button doesn't work, copy this link into your browser:{" "}
                <span style={{ color: C.fg, wordBreak: "break-all" }}>{cta.href}</span>
              </>
            )}
          </Text>
        </Container>
      </Body>
    </Html>
  );
}
