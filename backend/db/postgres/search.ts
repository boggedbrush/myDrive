/**
 * A LIKE pattern matching names that contain `text` literally (its %, _
 * and \ escaped). Compared through mydrive_search_key() on both sides, it
 * gives the case-insensitive substring match of 4.x's escaped, "i"-flagged
 * regular expression.
 */
export const likeContains = (text: string) =>
  `%${text.replace(/[\\%_]/g, "\\$&")}%`;
