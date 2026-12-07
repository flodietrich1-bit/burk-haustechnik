import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { storage } from '../firebase';

export const APP_ICON_HINT =
  'Quadratisches PNG (1024×1024 px, ohne Transparenz für iOS). Wird nach dem nächsten App-Build als Homescreen-Icon für diesen Mandanten ausgeliefert.';

export const DEFAULT_APP_ICON_BG = '#FFFFFF';
const HEX_COLOR_RE = /^#[0-9A-F]{6}$/i;

export function isValidHexColor(value: string): boolean {
  return HEX_COLOR_RE.test(value.trim());
}

export function normalizeHexColor(value: string, fallback = DEFAULT_APP_ICON_BG): string {
  const trimmed = value.trim();
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toUpperCase() : fallback;
}

export function readImageDimensions(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth;
      const height = img.naturalHeight;
      URL.revokeObjectURL(objectUrl);
      resolve({ width, height });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Die ausgewählte Bilddatei konnte nicht gelesen werden.'));
    };
    img.src = objectUrl;
  });
}

export async function validateAppIconFile(
  file: File,
): Promise<{ width: number; height: number; warning?: string }> {
  if (file.type !== 'image/png') {
    throw new Error('Das App-Icon muss eine PNG-Datei (image/png) sein.');
  }
  const { width, height } = await readImageDimensions(file);
  if (width !== height) {
    throw new Error(`Das App-Icon muss quadratisch sein (1:1, aktuell ${width}×${height} px).`);
  }
  if (width < 512 || height < 512) {
    throw new Error(
      `Das App-Icon muss mindestens 512×512 px groß sein (ideal: 1024×1024 px, aktuell ${width}×${height} px).`,
    );
  }
  const warning =
    width !== 1024 || height !== 1024
      ? `Hinweis: Aktuell ${width}×${height} px. Ideal für iOS & Android sind 1024×1024 px.`
      : undefined;
  return { width, height, warning };
}

export async function uploadAppIcon(
  tenantId: string,
  file: File,
): Promise<{ appIconPath: string; appIconUrl: string }> {
  if (!storage) {
    throw new Error('Firebase Storage ist nicht konfiguriert.');
  }
  const appIconPath = `tenants/${tenantId}/branding/app-icon.png`;
  const storageRef = ref(storage, appIconPath);
  const upload = uploadBytesResumable(storageRef, file, { contentType: 'image/png' });
  await new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      upload.cancel();
      reject(new Error('App-Icon-Upload dauert zu lange. Bitte Verbindung prüfen und erneut versuchen.'));
    }, 60000);
    upload.on(
      'state_changed',
      undefined,
      error => {
        window.clearTimeout(timer);
        reject(error);
      },
      () => {
        window.clearTimeout(timer);
        resolve();
      },
    );
  });
  const appIconUrl = await getDownloadURL(storageRef);
  return { appIconPath, appIconUrl };
}
