import { requestOrigin } from "@/lib/request-origin";
import { NextRequest, NextResponse } from "next/server";
import { verifyAdmin } from "@/lib/require-admin";
import { adminClient } from "@/lib/supabase/admin";
import { imagePath } from "@/lib/admin-records";

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const formats: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const validPath = (path: unknown): path is string => typeof path === "string" && path.length <= 1024 && imagePath.test(path);
const sameOrigin = (request: NextRequest) => request.headers.get("origin") === requestOrigin(request);
const currentObjects = { with_delimiter: false, noncurrentVersions: "exclude", deleteMarkers: "exclude" } as const;
const protectedImage = "Used by AI media. Clear or replace the Image field on each linked AI media record, then refresh the Image Library before deleting.";

async function readImage(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || !Object.hasOwn(formats, file.type) || !file.size || file.size > 4 * 1024 * 1024) throw new Error("Choose a JPG, PNG, or WebP up to 4 MB.");
  const bytes = Buffer.from(await file.slice(0, 16).arrayBuffer());
  const matches = file.type === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
    : file.type === "image/jpeg" ? bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))
    : bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!matches) throw new Error("The file content does not match its image format.");
  return { file, path: form?.get("path") };
}

export async function GET(request: NextRequest) {
  if (!await verifyAdmin()) return fail("Superadmin access required.", 403);
  const db = adminClient();
  const storage = db.storage.from("memes");
  try {
    const images = [];
    let cursor: string | undefined;
    do {
      const { data, error } = await storage.listV2({
        ...currentObjects, cursor, limit: 100, sortBy: { column: "created_at", order: "desc" },
      }, { cache: "no-store", signal: request.signal });
      if (error) throw error;
      for (const file of data.objects) {
        const path = file.key ?? file.name;
        images.push({ path, url: storage.getPublicUrl(path).data.publicUrl, updatedAt: file.updated_at });
      }
      if (data.hasNext && (!data.nextCursor || data.nextCursor === cursor)) throw new Error("Storage did not return the next image page.");
      cursor = data.hasNext ? data.nextCursor : undefined;
    } while (cursor);
    const linkedPaths = new Set<string>();
    if (request.nextUrl.searchParams.get("includeUsage") === "true" && images.length) {
      const pageSize = 500;
      let offset = 0;
      while (true) {
        const { data, error } = await db.from("generations").select("image_path")
          .not("image_path", "is", null).order("id").range(offset, offset + pageSize - 1)
          .abortSignal(request.signal);
        if (error) throw new Error("Could not check which images are used by AI media.");
        if (!data.length) break;
        for (const { image_path } of data) linkedPaths.add(image_path);
        offset += data.length;
      }
    }
    return NextResponse.json({
      images: images.map(image => ({ ...image, linkedToMedia: linkedPaths.has(image.path) })),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return fail(error instanceof Error ? error.message : "Could not list storage images.", 500); }
}

export async function POST(request: NextRequest) {
  if (!sameOrigin(request) || !await verifyAdmin()) return fail("Superadmin access required.", 403);
  try {
    const { file } = await readImage(request);
    const path = `admin/${crypto.randomUUID()}.${formats[file.type]}`;
    const { data, error } = await adminClient().storage.from("memes").upload(path, file, { contentType: file.type, cacheControl: "0" });
    return error ? fail(error.message) : NextResponse.json({ path: data.path }, { status: 201 });
  } catch (error) { return fail(error instanceof Error ? error.message : "Invalid image."); }
}

export async function PATCH(request: NextRequest) {
  if (!sameOrigin(request) || !await verifyAdmin()) return fail("Superadmin access required.", 403);
  try {
    const { file, path } = await readImage(request);
    if (!validPath(path)) return fail("Choose a valid image.");
    const storage = adminClient().storage.from("memes");
    const { data: existing, error: lookup } = await storage.info(path);
    if (lookup || !existing) return fail(lookup?.message ?? "Image not found.", 404);
    const extension = path.split(".").at(-1)?.toLowerCase();
    if (formats[file.type] !== extension && !(file.type === "image/jpeg" && extension === "jpeg")) return fail("Use the same image format when replacing a file.");
    const { data, error } = await storage.update(path, file, { contentType: file.type, cacheControl: "0" });
    return error ? fail(error.message) : NextResponse.json({ path: data.path });
  } catch (error) { return fail(error instanceof Error ? error.message : "Invalid image."); }
}

export async function DELETE(request: NextRequest) {
  if (!sameOrigin(request)) return fail("Request origin is invalid.", 403);
  if (!await verifyAdmin()) return fail("Superadmin access required.", 403);
  const path = request.nextUrl.searchParams.get("path");
  if (!validPath(path)) return fail("Choose a valid image.");
  const db = adminClient();
  const { count, error: lookup } = await db.from("generations").select("id", { count: "exact", head: true }).eq("image_path", path);
  if (lookup || count === null) return fail(lookup?.message ?? "Could not verify whether this image is in use.", 500);
  if (count) return fail(protectedImage, 409);
  const storage = db.storage.from("memes");
  const { data, error } = await storage.remove([path]);
  if (error) return fail(error.message);
  const { data: remaining, error: verification } = await storage.listV2({
    ...currentObjects, prefix: path, exactMatch: true, limit: 1,
  }, { cache: "no-store" });
  if (verification) return fail("Could not verify that the image was deleted. Refresh the Image Library to check.", 502);
  if (remaining.objects.length) return fail("Storage still lists this image. The deletion could not be confirmed.", 502);
  if (!data?.length) return fail("That image no longer exists.", 404);
  if (!data.some(file => file.name === path)) return fail("Storage did not confirm deleting this image. Refresh the Image Library to check.", 502);
  return NextResponse.json({ path }, { headers: { "Cache-Control": "private, no-store" } });
}
