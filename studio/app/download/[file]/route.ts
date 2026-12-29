import { getGuide, loadAllGuides } from "@/lib/guides";
import { FILE_TYPES, type FileType } from "@/lib/handout";
import { guideDocx } from "@/lib/handout-docx";
import { guidePdf } from "@/lib/handout-pdf";

// /download/<guide>.pdf and .docx, made once when the site is built, like the pages. They
// always match the page, and there is nothing to run or go wrong when someone clicks.
export const dynamic = "force-static";
export const dynamicParams = false;

type Props = { params: Promise<{ file: string }> };

export async function generateStaticParams() {
  const guides = await loadAllGuides();
  return guides.flatMap((g) => Object.keys(FILE_TYPES).map((type) => ({ file: `${g.slug}.${type}` })));
}

export async function GET(_req: Request, { params }: Props) {
  const { file } = await params;
  const dot = file.lastIndexOf(".");
  const type = file.slice(dot + 1) as FileType;
  const guide = await getGuide(file.slice(0, dot));
  const missing = new Response("This file isn't available.", { status: 404 });
  if (!guide || !(type in FILE_TYPES)) return missing;
  try {
    const made = await (type === "pdf" ? guidePdf(guide) : guideDocx(guide));
    return new Response(new Uint8Array(made), {
      // The page is what search engines should list, not a second copy of it.
      headers: { "Content-Type": FILE_TYPES[type], "X-Robots-Tag": "noindex" },
    });
  } catch (e) {
    // One bad file must not stop the whole site from publishing.
    console.error(`[download] SKIPPED ${file}: ${e instanceof Error ? e.message : String(e)}`);
    return missing;
  }
}
