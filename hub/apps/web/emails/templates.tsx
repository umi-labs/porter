import { render } from "@react-email/components";
import { C, EmailLayout } from "./layout";

const dateFmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const p = { margin: "0 0 12px" };

export function InviteEmail({
  projects,
  invitedBy,
  url,
  expiresAt,
}: {
  projects: { project: string; role: string }[];
  invitedBy?: string | null;
  url: string;
  expiresAt: Date;
}) {
  const one = projects.length === 1;
  const who = invitedBy ? `${invitedBy} has invited you` : "You've been invited";
  return (
    <EmailLayout
      preview={
        one ? `${who} to ${projects[0].project} on Porter` : `${who} to ${projects.length} projects on Porter`
      }
      heading={one ? `Join ${projects[0].project} on Porter` : `Join ${projects.length} projects on Porter`}
      cta={{ href: url, label: "Sign in to Porter" }}
      footnote={`The invitation expires on ${dateFmt.format(expiresAt)}. Sign in with this email address and we'll send you a sign-in link.`}
    >
      <p style={p}>
        {who} to {one ? "this project" : "these projects"}:
      </p>
      <table
        cellPadding={0}
        cellSpacing={0}
        role="presentation"
        style={{ width: "100%", borderCollapse: "collapse" }}
      >
        <tbody>
          {projects.map((x) => (
            <tr key={x.project}>
              <td style={{ padding: "8px 0", borderTop: `1px solid ${C.border}`, fontWeight: 600 }}>
                {x.project}
              </td>
              <td
                style={{
                  padding: "8px 0",
                  borderTop: `1px solid ${C.border}`,
                  textAlign: "right",
                  color: C.muted,
                }}
              >
                {x.role}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </EmailLayout>
  );
}

export const SignInEmail = ({ url }: { url: string }) => (
  <EmailLayout
    preview="Your Porter sign-in link"
    heading="Sign in to Porter"
    cta={{ href: url, label: "Sign in" }}
    footnote="The link works once and expires in 5 minutes. If you didn't ask for it, you can ignore this email."
  >
    <p style={p}>Click the button to sign in. No password needed.</p>
  </EmailLayout>
);

export const VerifyEmail = ({ url }: { url: string }) => (
  <EmailLayout
    preview="Confirm your email for Porter"
    heading="Confirm your email"
    cta={{ href: url, label: "Confirm email" }}
    footnote="If you didn't create a Porter account, you can ignore this email."
  >
    <p style={p}>Confirm this address to finish setting up your Porter account.</p>
  </EmailLayout>
);

export const NewEmailEmail = ({ url }: { url: string }) => (
  <EmailLayout
    preview="Confirm your new Porter email"
    heading="Confirm your new email"
    cta={{ href: url, label: "Confirm new email" }}
    footnote="Your email only changes once you open the link. If you didn't ask for this, ignore it and nothing changes."
  >
    <p style={p}>You asked to use this address for your Porter account.</p>
  </EmailLayout>
);

export const ResetPasswordEmail = ({ url }: { url: string }) => (
  <EmailLayout
    preview="Reset your Porter password"
    heading="Reset your password"
    cta={{ href: url, label: "Choose a new password" }}
    footnote="The link expires in 1 hour. If you didn't ask for this, you can ignore it; your password stays the same."
  >
    <p style={p}>Someone asked to reset the password for this Porter account.</p>
  </EmailLayout>
);

/** HTML for one of the templates above. */
export const html = (el: React.ReactElement) => render(el);
