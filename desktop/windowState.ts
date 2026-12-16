import fs from "node:fs";
import path from "node:path";

export interface WindowBounds {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized?: boolean;
}

export interface DisplayWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MIN_WIDTH = 1024;
const MIN_HEIGHT = 680;

export function clampWindowBounds(
  saved: Partial<WindowBounds> | null | undefined,
  defaults: WindowBounds,
  workAreas: DisplayWorkArea[],
): WindowBounds {
  const width =
    typeof saved?.width === "number" && Number.isFinite(saved.width)
      ? Math.max(MIN_WIDTH, Math.round(saved.width))
      : defaults.width;
  const height =
    typeof saved?.height === "number" && Number.isFinite(saved.height)
      ? Math.max(MIN_HEIGHT, Math.round(saved.height))
      : defaults.height;
  const isMaximized = Boolean(saved?.isMaximized);

  if (
    typeof saved?.x !== "number" ||
    typeof saved?.y !== "number" ||
    !Number.isFinite(saved.x) ||
    !Number.isFinite(saved.y) ||
    workAreas.length === 0
  ) {
    return { width, height, isMaximized };
  }

  const x = Math.round(saved.x);
  const y = Math.round(saved.y);

  const visibleOnAnyDisplay = workAreas.some((area) => {
    const overlapW = Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
    const overlapH = Math.min(y + height, area.y + area.height) - Math.max(y, area.y);
    return overlapW >= 120 && overlapH >= 80;
  });

  if (!visibleOnAnyDisplay) {
    const primary = workAreas[0];
    return {
      width: Math.min(width, primary.width),
      height: Math.min(height, primary.height),
      isMaximized,
    };
  }

  return { x, y, width, height, isMaximized };
}

export function loadWindowState(
  filePath: string,
  defaults: WindowBounds,
  workAreas: DisplayWorkArea[],
): WindowBounds {
  try {
    if (!fs.existsSync(filePath)) {
      return clampWindowBounds(null, defaults, workAreas);
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Partial<WindowBounds>;
    return clampWindowBounds(parsed, defaults, workAreas);
  } catch {
    return clampWindowBounds(null, defaults, workAreas);
  }
}

export function saveWindowState(filePath: string, state: WindowBounds): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch {
    // Non-critical preference persistence should never crash app exit
  }
}
