import { allContacts, contactsCsv, logAction, requireAdmin } from "@/lib/admin";
import { getLinks } from "@/lib/traffic";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Spreadsheet (CSV) of every user's contact details, for the owner. POST so the password stays in a header. */
export async function POST(req: Request) {
  const no = await requireAdmin(req);
  if (no) return no;
  try {
    const [rows, links] = await Promise.all([allContacts(), getLinks()]);
    await logAction(`Downloaded the contact list (${rows.length} users)`);
    return new Response(contactsCsv(rows, links), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="debate-coach-contacts-${new Date().toISOString().slice(0, 10)}.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    console.error(err);
    return Response.json({ error: "Couldn't build the list. " + ((err as Error).message || "") }, { status: 502 });
  }
}
