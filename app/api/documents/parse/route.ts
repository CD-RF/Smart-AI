import { NextResponse } from "next/server";
import { DocumentParseError, parseDocument } from "@/lib/documents/parse";
import { buildMaterialReport } from "@/lib/documents/report";
import { extractMaterialFields } from "@/lib/documents/vision";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("multipart/form-data")) {
    return NextResponse.json(
      { error: "INVALID_CONTENT_TYPE", message: "请使用 multipart/form-data 上传文件。" },
      { status: 415 },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "INVALID_FORM_DATA", message: "无法读取上传内容。" }, { status: 400 });
  }

  const file = form.get("file");
  if (!file || typeof file === "string") {
    return NextResponse.json({ error: "MISSING_FILE", message: "请选择一个文件。" }, { status: 400 });
  }

  try {
    const requested = String(form.get("serviceType") ?? "").trim();
    const serviceType = ["medical_insurance", "student_aid", "elderly_disability_service"].includes(requested) ? requested : "general";
    const expectedYear = String(form.get("year") ?? "").trim().match(/^20\d{2}$/)?.[0];
    const document = await parseDocument(file);

    // 图片类材料再走一次视觉抽取：OCR 给文字，视觉模型给字段，两者互补。
    let extraction = null;
    const mimeType = file.type || "";
    const looksLikeImage = mimeType.startsWith("image/") || /\.(png|jpe?g|webp|bmp)$/i.test(file.name);
    if (form.get("cloudVision") === "true" && form.get("localOnly") !== "true" && looksLikeImage && file.size <= 4 * 1024 * 1024) {
      const buffer = Buffer.from(await file.arrayBuffer());
      extraction = await extractMaterialFields(`data:${mimeType || "image/jpeg"};base64,${buffer.toString("base64")}`);
    }

    return NextResponse.json({
      ...document,
      extraction,
      report: buildMaterialReport(document, serviceType, { extraction, expectedYear }),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof DocumentParseError) {
      return NextResponse.json({ error: error.code, message: error.message }, { status: error.status });
    }
    return NextResponse.json(
      { error: "PARSE_FAILED", message: "文件解析失败，请稍后重试或更换文件。" },
      { status: 500 },
    );
  }
}
