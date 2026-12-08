/**
 * Escapes every character that has a meaning in a regular expression, so
 * user input (search text) and ids can be matched literally.
 */
const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");

export default escapeRegExp;
