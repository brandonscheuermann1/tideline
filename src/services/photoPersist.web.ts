/**
 * On web, ImagePicker returns a data/blob URI that is stored directly.
 */
export async function persistCatchPhoto(tempUri: string): Promise<string> {
  return tempUri;
}
