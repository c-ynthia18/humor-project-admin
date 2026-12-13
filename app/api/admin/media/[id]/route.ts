import { NextRequest } from "next/server";
import { DELETE as remove, PATCH as update } from "../../records/[table]/route";

const context = { params: Promise.resolve({ table: "generations" }) };
type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: NextRequest, { params }: Params) {
  const values = await request.json().catch(() => null);
  return update(new NextRequest(request.url, { method: "PATCH", headers: request.headers, body: JSON.stringify({ id: (await params).id, values }) }), context);
}

export async function DELETE(request: NextRequest, { params }: Params) {
  const url = new URL(request.url);
  url.searchParams.set("id", (await params).id);
  return remove(new NextRequest(url, { method: "DELETE", headers: request.headers }), context);
}
