/** Compare page URLs, kept tiny so any page can link to Compare without loading the analyzer. */

/** "/compare/pmndrs/zustand...pmndrs/jotai", or "/compare?a=owner/name" with one repo. */
export function compareUrl(a, b) {
  if (!a && !b) return '/compare';
  if (a && !b) return `/compare?a=${encodeURIComponent(a)}`;
  return `/compare/${a}...${b}`;
}
