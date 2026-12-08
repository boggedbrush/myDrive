const sanitizeFilename = (filename: string) => {
  filename = filename.replace(/[\u0000-\u001F\u007F\u202F]/g, " ");
  filename = filename.replace(/["<>:|?*\\;]/g, "_");
  filename = filename.trim();

  return filename;
};

/**
 * Content-Disposition for a download: an ASCII fallback in filename= (a
 * header value cannot carry other characters) and the real name, UTF-8
 * encoded, in filename*.
 */
export const attachmentDisposition = (filename: string) => {
  const sanitized = sanitizeFilename(filename);
  const ascii = sanitized.replace(/[^\x20-\x7E]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(sanitized)}`;
};

export default sanitizeFilename;
