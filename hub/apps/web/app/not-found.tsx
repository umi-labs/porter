import Link from "next/link";
import { Frame } from "@/components/porter/frame";
import { StatusPage } from "@/components/porter/status-page";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Not found · Porter hub" };

export default function NotFound() {
  return (
    <Frame>
      <StatusPage
        code="404"
        title="We couldn’t find that page"
        actions={
          <Button className="press" nativeButton={false} render={<Link href="/" />}>
            Back to your projects
          </Button>
        }
      >
        The link may be mistyped, or the project, run or upload it points to was deleted. If someone sent it
        to you, ask them for a fresh link.
      </StatusPage>
    </Frame>
  );
}
