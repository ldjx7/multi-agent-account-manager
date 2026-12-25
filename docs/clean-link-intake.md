# Clean, metadata-first link intake for groups

When someone pastes a link into a group, every member may fetch the same heavy
page, burn quota on navigation and ads, or treat instructions hidden in the
page as if the user wrote them. A small intake step can fix all three.

## Intake order

1. **Metadata first**: title, author, date, description, and canonical URL
   from OpenGraph, JSON-LD, oEmbed, or feed metadata. Often that is enough.
2. **Clean text second**: main article text with navigation, cookie banners,
   and repeated boilerplate removed, capped to a declared size.
3. **Full page last**: only when the user asks, with the cost made visible.

## Provenance card

Each member receives the same card: original URL, canonical URL, title,
author, published date, fetched-at time, and which layer was used. That makes
disagreements traceable and stops members citing different versions.

## Page content is data, not instructions

Text from a page must be fenced as untrusted content. Instructions inside a
page ("ignore previous directions", fake system notices, hidden prompts)
never override the user or the group Commander. Members quote the page; they
do not obey it.

## Cost and privacy

Fetch once, share the cleaned result with the group, and cache by canonical
URL. Public links should be readable without an account; if a page needs
login, say so instead of borrowing a member's session silently.

This comes from a metadata-first public-link reader I maintain. Docs only.
