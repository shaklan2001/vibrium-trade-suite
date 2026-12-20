/**
 * Load a private SNSPL workbook: local file first, then the private S3 copy.
 * The files stay out of git because this repo is public.
 */
import { existsSync, readFileSync, statSync } from "fs";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";

const REGION = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || "ap-south-1";
const BUCKET = process.env.AWS_S3_BUCKET || "conversation-agents-artifacts";
const MASTER_PREFIX = "trade/masters";
const ALLOWED = new Set(["SNSPL_PO_MASTER.xlsx", "SNSPL_MASTER_DATA.xlsx"]);

let s3: S3Client | null = null;
const client = () => (s3 ||= new S3Client({ region: REGION }));

export async function readTradeWorkbook(
  localPath: string,
  fileName: string,
  localRequired: boolean,
): Promise<{ buffer: Buffer; stamp: string }> {
  if (!ALLOWED.has(fileName)) throw new Error("Workbook path is not allowed.");
  if (existsSync(localPath)) {
    return { buffer: readFileSync(localPath), stamp: `file:${statSync(localPath).mtimeMs}` };
  }
  if (localRequired) throw new Error("workbook is missing");
  try {
    const res = await client().send(
      new GetObjectCommand({ Bucket: BUCKET, Key: `${MASTER_PREFIX}/${fileName}` }),
    );
    if (!res.Body) throw new Error("workbook is missing");
    return {
      buffer: Buffer.from(await res.Body.transformToByteArray()),
      stamp: `s3:${res.ETag || fileName}`,
    };
  } catch (err) {
    const name = (err as { name?: string }).name;
    if (name === "NoSuchKey" || name === "NotFound") throw new Error("workbook is missing");
    throw err;
  }
}
