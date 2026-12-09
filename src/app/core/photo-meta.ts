/**
 * Die wenigen Kameradaten, die das Backend für die Raumrekonstruktion braucht.
 *
 * VGGT schätzt die Brennweite sonst aus den Pixeln – beim 0,5×-Weitwinkel oft
 * falsch, dann wird der Raum zu breit/lang. Das Handy schreibt die Brennweite
 * in die EXIF-Daten; die lesen wir beim Hochladen aus dem Originalfoto, bevor
 * irgendetwas es neu speichert, und schicken nur diese Felder mit.
 */
export interface PhotoMeta {
  /** Brennweite als Kleinbild-Äquivalent (iPhone 0,5× = 13, 1× = 24/26). Das Wichtigste. */
  focal35mm?: number;
  /** Echte Brennweite in mm (Fallback-Info). */
  focalMm?: number;
  make?: string;
  model?: string;
  lensModel?: string;
  /** EXIF-Orientierung 1–8. */
  orientation?: number;
  /** Pixelmaße des Originals. */
  width?: number;
  height?: number;
}

const TAG = {
  make: 0x010f,
  model: 0x0110,
  orientation: 0x0112,
  exifIfd: 0x8769,
  focalMm: 0x920a,
  focal35mm: 0xa405,
  lensModel: 0xa434,
  width: 0xa002,
  height: 0xa003,
} as const;

/** Kameradaten aus einer Data-URL (JPEG oder PNG mit eXIf); `null`, wenn keine da sind. */
export function readPhotoMeta(dataUrl: string): PhotoMeta | null {
  try {
    const bytes = dataUrlBytes(dataUrl);
    const tiff = findTiff(bytes);
    return tiff ? parseTiff(tiff) : null;
  } catch {
    return null; // Metadaten sind optional; ein kaputter Block darf nichts verhindern.
  }
}

function dataUrlBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(',');
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Der TIFF-Block mit den EXIF-Daten, oder `null`. */
function findTiff(b: Uint8Array): DataView | null {
  // JPEG: Marker durchgehen bis APP1 "Exif\0\0".
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 4 <= b.length && b[i] === 0xff) {
      const marker = b[i + 1];
      const length = (b[i + 2] << 8) | b[i + 3];
      if (marker === 0xda) break; // Bilddaten beginnen
      if (marker === 0xe1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 &&
          b[i + 7] === 0x66) {
        return new DataView(b.buffer, b.byteOffset + i + 10, length - 8);
      }
      i += 2 + length;
    }
    return null;
  }
  // PNG: Chunk "eXIf" enthält den TIFF-Block direkt.
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    let i = 8;
    while (i + 8 <= b.length) {
      const length = view.getUint32(i);
      const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
      if (type === 'eXIf') return new DataView(b.buffer, b.byteOffset + i + 8, length);
      if (type === 'IEND') break;
      i += 12 + length;
    }
  }
  return null;
}

function parseTiff(t: DataView): PhotoMeta | null {
  const little = t.getUint16(0) === 0x4949;
  const u16 = (o: number) => t.getUint16(o, little);
  const u32 = (o: number) => t.getUint32(o, little);
  if (u16(2) !== 42) return null;

  const values = new Map<number, number | string>();
  const readIfd = (offset: number) => {
    if (offset <= 0 || offset + 2 > t.byteLength) return;
    const count = u16(offset);
    for (let n = 0; n < count; n += 1) {
      const entry = offset + 2 + n * 12;
      if (entry + 12 > t.byteLength) return;
      const tag = u16(entry);
      const type = u16(entry + 2);
      const items = u32(entry + 4);
      const value = readValue(t, little, type, items, entry + 8);
      if (value !== null) values.set(tag, value);
    }
  };
  readIfd(u32(4));
  const exifOffset = values.get(TAG.exifIfd);
  if (typeof exifOffset === 'number') readIfd(exifOffset);

  const num = (tag: number) => {
    const v = values.get(tag);
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined;
  };
  const str = (tag: number) => {
    const v = values.get(tag);
    return typeof v === 'string' && v.trim() ? v.trim().slice(0, 100) : undefined;
  };
  const meta: PhotoMeta = {
    focal35mm: num(TAG.focal35mm),
    focalMm: num(TAG.focalMm),
    make: str(TAG.make),
    model: str(TAG.model),
    lensModel: str(TAG.lensModel),
    orientation: num(TAG.orientation),
    width: num(TAG.width),
    height: num(TAG.height),
  };
  for (const key of Object.keys(meta) as (keyof PhotoMeta)[]) {
    if (meta[key] === undefined) delete meta[key];
  }
  return Object.keys(meta).length ? meta : null;
}

/** Ein Wert eines IFD-Eintrags: Zahl (SHORT, LONG, RATIONAL) oder Text (ASCII). */
function readValue(t: DataView, little: boolean, type: number, items: number,
                   at: number): number | string | null {
  const size = ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8, 11: 4, 12: 8 } as Record<number, number>)[type];
  if (!size || items === 0) return null;
  const offset = size * items > 4 ? t.getUint32(at, little) : at;
  if (offset + size * items > t.byteLength) return null;
  switch (type) {
    case 2: {
      let text = '';
      for (let i = 0; i < items; i += 1) {
        const c = t.getUint8(offset + i);
        if (c === 0) break;
        text += String.fromCharCode(c);
      }
      return text;
    }
    case 3: return t.getUint16(offset, little);
    case 4: return t.getUint32(offset, little);
    case 5: {
      const den = t.getUint32(offset + 4, little);
      return den ? t.getUint32(offset, little) / den : null;
    }
    case 10: {
      const den = t.getInt32(offset + 4, little);
      return den ? t.getInt32(offset, little) / den : null;
    }
    case 11: return t.getFloat32(offset, little);
    case 12: return t.getFloat64(offset, little);
    default: return null;
  }
}
