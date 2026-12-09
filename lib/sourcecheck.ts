// Shared by the "Check a link or file" route and the live screen.

/** Biggest file we take. Vercel refuses request bodies over ~4.5 MB, so stay under that. */
export const MAX_FILE_MB = 4;
export const FILE_TYPES = ".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/*";
/** Image types Claude can read. Others (e.g. HEIC) are converted to JPEG in the browser first. */
export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;

export type SourceClaim = { text: string; verdict: string; why: string };
export type SourceCheck = {
  name: string;
  kind: "link" | "file" | "image";
  reliability: string;
  bias: string;
  summary: string;
  claims: SourceClaim[];
  comeback: string;
  /** The file was too long, so only its start was checked. */
  partial?: boolean;
};
