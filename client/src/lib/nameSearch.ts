/**
 * Whether a typed search matches a child's name.
 *
 * Every word has to appear in the first or last name, in any order, so
 * "נועם כהן", "כהן נועם" and "נועם" all find the same child. A plain
 * substring of "first last" missed the reversed order, and a double space.
 */
export function matchesName(firstName: string | undefined, lastName: string | undefined, search: string): boolean {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const name = `${firstName ?? ''} ${lastName ?? ''}`.toLowerCase();
  return words.every((word) => name.includes(word));
}
