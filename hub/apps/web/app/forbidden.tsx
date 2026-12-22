import Link from "next/link";
import { Frame } from "@/components/porter/frame";
import { StatusPage } from "@/components/porter/status-page";
import { Button } from "@/components/ui/button";

export default function Forbidden() {
  return (
    <Frame>
      <StatusPage
        code="403"
        title="You don’t have access to this page"
        actions={
          <Button className="press" nativeButton={false} render={<Link href="/" />}>
            Back to your projects
          </Button>
        }
      >
        Your role on this project doesn’t include it. Ask the project’s owner if you need it.
      </StatusPage>
    </Frame>
  );
}
