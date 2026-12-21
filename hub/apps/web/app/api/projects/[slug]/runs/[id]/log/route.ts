import { getApi } from "../../../../../../../lib/api";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ slug: string; id: string }> };
/** The run's whole stored log as NDJSON (a download); see lib/runs.ts runLog. */
export const GET = async (req: Request, { params }: Ctx) => getApi().runLog(req, await params);
