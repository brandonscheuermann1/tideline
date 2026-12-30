import { Directory, File, Paths } from 'expo-file-system';

/**
 * Copies a temporary camera/gallery photo into persistent document storage
 * so catch photos remain available offline across app restarts.
 */
export async function persistCatchPhoto(tempUri: string): Promise<string> {
  if (!tempUri || tempUri.startsWith('data:') || tempUri.startsWith('http')) {
    return tempUri;
  }
  try {
    const photosDir = new Directory(Paths.document, 'catch-photos');
    if (!photosDir.exists) {
      photosDir.create({ intermediates: true, idempotent: true });
    }
    const extMatch = tempUri.match(/\.(jpg|jpeg|png|heic|webp)(?:[?#].*)?$/i);
    const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
    const destFile = new File(photosDir, `catch_${Date.now()}.${ext}`);
    const sourceFile = new File(tempUri);
    sourceFile.copy(destFile);
    return destFile.uri;
  } catch {
    return tempUri;
  }
}
