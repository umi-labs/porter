"use client";
import Link from "next/link";
import { useEffect } from "react";
import { Frame } from "@/components/porter/frame";
import { StatusPage } from "@/components/porter/status-page";
import { Button } from "@/components/ui/button";

/** Any page that throws while rendering lands here instead of a blank "Application error". */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <Frame>
      <StatusPage
        code={error.digest ? `Error ${error.digest}` : "Error"}
        title="This page didn’t load"
        actions={
          <>
            <Button className="press" onClick={reset}>
              Try again
            </Button>
            <Button variant="outline" className="press" nativeButton={false} render={<Link href="/" />}>
              Back to your projects
            </Button>
          </>
        }
      >
        Something went wrong on the hub while building it. Nothing you did was lost. Try again; if it keeps
        happening, send the error code above to whoever runs the hub.
      </StatusPage>
    </Frame>
  );
}
