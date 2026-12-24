/**
 * Whether the first bytes of a file fit the type it says it is. A name and a content type are both only
 * claims; this is the look at the file itself, made before a stored file is used for anything.
 */
const starts = (bytes: Uint8Array, ...want: number[]) => want.every((b, i) => bytes[i] === b)
const OLD_OFFICE = [0xd0, 0xcf, 0x11, 0xe0]
const text = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.slice(from, to))

export function looksLike(bytes: Uint8Array, mimeType: string): boolean {
  switch (mimeType) {
    case "application/pdf":
      // Some programs write a few bytes before the mark; readers accept it within the first kilobyte.
      return text(bytes, 0, 1024).includes("%PDF-")
    case "application/msword":
      // Many programs save rich text under .doc, and Word opens it.
      return starts(bytes, ...OLD_OFFICE) || text(bytes, 0, 5) === "{\\rtf"
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
    case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
      // One that needs a password is wrapped in the older format.
      return starts(bytes, 0x50, 0x4b, 0x03, 0x04) || starts(bytes, ...OLD_OFFICE)
    case "image/jpeg":
      return starts(bytes, 0xff, 0xd8, 0xff)
    case "image/png":
      return starts(bytes, 0x89, 0x50, 0x4e, 0x47)
    case "image/gif":
      return text(bytes, 0, 4) === "GIF8"
    case "image/webp":
      return text(bytes, 0, 4) === "RIFF" && text(bytes, 8, 12) === "WEBP"
    case "text/plain":
    case "text/markdown":
    case "text/csv":
      // Windows can save text with two bytes a letter. It then starts with a mark, and half of it is zeros.
      return starts(bytes, 0xff, 0xfe) || starts(bytes, 0xfe, 0xff) || !bytes.slice(0, 1024).includes(0)
    default:
      return false
  }
}
