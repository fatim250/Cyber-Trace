import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadFirebaseConfig(): { projectId: string } {
  const candidates = [
    process.env.CYBERTRACE_FIREBASE_CONFIG?.trim(),
    path.resolve(__dirname, "../../firebase-applet-config.json"),
    path.resolve(__dirname, "../../../firebase-applet-config.json"),
    path.resolve(process.cwd(), "firebase-applet-config.json"),
  ].filter((p): p is string => Boolean(p));

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      const raw = fs.readFileSync(candidate, "utf8");
      const parsed = JSON.parse(raw) as { projectId?: string };
      if (parsed?.projectId) {
        return { projectId: parsed.projectId };
      }
    }
  }
  throw new Error("Could not locate firebase-applet-config.json with a valid projectId.");
}

if (!getApps().length) {
  const firebaseConfig = loadFirebaseConfig();
  initializeApp({
    projectId: firebaseConfig.projectId,
  });
}

export const adminAuth = getAuth();
