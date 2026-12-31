import { currentUser } from "../../../../server/auth/directory";
import { ledgerStore } from "../../../../server/ledger/store";

const headers = { "Cache-Control": "private, no-store" };

// The latest changes, 50 at a time. "before" is the last ID already shown. Admins only.
export async function GET(request: Request) {
  const user = await currentUser();
  if (user?.role !== "admin") return Response.json({ error: "Admin access required." }, { status: user ? 403 : 401, headers });
  try {
    const before = Number(new URL(request.url).searchParams.get("before"));
    const store = await ledgerStore();
    return Response.json({ available: store.kind === "tables", changes: await store.history(before > 0 ? before : undefined) }, { headers });
  } catch (error) {
    console.error("History read failed", error);
    return Response.json({ error: "The change history is temporarily unavailable." }, { status: 503, headers });
  }
}
