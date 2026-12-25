/** The icon and link-preview tags that every published Pages document shares. */

export const PAGES_SITE_URL = "https://moritzbrantner.github.io/asset-tooling/";

const ICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="#f0c46b" d="M16 2 29 9 16 16 3 9z"/><path fill="#d9a441" d="M3 9l13 7v14L3 23z"/><path fill="#8f6620" d="M29 9 16 16v14l13-7z"/></svg>`;

/** An exported asset that every Pages build publishes; it stands for the site in link previews. */
const SITE_IMAGE = "review/warden-icons/images/approved/warden.ability.1.512.png";

function escapeAttribute(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/**
 * Icon, Open Graph and Twitter tags for the page at `path` (relative to the site root). `image` is a preview of the
 * page's own subject, relative to the site root or absolute.
 */
export function pageHeadTags({ title, description, path, image }: { title: string; description: string; path: string; image?: string | null }): string {
  return [
    `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(ICON)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="asset-tooling">`,
    `<meta property="og:title" content="${escapeAttribute(title)}">`,
    `<meta property="og:description" content="${escapeAttribute(description)}">`,
    `<meta property="og:url" content="${escapeAttribute(new URL(path, PAGES_SITE_URL).href)}">`,
    `<meta property="og:image" content="${escapeAttribute(new URL(image ?? SITE_IMAGE, PAGES_SITE_URL).href)}">`,
    `<meta name="twitter:card" content="summary">`,
  ].join("\n  ");
}
