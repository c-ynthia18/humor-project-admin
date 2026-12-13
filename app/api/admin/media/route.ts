import { NextRequest } from "next/server";
import { GET as list, POST as create } from "../records/[table]/route";

const context = { params: Promise.resolve({ table: "generations" }) };
export function GET(request: NextRequest) { return list(request, context); }
export function POST(request: NextRequest) { return create(request, context); }
