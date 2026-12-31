import { currentUser } from "../../../../server/auth/directory";
import { readJson } from "../../../../server/request";
import { moveToTables } from "../../../../server/ledger/move";

const headers = { "Cache-Control": "private, no-store" };

// { "run": false } checks the ledger. { "run": true } moves it. Owner only.
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return Response.json({ error: "Invalid origin." }, { status: 403, headers });
  const user = await currentUser();
  if (!user?.info.owner) return Response.json({ error: "Only the owner can move the ledger." }, { status: 403, headers });
  try {
    const input = await readJson(request, 1000);
    return Response.json(await moveToTables(input?.run === true, user.email), { headers });
  } catch (error) {
    console.error("Ledger move failed", error);
    return Response.json({ error: "The move did not finish. The ledger is still using the old storage, and nothing was lost." }, { status: 503, headers });
  }
}
